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
import { getIdempotencyKey, parseJsonBody, walletWithdrawSchema } from '@/lib/validation'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'wallet.withdraw')
    checkRateLimit(request, 'money', user.id)

    const idempotencyKey = getIdempotencyKey(request)
    const input = await parseJsonBody(request, walletWithdrawSchema)

    const result = await executeWithIdempotency({
      payload,
      userId: user.id,
      key: idempotencyKey,
      endpoint: 'POST /api/v1/wallet/withdraw',
      payloadBody: input,
      handler: async (req) => {
        const amountMinor = BigInt(input.amountMinor)
        const receiptRef = `rcp_wdr_${crypto.randomUUID()}`

        // postJournal enforces non-negative customer derived balance strictly inside the transaction.
        const posted = await postJournal(
          payload,
          {
            userId: user.id,
            corridor: input.currency === 'INR' ? undefined : input.currency,
            type: 'withdraw',
            idempotencyKey,
            memo: input.memo ?? `Simulated withdrawal of ${input.currency}.`,
            metadata: { simulated: true, receiptRef },
            lines: [
              {
                accountCode: customerAccountCode(user.id, input.currency),
                accountType: 'customer',
                userId: user.id,
                currency: input.currency,
                amountMinor: -amountMinor,
              },
              {
                accountCode: clearingAccountCode('external', input.currency),
                accountType: 'clearing',
                currency: input.currency,
                amountMinor,
              },
            ],
            audit: {
              actorId: user.id,
              actorRole: user.role,
              action: 'wallet.withdraw',
              summary: `Simulated withdrawal ${input.currency} ${input.amountMinor} minor units.`,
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
            kind: 'withdraw',
            corridor: input.currency === 'INR' ? undefined : input.currency,
            label: 'Simulated Withdrawal Receipt',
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
