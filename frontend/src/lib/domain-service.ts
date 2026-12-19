import { getPayload, type Payload } from 'payload'
import config from '@payload-config'
import { SEEDED_INDICATIVE_SOURCE, SEEDED_INR_PER_USD_SCALED } from './corridor-data'
import { ApiError } from './errors'
import { INTERNAL_CONTEXT } from './internal-context'
import { ensureSeeded } from './seed-service'
import {
  computeCrossRateScaled,
  formatScaled,
  type CorridorCurrency,
  type CurrencyCode,
} from './money'

export interface CorridorDTO {
  currency: CorridorCurrency
  name: string
  rail: string
  flag: string
  phase: string
  credit: string
  partnerLabel: string
  peg: {
    type: 'fixed' | 'floating'
    usdRate: number | null
  }
  indicativeInrRateScaled: string
  indicativeUnitsPerUsdScaled: string
  indicativeInrRate: string
  feeBps: number
  bufferPercent: number
  foreignPoolMinor: number
  indiaPoolMinor: number
  treasuryMinor: number
  exampleForeign: string
  label: string
  source: string
  isSimulated: true
}

export async function getPayloadReady(): Promise<Payload> {
  const payload = await getPayload({ config })
  await ensureSeeded(payload)
  return payload
}

export async function listCorridors(payload: Payload): Promise<CorridorDTO[]> {
  const res = await payload.find({
    collection: 'corridors',
    limit: 20,
    depth: 0,
    overrideAccess: false,
    context: { ...INTERNAL_CONTEXT },
  })
  const order: Record<string, number> = { AED: 0, SGD: 1, SAR: 2, IDR: 3 }
  return res.docs
    .slice()
    .sort((a, b) => (order[a.currency] ?? 99) - (order[b.currency] ?? 99))
    .map((doc) => ({
      currency: doc.currency as CorridorCurrency,
      name: doc.name,
      rail: doc.rail,
      flag: doc.flag,
      phase: doc.phase,
      credit: doc.credit ?? '',
      partnerLabel: doc.partnerLabel ?? '',
      peg: {
        type: doc.pegType === 'fixed' ? 'fixed' : 'floating',
        usdRate: typeof doc.usdPegRate === 'number' ? doc.usdPegRate : null,
      },
      indicativeInrRateScaled: doc.indicativeInrRateScaled,
      indicativeUnitsPerUsdScaled: doc.indicativeUnitsPerUsdScaled,
      indicativeInrRate: formatScaled(BigInt(doc.indicativeInrRateScaled), 12, 8),
      feeBps: doc.feeBps,
      bufferPercent: doc.bufferPercent,
      foreignPoolMinor: doc.foreignPoolMinor,
      indiaPoolMinor: doc.indiaPoolMinor,
      treasuryMinor: doc.treasuryMinor,
      exampleForeign: doc.exampleForeign,
      label: doc.label,
      source: SEEDED_INDICATIVE_SOURCE,
      isSimulated: true,
    }))
}

export async function getCorridorByCurrency(
  payload: Payload,
  currency: CorridorCurrency,
): Promise<CorridorDTO> {
  const all = await listCorridors(payload)
  const found = all.find((c) => c.currency === currency)
  if (!found) {
    throw new ApiError({
      status: 404,
      type: 'not_found_error',
      code: 'corridor_not_found',
      message: `Corridor ${currency} was not found.`,
      param: 'corridor',
    })
  }
  return found
}

/**
 * Returns `unitsPerUsdScaled` for any supported currency (used by `convertMinor`).
 * In P2 this reads seeded indicative corridor rates; P3 plugs in live `open.er-api.com` snapshots here.
 */
export async function getUnitsPerUsdScaledMap(
  payload: Payload,
): Promise<Record<CurrencyCode, bigint>> {
  const corridors = await listCorridors(payload)
  const map: Record<CurrencyCode, bigint> = {
    INR: SEEDED_INR_PER_USD_SCALED,
    AED: 0n,
    SGD: 0n,
    SAR: 0n,
    IDR: 0n,
  }
  for (const c of corridors) {
    map[c.currency] = BigInt(c.indicativeUnitsPerUsdScaled)
  }
  for (const cur of ['AED', 'SGD', 'SAR', 'IDR'] as const) {
    if (map[cur] <= 0n) {
      throw new ApiError({
        status: 500,
        type: 'api_error',
        code: 'missing_corridor_rate',
        message: `Missing seeded indicative FX rate for ${cur}.`,
      })
    }
  }
  return map
}

export function getPairCrossRateScaled(
  unitsPerUsd: Record<CurrencyCode, bigint>,
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode,
): bigint {
  return computeCrossRateScaled(unitsPerUsd[fromCurrency], unitsPerUsd[toCurrency])
}
