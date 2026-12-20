import { getPayload, type Payload } from 'payload'
import config from '@payload-config'
import { ApiError } from './errors'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_DISCLAIMER,
} from './fx-constants'
import {
  formatRateSignificant,
  getFxRates,
  getPegMetadata,
  getUnitsPerUsdMapFromSnapshot,
  type FxSnapshotData,
} from './fx-service'
import { INTERNAL_CONTEXT } from './internal-context'
import { ensureSeeded } from './seed-service'
import {
  computeCrossRateScaled,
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
    usdRate: string
    authority?: string
  }
  indicativeInrRateScaled: string
  indicativeUnitsPerUsdScaled: string
  indicativeInrRate: string
  inrToForeignRate: string
  inrToForeignRateScaled: string
  feeBps: number
  bufferPercent: number
  foreignPoolMinor: number
  indiaPoolMinor: number
  treasuryMinor: number
  exampleForeign: string
  label: string
  source: string
  providerAsOf: string
  fetchedAt: string
  stale: boolean
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
  isSimulated: true
}

export interface FxContextMeta {
  providerAsOf: string
  fetchedAt: string
  stale: boolean
  source: string
  cacheTtlSeconds: number
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
}

export async function getPayloadReady(): Promise<Payload> {
  const payload = await getPayload({ config })
  await ensureSeeded(payload)
  return payload
}

export async function getFxRatesWithContext(payload: Payload): Promise<FxSnapshotData> {
  return getFxRates(payload)
}

export async function listCorridorsWithFx(
  payload: Payload,
): Promise<{ corridors: CorridorDTO[]; fx: FxContextMeta }> {
  const [res, snapshot] = await Promise.all([
    payload.find({
      collection: 'corridors',
      limit: 20,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    }),
    getFxRates(payload),
  ])

  const inrPerUsdScaled = snapshot.unitsPerUsdScaled.INR
  const order: Record<string, number> = { AED: 0, SGD: 1, SAR: 2, IDR: 3 }

  const corridors: CorridorDTO[] = res.docs
    .slice()
    .sort((a, b) => (order[a.currency] ?? 99) - (order[b.currency] ?? 99))
    .map((doc) => {
      const currency = doc.currency as CorridorCurrency
      const unitsPerUsdScaled = snapshot.unitsPerUsdScaled[currency]
      const foreignToInrScaled = computeCrossRateScaled(unitsPerUsdScaled, inrPerUsdScaled)
      const inrToForeignScaled = computeCrossRateScaled(inrPerUsdScaled, unitsPerUsdScaled)
      const pegMeta = getPegMetadata(currency, snapshot)

      return {
        currency,
        name: doc.name,
        rail: doc.rail,
        flag: doc.flag,
        phase: doc.phase,
        credit: doc.credit ?? '',
        partnerLabel: doc.partnerLabel ?? '',
        peg: pegMeta,
        indicativeInrRateScaled: foreignToInrScaled.toString(),
        indicativeUnitsPerUsdScaled: unitsPerUsdScaled.toString(),
        indicativeInrRate: formatRateSignificant(foreignToInrScaled, 8),
        inrToForeignRate: formatRateSignificant(inrToForeignScaled, 8),
        inrToForeignRateScaled: inrToForeignScaled.toString(),
        feeBps: doc.feeBps,
        bufferPercent: doc.bufferPercent,
        foreignPoolMinor: doc.foreignPoolMinor,
        indiaPoolMinor: doc.indiaPoolMinor,
        treasuryMinor: doc.treasuryMinor,
        exampleForeign: doc.exampleForeign,
        label: doc.label,
        source: snapshot.source,
        providerAsOf: snapshot.providerAsOf,
        fetchedAt: snapshot.fetchedAt,
        stale: snapshot.stale,
        attributionLabel: FX_ATTRIBUTION_LABEL,
        attributionUrl: FX_ATTRIBUTION_URL,
        disclaimer: FX_DISCLAIMER,
        isSimulated: true,
      }
    })

  return {
    corridors,
    fx: {
      providerAsOf: snapshot.providerAsOf,
      fetchedAt: snapshot.fetchedAt,
      stale: snapshot.stale,
      source: snapshot.source,
      cacheTtlSeconds: snapshot.cacheTtlSeconds,
      attributionLabel: FX_ATTRIBUTION_LABEL,
      attributionUrl: FX_ATTRIBUTION_URL,
      disclaimer: FX_DISCLAIMER,
    },
  }
}

export async function listCorridors(payload: Payload): Promise<CorridorDTO[]> {
  const { corridors } = await listCorridorsWithFx(payload)
  return corridors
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
 * Returns live USD-bridged `unitsPerUsdScaled` map sourced strictly from `fx-service.ts`.
 * Fails closed with `503 fx_unavailable` on cold-start outage (never invents fake FX numbers!).
 */
export async function getUnitsPerUsdScaledMap(
  payload: Payload,
): Promise<Record<CurrencyCode, bigint>> {
  const snapshot = await getFxRates(payload)
  return getUnitsPerUsdMapFromSnapshot(snapshot)
}

export function getPairCrossRateScaled(
  unitsPerUsd: Record<CurrencyCode, bigint>,
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode,
): bigint {
  return computeCrossRateScaled(unitsPerUsd[fromCurrency], unitsPerUsd[toCurrency])
}
