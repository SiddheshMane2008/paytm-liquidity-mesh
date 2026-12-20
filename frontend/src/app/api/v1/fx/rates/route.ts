import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import {
  formatRateSignificant,
  getFxRates,
  getPegMetadata,
} from '@/lib/fx-service'
import { CORRIDOR_CURRENCIES, computeCrossRateScaled } from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    checkRateLimit(request, 'read')
    const payload = await getPayloadReady()
    const snapshot = await getFxRates(payload)
    const inrPerUsdScaled = snapshot.unitsPerUsdScaled.INR

    const corridors = CORRIDOR_CURRENCIES.map((currency) => {
      const unitsPerUsdScaled = snapshot.unitsPerUsdScaled[currency]
      const foreignToInrScaled = computeCrossRateScaled(unitsPerUsdScaled, inrPerUsdScaled)
      const inrToForeignScaled = computeCrossRateScaled(inrPerUsdScaled, unitsPerUsdScaled)
      return {
        corridor: currency,
        currency,
        foreignToInr: formatRateSignificant(foreignToInrScaled, 8),
        inrToForeign: formatRateSignificant(inrToForeignScaled, 8),
        foreignToInrScaled: foreignToInrScaled.toString(),
        inrToForeignScaled: inrToForeignScaled.toString(),
        usdRate: snapshot.rates[currency],
        peg: getPegMetadata(currency, snapshot),
      }
    })

    return jsonOk(
      {
        base: snapshot.base,
        inrPerUsd: snapshot.rates.INR,
        corridors,
        providerAsOf: snapshot.providerAsOf,
        fetchedAt: snapshot.fetchedAt,
        stale: snapshot.stale,
        source: snapshot.source,
        cacheTtlSeconds: snapshot.cacheTtlSeconds,
        attributionLabel: snapshot.attributionLabel,
        attributionUrl: snapshot.attributionUrl,
        disclaimer: snapshot.disclaimer,
        simulated: true,
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
