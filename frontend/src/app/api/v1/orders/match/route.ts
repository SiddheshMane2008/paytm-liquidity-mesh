import crypto from 'node:crypto'
import type { Order } from '@/payload-types'
import { requireUser } from '@/lib/auth'
import { getCorridorByCurrency, getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { computeDeltaFeeMinor, computeDeltaProportionalMinor } from '@/lib/fees'
import { executeWithIdempotency } from '@/lib/idempotency'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import {
  bufferAccountCode,
  deriveAccountBalance,
  derivePoolBalances,
  escrowAccountCode,
  meshFeeAccountCode,
  poolAccountCode,
  postJournal,
  type JournalLineInput,
  type TxReq,
} from '@/lib/ledger-service'
import { formatScaled, roundHalfUpDiv, toSafeNumber, type CorridorCurrency } from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { getIdempotencyKey, matchOrdersSchema, parseJsonBody } from '@/lib/validation'

async function fetchAllOpenOrders(
  payload: Awaited<ReturnType<typeof getPayloadReady>>,
  corridor: CorridorCurrency,
  req: TxReq,
): Promise<Order[]> {
  const docs: Order[] = []
  let page = 1
  while (true) {
    const res = await payload.find({
      collection: 'orders',
      where: {
        and: [
          { corridor: { equals: corridor } },
          { status: { in: ['open', 'partial'] } },
        ],
      },
      sort: 'fifoSeq',
      limit: 500,
      page,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
      req,
    })
    docs.push(...res.docs)
    if (!res.hasNextPage) break
    page += 1
  }
  return docs
}

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'order.match')
    checkRateLimit(request, 'money', user.id)

    const idempotencyKey = getIdempotencyKey(request)
    const input = await parseJsonBody(request, matchOrdersSchema)
    const corridor = await getCorridorByCurrency(payload, input.corridor)

    const result = await executeWithIdempotency({
      payload,
      userId: user.id,
      key: idempotencyKey,
      endpoint: 'POST /api/v1/orders/match',
      payloadBody: input,
      handler: async (req) => {
        const allOpenOrders = await fetchAllOpenOrders(payload, input.corridor, req)

        // Clone mutable working states strictly inside the transaction loop.
        const foreignQueue = allOpenOrders
          .filter((o) => o.side === 'FOREIGN' && o.remainingInrMinor > 0)
          .map((o) => ({
            doc: o,
            originalInr: BigInt(o.originalInrMinor),
            originalForeign: BigInt(o.originalAmountMinor),
            remainingInr: BigInt(o.remainingInrMinor),
            remainingForeign: BigInt(o.remainingForeignMinor),
            cumulativeFeeInr: BigInt(o.cumulativeFeeInrMinor),
            feeBps: BigInt(o.feeBps),
          }))

        const inrQueue = allOpenOrders
          .filter((o) => o.side === 'INR' && o.remainingInrMinor > 0)
          .map((o) => ({
            doc: o,
            remainingInr: BigInt(o.remainingInrMinor),
          }))

        let availableBuffer = await deriveAccountBalance(
          payload,
          bufferAccountCode(input.corridor),
          'INR',
          req,
        )

        const executedMatches: Array<{
          matchRef: string
          corridor: string
          matchedInrMinor: number
          foreignMinor: number
          feeInrMinor: number
          rate: string
          bufferUsedMinor: number
          timeMs: number
          journalId: string
          referenceId: string
          foreignOrderRef?: string
          inrOrderRef?: string
        }> = []

        let fi = 0
        let ii = 0
        while (fi < foreignQueue.length && ii < inrQueue.length) {
          const f = foreignQueue[fi]
          const b = inrQueue[ii]
          const matchInr = f.remainingInr < b.remainingInr ? f.remainingInr : b.remainingInr
          if (matchInr <= 0n) {
            if (f.remainingInr <= 0n) fi += 1
            if (b.remainingInr <= 0n) ii += 1
            continue
          }

          const bufferReserve = roundHalfUpDiv(
            matchInr * BigInt(corridor.bufferPercent),
            100n,
          )
          if (bufferReserve > availableBuffer) {
            throw new ApiError({
              status: 409,
              type: 'conflict_error',
              code: 'treasury_buffer_exhausted',
              message: `Insufficient treasury buffer on ${input.corridor} corridor to back this match.`,
            })
          }

          const prevFilledInr = f.originalInr - f.remainingInr
          const newFilledInr = prevFilledInr + matchInr

          // Cumulative delta rounding guarantees 0 drift across arbitrary partial fills!
          const foreignSlice = computeDeltaProportionalMinor(
            prevFilledInr,
            newFilledInr,
            f.originalInr,
            f.originalForeign,
          )
          const feeInr = computeDeltaFeeMinor(prevFilledInr, newFilledInr, f.feeBps)
          const netPoolInr = matchInr - feeInr

          const matchRef = `mch_${crypto.randomUUID()}`
          const lines: JournalLineInput[] = [
            // INR leg: escrow -> pool + mesh revenue (sum === 0)
            {
              accountCode: escrowAccountCode(input.corridor, 'INR'),
              accountType: 'escrow',
              currency: 'INR',
              amountMinor: -matchInr,
            },
            {
              accountCode: poolAccountCode(input.corridor, 'INR'),
              accountType: 'pool',
              currency: 'INR',
              amountMinor: netPoolInr,
            },
            {
              accountCode: meshFeeAccountCode(),
              accountType: 'revenue',
              currency: 'INR',
              amountMinor: feeInr,
            },
          ]

          // Real treasury buffer draw inside the ledger so sequential matches deplete buffer in DB (L-04).
          if (bufferReserve > 0n) {
            lines.push(
              {
                accountCode: bufferAccountCode(input.corridor),
                accountType: 'buffer',
                currency: 'INR',
                amountMinor: -bufferReserve,
              },
              {
                accountCode: poolAccountCode(input.corridor, 'INR'),
                accountType: 'pool',
                currency: 'INR',
                amountMinor: bufferReserve,
              },
            )
          }

          if (foreignSlice > 0n) {
            // Foreign leg: escrow -> foreign corridor pool (sum === 0)
            lines.push(
              {
                accountCode: escrowAccountCode(input.corridor, input.corridor),
                accountType: 'escrow',
                currency: input.corridor,
                amountMinor: -foreignSlice,
              },
              {
                accountCode: poolAccountCode(input.corridor, input.corridor),
                accountType: 'pool',
                currency: input.corridor,
                amountMinor: foreignSlice,
              },
            )
          }

          // System clearing journal (`userId: undefined`) so unrelated callers never inherit counterparty data (L-03).
          const posted = await postJournal(
            payload,
            {
              corridor: input.corridor,
              type: 'match',
              idempotencyKey,
              memo: `FIFO netting match ${matchRef} (${input.corridor}).`,
              metadata: {
                matchRef,
                corridor: input.corridor,
                bufferUsedMinor: bufferReserve.toString(),
                simulated: true,
              },
              lines,
              audit: {
                actorId: user.id,
                actorRole: user.role,
                action: 'order.match',
                summary: `Matched ${input.corridor} INR ${matchInr.toString()} (fee ${feeInr.toString()} paise, buffer ${bufferReserve.toString()}).`,
                payload: {
                  matchRef,
                  corridor: input.corridor,
                  matchedInrMinor: matchInr.toString(),
                  feeInrMinor: feeInr.toString(),
                  bufferUsedMinor: bufferReserve.toString(),
                },
              },
            },
            req,
          )

          f.remainingInr -= matchInr
          f.remainingForeign =
            f.remainingForeign >= foreignSlice ? f.remainingForeign - foreignSlice : 0n
          f.cumulativeFeeInr += feeInr
          b.remainingInr -= matchInr
          availableBuffer -= bufferReserve

          const fStatus = f.remainingInr === 0n ? 'matched' : 'partial'
          const bStatus = b.remainingInr === 0n ? 'matched' : 'partial'

          await payload.update({
            collection: 'orders',
            id: f.doc.id,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
            data: {
              remainingInrMinor: toSafeNumber(f.remainingInr),
              remainingForeignMinor: toSafeNumber(f.remainingForeign),
              cumulativeFeeInrMinor: toSafeNumber(f.cumulativeFeeInr),
              status: fStatus,
            },
          })

          await payload.update({
            collection: 'orders',
            id: b.doc.id,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
            data: {
              remainingInrMinor: toSafeNumber(b.remainingInr),
              status: bStatus,
            },
          })

          await payload.create({
            collection: 'matches',
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
            data: {
              matchRef,
              corridor: input.corridor,
              foreignOrderRef: f.doc.orderRef,
              inrOrderRef: b.doc.orderRef,
              foreignUserId: f.doc.userId,
              inrUserId: b.doc.userId,
              matchedInrMinor: toSafeNumber(matchInr),
              foreignMinor: toSafeNumber(foreignSlice),
              feeInrMinor: toSafeNumber(feeInr),
              rateScaled: f.doc.rateScaled,
              timeMs: 1400, // simulated target benchmark
              bufferUsedMinor: toSafeNumber(bufferReserve),
              journalId: posted.journalId,
              isSimulated: true,
            },
          })

          // Include orderRef strictly if owned by caller; redact counterparty order refs (L-03).
          executedMatches.push({
            matchRef,
            corridor: input.corridor,
            ...(f.doc.userId === user.id ? { foreignOrderRef: f.doc.orderRef } : {}),
            ...(b.doc.userId === user.id ? { inrOrderRef: b.doc.orderRef } : {}),
            matchedInrMinor: toSafeNumber(matchInr),
            foreignMinor: toSafeNumber(foreignSlice),
            feeInrMinor: toSafeNumber(feeInr),
            rate: formatScaled(BigInt(f.doc.rateScaled), 12, 8),
            bufferUsedMinor: toSafeNumber(bufferReserve),
            timeMs: 1400,
            journalId: posted.journalId,
            referenceId: posted.referenceId,
          })

          if (f.remainingInr === 0n) fi += 1
          if (b.remainingInr === 0n) ii += 1
        }

        const pools = await derivePoolBalances(payload, input.corridor, req)
        const unmatchedForeignInr = foreignQueue.reduce((acc, f) => acc + f.remainingInr, 0n)
        const unmatchedInr = inrQueue.reduce((acc, b) => acc + b.remainingInr, 0n)
        const directionalGapMinor =
          unmatchedForeignInr >= unmatchedInr
            ? unmatchedForeignInr - unmatchedInr
            : unmatchedInr - unmatchedForeignInr

        return {
          status: 200,
          body: {
            corridor: input.corridor,
            matchCount: executedMatches.length,
            matches: executedMatches,
            pools: {
              foreignPoolMinor: toSafeNumber(pools.foreignPoolMinor),
              indiaPoolMinor: toSafeNumber(pools.indiaPoolMinor),
              treasuryBufferMinor: toSafeNumber(pools.treasuryBufferMinor),
              escrowForeignMinor: toSafeNumber(pools.escrowForeignMinor),
              escrowIndiaMinor: toSafeNumber(pools.escrowIndiaMinor),
            },
            directionalGapInrMinor: toSafeNumber(directionalGapMinor),
            unmatchedForeignInrMinor: toSafeNumber(unmatchedForeignInr),
            unmatchedInrMinor: toSafeNumber(unmatchedInr),
            simulated: true,
          },
        }
      },
    })

    return jsonOk(result.body, {
      status: result.status,
      requestId: reqId,
      headers: result.replayed ? { 'X-Idempotent-Replayed': 'true' } : undefined,
    })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
