/**
 * Canonical basis-point fee, benchmark, and NRI export-invoice yield module (D-004, D-007, D-012).
 * Single source of truth reused across quotes, orders, matches, invoices, receipts, and benchmark API.
 */
import { roundHalfUpDiv, toSafeNumber } from './money'

export const BPS_DENOMINATOR = 10_000n

/** Netting spread: 0.40% (40 bps) per deck Slide 7 & Slide 9. */
export const NETTING_FEE_BPS = 40n
/** SMB export-invoice origination fee: 1.50% (150 bps) per deck Slide 7. */
export const INVOICE_FEE_BPS = 150n
/** Traditional SWIFT benchmark cost: 4.20% (420 bps) per deck Slide 9. */
export const SWIFT_FEE_BPS = 420n
/** Legacy remit wallet benchmark cost: 6.36% (636 bps) per deck Slide 9. */
export const LEGACY_FEE_BPS = 636n

/** Official fixed USD currency pegs (D-004). */
export const AED_USD_PEG = 3.6725
export const SAR_USD_PEG = 3.75
export const AED_USD_PEG_STR = '3.6725'
export const SAR_USD_PEG_STR = '3.75'

/** Default benchmark principal: ₹5,00,000.00 = 50,000,000 paise (D-007). */
export const DEFAULT_BENCHMARK_INR_MINOR = 50_000_000n

/** Annualized NRI export-invoice yield range (9%–11%) and default 30-day tenor. */
export const MIN_NRI_YIELD_BPS = 900n
export const MAX_NRI_YIELD_BPS = 1100n
export const DEFAULT_NRI_YIELD_BPS = 1000n
export const DEFAULT_INVOICE_TENOR_DAYS = 30n
export const DAYS_IN_YEAR = 365n

/**
 * Exact HALF_UP fee calculation: `feeMinor = roundHalfUp(grossMinor * bps / 10_000)`,
 * guaranteeing `grossMinor === netMinor + feeMinor`.
 */
export function computeFeeMinor(
  grossMinor: bigint,
  bps: bigint,
): { grossMinor: bigint; feeMinor: bigint; netMinor: bigint; bps: bigint } {
  if (grossMinor < 0n) {
    throw new RangeError('grossMinor must be non-negative')
  }
  if (bps < 0n || bps > BPS_DENOMINATOR) {
    throw new RangeError('bps must be within [0, 10000]')
  }
  const feeMinor = roundHalfUpDiv(grossMinor * bps, BPS_DENOMINATOR)
  return {
    grossMinor,
    feeMinor,
    netMinor: grossMinor - feeMinor,
    bps,
  }
}

/**
 * Cumulative delta-rounding fee for partial fills.
 * Guarantees `sum(computeDeltaFeeMinor(filled[i-1], filled[i], bps)) === computeFeeMinor(total, bps).feeMinor`
 * with zero paise drift across arbitrary partial-fill partitions.
 */
export function computeDeltaFeeMinor(
  prevFilledMinor: bigint,
  newFilledMinor: bigint,
  bps: bigint,
): bigint {
  if (prevFilledMinor < 0n || newFilledMinor < prevFilledMinor) {
    throw new RangeError('Invalid partial-fill progression')
  }
  if (bps < 0n || bps > BPS_DENOMINATOR) {
    throw new RangeError('bps must be within [0, 10000]')
  }
  const beforeFee = roundHalfUpDiv(prevFilledMinor * bps, BPS_DENOMINATOR)
  const afterFee = roundHalfUpDiv(newFilledMinor * bps, BPS_DENOMINATOR)
  return afterFee - beforeFee
}

/**
 * Cumulative delta-rounding principal release for foreign pool side during partial fills.
 * Guarantees exact release of `totalForeignMinor` once `newFilledInrMinor === totalInrMinor`.
 */
export function computeDeltaProportionalMinor(
  prevFilledRefMinor: bigint,
  newFilledRefMinor: bigint,
  totalRefMinor: bigint,
  totalTargetMinor: bigint,
): bigint {
  if (
    prevFilledRefMinor < 0n ||
    newFilledRefMinor < prevFilledRefMinor ||
    totalRefMinor <= 0n ||
    newFilledRefMinor > totalRefMinor ||
    totalTargetMinor < 0n
  ) {
    throw new RangeError('Invalid proportional partial-fill arguments')
  }
  const before = roundHalfUpDiv(prevFilledRefMinor * totalTargetMinor, totalRefMinor)
  const after = roundHalfUpDiv(newFilledRefMinor * totalTargetMinor, totalRefMinor)
  return after - before
}

/**
 * 30-day NRI export-invoice simple interest yield (D-012):
 * `roundHalfUp(principalMinor * annualYieldBps * tenorDays / (365 * 10_000))`
 * Explicitly separated from the 1.50% (150 bps) SMB origination fee.
 */
