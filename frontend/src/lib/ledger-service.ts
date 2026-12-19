import crypto from 'node:crypto'
import { commitTransaction, initTransaction, killTransaction } from 'payload'
import type { Payload, PayloadRequest, Where } from 'payload'
import { writeAudit, type AuditActorRole } from './audit'
import { ApiError } from './errors'
import { INTERNAL_CONTEXT } from './internal-context'
import {
  SUPPORTED_CURRENCIES,
  assertSafeMinor,
  isCurrencyCode,
  toSafeNumber,
  type CorridorCurrency,
  type CurrencyCode,
} from './money'

export type AccountType = 'customer' | 'pool' | 'buffer' | 'revenue' | 'clearing' | 'escrow'
export type JournalType =
  | 'seed'
  | 'reset'
  | 'topup'
  | 'withdraw'
  | 'convert'
  | 'order'
  | 'cancel'
  | 'match'
  | 'invoice'
  | 'fee'
  | 'buffer'

export interface JournalLineInput {
  accountCode: string
  accountType: AccountType
  userId?: string
  currency: CurrencyCode
  amountMinor: bigint
}

export interface PostJournalInput {
  journalId?: string
  referenceId?: string
  userId?: string
  corridor?: CorridorCurrency
  type: JournalType
  idempotencyKey?: string
  memo?: string
  metadata?: Record<string, unknown>
  lines: JournalLineInput[]
  audit?: {
    actorId: string
    actorRole: AuditActorRole
    action: string
    summary: string
    payload?: unknown
  }
}

export interface PostedJournalResult {
  journalId: string
  referenceId: string
}

export type TxReq = Partial<PayloadRequest> & { payload: Payload }

/** Per-process write serialization queue so SQLite concurrent writes never race or corrupt state. */
let writeQueueChain: Promise<unknown> = Promise.resolve()

export function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeQueueChain.then(fn, fn)
  // Keep chain healthy regardless of whether `fn` rejects.
  writeQueueChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function isRetryableLockError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const text = `${err.name} ${err.message} ${String((err as { code?: unknown }).code ?? '')}`
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked|40001|deadlock/i.test(text)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Execute `fn` inside a Payload DB transaction (portable across SQLite & Postgres).
 * Uses process-level write serialization plus jittered retry on SQLITE_BUSY / serialization conflicts.
 */
export async function runInTransaction<T>(
  payload: Payload,
  fn: (req: TxReq) => Promise<T>,
): Promise<T> {
  return withWriteLock(async () => {
    const maxAttempts = 10
    let lastError: unknown
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const req: TxReq = {
        payload,
        context: { ...INTERNAL_CONTEXT },
      }
      let started = false
      try {
        started = await initTransaction(req)
        const result = await fn(req)
        if (started) {
          await commitTransaction(req)
        }
        return result
      } catch (err) {
        if (started) {
          try {
            await killTransaction(req)
          } catch {
            // ignore rollback error after primary failure
          }
        }
        if (isRetryableLockError(err) && attempt < maxAttempts) {
          lastError = err
          const delayMs = 15 * attempt + Math.floor(Math.random() * 45)
          await sleep(delayMs)
          continue
        }
        throw err
      }
    }
    throw lastError
  })
}

export function customerAccountCode(userId: string, currency: CurrencyCode): string {
  return `user:${userId}:${currency}`
}

export function poolAccountCode(corridor: CorridorCurrency, currency: CurrencyCode): string {
  return `pool:${corridor}:${currency}`
}

export function bufferAccountCode(corridor: CorridorCurrency): string {
  return `buffer:${corridor}:INR`
}

export function escrowAccountCode(corridor: CorridorCurrency, currency: CurrencyCode): string {
  return `escrow:${corridor}:${currency}`
}

export function meshFeeAccountCode(): string {
  return 'fee:mesh:INR'
}

