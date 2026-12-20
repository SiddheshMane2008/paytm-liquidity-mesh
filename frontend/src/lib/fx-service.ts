/**
 * Server-only live FX engine (D-003, D-004, D-012).
 * NEVER import this module from any `'use client'` file or `src/mesh/*`.
 */
import type { Payload } from 'payload'
import { z } from 'zod'
import { ApiError } from './errors'
import {
  AED_USD_PEG,
  AED_USD_PEG_STR,
  LEGACY_FEE_BPS,
  NETTING_FEE_BPS,
  SAR_USD_PEG,
  SAR_USD_PEG_STR,
  SWIFT_FEE_BPS,
  computeFeeMinor,
} from './fees'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_CACHE_TTL_DEFAULT_MS,
  FX_DISCLAIMER,
  FX_LOCK_NOTE,
  FX_PEG_AUTHORITY,
} from './fx-constants'
import { INTERNAL_CONTEXT } from './internal-context'
import { withWriteLock } from './ledger-service'
import {
  RATE_SCALE,
  RATE_SCALE_DECIMALS,
  computeCrossRateScaled,
  convertMinor,
  parseDecimalToScaled,
  roundHalfUpDiv,
  toSafeNumber,
  type CorridorCurrency,
  type CurrencyCode,
} from './money'

export const FX_SOURCE_NAME = 'open.er-api.com'
export const FX_DEFAULT_API_URL = 'https://open.er-api.com/v6/latest/USD'
const FX_MAX_TIMEOUT_MS = 6_000
const PEG_DRIFT_WARN_THRESHOLD = 0.01

const positiveFiniteNumber = z.number().finite().positive()

const upstreamFxSchema = z.object({
  result: z.literal('success'),
  base_code: z.literal('USD'),
  time_last_update_utc: z
    .string()
    .min(1)
    .refine((value) => Number.isFinite(Date.parse(value)), {
      message: 'Invalid time_last_update_utc timestamp',
    }),
  rates: z.object({
    USD: positiveFiniteNumber.optional(),
    INR: positiveFiniteNumber,
    AED: positiveFiniteNumber,
    SGD: positiveFiniteNumber,
    SAR: positiveFiniteNumber,
    IDR: positiveFiniteNumber,
  }),
})

export type FxRateCurrency = 'USD' | CurrencyCode

export interface PegMetadata {
  type: 'fixed' | 'floating'
  usdRate: string
  authority?: string
}

export interface FxSnapshotData {
  base: 'USD'
  rates: Record<FxRateCurrency, string>
  unitsPerUsdScaled: Record<FxRateCurrency, bigint>
  providerAsOf: string
  fetchedAt: string
  stale: boolean
  source: string
  cacheTtlSeconds: number
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
}

export interface WhyThisPriceBreakdown {
  midMarketRate: string
  appliedRate: string
  hiddenMarkupBps: number
  comparisonCurrency: 'INR'
  feeCurrency: 'INR'
  basisAmountMinor: number
  feeBps: number
  feeMinor: number
  netMinor: number
  swiftFeeBps: number
  swiftFeeMinor: number
  legacyFeeBps: number
  legacyFeeMinor: number
  savingsVsSwiftMinor: number
  savingsVsLegacyMinor: number
  etaSimulated: string
  swiftEta: string
  legacyEta: string
  lockNote: string
  peg: PegMetadata
}

export interface FxQuoteResult {
  corridor: CorridorCurrency
  direction: 'FOREIGN_TO_INR' | 'INR_TO_FOREIGN'
  inputCurrency: CurrencyCode
  outputCurrency: CurrencyCode
  inputAmountMinor: number
  midMarketRate: string
  appliedRate: string
  midMarketRateScaled: string
  appliedRateScaled: string
  hiddenMarkupBps: number
  grossOutputMinor: number
  netOutputMinor: number
  nettingFeeBps: number
  feeCurrency: CurrencyCode
  settlementFeeCurrency: CurrencyCode
  settlementFeeMinor: number
  feeMinor: number
  netMinor: number
  whyThisPrice: WhyThisPriceBreakdown
  peg: PegMetadata
  providerAsOf: string
  fetchedAt: string
  stale: boolean
  source: string
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
}