export function computeYieldMinor(
  principalMinor: bigint,
  annualYieldBps: bigint = DEFAULT_NRI_YIELD_BPS,
  tenorDays: bigint = DEFAULT_INVOICE_TENOR_DAYS,
): bigint {
  if (principalMinor < 0n) {
    throw new RangeError('principalMinor must be non-negative')
  }
  if (annualYieldBps < 0n || annualYieldBps > BPS_DENOMINATOR) {
    throw new RangeError('annualYieldBps must be within [0, 10000]')
  }
  if (tenorDays <= 0n) {
    throw new RangeError('tenorDays must be positive')
  }
  return roundHalfUpDiv(principalMinor * annualYieldBps * tenorDays, DAYS_IN_YEAR * BPS_DENOMINATOR)
}

export function computeInvoiceBreakdown(
  grossMinor: bigint,
  yieldBps: bigint = DEFAULT_NRI_YIELD_BPS,
  tenorDays: bigint = DEFAULT_INVOICE_TENOR_DAYS,
) {
  if (grossMinor <= 0n) {
    throw new RangeError('Invoice grossMinor must be positive')
  }
  if (yieldBps < MIN_NRI_YIELD_BPS || yieldBps > MAX_NRI_YIELD_BPS) {
    throw new RangeError('yieldBps must be within 900..1100 (9%–11% annualized)')
  }
  const origination = computeFeeMinor(grossMinor, INVOICE_FEE_BPS)
  const projectedYieldMinor = computeYieldMinor(grossMinor, yieldBps, tenorDays)
  return {
    grossInrMinor: origination.grossMinor,
    feeBps: Number(INVOICE_FEE_BPS),
    feeInrMinor: origination.feeMinor,
    netInrMinor: origination.netMinor,
    yieldBps: Number(yieldBps),
    tenorDays: Number(tenorDays),
    projectedYieldInrMinor: projectedYieldMinor,
  }
}

export interface BenchmarkResult {
  currency: 'INR'
  amountMinor: number
  roundingMode: 'HALF_UP'
  meshFeeBps: number
  swiftFeeBps: number
  legacyFeeBps: number
  meshFeeMinor: number
  swiftFeeMinor: number
  legacyFeeMinor: number
  meshNetMinor: number
  swiftNetMinor: number
  legacyNetMinor: number
  savedVsSwiftMinor: number
  savedVsLegacyMinor: number
  hiddenFxMarkupBps: number
  estimatedMeshSeconds: string
  estimatedSwiftDays: string
  estimatedLegacyDays: string
  simulated: true
}

/**
 * Exact corridor cost benchmark. On ₹5,00,000 (50,000,000 paise):
 * - Mesh 0.40%:   ₹2,000  (200,000 paise)
 * - SWIFT 4.20%:  ₹21,000 (2,100,000 paise)  -> save ₹19,000 (1,900,000 paise)
 * - Legacy 6.36%: ₹31,800 (3,180,000 paise)  -> save ₹29,800 (2,980,000 paise)
 */
export function computeBenchmark(
  amountMinor: bigint = DEFAULT_BENCHMARK_INR_MINOR,
  meshFeeBps: bigint = NETTING_FEE_BPS,
): BenchmarkResult {
  if (amountMinor <= 0n) {
    throw new RangeError('Benchmark amountMinor must be positive')
  }
  const mesh = computeFeeMinor(amountMinor, meshFeeBps)
  const swift = computeFeeMinor(amountMinor, SWIFT_FEE_BPS)
  const legacy = computeFeeMinor(amountMinor, LEGACY_FEE_BPS)
  return {
    currency: 'INR',
    amountMinor: toSafeNumber(amountMinor, 'amountMinor'),
    roundingMode: 'HALF_UP',
    meshFeeBps: Number(meshFeeBps),
    swiftFeeBps: Number(SWIFT_FEE_BPS),
    legacyFeeBps: Number(LEGACY_FEE_BPS),
    meshFeeMinor: toSafeNumber(mesh.feeMinor, 'meshFeeMinor'),
    swiftFeeMinor: toSafeNumber(swift.feeMinor, 'swiftFeeMinor'),
    legacyFeeMinor: toSafeNumber(legacy.feeMinor, 'legacyFeeMinor'),
    meshNetMinor: toSafeNumber(mesh.netMinor, 'meshNetMinor'),
    swiftNetMinor: toSafeNumber(swift.netMinor, 'swiftNetMinor'),
    legacyNetMinor: toSafeNumber(legacy.netMinor, 'legacyNetMinor'),
    savedVsSwiftMinor: toSafeNumber(swift.feeMinor - mesh.feeMinor, 'savedVsSwiftMinor'),
    savedVsLegacyMinor: toSafeNumber(legacy.feeMinor - mesh.feeMinor, 'savedVsLegacyMinor'),
    hiddenFxMarkupBps: 0,
    estimatedMeshSeconds: '1.4 secs (simulated target)',
    estimatedSwiftDays: '3–5 days',
    estimatedLegacyDays: '2–4 days',
    simulated: true,
  }
}
