import crypto from 'node:crypto'
import type { Payload } from 'payload'
import { writeAudit } from './audit'
import {
  CORRIDOR_SEEDS,
  DEMO_USERS,
  SEEDED_INDICATIVE_SOURCE,
  getSeededIndicativeRates,
} from './corridor-data'
import { ApiError } from './errors'
import { NETTING_FEE_BPS } from './fees'
import { INTERNAL_CONTEXT } from './internal-context'
import {
  bufferAccountCode,
  clearingAccountCode,
  customerAccountCode,
  deriveAllUserBalances,
  escrowAccountCode,
  poolAccountCode,
  postJournal,
  runInTransaction,
  withWriteLock,
  type JournalLineInput,
  type TxReq,
} from './ledger-service'
import {
  SUPPORTED_CURRENCIES,
  convertByRateScaled,
  parseDecimalToScaled,
  toSafeNumber,
  type CorridorCurrency,
  type CurrencyCode,
} from './money'

let seedPromise: Promise<SeedSummary> | null = null

export interface SeedSummary {
  corridorsCreated: number
  usersCreated: number
  seedJournalsCreated: number
  sampleOrdersCreated: number
}

async function getNextFifoSeq(payload: Payload, corridor: CorridorCurrency, req?: TxReq): Promise<number> {
  const latest = await payload.find({
    collection: 'orders',
    where: { corridor: { equals: corridor } },
    sort: '-fifoSeq',
    limit: 1,
    depth: 0,
    overrideAccess: false,
    context: { ...INTERNAL_CONTEXT },
    ...(req ? { req } : {}),
  })
  return (latest.docs[0]?.fifoSeq ?? 0) + 1
}

async function journalExistsByReference(
  payload: Payload,
  referenceId: string,
  req: TxReq,
): Promise<boolean> {
  const res = await payload.find({
    collection: 'ledger-journals',
    where: { referenceId: { equals: referenceId } },
    limit: 1,
    depth: 0,
    overrideAccess: false,
    context: { ...INTERNAL_CONTEXT },
    req,
  })
  return res.docs.length > 0
}

