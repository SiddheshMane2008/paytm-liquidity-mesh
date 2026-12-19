import crypto from 'node:crypto'
import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { executeWithIdempotency } from '@/lib/idempotency'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import {
  customerAccountCode,
  escrowAccountCode,
  postJournal,
} from '@/lib/ledger-service'
import type { CorridorCurrency, CurrencyCode } from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { getIdempotencyKey, parseRefParam } from '@/lib/validation'

export async function POST(
  request: Request,
  context: { params: Promise<{ ref: string }> },
) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'order.cancel')
    checkRateLimit(request, 'money', user.id)
    const { ref: rawRef } = await context.params
    const ref = parseRefParam(rawRef, 'ref')
    const idempotencyKey = getIdempotencyKey(request)

    // Capture denied audit details so write persists OUTSIDE the rolled-back tx (L-14).
    let deniedAuditToWrite: { referenceId: string; summary: string; payload: Record<string, unknown> } | undefined

    let result
    try {
      result = await executeWithIdempotency({
        payload,
        userId: user.id,
        key: idempotencyKey,
        endpoint: `POST /api/v1/orders/${ref}/cancel`,
        payloadBody: { orderRef: ref },
        handler: async (req) => {
          const res = await payload.find({
            collection: 'orders',
            where: { orderRef: { equals: ref } },
            limit: 1,
            depth: 0,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
          })
          const order = res.docs[0]
          if (!order) {
            throw new ApiError({
              status: 404,
              type: 'not_found_error',
              code: 'order_not_found',
              message: 'Order not found.',
            })
          }
          if (order.userId !== user.id) {
            deniedAuditToWrite = {
              referenceId: order.orderRef,
              summary: 'Denied cross-user order cancel attempt (403).',
              payload: { orderRef: order.orderRef },
            }
            throw new ApiError({
              status: 403,
              type: 'permission_error',
              code: 'forbidden',
              message: 'You do not have permission to cancel this order.',
            })
          }
        if (order.status === 'matched' || order.status === 'cancelled') {
          throw new ApiError({
            status: 409,
            type: 'conflict_error',
            code: 'order_not_cancellable',
            message: `Order cannot be cancelled because status is ${order.status}.`,
          })
        }

        const corridor = order.corridor as CorridorCurrency
        const refundCurrency: CurrencyCode = order.side === 'INR' ? 'INR' : corridor
        const refundMinor = BigInt(
          order.side === 'INR' ? order.remainingInrMinor : order.remainingForeignMinor,
        )
        const receiptRef = `rcp_cxl_${crypto.randomUUID()}`

        let referenceId = `cancel:${order.orderRef}`
        let journalId = order.journalId

        // Guard refundMinor === 0n so we never attempt to post an empty zero-line journal (L-09).
        if (refundMinor > 0n) {
          const posted = await postJournal(
            payload,
            {
              userId: user.id,
              corridor,
              type: 'cancel',
              idempotencyKey,
              memo: `Cancelled order ${order.orderRef}; refunded remaining escrow.`,
              metadata: {
                orderRef: order.orderRef,
                refundMinor: refundMinor.toString(),
                receiptRef,
              },
              lines: [
                {
                  accountCode: escrowAccountCode(corridor, refundCurrency),
                  accountType: 'escrow',
                  currency: refundCurrency,
                  amountMinor: -refundMinor,
                },
                {
                  accountCode: customerAccountCode(user.id, refundCurrency),
                  accountType: 'customer',
                  userId: user.id,
                  currency: refundCurrency,
                  amountMinor: refundMinor,
                },
              ],
              audit: {
                actorId: user.id,
                actorRole: user.role,
                action: 'order.cancel',
                summary: `Cancelled order ${order.orderRef}; refunded ${refundCurrency} ${refundMinor.toString()}.`,
                payload: {
                  orderRef: order.orderRef,
                  refundCurrency,
                  refundMinor: refundMinor.toString(),
                },
              },
            },
            req,
          )
          referenceId = posted.referenceId
          journalId = posted.journalId
        } else {
          await writeAudit(
            payload,
            {
              actorId: user.id,
              actorRole: user.role,
              action: 'order.cancel',
              outcome: 'ok',
              referenceId,
              summary: `Cancelled order ${order.orderRef} with 0 remaining escrow.`,
              payload: { orderRef: order.orderRef, refundCurrency, refundMinor: '0' },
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
          data: {
            status: 'cancelled',
            remainingInrMinor: 0,
            remainingForeignMinor: 0,
          },
        })

        await payload.create({
          collection: 'receipts',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            receiptRef,
            userId: user.id,
            relatedRef: referenceId,
            kind: 'cancel',
            corridor,
            label: 'Simulated Order Cancellation Receipt',
            payload: {
              orderRef: order.orderRef,
              refundCurrency,
              refundMinor: Number(refundMinor),
              journalId,
              timestamp: new Date().toISOString(),
              simulated: true,
            },
            isSimulated: true,
          },
        })

        return {
          status: 200,
          body: {
            orderRef: order.orderRef,
            status: 'cancelled',
            refundCurrency,
            refundMinor: Number(refundMinor),
            referenceId,
            receiptRef,
            simulated: true,
          },
        }
      },
    })
    } catch (err) {
      if (deniedAuditToWrite) {
        await writeAudit(payload, {
          actorId: user.id,
          actorRole: user.role,
          action: 'order.cancel',
          outcome: 'denied',
          referenceId: deniedAuditToWrite.referenceId,
          summary: deniedAuditToWrite.summary,
          payload: deniedAuditToWrite.payload,
        }).catch(() => undefined)
      }
      throw err
    }

    return jsonOk(result.body, {
      status: result.status,
      requestId: reqId,
      headers: result.replayed ? { 'X-Idempotent-Replayed': 'true' } : undefined,
    })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
