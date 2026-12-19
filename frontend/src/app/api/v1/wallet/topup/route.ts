import crypto from 'node:crypto'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { executeWithIdempotency } from '@/lib/idempotency'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import {
  clearingAccountCode,
  customerAccountCode,
  deriveAllUserBalances,
  formatUserBalancesResponse,
  postJournal,
} from '@/lib/ledger-service'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { getIdempotencyKey, parseJsonBody, walletTopupSchema } from '@/lib/validation'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'wallet.topup')
    checkRateLimit(request, 'money', user.id)

    const idempotencyKey = getIdempotencyKey(request)
    const input = await parseJsonBody(request, walletTopupSchema)

    const result = await executeWithIdempotency({
      payload,
      userId: user.id,
      key: idempotencyKey,
      endpoint: 'POST /api/v1/wallet/topup',
      payloadBody: input,
      handler: async (req) => {
        const amountMinor = BigInt(input.amountMinor)
        const receiptRef = `rcp_topup_${crypto.randomUUID()}`
        const posted = await postJournal(
          payload,
          {
            userId: user.id,
            corridor: input.currency === 'INR' ? undefined : input.currency,
            type: 'topup',
            idempotencyKey,
            memo: input.memo ?? `Simulated top-up of ${input.currency}.`,
            metadata: { simulated: true, receiptRef },
            lines: [
              {
                accountCode: clearingAccountCode('external', input.currency),
                accountType: 'clearing',
                currency: input.currency,
                amountMinor: -amountMinor,
              },
              {
                accountCode: customerAccountCode(user.id, input.currency),
                accountType: 'customer',
                userId: user.id,
                currency: input.currency,
                amountMinor,
              },
            ],
            audit: {
              actorId: user.id,
              actorRole: user.role,
              action: 'wallet.topup',
              summary: `Simulated top-up ${input.currency} ${input.amountMinor} minor units.`,
              payload: { currency: input.currency, amountMinor: input.amountMinor },
            },
          },
          req,
        )

        await payload.create({
          collection: 'receipts',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            receiptRef,
            userId: user.id,
            relatedRef: posted.referenceId,
            kind: 'topup',
            corridor: input.currency === 'INR' ? undefined : input.currency,
            label: 'Simulated Top-Up Receipt',
            payload: {
              currency: input.currency,
              amountMinor: input.amountMinor,
              journalId: posted.journalId,
              referenceId: posted.referenceId,
              memo: input.memo ?? null,
              timestamp: new Date().toISOString(),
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
            currency: input.currency,
            amountMinor: input.amountMinor,
            balances: formatUserBalancesResponse(balances),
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
