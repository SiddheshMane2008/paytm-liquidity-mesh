import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { deriveAllUserBalances, formatUserBalancesResponse } from '@/lib/ledger-service'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload)
    const rawBalances = await deriveAllUserBalances(payload, user.id)
    return jsonOk(
      {
        userId: user.id,
        role: user.role,
        balances: formatUserBalancesResponse(rawBalances),
        derivedFrom: 'immutable_ledger_entries',
        simulated: true,
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