export async function seedDatabase(payload: Payload): Promise<SeedSummary> {
  return runInTransaction(payload, async (req) => {
    const summary: SeedSummary = {
      corridorsCreated: 0,
      usersCreated: 0,
      seedJournalsCreated: 0,
      sampleOrdersCreated: 0,
    }

    // 1. Seed all 4 corridors idempotently.
    for (const seed of CORRIDOR_SEEDS) {
      const existing = await payload.find({
        collection: 'corridors',
        where: { currency: { equals: seed.currency } },
        limit: 1,
        depth: 0,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
      })
      const rates = getSeededIndicativeRates(seed)
      if (existing.docs.length === 0) {
        await payload.create({
          collection: 'corridors',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            currency: seed.currency,
            name: seed.name,
            rail: seed.rail,
            flag: seed.flag,
            phase: seed.phase,
            credit: seed.credit,
            partnerLabel: seed.partnerLabel,
            pegType: seed.pegType,
            usdPegRate: seed.usdPegRate ?? undefined,
            indicativeInrRateScaled: rates.indicativeInrRateScaled,
            indicativeUnitsPerUsdScaled: rates.indicativeUnitsPerUsdScaled,
            feeBps: seed.feeBps,
            bufferPercent: seed.bufferPercent,
            foreignPoolMinor: seed.foreignPoolMinor,
            indiaPoolMinor: seed.indiaPoolMinor,
            treasuryMinor: seed.treasuryMinor,
            exampleForeign: seed.exampleForeign,
            label: seed.label,
            isSimulated: true,
          },
        })
        summary.corridorsCreated += 1
      }

      // 2. Seed balanced zero-sum pool & treasury buffer journals once per corridor.
      const poolRef = `seed:pool:${seed.currency}`
      if (!(await journalExistsByReference(payload, poolRef, req))) {
        const lines: JournalLineInput[] = [
          {
            accountCode: poolAccountCode(seed.currency, seed.currency),
            accountType: 'pool',
            currency: seed.currency,
            amountMinor: BigInt(seed.foreignPoolMinor),
          },
          {
            accountCode: clearingAccountCode('seed', seed.currency),
            accountType: 'clearing',
            currency: seed.currency,
            amountMinor: -BigInt(seed.foreignPoolMinor),
          },
          {
            accountCode: poolAccountCode(seed.currency, 'INR'),
            accountType: 'pool',
            currency: 'INR',
            amountMinor: BigInt(seed.indiaPoolMinor),
          },
          {
            accountCode: bufferAccountCode(seed.currency),
            accountType: 'buffer',
            currency: 'INR',
            amountMinor: BigInt(seed.treasuryMinor),
          },
          {
            accountCode: clearingAccountCode('seed', 'INR'),
            accountType: 'clearing',
            currency: 'INR',
            amountMinor: -(BigInt(seed.indiaPoolMinor) + BigInt(seed.treasuryMinor)),
          },
        ]
        await postJournal(
          payload,
          {
            referenceId: poolRef,
            corridor: seed.currency,
            type: 'seed',
            memo: `Simulated opening pool & treasury buffer for ${seed.currency} corridor.`,
            metadata: { source: SEEDED_INDICATIVE_SOURCE, simulated: true },
            lines,
            audit: {
              actorId: 'system',
              actorRole: 'system',
              action: 'seed.corridor_pool',
              summary: `Seeded ${seed.currency} simulated pool and buffer balances.`,
              payload: { corridor: seed.currency, simulated: true },
            },
          },
          req,
        )
        summary.seedJournalsCreated += 1
      }
    }

    // 3. Seed demo NRI & SMB users idempotently.
    const userIdsByEmail = new Map<string, string>()
    for (const demo of DEMO_USERS) {
      const existing = await payload.find({
        collection: 'users',
        where: { email: { equals: demo.email } },
        limit: 1,
        depth: 0,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
      })

      let userId: string
      if (existing.docs.length === 0) {
        const created = await payload.create({
          collection: 'users',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            email: demo.email,
            password: demo.password,
            role: demo.role,
            displayName: demo.displayName,
            homeCorridor: demo.homeCorridor,
            isDemo: true,
            isSimulated: true,
            kycStatus: 'simulated_verified',
          },
        })
        userId = String(created.id)
        summary.usersCreated += 1
        await writeAudit(
          payload,
          {
            actorId: 'system',
            actorRole: 'system',
            action: 'seed.demo_user',
            outcome: 'ok',
            referenceId: `seed:user:${demo.email}`,
            summary: `Created simulated ${demo.role} demo user (${demo.email}).`,
            payload: { role: demo.role, email: demo.email, isDemo: true },
          },
          req,
        )
      } else {
        userId = String(existing.docs[0].id)
      }
      userIdsByEmail.set(demo.email, userId)

      // Seed opening balances once via zero-sum journal.
      const walletRef = `seed:wallet:${demo.email}`
      if (!(await journalExistsByReference(payload, walletRef, req))) {
        const lines: JournalLineInput[] = []
        for (const [cur, amount] of Object.entries(demo.openingBalances)) {
          const currency = cur as CurrencyCode
          const minor = BigInt(amount)
          lines.push(
            {
              accountCode: customerAccountCode(userId, currency),
              accountType: 'customer',
              userId,
              currency,
              amountMinor: minor,
            },
            {
              accountCode: clearingAccountCode('seed', currency),
              accountType: 'clearing',
              currency,
              amountMinor: -minor,
            },
          )
        }
        await postJournal(
          payload,
          {
            referenceId: walletRef,
            userId,
            type: 'seed',
            memo: `Simulated opening demo wallet for ${demo.role} user.`,
            metadata: { simulated: true, email: demo.email },
            lines,
            audit: {
              actorId: 'system',
              actorRole: 'system',
              action: 'seed.demo_wallet',
              summary: `Seeded opening simulated balances for ${demo.role} demo account.`,
              payload: { userId, role: demo.role, currencies: Object.keys(demo.openingBalances) },
            },
          },
          req,
        )
        summary.seedJournalsCreated += 1
      }
    }

    // 4. Seed 2 sample open orders on AED corridor for immediate FIFO demo (idempotent).
    const nriId = userIdsByEmail.get('nri.demo@example.com')
    const smbId = userIdsByEmail.get('smb.demo@example.com')
    const aedCorridor = CORRIDOR_SEEDS[0]
    const aedRates = getSeededIndicativeRates(aedCorridor)
    const aedRateScaled = BigInt(aedRates.indicativeInrRateScaled)

    if (nriId && smbId) {
      const sampleOrder1Ref = 'ord_seed_aed_foreign_01'
      const sample1 = await payload.find({
        collection: 'orders',
        where: { orderRef: { equals: sampleOrder1Ref } },
        limit: 1,
        depth: 0,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
      })
      if (sample1.docs.length === 0) {
        const foreignMinor = 500_000n // AED 5,000.00
        const inrMinor = convertByRateScaled(foreignMinor, aedRateScaled)
        const posted = await postJournal(
          payload,
          {
            referenceId: 'seed:order:aed:1',
            userId: nriId,
            corridor: 'AED',
            type: 'order',
            memo: 'Simulated seeded AED sell order awaiting FIFO match.',
            lines: [
              {
                accountCode: clearingAccountCode('seed', 'AED'),
                accountType: 'clearing',
                currency: 'AED',
                amountMinor: -foreignMinor,
              },
              {
                accountCode: escrowAccountCode('AED', 'AED'),
                accountType: 'escrow',
                currency: 'AED',
                amountMinor: foreignMinor,
              },
            ],
            audit: {
              actorId: 'system',
              actorRole: 'system',
              action: 'seed.demo_order',
              summary: 'Seeded simulated open AED sell order awaiting FIFO match.',
              payload: { orderRef: sampleOrder1Ref, corridor: 'AED', side: 'FOREIGN', simulated: true },
            },
          },
          req,
        )
        const fifoSeq = await getNextFifoSeq(payload, 'AED', req)
        await payload.create({
          collection: 'orders',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            orderRef: sampleOrder1Ref,
            userId: nriId,
            corridor: 'AED',
            side: 'FOREIGN',
            originalAmountMinor: toSafeNumber(foreignMinor),
            originalInrMinor: toSafeNumber(inrMinor),
            remainingInrMinor: toSafeNumber(inrMinor),
            remainingForeignMinor: toSafeNumber(foreignMinor),
            rateScaled: aedRateScaled.toString(),
            feeBps: Number(NETTING_FEE_BPS),
            cumulativeFeeInrMinor: 0,
            status: 'open',
            fifoSeq,
            journalId: posted.journalId,
            isSimulated: true,
          },
        })
        summary.sampleOrdersCreated += 1
      }

      const sampleOrder2Ref = 'ord_seed_aed_inr_01'
      const sample2 = await payload.find({
        collection: 'orders',
        where: { orderRef: { equals: sampleOrder2Ref } },
        limit: 1,
        depth: 0,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
      })
      if (sample2.docs.length === 0) {
        const inrMinor = 10_000_000n // ₹1,00,000.00
        const posted = await postJournal(
          payload,
          {
            referenceId: 'seed:order:aed:2',
            userId: smbId,
            corridor: 'AED',
            type: 'order',
            memo: 'Simulated seeded INR liquidity order awaiting FIFO match.',
            lines: [
              {
                accountCode: clearingAccountCode('seed', 'INR'),
                accountType: 'clearing',
                currency: 'INR',
                amountMinor: -inrMinor,
              },
              {
                accountCode: escrowAccountCode('AED', 'INR'),
                accountType: 'escrow',
                currency: 'INR',
                amountMinor: inrMinor,
              },
            ],
            audit: {
              actorId: 'system',
              actorRole: 'system',
              action: 'seed.demo_order',
              summary: 'Seeded simulated open AED INR order awaiting FIFO match.',
              payload: { orderRef: sampleOrder2Ref, corridor: 'AED', side: 'INR', simulated: true },
            },
          },
          req,
        )
        const fifoSeq = await getNextFifoSeq(payload, 'AED', req)
        await payload.create({
          collection: 'orders',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            orderRef: sampleOrder2Ref,
            userId: smbId,
            corridor: 'AED',
            side: 'INR',
            originalAmountMinor: toSafeNumber(inrMinor),
            originalInrMinor: toSafeNumber(inrMinor),
            remainingInrMinor: toSafeNumber(inrMinor),
            remainingForeignMinor: 0,
            rateScaled: aedRateScaled.toString(),
            feeBps: Number(NETTING_FEE_BPS),
            cumulativeFeeInrMinor: 0,
            status: 'open',
            fifoSeq,
            journalId: posted.journalId,
            isSimulated: true,
          },
        })
        summary.sampleOrdersCreated += 1
      }
    }

    return summary
  })
}

