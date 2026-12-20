import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { getFxHistory } from '@/lib/fx-service'
import { checkRateLimit } from '@/lib/rate-limit'
import { fxHistoryQuerySchema, parseWithSchema } from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    checkRateLimit(request, 'read')
    const url = new URL(request.url)
    const query = parseWithSchema(
      {
        corridor: url.searchParams.get('corridor') ?? undefined,
        limit: url.searchParams.get('limit') ?? undefined,
      },
      fxHistoryQuerySchema,
    )

    const payload = await getPayloadReady()
    const history = await getFxHistory(payload, query.corridor, query.limit ?? 30)
    return jsonOk({ ...history, simulated: true }, { requestId: reqId })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
