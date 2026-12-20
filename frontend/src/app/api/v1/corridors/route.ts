import { getPayloadReady, listCorridorsWithFx } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { checkRateLimit } from '@/lib/rate-limit'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    checkRateLimit(request, 'read')
    const payload = await getPayloadReady()
    const { corridors, fx } = await listCorridorsWithFx(payload)
    return jsonOk(
      {
        corridors,
        fxSource: fx.source,
        source: fx.source,
        providerAsOf: fx.providerAsOf,
        fetchedAt: fx.fetchedAt,
        stale: fx.stale,
        cacheTtlSeconds: fx.cacheTtlSeconds,
        attributionLabel: fx.attributionLabel,
        attributionUrl: fx.attributionUrl,
        disclaimer: fx.disclaimer,
        simulated: true,
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