export interface FxHistoryPoint {
  providerAsOf: string
  fetchedAt: string
  stale: boolean
  source: string
  foreignToInr: string
  inrToForeign: string
  foreignPerUsd: string
  inrPerUsd: string
}

export interface FxHistoryResult {
  corridor: CorridorCurrency
  count: number
  insufficientData: boolean
  message: string
  points: FxHistoryPoint[]
  peg: PegMetadata
  source: string
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
}

let cachedSnapshot: FxSnapshotData | null = null
let inFlightFetch: Promise<FxSnapshotData> | null = null

export function getFxCacheTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.FX_CACHE_TTL_MS?.trim()
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed)
    }
  }
  return FX_CACHE_TTL_DEFAULT_MS
}

function getFxTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.FX_FETCH_TIMEOUT_MS?.trim()
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(FX_MAX_TIMEOUT_MS, Math.floor(parsed))
    }
  }
  return FX_MAX_TIMEOUT_MS
}

function getFxApiUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.FX_API_URL?.trim()
  if (!raw) return FX_DEFAULT_API_URL
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('unsupported protocol')
    }
    return parsed.toString()
  } catch {
    throw new ApiError({
      status: 503,
      type: 'api_error',
      code: 'fx_unavailable',
      message: 'Live FX provider URL configuration is invalid.',
    })
  }
}

/**
 * Converts a positive finite JS number from JSON into a plain decimal string (no scientific notation),
 * preserving precision cleanly for BigInt scaling.
 */
function positiveNumberToDecimalString(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError('Expected a positive finite number')
  }
  const str = String(value)
  if (!/[eE]/.test(str)) return str
  return value.toFixed(RATE_SCALE_DECIMALS).replace(/\.?0+$/, '')
}

/**
 * Pure BigInt HALF_UP rate formatter guaranteeing `>= minSigFigs` significant digits
 * (even for small cross-rates such as IDR -> INR ~0.00501631).
 */
export function formatRateSignificant(
  scaled: bigint,
  minSigFigs = 8,
  maxFractionDigits = RATE_SCALE_DECIMALS,
): string {
  if (scaled < 0n) {
    return `-${formatRateSignificant(-scaled, minSigFigs, maxFractionDigits)}`
  }
  if (scaled === 0n) return '0'

  const intPart = scaled / RATE_SCALE
  const fracRaw = (scaled % RATE_SCALE).toString().padStart(RATE_SCALE_DECIMALS, '0')
  const requiredSig = Math.max(6, minSigFigs)

  let targetFracDigits: number
  if (intPart > 0n) {
    const intDigits = intPart.toString().length
    const neededAfterDot = Math.max(0, requiredSig - intDigits)
    targetFracDigits = Math.min(maxFractionDigits, Math.max(6, neededAfterDot))
  } else {
    let leadingZeros = 0
    while (leadingZeros < fracRaw.length && fracRaw[leadingZeros] === '0') {
      leadingZeros += 1
    }
    targetFracDigits = Math.min(maxFractionDigits, leadingZeros + requiredSig)
  }

  // Round HALF_UP at `targetFracDigits` inside pure BigInt space.
  const dropDigits = RATE_SCALE_DECIMALS - targetFracDigits
  const rounded =
    dropDigits > 0 ? roundHalfUpDiv(scaled, 10n ** BigInt(dropDigits)) : scaled
  const scaleDiv = 10n ** BigInt(targetFracDigits)
  const rInt = rounded / scaleDiv
  const rFrac = targetFracDigits > 0 ? (rounded % scaleDiv).toString().padStart(targetFracDigits, '0') : ''

  // Strip trailing zeros only when preserving at least 6 significant digits.
  let trimmed = rFrac.replace(/0+$/, '')
  if (rInt === 0n) {
    const leadZeros = (trimmed.match(/^0*/) ?? [''])[0].length
    const sigCount = trimmed.length - leadZeros
    if (sigCount < 6 && rFrac.length >= leadZeros + 6) {
      trimmed = rFrac.slice(0, leadZeros + 6)
    }
  }
  return trimmed.length > 0 ? `${rInt}.${trimmed}` : rInt.toString()
}

