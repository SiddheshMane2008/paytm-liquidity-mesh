import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { computeFxQuote, getFxRates } from '@/lib/fx-service'
import { checkRateLimit } from '@/lib/rate-limit'
import { fxQuoteQuerySchema, parseWithSchema } from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    checkRateLimit(request, 'read')
    const url = new URL(request.url)
    const query = parseWithSchema(
      {
        corridor: url.searchParams.get('corridor') ?? undefined,
        direction: url.searchParams.get('direction') ?? undefined,
        amountMinor: url.searchParams.get('amountMinor') ?? undefined,
      },
      fxQuoteQuerySchema,
    )

    const payload = await getPayloadReady()
    const snapshot = await getFxRates(payload)
    const quote = computeFxQuote({
      snapshot,
      corridor: query.corridor,
      direction: query.direction,
      amountMinor: query.amountMinor,
    })

    return jsonOk({ ...quote, simulated: true }, { requestId: reqId })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
