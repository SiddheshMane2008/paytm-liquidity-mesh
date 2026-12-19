import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { DEFAULT_BENCHMARK_INR_MINOR, computeBenchmark } from '@/lib/fees'
import { benchmarkQuerySchema, parseWithSchema } from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const url = new URL(request.url)
    const rawAmount = url.searchParams.get('amountMinor') ?? undefined
    const parsed = parseWithSchema({ amountMinor: rawAmount }, benchmarkQuerySchema)
    const amountMinor = parsed.amountMinor ?? DEFAULT_BENCHMARK_INR_MINOR
    return jsonOk(computeBenchmark(amountMinor), { requestId: reqId })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