export function getPegMetadata(
  currency: CorridorCurrency,
  snapshot?: Pick<FxSnapshotData, 'rates'>,
  usdRateOverride?: string | null,
): PegMetadata {
  if (currency === 'AED') {
    return {
      type: 'fixed',
      usdRate: AED_USD_PEG_STR,
      authority: FX_PEG_AUTHORITY.AED,
    }
  }
  if (currency === 'SAR') {
    return {
      type: 'fixed',
      usdRate: SAR_USD_PEG_STR,
      authority: FX_PEG_AUTHORITY.SAR,
    }
  }
  return {
    type: 'floating',
    usdRate: usdRateOverride || snapshot?.rates[currency] || '',
  }
}

function buildUnitsPerUsdScaled(rates: Record<FxRateCurrency, string>): Record<FxRateCurrency, bigint> {
  return {
    USD: parseDecimalToScaled('1', RATE_SCALE_DECIMALS),
    INR: parseDecimalToScaled(rates.INR, RATE_SCALE_DECIMALS),
    AED: parseDecimalToScaled(rates.AED, RATE_SCALE_DECIMALS),
    SGD: parseDecimalToScaled(rates.SGD, RATE_SCALE_DECIMALS),
    SAR: parseDecimalToScaled(rates.SAR, RATE_SCALE_DECIMALS),
    IDR: parseDecimalToScaled(rates.IDR, RATE_SCALE_DECIMALS),
  }
}

function applyFixedPegOverrides(rawRates: {
  INR: number
  AED: number
  SGD: number
  SAR: number
  IDR: number
}): Record<FxRateCurrency, string> {
  if (Math.abs(rawRates.AED - AED_USD_PEG) > PEG_DRIFT_WARN_THRESHOLD) {
    console.warn(
      `[fx] Upstream AED/USD quote (${rawRates.AED}) drifted > ${PEG_DRIFT_WARN_THRESHOLD} from fixed peg ${AED_USD_PEG_STR}; overriding with official peg.`,
    )
  }
  if (Math.abs(rawRates.SAR - SAR_USD_PEG) > PEG_DRIFT_WARN_THRESHOLD) {
    console.warn(
      `[fx] Upstream SAR/USD quote (${rawRates.SAR}) drifted > ${PEG_DRIFT_WARN_THRESHOLD} from fixed peg ${SAR_USD_PEG_STR}; overriding with official SAMA peg.`,
    )
  }
  return {
    USD: '1',
    INR: positiveNumberToDecimalString(rawRates.INR),
    AED: AED_USD_PEG_STR,
    SGD: positiveNumberToDecimalString(rawRates.SGD),
    SAR: SAR_USD_PEG_STR,
    IDR: positiveNumberToDecimalString(rawRates.IDR),
  }
}

const persistedRatesSchema = z.object({
  INR: z.union([z.string(), z.number()]),
  AED: z.union([z.string(), z.number()]),
  SGD: z.union([z.string(), z.number()]),
  SAR: z.union([z.string(), z.number()]),
  IDR: z.union([z.string(), z.number()]),
  USD: z.union([z.string(), z.number()]).optional(),
})

function normalizePersistedRates(raw: unknown): Record<FxRateCurrency, string> | null {
  let candidate = raw
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate)
    } catch {
      return null
    }
  }
  const parsed = persistedRatesSchema.safeParse(candidate)
  if (!parsed.success) return null
  const coercePositive = (v: string | number): string | null => {
    const num = typeof v === 'number' ? v : Number(v)
    if (!Number.isFinite(num) || num <= 0) return null
    return typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v.trim())
      ? v.trim()
      : positiveNumberToDecimalString(num)
  }
  const inr = coercePositive(parsed.data.INR)
  const sgd = coercePositive(parsed.data.SGD)
  const idr = coercePositive(parsed.data.IDR)
  if (!inr || !sgd || !idr) return null
  // Always enforce official fixed USD pegs (D-004, D-012) even on older persisted rows.
  return {
    USD: '1',
    INR: inr,
    AED: AED_USD_PEG_STR,
    SGD: sgd,
    SAR: SAR_USD_PEG_STR,
    IDR: idr,
  }
}