export function invoiceFeeAccountCode(): string {
  return 'fee:invoice:INR'
}

export function clearingAccountCode(kind: 'external' | 'seed' | 'reset', currency: CurrencyCode): string {
  return `clearing:${kind}:${currency}`
}

async function fetchAllDocs<T>(
  payload: Payload,
  collection: 'ledger-entries' | 'ledger-journals',
  where: Where,
  req?: TxReq,
): Promise<T[]> {
  const docs: T[] = []
  let page = 1
  while (true) {
    const res = await payload.find({
      collection,
      where,
      sort: 'id',
      limit: 500,
      page,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
      ...(req ? { req } : {}),
    })
    docs.push(...(res.docs as T[]))
    if (!res.hasNextPage) break
    page += 1
  }
  return docs
}

/**
 * Derive exact minor-unit balance for one accountCode + currency strictly by summing immutable LedgerEntries.
 */
export async function deriveAccountBalance(
  payload: Payload,
  accountCode: string,
  currency: CurrencyCode,
  req?: TxReq,
): Promise<bigint> {
  const entries = await fetchAllDocs<{ amountMinor: number }>(
    payload,
    'ledger-entries',
    {
      and: [
        { accountCode: { equals: accountCode } },
        { currency: { equals: currency } },
      ],
    },
    req,
  )
  let total = 0n
  for (const entry of entries) {
    total += assertSafeMinor(entry.amountMinor, 'ledgerEntry.amountMinor')
  }
  return total
}

/** Derive all currency balances for a customer strictly from immutable LedgerEntries. */
export async function deriveAllUserBalances(
  payload: Payload,
  userId: string,
  req?: TxReq,
): Promise<Record<CurrencyCode, bigint>> {
  const balances: Record<CurrencyCode, bigint> = {
    INR: 0n,
    AED: 0n,
    SGD: 0n,
    SAR: 0n,
    IDR: 0n,
  }
  const entries = await fetchAllDocs<{ currency: string; amountMinor: number }>(
    payload,
    'ledger-entries',
    {
      and: [
        { userId: { equals: userId } },
        { accountType: { equals: 'customer' } },
      ],
    },
    req,
  )
  for (const entry of entries) {
    if (!isCurrencyCode(entry.currency)) continue
    balances[entry.currency] += assertSafeMinor(entry.amountMinor, 'ledgerEntry.amountMinor')
  }
  return balances
}

export async function derivePoolBalances(
  payload: Payload,
  corridor: CorridorCurrency,
  req?: TxReq,
): Promise<{
  foreignPoolMinor: bigint
  indiaPoolMinor: bigint
  treasuryBufferMinor: bigint
  escrowForeignMinor: bigint
  escrowIndiaMinor: bigint
}> {
  // Sequential awaits ensure single-connection node-postgres transaction safety (Postgres parity).
  const foreignPoolMinor = await deriveAccountBalance(
    payload,
    poolAccountCode(corridor, corridor),
    corridor,
    req,
  )
  const indiaPoolMinor = await deriveAccountBalance(
    payload,
    poolAccountCode(corridor, 'INR'),
    'INR',
    req,
  )
  const treasuryBufferMinor = await deriveAccountBalance(
    payload,
    bufferAccountCode(corridor),
    'INR',
    req,
  )
  const escrowForeignMinor = await deriveAccountBalance(
    payload,
    escrowAccountCode(corridor, corridor),
    corridor,
    req,
  )
  const escrowIndiaMinor = await deriveAccountBalance(
    payload,
    escrowAccountCode(corridor, 'INR'),
    'INR',
    req,
  )
  return {
    foreignPoolMinor,
    indiaPoolMinor,
    treasuryBufferMinor,
    escrowForeignMinor,
    escrowIndiaMinor,
  }
}

