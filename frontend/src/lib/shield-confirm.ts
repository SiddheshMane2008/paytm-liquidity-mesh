import crypto from 'node:crypto'
import type { Payload } from 'payload'
import { writeAudit } from './audit'
import type { AuthenticatedUser } from './auth'
import {
  getFxRatesWithContext,
  getPairCrossRateScaled,
} from './domain-service'
import { ApiError } from './errors'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_DISCLAIMER,
  FX_LOCK_NOTE,
} from './fx-constants'
import {
  formatRateSignificant,
  getUnitsPerUsdMapFromSnapshot,
} from './fx-service'
import { NETTING_FEE_BPS, computeFeeMinor } from './fees'
import { executeWithIdempotency, type IdempotentResult } from './idempotency'
import { INTERNAL_CONTEXT } from './internal-context'
import {
  clearingAccountCode,
  customerAccountCode,
  deriveAllUserBalances,
  formatUserBalancesResponse,
  poolAccountCode,
  postJournal,
  withWriteLock,
} from './ledger-service'
import {
  convertMinor,
  formatScaled,
  toSafeNumber,
  type CorridorCurrency,
  type CurrencyCode,
} from './money'

export interface ConvertSettlementInput {
  fromCurrency?: CurrencyCode
  toCurrency?: CurrencyCode
  amountMinor?: number
  quoteRef?: string
}

export interface ConvertSettlementResponse {
  referenceId: string
  journalId: string
  receiptRef: string
  fromCurrency: CurrencyCode
  toCurrency: CurrencyCode
  inputAmountMinor: number
  grossOutputMinor: number
  feeBps: number
  feeCurrency: CurrencyCode
  settlementFeeCurrency: CurrencyCode
  settlementFeeMinor: number
  feeMinor: number
  netOutputMinor: number
  appliedRate: string
  appliedRateScaled: string
  quoteRef: string | null
  source: string
  providerAsOf: string | null
  fetchedAt: string | null
  stale: boolean
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
  lockNote?: string
  balances: Record<CurrencyCode, number>
  simulated: true
}

/**
 * Shared atomic FX settlement engine used identically by:
 * - `POST /api/v1/wallet/convert` (spot or `quoteRef`-locked conversion)
 * - `POST /api/v1/shields/[ref]/confirm` (60s FX-shield rate-lock confirmation)
 *
 * Guarantees:
 * - Locked shield quotes settle at the persisted `appliedRateScaled`, `outputAmountMinor`,
 *   `feeMinor`, and `netMinor` EVEN if upstream live FX shifted or went offline.
 * - Expired quotes (`expiresAt <= now`) throw `410 quote_expired` and persist `status: 'expired'`
 *   OUTSIDE the rolled-back transaction.
 * - Already-confirmed quotes with a NEW Idempotency-Key throw `409 quote_already_confirmed`,
 *   while repeating with the SAME Idempotency-Key replays the exact `200` response.
 * - Cross-user confirm attempts throw `403 forbidden` and persist a `denied` audit row outside tx.
 */