function hydrateSnapshot(doc: {
  rates: unknown
  providerAsOf: string
  fetchedAt: string
  source: string
  isStale?: boolean | null
}): FxSnapshotData | null {
  if (!Number.isFinite(Date.parse(doc.fetchedAt))) return null
  if (!Number.isFinite(Date.parse(doc.providerAsOf))) return null
  try {
    const rates = normalizePersistedRates(doc.rates)
    if (!rates) return null
    const unitsPerUsdScaled = buildUnitsPerUsdScaled(rates)
    const ttlMs = getFxCacheTtlMs()
    return {
      base: 'USD',
      rates,
      unitsPerUsdScaled,
      providerAsOf: doc.providerAsOf,
      fetchedAt: doc.fetchedAt,
      stale: Boolean(doc.isStale),
      source: doc.source || FX_SOURCE_NAME,
      cacheTtlSeconds: Math.round(ttlMs / 1000),
      attributionLabel: FX_ATTRIBUTION_LABEL,
      attributionUrl: FX_ATTRIBUTION_URL,
      disclaimer: FX_DISCLAIMER,
    }
  } catch {
    return null
  }
}

/**
 * Fetch up to 20 newest `fx-snapshots` rows and return the newest VALID snapshot,
 * safely skipping any corrupted row (L-21).
 */
async function readLatestSnapshotFromDb(payload: Payload): Promise<FxSnapshotData | null> {
  const res = await payload.find({
    collection: 'fx-snapshots',
    sort: '-fetchedAt',
    limit: 20,
    depth: 0,
    overrideAccess: false,
    context: { ...INTERNAL_CONTEXT },
  })
  for (const doc of res.docs) {
    const hydrated = hydrateSnapshot(doc)
    if (hydrated) return hydrated
    console.warn(`[fx] Skipping corrupted fx-snapshots row (id=${String(doc.id)}).`)
  }
  return null
}

async function persistSnapshotToDb(
  payload: Payload,
  data: {
    rates: Record<FxRateCurrency, string>
    providerAsOf: string
    fetchedAt: string
    source: string
  },
): Promise<FxSnapshotData> {
  const created = await withWriteLock(() =>
    payload.create({
      collection: 'fx-snapshots',
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
      data: {
        base: 'USD',
        rates: data.rates,
        providerAsOf: data.providerAsOf,
        fetchedAt: data.fetchedAt,
        source: data.source,
        isStale: false,
      },
    }),
  )
  const hydrated = hydrateSnapshot(created)
  if (!hydrated) {
    throw new ApiError({
      status: 500,
      type: 'api_error',
      code: 'fx_snapshot_invalid',
      message: 'Failed to hydrate persisted FX snapshot.',
    })
  }
  return hydrated
}

