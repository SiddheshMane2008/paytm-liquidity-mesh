import { jsonOk, errorResponse, getRequestId } from '@/lib/errors'
import { getPayloadReady } from '@/lib/domain-service'
import { resolveDbAdapterConfig } from '@/lib/db-adapter'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    await getPayloadReady()
    const dbCfg = resolveDbAdapterConfig()
    return jsonOk(
      {
        status: 'ok',
        service: 'paytm-liquidity-mesh-api',
        version: 'v1',
        dbAdapter: dbCfg.adapter,
        fxMode: 'live_open_er_api_cached',
        simulated: true,
        timestamp: new Date().toISOString(),
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