export async function executeConversionSettlement(options: {
  payload: Payload
  user: AuthenticatedUser
  endpoint: string
  idempotencyKey?: string
  auditAction: 'wallet.convert' | 'shield.confirm'
  input: ConvertSettlementInput
}): Promise<IdempotentResult<ConvertSettlementResponse>> {
  const { payload, user, endpoint, idempotencyKey, auditAction, input } = options

  // For spot conversions (no quoteRef), resolve live FX rates up front (fails closed with 503 on cold outage).
  // For locked quoteRef confirmations, settle strictly from the persisted quote without requiring live upstream!
  let spotFxContext:
    | {
        unitsPerUsd: Record<CurrencyCode, bigint>
        source: string
        providerAsOf: string
        fetchedAt: string
        stale: boolean
      }
    | undefined

  if (!input.quoteRef) {
    if (!input.fromCurrency || !input.toCurrency || input.amountMinor === undefined) {
      throw new ApiError({
        status: 400,
        type: 'invalid_request_error',
        code: 'validation_error',
        message: 'fromCurrency, toCurrency, and amountMinor are required for spot conversion.',
      })
    }
    const snapshot = await getFxRatesWithContext(payload)
    spotFxContext = {
      unitsPerUsd: getUnitsPerUsdMapFromSnapshot(snapshot),
      source: snapshot.source,
      providerAsOf: snapshot.providerAsOf,
      fetchedAt: snapshot.fetchedAt,
      stale: snapshot.stale,
    }
  }

  let expiredShieldIdToPersist: string | number | undefined
  let deniedAuditToWrite:
    | { referenceId: string; summary: string; payload: Record<string, unknown> }
    | undefined

  const payloadForHash = input.quoteRef && (!input.fromCurrency || !input.toCurrency)
    ? { quoteRef: input.quoteRef }
    : input

  try {
    return await executeWithIdempotency<ConvertSettlementResponse>({
      payload,
      userId: user.id,
      key: idempotencyKey,
      endpoint,
      payloadBody: payloadForHash,
      handler: async (req) => {
        let fromCurrency: CurrencyCode
        let toCurrency: CurrencyCode
        let fromAmountMinor: bigint
        let appliedRateScaled: bigint
        let grossToMinor: bigint
        let feeBps = NETTING_FEE_BPS
        let feeMinorOverride: bigint | undefined
        let netMinorOverride: bigint | undefined
        let shieldId: string | number | undefined
        let rateSource = spotFxContext?.source ?? 'open.er-api.com'
        let providerAsOf: string | null = spotFxContext?.providerAsOf ?? null
        let fetchedAt: string | null = spotFxContext?.fetchedAt ?? null
        let stale = spotFxContext?.stale ?? false

        if (input.quoteRef) {
          const shieldRes = await payload.find({
            collection: 'fx-shields',
            where: { quoteRef: { equals: input.quoteRef } },
            limit: 1,
            depth: 0,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
          })
          const shield = shieldRes.docs[0]
          if (!shield) {
            throw new ApiError({
              status: 404,
              type: 'not_found_error',
              code: 'quote_not_found',
              message: 'FX shield quote not found.',
              param: 'quoteRef',
            })
          }
          if (shield.userId !== user.id) {
            deniedAuditToWrite = {
              referenceId: shield.quoteRef,
              summary: 'Denied cross-user FX shield quote confirm attempt (403).',
              payload: { quoteRef: shield.quoteRef },
            }
            throw new ApiError({
              status: 403,
              type: 'permission_error',
              code: 'forbidden',
              message: 'You do not have access to this FX shield quote.',
            })
          }
          if (shield.status === 'confirmed') {
            throw new ApiError({
              status: 409,
              type: 'conflict_error',
              code: 'quote_already_confirmed',
              message: 'This FX shield quote was already confirmed. Please request a new quote.',
              param: 'quoteRef',
            })
          }
          const expiresMs = Date.parse(shield.expiresAt)
          if (shield.status === 'expired' || !Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
            if (shield.status !== 'expired') {
              expiredShieldIdToPersist = shield.id
            }
            throw new ApiError({
              status: 410,
              type: 'invalid_request_error',
              code: 'quote_expired',
              message: 'FX shield quote has expired. Please request a fresh quote.',
              param: 'quoteRef',
            })
          }

          const expectedFrom: CurrencyCode =
            shield.direction === 'FOREIGN_TO_INR' ? (shield.corridor as CorridorCurrency) : 'INR'
          const expectedTo: CurrencyCode =
            shield.direction === 'FOREIGN_TO_INR' ? 'INR' : (shield.corridor as CorridorCurrency)

          if (
            (input.fromCurrency !== undefined && input.fromCurrency !== expectedFrom) ||
            (input.toCurrency !== undefined && input.toCurrency !== expectedTo) ||
            (input.amountMinor !== undefined && input.amountMinor !== shield.inputAmountMinor)
          ) {
            throw new ApiError({
              status: 400,
              type: 'invalid_request_error',
              code: 'quote_mismatch',
              message: 'Conversion parameters do not match the locked FX shield quote.',
              param: 'quoteRef',
            })
          }

          fromCurrency = expectedFrom
          toCurrency = expectedTo
          fromAmountMinor = BigInt(shield.inputAmountMinor)
          appliedRateScaled = BigInt(shield.appliedRateScaled)
          grossToMinor = BigInt(shield.outputAmountMinor)
          feeMinorOverride = BigInt(shield.feeMinor)
          netMinorOverride = BigInt(shield.netMinor)
          feeBps = BigInt(shield.feeBps)
          shieldId = shield.id
          rateSource = shield.source
          providerAsOf = shield.providerAsOf ?? null
          fetchedAt = shield.fetchedAt ?? null
          stale = Boolean(shield.isStale)
        } else {
          fromCurrency = input.fromCurrency!
          toCurrency = input.toCurrency!
          fromAmountMinor = BigInt(input.amountMinor!)
          const unitsPerUsd = spotFxContext!.unitsPerUsd
          appliedRateScaled = getPairCrossRateScaled(unitsPerUsd, fromCurrency, toCurrency)
          grossToMinor = convertMinor(
            fromAmountMinor,
            unitsPerUsd[fromCurrency],
            unitsPerUsd[toCurrency],
          )
        }

        if (grossToMinor <= 0n) {
          throw new ApiError({
            status: 400,
            type: 'invalid_request_error',
            code: 'amount_too_small',
            message: 'Converted amount rounds to zero minor units.',
            param: 'amountMinor',
          })
        }

        const feeBreakdown =
          feeMinorOverride !== undefined && netMinorOverride !== undefined
            ? {
                grossMinor: grossToMinor,
                feeMinor: feeMinorOverride,
                netMinor: netMinorOverride,
                bps: feeBps,
              }
            : computeFeeMinor(grossToMinor, feeBps)

        const fromCorridor: CorridorCurrency | undefined =
          fromCurrency === 'INR' ? undefined : fromCurrency
        const toCorridor: CorridorCurrency | undefined =
          toCurrency === 'INR' ? undefined : toCurrency
        const primaryCorridor: CorridorCurrency | undefined = fromCorridor ?? toCorridor

        const fromPoolCode = fromCorridor
          ? poolAccountCode(fromCorridor, fromCorridor)
          : primaryCorridor
            ? poolAccountCode(primaryCorridor, 'INR')
            : clearingAccountCode('external', fromCurrency)
        const toPoolCode = toCorridor
          ? poolAccountCode(toCorridor, toCorridor)
          : primaryCorridor
            ? poolAccountCode(primaryCorridor, 'INR')
            : clearingAccountCode('external', toCurrency)

        const receiptRef = `rcp_cnv_${crypto.randomUUID()}`
        const appliedRateDisplay = formatRateSignificant(appliedRateScaled, 8)
        const settledAtUtc = new Date().toISOString()

        const posted = await postJournal(
          payload,
          {
            userId: user.id,
            corridor: primaryCorridor,
            type: 'convert',
            idempotencyKey,
            memo: `Simulated conversion ${fromCurrency} -> ${toCurrency}.`,
            metadata: {
              fromCurrency,
              toCurrency,
              appliedRateScaled: appliedRateScaled.toString(),
              feeBps: Number(feeBps),
              quoteRef: input.quoteRef ?? null,
              receiptRef,
              source: rateSource,
              providerAsOf,
              fetchedAt,
              stale,
              simulated: true,
            },
            lines: [
              {
                accountCode: customerAccountCode(user.id, fromCurrency),
                accountType: 'customer',
                userId: user.id,
                currency: fromCurrency,
                amountMinor: -fromAmountMinor,
              },
              {
                accountCode: fromPoolCode,
                accountType: fromPoolCode.startsWith('pool:') ? 'pool' : 'clearing',
                currency: fromCurrency,
                amountMinor: fromAmountMinor,
              },
              {
                accountCode: toPoolCode,
                accountType: toPoolCode.startsWith('pool:') ? 'pool' : 'clearing',
                currency: toCurrency,
                amountMinor: -grossToMinor,
              },
              {
                accountCode: customerAccountCode(user.id, toCurrency),
                accountType: 'customer',
                userId: user.id,
                currency: toCurrency,
                amountMinor: feeBreakdown.netMinor,
              },
              {
                accountCode: `fee:mesh:${toCurrency}`,
                accountType: 'revenue',
                currency: toCurrency,
                amountMinor: feeBreakdown.feeMinor,
              },
            ],
            audit: {
              actorId: user.id,
              actorRole: user.role,
              action: auditAction,
              summary: `Converted ${fromCurrency} ${fromAmountMinor.toString()} to ${toCurrency} net ${feeBreakdown.netMinor.toString()} (fee ${feeBreakdown.feeMinor.toString()}).`,
              payload: {
                fromCurrency,
                toCurrency,
                amountMinor: toSafeNumber(fromAmountMinor),
                feeBps: Number(feeBps),
                quoteRef: input.quoteRef ?? null,
                source: rateSource,
                stale,
              },
            },
          },
          req,
        )

        if (shieldId !== undefined) {
          await payload.update({
            collection: 'fx-shields',
            id: shieldId,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
            data: { status: 'confirmed', confirmedRef: posted.referenceId },
          })
        }

        await payload.create({
          collection: 'receipts',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            receiptRef,
            userId: user.id,
            relatedRef: posted.referenceId,
            kind: 'convert',
            corridor: primaryCorridor,
            label: input.quoteRef ? 'Simulated FX-Shield Conversion Receipt' : 'Simulated Conversion Receipt',
            payload: {
              fromCurrency,
              toCurrency,
              inputAmountMinor: toSafeNumber(fromAmountMinor),
              grossOutputMinor: toSafeNumber(grossToMinor),
              feeBps: Number(feeBps),
              feeMinor: toSafeNumber(feeBreakdown.feeMinor),
              netOutputMinor: toSafeNumber(feeBreakdown.netMinor),
              appliedRate: appliedRateDisplay,
              appliedRateScaled: appliedRateScaled.toString(),
              legacyRateFormatted: formatScaled(appliedRateScaled, 12, 8),
              quoteRef: input.quoteRef ?? null,
              source: rateSource,
              providerAsOf,
              fetchedAt,
              stale,
              attributionLabel: FX_ATTRIBUTION_LABEL,
              attributionUrl: FX_ATTRIBUTION_URL,
              disclaimer: FX_DISCLAIMER,
              lockNote: input.quoteRef ? FX_LOCK_NOTE : null,
              journalId: posted.journalId,
              referenceId: posted.referenceId,
              timestamp: settledAtUtc,
              simulated: true,
            },
            isSimulated: true,
          },
        })

        const balances = await deriveAllUserBalances(payload, user.id, req)
        return {
          status: 200,
          body: {
            referenceId: posted.referenceId,
            journalId: posted.journalId,
            receiptRef,
            fromCurrency,
            toCurrency,
            inputAmountMinor: toSafeNumber(fromAmountMinor),
            grossOutputMinor: toSafeNumber(grossToMinor),
            feeBps: Number(feeBps),
            feeCurrency: toCurrency,
            settlementFeeCurrency: toCurrency,
            settlementFeeMinor: toSafeNumber(feeBreakdown.feeMinor),
            feeMinor: toSafeNumber(feeBreakdown.feeMinor),
            netOutputMinor: toSafeNumber(feeBreakdown.netMinor),
            appliedRate: appliedRateDisplay,
            appliedRateScaled: appliedRateScaled.toString(),
            quoteRef: input.quoteRef ?? null,
            source: rateSource,
            providerAsOf,
            fetchedAt,
            stale,
            attributionLabel: FX_ATTRIBUTION_LABEL,
            attributionUrl: FX_ATTRIBUTION_URL,
            disclaimer: FX_DISCLAIMER,
            ...(input.quoteRef ? { lockNote: FX_LOCK_NOTE } : {}),
            balances: formatUserBalancesResponse(balances),
            simulated: true,
          },
        }
      },
    })
  } catch (err) {
    if (expiredShieldIdToPersist !== undefined) {
      const shieldId = expiredShieldIdToPersist
      await withWriteLock(async () => {
        await payload.update({
          collection: 'fx-shields',
          id: shieldId,
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          data: { status: 'expired' },
        })
      }).catch(() => undefined)
    }
    if (deniedAuditToWrite) {
      const denied = deniedAuditToWrite
      await withWriteLock(async () => {
        await writeAudit(payload, {
          actorId: user.id,
          actorRole: user.role,
          action: auditAction,
          outcome: 'denied',
          referenceId: denied.referenceId,
          summary: denied.summary,
          payload: denied.payload,
        })
      }).catch(() => undefined)
    }
    throw err
  }
}
