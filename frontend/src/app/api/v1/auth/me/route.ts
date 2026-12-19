import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload)
    return jsonOk({ user, simulated: true }, { requestId: reqId })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