async function fetchLiveFxFromUpstream(): Promise<{
  rates: Record<FxRateCurrency, string>
  providerAsOf: string
  fetchedAt: string
  source: string
}> {
  const apiUrl = getFxApiUrl()
  const timeoutMs = getFxTimeoutMs()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(apiUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new ApiError({
        status: 503,
        type: 'api_error',
        code: 'fx_unavailable',
        message: 'Live FX provider returned an error status.',
      })
    }

    let rawJson: unknown
    try {
      rawJson = await response.json()
    } catch {
      throw new ApiError({
        status: 503,
        type: 'api_error',
        code: 'fx_unavailable',
        message: 'Live FX provider returned malformed JSON.',
      })
    }

    const parsed = upstreamFxSchema.safeParse(rawJson)
    if (!parsed.success) {
      throw new ApiError({
        status: 503,
        type: 'api_error',
        code: 'fx_unavailable',
        message: 'Live FX provider response failed schema validation.',
      })
    }

    const rates = applyFixedPegOverrides(parsed.data.rates)
    return {
      rates,
      providerAsOf: new Date(Date.parse(parsed.data.time_last_update_utc)).toISOString(),
      fetchedAt: new Date().toISOString(),
      source: FX_SOURCE_NAME,
    }
  } catch (err) {
    if (err instanceof ApiError) throw err
    throw new ApiError({
      status: 503,
      type: 'api_error',
      code: 'fx_unavailable',
      message: 'Live FX provider could not be reached within the allowed timeout.',
    })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Resolve current FX rates using:
 * 1. Fresh in-memory cache (within `FX_CACHE_TTL_MS`, default 1h)
 * 2. Single-flight deduplicated fetch (`inFlightFetch`) checking persisted SQLite snapshot freshness first
 * 3. Warm outage fallback returning last VALID persisted SQLite snapshot with `stale: true` & original timestamps
 * 4. Cold-start failure returning explicit `503 fx_unavailable` (never invented rates!)
 *
 * IMPORTANT (L-18): Never call this function from inside `runInTransaction` / `withWriteLock`!
 */
export async function getFxRates(
  payload: Payload,
  options?: { forceRefresh?: boolean },
): Promise<FxSnapshotData> {
  const ttlMs = getFxCacheTtlMs()
  if (
    !options?.forceRefresh &&
    cachedSnapshot &&
    ttlMs > 0 &&
    Date.now() - Date.parse(cachedSnapshot.fetchedAt) < ttlMs
  ) {
    return {
      ...cachedSnapshot,
      cacheTtlSeconds: Math.round(ttlMs / 1000),
    }
  }

  if (inFlightFetch) {
    return inFlightFetch
  }

  const run = (async (): Promise<FxSnapshotData> => {
    const latest = await readLatestSnapshotFromDb(payload)
    const nowMs = Date.now()
    if (
      !options?.forceRefresh &&
      latest &&
      ttlMs > 0 &&
      Number.isFinite(Date.parse(latest.fetchedAt)) &&
      nowMs - Date.parse(latest.fetchedAt) < ttlMs
    ) {
      cachedSnapshot = latest
      return latest
    }

    try {
      const fresh = await fetchLiveFxFromUpstream()
      const persisted = await persistSnapshotToDb(payload, fresh)
      cachedSnapshot = persisted
      return persisted
    } catch (err) {
      const fallback = latest ?? cachedSnapshot
      if (fallback) {
        console.warn('[fx] Upstream FX fetch failed; serving last persisted snapshot as stale.')
        // Do NOT mutate `fetchedAt` or overwrite memory cache as fresh so recovery clears `stale` immediately.
        return {
          ...fallback,
          stale: true,
          cacheTtlSeconds: Math.round(ttlMs / 1000),
        }
      }
      if (err instanceof ApiError) throw err
      throw new ApiError({
        status: 503,
        type: 'api_error',
        code: 'fx_unavailable',
        message: 'Live FX rates are temporarily unavailable and no cached snapshot exists.',
      })
    }
  })()

  inFlightFetch = run
  try {
    return await run
  } finally {
    if (inFlightFetch === run) {
      inFlightFetch = null
    }
  }
}

export function getUnitsPerUsdMapFromSnapshot(
  snapshot: FxSnapshotData,
): Record<CurrencyCode, bigint> {
  return {
    INR: snapshot.unitsPerUsdScaled.INR,
    AED: snapshot.unitsPerUsdScaled.AED,
    SGD: snapshot.unitsPerUsdScaled.SGD,
    SAR: snapshot.unitsPerUsdScaled.SAR,
    IDR: snapshot.unitsPerUsdScaled.IDR,
  }
}

export function computeWhyThisPrice(options: {
  basisInrMinor: bigint
  midMarketRate: string
  appliedRate: string
  peg: PegMetadata
  feeBps?: bigint
}): WhyThisPriceBreakdown {
  const feeBps = options.feeBps ?? NETTING_FEE_BPS
  const mesh = computeFeeMinor(options.basisInrMinor, feeBps)
  const swift = computeFeeMinor(options.basisInrMinor, SWIFT_FEE_BPS)
  const legacy = computeFeeMinor(options.basisInrMinor, LEGACY_FEE_BPS)
  return {
    midMarketRate: options.midMarketRate,
    appliedRate: options.appliedRate,
    hiddenMarkupBps: 0,
    comparisonCurrency: 'INR',
    feeCurrency: 'INR',
    basisAmountMinor: toSafeNumber(options.basisInrMinor, 'basisAmountMinor'),
    feeBps: Number(feeBps),
    feeMinor: toSafeNumber(mesh.feeMinor, 'feeMinor'),
    netMinor: toSafeNumber(mesh.netMinor, 'netMinor'),
    swiftFeeBps: Number(SWIFT_FEE_BPS),
    swiftFeeMinor: toSafeNumber(swift.feeMinor, 'swiftFeeMinor'),
    legacyFeeBps: Number(LEGACY_FEE_BPS),
    legacyFeeMinor: toSafeNumber(legacy.feeMinor, 'legacyFeeMinor'),
    savingsVsSwiftMinor: toSafeNumber(swift.feeMinor - mesh.feeMinor, 'savingsVsSwiftMinor'),
    savingsVsLegacyMinor: toSafeNumber(legacy.feeMinor - mesh.feeMinor, 'savingsVsLegacyMinor'),
    etaSimulated: '1.4 secs',
    swiftEta: '3–5 days',
    legacyEta: '2–4 days',
    lockNote: FX_LOCK_NOTE,
    peg: options.peg,
  }
}

/**
 * Single canonical settlement & quote calculator reused identically by
 * `GET /api/v1/fx/quote`, `POST /api/v1/shields`, and `shield-confirm.ts` (L-19).
 *
 * Canonical settlement order (matches `wallet/convert` & Wise):
 * 1. Convert `grossOutputMinor = convertMinor(amountMinor, fromScaled, toScaled)` in `outputCurrency`.
 * 2. Compute `settlement = computeFeeMinor(grossOutputMinor, 40n)` in `outputCurrency`.
 * 3. `netOutputMinor === netMinor === grossOutputMinor - feeMinor` (0 drift across quote -> lock -> confirm!).
 *
 * Separate INR benchmark comparison block (`whyThisPrice`):
 * - Uses `basisInrMinor = direction === 'FOREIGN_TO_INR' ? grossOutputMinor : amountMinor`
 * - On `INR_TO_FOREIGN` `₹5L` (`50_000_000` paise): exact `200_000 / 2_100_000 / 3_180_000 / 1_900_000 / 2_980_000`.
 */
export function computeFxQuote(options: {
  snapshot: FxSnapshotData
  corridor: CorridorCurrency
  direction: 'FOREIGN_TO_INR' | 'INR_TO_FOREIGN'
  amountMinor: bigint
}): FxQuoteResult {
  const { snapshot, corridor, direction, amountMinor } = options
  if (amountMinor <= 0n) {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'validation_error',
      message: 'amountMinor must be strictly positive.',
      param: 'amountMinor',
    })
  }

  const inputCurrency: CurrencyCode = direction === 'FOREIGN_TO_INR' ? corridor : 'INR'
  const outputCurrency: CurrencyCode = direction === 'FOREIGN_TO_INR' ? 'INR' : corridor

  const fromScaled = snapshot.unitsPerUsdScaled[inputCurrency]
  const toScaled = snapshot.unitsPerUsdScaled[outputCurrency]
  const rateScaled = computeCrossRateScaled(fromScaled, toScaled)
  const rateDisplay = formatRateSignificant(rateScaled, 8)
  const peg = getPegMetadata(corridor, snapshot)

  const grossOutputMinor = convertMinor(amountMinor, fromScaled, toScaled)
  if (grossOutputMinor <= 0n) {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'amount_too_small',
      message: 'Quoted output amount rounds to zero minor units.',
      param: 'amountMinor',
    })
  }

  const settlement = computeFeeMinor(grossOutputMinor, NETTING_FEE_BPS)
  const basisInrMinor = direction === 'FOREIGN_TO_INR' ? grossOutputMinor : amountMinor
  const whyThisPrice = computeWhyThisPrice({
    basisInrMinor,
    midMarketRate: rateDisplay,
    appliedRate: rateDisplay,
    peg,
    feeBps: NETTING_FEE_BPS,
  })

  return {
    corridor,
    direction,
    inputCurrency,
    outputCurrency,
    inputAmountMinor: toSafeNumber(amountMinor, 'inputAmountMinor'),
    midMarketRate: rateDisplay,
    appliedRate: rateDisplay,
    midMarketRateScaled: rateScaled.toString(),
    appliedRateScaled: rateScaled.toString(),
    hiddenMarkupBps: 0,
    grossOutputMinor: toSafeNumber(grossOutputMinor, 'grossOutputMinor'),
    netOutputMinor: toSafeNumber(settlement.netMinor, 'netOutputMinor'),
    nettingFeeBps: Number(NETTING_FEE_BPS),
    feeCurrency: outputCurrency,
    settlementFeeCurrency: outputCurrency,
    settlementFeeMinor: toSafeNumber(settlement.feeMinor, 'settlementFeeMinor'),
    feeMinor: toSafeNumber(settlement.feeMinor, 'feeMinor'),
    netMinor: toSafeNumber(settlement.netMinor, 'netMinor'),
    whyThisPrice,
    peg,
    providerAsOf: snapshot.providerAsOf,
    fetchedAt: snapshot.fetchedAt,
    stale: snapshot.stale,
    source: snapshot.source,
    attributionLabel: FX_ATTRIBUTION_LABEL,
    attributionUrl: FX_ATTRIBUTION_URL,
    disclaimer: FX_DISCLAIMER,
  }
}