/** Safe single-flight first-boot seed hook invoked lazily by API routes. */
export function ensureSeeded(payload: Payload): Promise<SeedSummary> {
  if (!seedPromise) {
    seedPromise = seedDatabase(payload).catch((err) => {
      seedPromise = null
      throw err
    })
  }
  return seedPromise
}

/**
 * Reset a demo user's wallet & open orders via compensating zero-sum journals, and restore
 * open demo FIFO orders for the selected corridor (default AED).
 * Strictly NEVER deletes immutable LedgerJournals, LedgerEntries, or AuditLogs rows!
 */
export async function resetUserDemoData(
  payload: Payload,
  user: { id: string; email: string; role: 'NRI' | 'SMB'; isDemo: boolean },
  corridorFilter?: CorridorCurrency,
): Promise<{
  resetRef: string
  corridor: CorridorCurrency
  balances: Record<CurrencyCode, number>
  cancelledOrders: number
  restoredOrders: number
}> {
  if (!user.isDemo) {
    throw new ApiError({
      status: 403,
      type: 'permission_error',
      code: 'forbidden',
      message: 'Demo reset is restricted to demo sandbox accounts.',
    })
  }

  const demoTemplate = DEMO_USERS.find((d) => d.email.toLowerCase() === user.email.toLowerCase())
  const targetBalances: Record<CurrencyCode, bigint> = {
    INR: BigInt(demoTemplate?.openingBalances.INR ?? 50_000_000),
    AED: BigInt(
      'AED' in (demoTemplate?.openingBalances ?? {})
        ? (demoTemplate?.openingBalances as Record<string, number>).AED
        : 0,
    ),
    SGD: BigInt(
      'SGD' in (demoTemplate?.openingBalances ?? {})
        ? (demoTemplate?.openingBalances as Record<string, number>).SGD
        : 0,
    ),
    SAR: BigInt(
      'SAR' in (demoTemplate?.openingBalances ?? {})
        ? (demoTemplate?.openingBalances as Record<string, number>).SAR
        : 0,
    ),
    IDR: BigInt(
      'IDR' in (demoTemplate?.openingBalances ?? {})
        ? (demoTemplate?.openingBalances as Record<string, number>).IDR
        : 0,
    ),
  }
  const targetCorridor: CorridorCurrency = corridorFilter ?? 'AED'

  return runInTransaction(payload, async (req) => {
    const resetRef = `rst_${crypto.randomUUID()}`

    // Cancel caller's open/partial orders (scoped to corridor if provided) via compensating escrow-release journal.
    const openOrdersRes = await payload.find({
      collection: 'orders',
      where: corridorFilter
        ? {
            and: [
              { userId: { equals: user.id } },
              { corridor: { equals: corridorFilter } },
              { status: { in: ['open', 'partial'] } },
            ],
          }
        : {
            and: [
              { userId: { equals: user.id } },
              { status: { in: ['open', 'partial'] } },
            ],
          },
      limit: 500,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
      req,
    })

    let cancelledOrders = 0
    for (const order of openOrdersRes.docs) {
      const cur: CurrencyCode = order.side === 'INR' ? 'INR' : (order.corridor as CorridorCurrency)
      const rem = BigInt(
        order.side === 'INR' ? order.remainingInrMinor : order.remainingForeignMinor,
      )
      if (rem > 0n) {
        await postJournal(
          payload,
          {
            referenceId: `${resetRef}:cancel:${order.orderRef}`,
            userId: user.id,
            corridor: order.corridor as CorridorCurrency,
            type: 'cancel',
            memo: `Demo reset cancelled order ${order.orderRef}.`,
            lines: [
              {
                accountCode: escrowAccountCode(order.corridor as CorridorCurrency, cur),
                accountType: 'escrow',
                currency: cur,
                amountMinor: -rem,
              },
              {
                accountCode: customerAccountCode(user.id, cur),
                accountType: 'customer',
                userId: user.id,
                currency: cur,
                amountMinor: rem,
              },
            ],
            audit: {
              actorId: user.id,
              actorRole: user.role,
              action: 'demo.reset.cancel_order',
              summary: `Demo reset cancelled order ${order.orderRef}.`,
              payload: { orderRef: order.orderRef, resetRef, refundMinor: rem.toString() },
            },
          },
          req,
        )
      }
      await payload.update({
        collection: 'orders',
        id: order.id,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
        data: { status: 'cancelled', remainingInrMinor: 0, remainingForeignMinor: 0 },
      })
      cancelledOrders += 1
    }

    // Rebalance caller wallet to target demo baseline using compensating zero-sum journal.
    const current = await deriveAllUserBalances(payload, user.id, req)
    const lines: JournalLineInput[] = []
    for (const cur of SUPPORTED_CURRENCIES) {
      const delta = targetBalances[cur] - current[cur]
      if (delta === 0n) continue
      lines.push(
        {
          accountCode: customerAccountCode(user.id, cur),
          accountType: 'customer',
          userId: user.id,
          currency: cur,
          amountMinor: delta,
        },
        {
          accountCode: clearingAccountCode('reset', cur),
          accountType: 'clearing',
          currency: cur,
          amountMinor: -delta,
        },
      )
    }

    if (lines.length > 0) {
      await postJournal(
        payload,
        {
          referenceId: resetRef,
          userId: user.id,
          corridor: corridorFilter,
          type: 'reset',
          memo: 'Compensating zero-sum reset journal restoring demo wallet baseline.',
          metadata: { isDemo: user.isDemo, cancelledOrders, simulated: true },
          lines,
          audit: {
            actorId: user.id,
            actorRole: user.role,
            action: 'demo.reset',
            summary: `Reset simulated wallet via compensating journal (${cancelledOrders} orders cancelled).`,
            payload: { cancelledOrders, corridor: targetCorridor },
          },
        },
        req,
      )
    } else {
      await writeAudit(
        payload,
        {
          actorId: user.id,
          actorRole: user.role,
          action: 'demo.reset',
          outcome: 'ok',
          referenceId: resetRef,
          summary: `Demo reset verified baseline already matched (${cancelledOrders} orders cancelled).`,
          payload: { cancelledOrders, corridor: targetCorridor },
        },
        req,
      )
    }

    // Restore fresh open demo orders in targetCorridor so FIFO demo queue is ready (L-02).
    const existingOpen = await payload.find({
      collection: 'orders',
      where: {
        and: [
          { corridor: { equals: targetCorridor } },
          { status: { in: ['open', 'partial'] } },
        ],
      },
      limit: 50,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
      req,
    })
    const hasOpenForeign = existingOpen.docs.some((o) => o.side === 'FOREIGN')
    const hasOpenInr = existingOpen.docs.some((o) => o.side === 'INR')

    const corridorSeed = CORRIDOR_SEEDS.find((c) => c.currency === targetCorridor) ?? CORRIDOR_SEEDS[0]
    const corridorRates = getSeededIndicativeRates(corridorSeed)
    const rateScaled = BigInt(corridorRates.indicativeInrRateScaled)

    const demoUsersRes = await payload.find({
      collection: 'users',
      where: { isDemo: { equals: true } },
      limit: 10,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
      req,
    })
    const nriDemoId =
      demoUsersRes.docs.find((u) => u.role === 'NRI')?.id ?? user.id
    const smbDemoId =
      demoUsersRes.docs.find((u) => u.role === 'SMB')?.id ?? user.id

    let restoredOrders = 0
    if (!hasOpenForeign) {
      const foreignMinor = parseDecimalToScaled(
        corridorSeed.exampleForeign.replaceAll(',', ''),
        2,
      ) / 4n
      const inrMinor = convertByRateScaled(foreignMinor, rateScaled)
      const orderRef = `ord_rst_${targetCorridor.toLowerCase()}_f_${crypto.randomUUID().slice(0, 8)}`
      const posted = await postJournal(
        payload,
        {
          referenceId: `${resetRef}:restore:foreign`,
          userId: String(nriDemoId),
          corridor: targetCorridor,
          type: 'order',
          memo: `Demo reset restored open ${targetCorridor} sell order.`,
          lines: [
            {
              accountCode: clearingAccountCode('seed', targetCorridor),
              accountType: 'clearing',
              currency: targetCorridor,
              amountMinor: -foreignMinor,
            },
            {
              accountCode: escrowAccountCode(targetCorridor, targetCorridor),
              accountType: 'escrow',
              currency: targetCorridor,
              amountMinor: foreignMinor,
            },
          ],
          audit: {
            actorId: user.id,
            actorRole: user.role,
            action: 'demo.reset.restore_order',
            summary: `Restored open ${targetCorridor} foreign demo order ${orderRef}.`,
            payload: { orderRef, corridor: targetCorridor, side: 'FOREIGN' },
          },
        },
        req,
      )
      const fifoSeq = await getNextFifoSeq(payload, targetCorridor, req)
      await payload.create({
        collection: 'orders',
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
        data: {
          orderRef,
          userId: String(nriDemoId),
          corridor: targetCorridor,
          side: 'FOREIGN',
          originalAmountMinor: toSafeNumber(foreignMinor),
          originalInrMinor: toSafeNumber(inrMinor),
          remainingInrMinor: toSafeNumber(inrMinor),
          remainingForeignMinor: toSafeNumber(foreignMinor),
          rateScaled: rateScaled.toString(),
          feeBps: Number(NETTING_FEE_BPS),
          cumulativeFeeInrMinor: 0,
          status: 'open',
          fifoSeq,
          journalId: posted.journalId,
          isSimulated: true,
        },
      })
      restoredOrders += 1
    }

    if (!hasOpenInr) {
      const inrMinor = 10_000_000n // ₹1,00,000.00
      const orderRef = `ord_rst_${targetCorridor.toLowerCase()}_i_${crypto.randomUUID().slice(0, 8)}`
      const posted = await postJournal(
        payload,
        {
          referenceId: `${resetRef}:restore:inr`,
          userId: String(smbDemoId),
          corridor: targetCorridor,
          type: 'order',
          memo: `Demo reset restored open ${targetCorridor} INR liquidity order.`,
          lines: [
            {
              accountCode: clearingAccountCode('seed', 'INR'),
              accountType: 'clearing',
              currency: 'INR',
              amountMinor: -inrMinor,
            },
            {
              accountCode: escrowAccountCode(targetCorridor, 'INR'),
              accountType: 'escrow',
              currency: 'INR',
              amountMinor: inrMinor,
            },
          ],
          audit: {
            actorId: user.id,
            actorRole: user.role,
            action: 'demo.reset.restore_order',
            summary: `Restored open ${targetCorridor} INR demo order ${orderRef}.`,
            payload: { orderRef, corridor: targetCorridor, side: 'INR' },
          },
        },
        req,
      )
      const fifoSeq = await getNextFifoSeq(payload, targetCorridor, req)
      await payload.create({
        collection: 'orders',
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
        data: {
          orderRef,
          userId: String(smbDemoId),
          corridor: targetCorridor,
          side: 'INR',
          originalAmountMinor: toSafeNumber(inrMinor),
          originalInrMinor: toSafeNumber(inrMinor),
          remainingInrMinor: toSafeNumber(inrMinor),
          remainingForeignMinor: 0,
          rateScaled: rateScaled.toString(),
          feeBps: Number(NETTING_FEE_BPS),
          cumulativeFeeInrMinor: 0,
          status: 'open',
          fifoSeq,
          journalId: posted.journalId,
          isSimulated: true,
        },
      })
      restoredOrders += 1
    }

    const updated = await deriveAllUserBalances(payload, user.id, req)
    return {
      resetRef,
      corridor: targetCorridor,
      balances: {
        INR: toSafeNumber(updated.INR),
        AED: toSafeNumber(updated.AED),
        SGD: toSafeNumber(updated.SGD),
        SAR: toSafeNumber(updated.SAR),
        IDR: toSafeNumber(updated.IDR),
      },
      cancelledOrders,
      restoredOrders,
    }
  })
}

export { withWriteLock }
