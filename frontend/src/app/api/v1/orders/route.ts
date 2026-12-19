import crypto from 'node:crypto'
import type { Where } from 'payload'
import { requireUser } from '@/lib/auth'
import { getCorridorByCurrency, getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { executeWithIdempotency } from '@/lib/idempotency'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import {
  customerAccountCode,
  escrowAccountCode,
  postJournal,
} from '@/lib/ledger-service'
import {
  convertByRateScaled,
  formatScaled,
  toSafeNumber,
  type CurrencyCode,
} from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import {
  createOrderSchema,
  getIdempotencyKey,
  paginationQuerySchema,
  parseJsonBody,
  parseWithSchema,
} from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload)
    const url = new URL(request.url)
    const query = parseWithSchema(
      {
        corridor: url.searchParams.get('corridor') ?? undefined,
        page: url.searchParams.get('page') ?? undefined,
        limit: url.searchParams.get('limit') ?? undefined,
      },
      paginationQuerySchema,
    )

    const where: Where = query.corridor
      ? {
          and: [
            { userId: { equals: user.id } },
            { corridor: { equals: query.corridor } },
          ],
        }
      : { userId: { equals: user.id } }

    const res = await payload.find({
      collection: 'orders',
      where,
      sort: 'fifoSeq',
      page: query.page ?? 1,
      limit: query.limit ?? 50,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })

    return jsonOk(
      {
        orders: res.docs.map((o) => ({
          orderRef: o.orderRef,
          corridor: o.corridor,
          side: o.side,
          originalAmountMinor: o.originalAmountMinor,
          originalInrMinor: o.originalInrMinor,
          remainingInrMinor: o.remainingInrMinor,
          remainingForeignMinor: o.remainingForeignMinor,
          rateScaled: o.rateScaled,
          rate: formatScaled(BigInt(o.rateScaled), 12, 8),
          feeBps: o.feeBps,
          cumulativeFeeInrMinor: o.cumulativeFeeInrMinor,
          status: o.status,
          fifoSeq: o.fifoSeq,
          journalId: o.journalId,
          createdAt: o.createdAt,
          simulated: true,
        })),
        pagination: {
          page: res.page ?? 1,
          limit: res.limit,
          totalDocs: res.totalDocs,
          totalPages: res.totalPages,
          hasNextPage: res.hasNextPage,
        },
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'order.create')
    checkRateLimit(request, 'money', user.id)

    const idempotencyKey = getIdempotencyKey(request)
    const input = await parseJsonBody(request, createOrderSchema)
    const corridor = await getCorridorByCurrency(payload, input.corridor)
    const rateScaled = BigInt(corridor.indicativeInrRateScaled)

    const result = await executeWithIdempotency({
      payload,
      userId: user.id,
      key: idempotencyKey,
      endpoint: 'POST /api/v1/orders',
      payloadBody: input,
      handler: async (req) => {
        const amountMinor = BigInt(input.amountMinor)
        const originalInrMinor =
          input.side === 'INR' ? amountMinor : convertByRateScaled(amountMinor, rateScaled)
        if (originalInrMinor <= 0n) {
          throw new ApiError({
            status: 400,
            type: 'invalid_request_error',
            code: 'amount_too_small',
            message: 'Order INR equivalent rounds to zero paise.',
            param: 'amountMinor',
          })
        }

        const debitCurrency: CurrencyCode = input.side === 'INR' ? 'INR' : input.corridor
        const orderRef = `ord_${crypto.randomUUID()}`

        const latestRes = await payload.find({
          collection: 'orders',
          where: { corridor: { equals: input.corridor } },
          sort: '-fifoSeq',
          limit: 1,
          depth: 0,
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
        })
        const fifoSeq = (latestRes.docs[0]?.fifoSeq ?? 0) + 1

        // Escrow funds from customer account inside the same atomic transaction.
        const posted = await postJournal(
          payload,
          {
            userId: user.id,
            corridor: input.corridor,
            type: 'order',
            idempotencyKey,
            memo: `Escrowed ${input.side} order ${orderRef} in ${input.corridor} corridor.`,
            metadata: { orderRef, side: input.side, fifoSeq, simulated: true },
            lines: [
              {
                accountCode: customerAccountCode(user.id, debitCurrency),
                accountType: 'customer',
                userId: user.id,
                currency: debitCurrency,
                amountMinor: -amountMinor,
              },
              {
                accountCode: escrowAccountCode(input.corridor, debitCurrency),
                accountType: 'escrow',
                currency: debitCurrency,
                amountMinor,
              },
            ],
            audit: {
              actorId: user.id,
              actorRole: user.role,
              action: 'order.create',
              summary: `Created ${input.side} order ${orderRef} (${debitCurrency} ${input.amountMinor}).`,
              payload: {
                orderRef,
                corridor: input.corridor,
                side: input.side,
                amountMinor: input.amountMinor,
              },
            },
          },
          req,
        )

        const doc = await payload.create({
          collection: 'orders',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            orderRef,
            userId: user.id,
            corridor: input.corridor,
            side: input.side,
            originalAmountMinor: toSafeNumber(amountMinor),
            originalInrMinor: toSafeNumber(originalInrMinor),
            remainingInrMinor: toSafeNumber(originalInrMinor),
            remainingForeignMinor: input.side === 'FOREIGN' ? toSafeNumber(amountMinor) : 0,
            rateScaled: rateScaled.toString(),
            feeBps: corridor.feeBps,
            cumulativeFeeInrMinor: 0,
            status: 'open',
            fifoSeq,
            journalId: posted.journalId,
            isSimulated: true,
          },
        })

        return {
          status: 201,
          body: {
            order: {
              orderRef: doc.orderRef,
              corridor: doc.corridor,
              side: doc.side,
              originalAmountMinor: doc.originalAmountMinor,
              originalInrMinor: doc.originalInrMinor,
              remainingInrMinor: doc.remainingInrMinor,
              remainingForeignMinor: doc.remainingForeignMinor,
              rateScaled: doc.rateScaled,
              rate: formatScaled(rateScaled, 12, 8),
              feeBps: doc.feeBps,
              cumulativeFeeInrMinor: doc.cumulativeFeeInrMinor,
              status: doc.status,
              fifoSeq: doc.fifoSeq,
              journalId: doc.journalId,
              referenceId: posted.referenceId,
              createdAt: doc.createdAt,
              simulated: true,
            },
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