export function formatUserBalancesResponse(balances: Record<CurrencyCode, bigint>): Record<CurrencyCode, number> {
  return {
    INR: toSafeNumber(balances.INR, 'INR'),
    AED: toSafeNumber(balances.AED, 'AED'),
    SGD: toSafeNumber(balances.SGD, 'SGD'),
    SAR: toSafeNumber(balances.SAR, 'SAR'),
    IDR: toSafeNumber(balances.IDR, 'IDR'),
  }
}

/**
 * Post an immutable zero-sum double-entry journal inside `req`'s transaction.
 *
 * Invariants enforced BEFORE and AFTER insert:
 * 1. Every entry is a safe integer in minor units (zero floats).
 * 2. SUM(amountMinor) === 0n strictly per currency.
 * 3. No customer account may end with a negative derived balance (throws 400 insufficient_funds & rolls back).
 */
export async function postJournal(
  payload: Payload,
  input: PostJournalInput,
  req: TxReq,
): Promise<PostedJournalResult> {
  const activeLines = input.lines.filter((line) => line.amountMinor !== 0n)
  if (activeLines.length === 0) {
    throw new ApiError({
      status: 500,
      type: 'api_error',
      code: 'empty_journal',
      message: 'Ledger invariant failed: journal has no non-zero entries.',
    })
  }

  const sumsByCurrency = new Map<CurrencyCode, bigint>()
  const debitedCustomerAccounts = new Map<string, { accountCode: string; currency: CurrencyCode }>()

  for (const line of activeLines) {
    if (!isCurrencyCode(line.currency)) {
      throw new ApiError({
        status: 500,
        type: 'api_error',
        code: 'invalid_currency',
        message: `Unsupported ledger currency: ${String(line.currency)}`,
      })
    }
    if (line.accountType === 'customer' && (!line.userId || !line.userId.trim())) {
      throw new ApiError({
        status: 500,
        type: 'api_error',
        code: 'missing_customer_user_id',
        message: 'Ledger invariant failed: customer account entry requires a non-empty userId.',
      })
    }
    // Validate fits safe integer range before persisting.
    toSafeNumber(line.amountMinor, `${line.accountCode}:${line.currency}`)
    sumsByCurrency.set(line.currency, (sumsByCurrency.get(line.currency) ?? 0n) + line.amountMinor)
    if (line.accountType === 'customer' && line.amountMinor < 0n) {
      debitedCustomerAccounts.set(`${line.accountCode}|${line.currency}`, {
        accountCode: line.accountCode,
        currency: line.currency,
      })
    }
  }

  for (const [currency, sum] of sumsByCurrency.entries()) {
    if (sum !== 0n) {
      throw new ApiError({
        status: 500,
        type: 'api_error',
        code: 'unbalanced_journal',
        message: `Ledger invariant failed: journal does not sum to 0 for ${currency}.`,
      })
    }
  }

  // Pre-insert check (defense-in-depth alongside real SQLite/Postgres transaction rollback):
  // Never insert negative debit entries if current derived customer balance cannot cover the net debit.
  const netCustomerDeltas = new Map<string, { accountCode: string; currency: CurrencyCode; delta: bigint }>()
  for (const line of activeLines) {
    if (line.accountType !== 'customer') continue
    const key = `${line.accountCode}|${line.currency}`
    const prev = netCustomerDeltas.get(key)
    netCustomerDeltas.set(key, {
      accountCode: line.accountCode,
      currency: line.currency,
      delta: (prev?.delta ?? 0n) + line.amountMinor,
    })
  }
  for (const item of netCustomerDeltas.values()) {
    if (item.delta >= 0n) continue
    const currentBalance = await deriveAccountBalance(payload, item.accountCode, item.currency, req)
    if (currentBalance + item.delta < 0n) {
      throw new ApiError({
        status: 400,
        type: 'invalid_request_error',
        code: 'insufficient_funds',
        message: `Insufficient ${item.currency} balance for this operation.`,
        param: 'amountMinor',
      })
    }
  }

  const journalId = input.journalId ?? `jrn_${crypto.randomUUID()}`
  const referenceId = input.referenceId ?? `ref_${crypto.randomUUID()}`

  await payload.create({
    collection: 'ledger-journals',
    overrideAccess: false,
    context: { ...INTERNAL_CONTEXT },
    req,
    data: {
      journalId,
      referenceId,
      userId: input.userId,
      corridor: input.corridor,
      type: input.type,
      idempotencyKey: input.idempotencyKey,
      memo: input.memo,
      metadata: input.metadata,
      isSimulated: true,
    },
  })

  for (const line of activeLines) {
    await payload.create({
      collection: 'ledger-entries',
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
      req,
      data: {
        journalId,
        accountCode: line.accountCode,
        accountType: line.accountType,
        userId: line.userId,
        currency: line.currency,
        amountMinor: toSafeNumber(line.amountMinor, `${line.accountCode}:${line.currency}`),
        isSimulated: true,
      },
    })
  }

  // Post-insert derived balance verification for every debited customer account (rolls back whole tx on overdraft).
  for (const target of debitedCustomerAccounts.values()) {
    const newBalance = await deriveAccountBalance(payload, target.accountCode, target.currency, req)
    if (newBalance < 0n) {
      throw new ApiError({
        status: 400,
        type: 'invalid_request_error',
        code: 'insufficient_funds',
        message: `Insufficient ${target.currency} balance for this operation.`,
        param: 'amountMinor',
      })
    }
  }

  if (input.audit) {
    await writeAudit(
      payload,
      {
        actorId: input.audit.actorId,
        actorRole: input.audit.actorRole,
        action: input.audit.action,
        outcome: 'ok',
        referenceId,
        payload: input.audit.payload,
        summary: input.audit.summary,
      },
      req,
    )
  }

  return { journalId, referenceId }
}

