import { getPayloadReady, listCorridors } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const corridors = await listCorridors(payload)
    return jsonOk(
      {
        corridors,
        fxSource: 'seeded_indicative',
        disclaimer: 'Indicative seeded rate for local P2 backend; live FX activates in P3.',
        simulated: true,
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
