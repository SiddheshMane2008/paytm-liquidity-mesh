import { getPayloadReady, listCorridors } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { convertByRateScaled, parseDecimalToScaled, formatScaled } from '@/lib/money'

/**
 * Legacy read-only compatibility shim keeping the pre-P4 UI landing page rendering cleanly.
 * Unsigned cookie workspace writes are eliminated (F-02); POST returns 410 Gone directing callers to /api/v1/*.
 */
export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const corridors = await listCorridors(payload)
    const routes = corridors.map((c) => {
      const rateScaled = BigInt(c.indicativeInrRateScaled)
      const numericRate = Number(formatScaled(rateScaled, 12, 6))
      const exampleClean = c.exampleForeign.replaceAll(',', '')
      const exampleForeignMinor = parseDecimalToScaled(exampleClean, 2)
      const exampleInrMinor = convertByRateScaled(exampleForeignMinor, rateScaled)
      const exampleInrWhole = Math.round(Number(exampleInrMinor) / 100).toLocaleString('en-IN')
      return {
        currency: c.currency,
        name: c.name,
        flag: c.flag,
        rail: c.rail,
        rate: numericRate,
        feeBps: c.feeBps,
        bufferPercent: c.bufferPercent,
        foreignPool: Math.round(c.foreignPoolMinor / 100),
        indiaPool: Math.round(c.indiaPoolMinor / 100),
        treasury: Math.round(c.treasuryMinor / 100),
        credit: c.credit,
        phase: c.phase,
        floating: c.peg.type === 'floating',
        amounts: [c.exampleForeign, exampleInrWhole],
      }
    })
    return jsonOk({ routes, simulation: null, simulated: true }, { requestId: reqId })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  return errorResponse(
    new ApiError({
      status: 410,
      type: 'invalid_request_error',
      code: 'deprecated_endpoint',
      message:
        'Legacy /mesh-api mutations are disabled for security. Use authenticated /api/v1/* endpoints.',
    }),
    reqId,
  )
}