export interface ReconcileReport {
  ok: boolean
  checkedAt: string
  journalCount: number
  entryCount: number
  customerAccountCount: number
  unbalancedJournals: Array<{ journalId: string; currency: string; sumMinor: string }>
  negativeCustomerAccounts: Array<{ accountCode: string; currency: string; balanceMinor: string }>
  nonIntegerEntries: Array<{ id: string; journalId: string }>
  orphanedEntries: Array<{ id: string; journalId: string }>
  feeRevenueInrMinor: number
  feeRevenueByCurrency: Record<CurrencyCode, number>
  invoiceFeeRevenueInrMinor: number
  totalCustomerBalances: Record<CurrencyCode, string>
}

export async function reconcileAll(payload: Payload): Promise<ReconcileReport> {
  // Execute both reads sequentially inside a single transaction snapshot (safe for both SQLite & node-postgres — L-11).
  const { journals, entries } = await runInTransaction(payload, async (req) => {
    const jDocs = await fetchAllDocs<{ journalId: string }>(payload, 'ledger-journals', {}, req)
    const eDocs = await fetchAllDocs<{
      id: string | number
      journalId: string
      accountCode: string
      accountType: AccountType
      currency: CurrencyCode
      amountMinor: number
    }>(payload, 'ledger-entries', {}, req)
    return { journals: jDocs, entries: eDocs }
  })

  const journalSet = new Set(journals.map((j) => j.journalId))
  const sumsByJournalCurrency = new Map<string, bigint>()
  const customerBalances = new Map<string, bigint>()
  const totalsByCurrency: Record<CurrencyCode, bigint> = {
    INR: 0n,
    AED: 0n,
    SGD: 0n,
    SAR: 0n,
    IDR: 0n,
  }
  const feeRevenueByCurrency: Record<CurrencyCode, bigint> = {
    INR: 0n,
    AED: 0n,
    SGD: 0n,
    SAR: 0n,
    IDR: 0n,
  }
  let invoiceFeeRevenueInr = 0n
  const nonIntegerEntries: Array<{ id: string; journalId: string }> = []
  const orphanedEntries: Array<{ id: string; journalId: string }> = []

  for (const entry of entries) {
    if (!journalSet.has(entry.journalId)) {
      orphanedEntries.push({ id: String(entry.id), journalId: entry.journalId })
    }
    if (!Number.isSafeInteger(entry.amountMinor)) {
      nonIntegerEntries.push({ id: String(entry.id), journalId: entry.journalId })
      continue
    }
    const amt = BigInt(entry.amountMinor)
    const jcKey = `${entry.journalId}|${entry.currency}`
    sumsByJournalCurrency.set(jcKey, (sumsByJournalCurrency.get(jcKey) ?? 0n) + amt)

    if (entry.accountType === 'customer') {
      const caKey = `${entry.accountCode}|${entry.currency}`
      customerBalances.set(caKey, (customerBalances.get(caKey) ?? 0n) + amt)
      if (SUPPORTED_CURRENCIES.includes(entry.currency)) {
        totalsByCurrency[entry.currency] += amt
      }
    } else if (entry.accountType === 'revenue') {
      if (
        SUPPORTED_CURRENCIES.includes(entry.currency) &&
        entry.accountCode === `fee:mesh:${entry.currency}`
      ) {
        feeRevenueByCurrency[entry.currency] += amt
      } else if (entry.currency === 'INR' && entry.accountCode === invoiceFeeAccountCode()) {
        invoiceFeeRevenueInr += amt
      }
    }
  }

  const unbalancedJournals: ReconcileReport['unbalancedJournals'] = []
  for (const [jcKey, sum] of sumsByJournalCurrency.entries()) {
    if (sum !== 0n) {
      const [journalId, currency] = jcKey.split('|')
      unbalancedJournals.push({ journalId, currency, sumMinor: sum.toString() })
    }
  }

  const negativeCustomerAccounts: ReconcileReport['negativeCustomerAccounts'] = []
  for (const [caKey, balance] of customerBalances.entries()) {
    if (balance < 0n) {
      const [accountCode, currency] = caKey.split('|')
      negativeCustomerAccounts.push({ accountCode, currency, balanceMinor: balance.toString() })
    }
  }

  const ok =
    unbalancedJournals.length === 0 &&
    negativeCustomerAccounts.length === 0 &&
    nonIntegerEntries.length === 0 &&
    orphanedEntries.length === 0

  return {
    ok,
    checkedAt: new Date().toISOString(),
    journalCount: journals.length,
    entryCount: entries.length,
    customerAccountCount: customerBalances.size,
    unbalancedJournals,
    negativeCustomerAccounts,
    nonIntegerEntries,
    orphanedEntries,
    feeRevenueInrMinor: toSafeNumber(feeRevenueByCurrency.INR, 'feeRevenueInrMinor'),
    feeRevenueByCurrency: {
      INR: toSafeNumber(feeRevenueByCurrency.INR, 'feeRevenue.INR'),
      AED: toSafeNumber(feeRevenueByCurrency.AED, 'feeRevenue.AED'),
      SGD: toSafeNumber(feeRevenueByCurrency.SGD, 'feeRevenue.SGD'),
      SAR: toSafeNumber(feeRevenueByCurrency.SAR, 'feeRevenue.SAR'),
      IDR: toSafeNumber(feeRevenueByCurrency.IDR, 'feeRevenue.IDR'),
    },
    invoiceFeeRevenueInrMinor: toSafeNumber(invoiceFeeRevenueInr, 'invoiceFeeRevenueInrMinor'),
    totalCustomerBalances: {
      INR: totalsByCurrency.INR.toString(),
      AED: totalsByCurrency.AED.toString(),
      SGD: totalsByCurrency.SGD.toString(),
      SAR: totalsByCurrency.SAR.toString(),
      IDR: totalsByCurrency.IDR.toString(),
    },
  }
}