/**
 * Returns ONLY real valid persisted `fx-snapshots` rows ordered chronologically (ascending).
 * Zero synthetic, interpolated, or randomly generated points (`P3-5`, `L-21`).
 */
export async function getFxHistory(
  payload: Payload,
  corridor: CorridorCurrency,
  limit = 30,
): Promise<FxHistoryResult> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
  const res = await payload.find({
    collection: 'fx-snapshots',
    sort: '-fetchedAt',
    limit: Math.min(250, safeLimit + 20),
    depth: 0,
    overrideAccess: false,
    context: { ...INTERNAL_CONTEXT },
  })

  const validHydrated: FxSnapshotData[] = []
  for (const doc of res.docs) {
    const hydrated = hydrateSnapshot(doc)
    if (!hydrated) {
      console.warn(`[fx] Skipping corrupted fx-snapshots row in history (id=${String(doc.id)}).`)
      continue
    }
    validHydrated.push(hydrated)
    if (validHydrated.length >= safeLimit) break
  }

  // Order ascending chronologically for charting.
  validHydrated.sort((a, b) => Date.parse(a.fetchedAt) - Date.parse(b.fetchedAt))

  const points: FxHistoryPoint[] = validHydrated.map((hydrated) => {
    const foreignPerUsd = hydrated.unitsPerUsdScaled[corridor]
    const inrPerUsd = hydrated.unitsPerUsdScaled.INR
    const fToInrScaled = computeCrossRateScaled(foreignPerUsd, inrPerUsd)
    const inrToFScaled = computeCrossRateScaled(inrPerUsd, foreignPerUsd)
    return {
      providerAsOf: hydrated.providerAsOf,
      fetchedAt: hydrated.fetchedAt,
      stale: hydrated.stale,
      source: hydrated.source,
      foreignToInr: formatRateSignificant(fToInrScaled, 8),
      inrToForeign: formatRateSignificant(inrToFScaled, 8),
      foreignPerUsd: hydrated.rates[corridor],
      inrPerUsd: hydrated.rates.INR,
    }
  })

  const latestHydrated = validHydrated.length > 0 ? validHydrated[validHydrated.length - 1] : null
  const peg = getPegMetadata(corridor, latestHydrated ?? undefined)
  const count = points.length
  const insufficientData = count < 2
  const message =
    count === 0
      ? 'No live FX snapshots have been recorded yet. History builds honestly as snapshots are fetched.'
      : count === 1
        ? 'Only 1 live FX snapshot recorded so far. At least 2 snapshots are needed to plot a trend.'
        : `Showing ${count} persisted FX snapshots in ascending chronological order.`

  return {
    corridor,
    count,
    insufficientData,
    message,
    points,
    peg,
    source: FX_SOURCE_NAME,
    attributionLabel: FX_ATTRIBUTION_LABEL,
    attributionUrl: FX_ATTRIBUTION_URL,
    disclaimer: FX_DISCLAIMER,
  }
}
