/**
 * Pure BigInt minor-unit money math library.
 * Zero IEEE-754 floating-point arithmetic is used in any money path.
 */

export const SUPPORTED_CURRENCIES = ['INR', 'AED', 'SGD', 'SAR', 'IDR'] as const
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number]

export const CORRIDOR_CURRENCIES = ['AED', 'SGD', 'SAR', 'IDR'] as const
export type CorridorCurrency = (typeof CORRIDOR_CURRENCIES)[number]

export const CURRENCY_DECIMALS: Readonly<Record<CurrencyCode, number>> = {
  INR: 2,
  AED: 2,
  SGD: 2,
  SAR: 2,
  IDR: 2,
}

/** 10^12 fixed-point rational scale preserving >= 6 sig figs even on IDR (0.005604...). */
export const RATE_SCALE = 1_000_000_000_000n
export const RATE_SCALE_DECIMALS = 12

/** Unified safe minor-unit caps (generous for IDR; well within Number.MAX_SAFE_INTEGER). */
export const MAX_AMOUNT_MINOR_BY_CURRENCY: Readonly<Record<CurrencyCode, bigint>> = {
  INR: 100_000_000_000n, // ₹1,00,00,00,000.00 (1 billion INR)
  AED: 100_000_000_000n, // AED 1,000,000,000.00
  SGD: 100_000_000_000n, // SGD 1,000,000,000.00
  SAR: 100_000_000_000n, // SAR 1,000,000,000.00
  IDR: 100_000_000_000_000n, // IDR 1,000,000,000,000.00 (1 trillion IDR)
}

export const CURRENCY_SYMBOLS: Readonly<Record<CurrencyCode, string>> = {
  INR: '₹',
  AED: 'AED ',
  SGD: 'S$',
  SAR: 'SAR ',
  IDR: 'Rp ',
}

export function isCurrencyCode(value: string): value is CurrencyCode {
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(value)
}

export function isCorridorCurrency(value: string): value is CorridorCurrency {
  return (CORRIDOR_CURRENCIES as readonly string[]).includes(value)
}

/**
 * Exact integer HALF_UP division: rounds halves away from zero.
 * Uses exact remainder comparison (2 * |rem| >= |den|) to avoid even/odd truncation bugs.
 */
export function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new RangeError('Division by zero in roundHalfUpDiv')
  }
  const negative = (numerator < 0n) !== (denominator < 0n)
  const absNum = numerator < 0n ? -numerator : numerator
  const absDen = denominator < 0n ? -denominator : denominator
  const quotient = absNum / absDen
  const remainder = absNum % absDen
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient
  if (rounded === 0n) return 0n
  return negative ? -rounded : rounded
}

/** Parse a decimal string (e.g. "3.6725", "92.470696") into a BigInt scaled by 10^scaleDecimals. */
export function parseDecimalToScaled(raw: string, scaleDecimals = RATE_SCALE_DECIMALS): bigint {
  const cleaned = raw.trim().replaceAll(',', '')
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
    throw new RangeError(`Invalid positive decimal string: ${raw}`)
  }
  const [intPart, fracPart = ''] = cleaned.split('.')
  if (fracPart.length <= scaleDecimals) {
    return BigInt(intPart + fracPart.padEnd(scaleDecimals, '0'))
  }
  const kept = fracPart.slice(0, scaleDecimals)
  const nextDigit = Number(fracPart[scaleDecimals])
  const base = BigInt(intPart + kept)
  return nextDigit >= 5 ? base + 1n : base
}

/** Format a scaled BigInt back to a trimmed decimal string with >= minSigFigs when needed. */
export function formatScaled(
  scaled: bigint,
  scaleDecimals = RATE_SCALE_DECIMALS,
  maxFractionDigits = 8,
): string {
  const negative = scaled < 0n
  const abs = negative ? -scaled : scaled
  const divisor = 10n ** BigInt(scaleDecimals)
  const intPart = abs / divisor
  const fracRaw = (abs % divisor).toString().padStart(scaleDecimals, '0')
  const clipped = fracRaw.slice(0, maxFractionDigits).replace(/0+$/, '')
  const prefix = negative ? '-' : ''
  return clipped.length > 0 ? `${prefix}${intPart}.${clipped}` : `${prefix}${intPart}`
}

/** Strict decimal string -> integer minor units (zero float multiplication). */
export function toMinorUnits(raw: string, decimals = 2): bigint {
  const cleaned = raw.trim().replaceAll(',', '').replaceAll(' ', '')
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
    throw new RangeError(`Invalid monetary amount: ${raw}`)
  }
  const [intPart, fracPart = ''] = cleaned.split('.')
  if (fracPart.length > decimals) {
    throw new RangeError(`Amount has more than ${decimals} decimal places: ${raw}`)
  }
  return BigInt(intPart + fracPart.padEnd(decimals, '0'))
}

/** Convert integer minor units safely into a JS number for JSON payloads / Payload integer fields. */
export function toSafeNumber(value: bigint, label = 'amountMinor'): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError(`${label} exceeds Number.MAX_SAFE_INTEGER: ${value.toString()}`)
  }
  return Number(value)
}

/** Ensure a JS number is a finite safe integer and return it as BigInt. */
export function assertSafeMinor(value: number, label = 'amountMinor'): bigint {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer`)
  }
  return BigInt(value)
}

/**
 * USD-bridged currency conversion using scaled BigInt rates (`units of currency per 1 USD`).
 * Example: AED 20,000 -> INR uses fromPerUsdScaled = 3.6725 * 1e12, toPerUsdScaled = 92.470696 * 1e12.
 * Formula: roundHalfUp(amountMinor * toPerUsdScaled / fromPerUsdScaled).
 */
export function convertMinor(
  amountMinor: bigint,
  fromPerUsdScaled: bigint,
  toPerUsdScaled: bigint,
): bigint {
  if (fromPerUsdScaled <= 0n || toPerUsdScaled <= 0n) {
    throw new RangeError('Exchange rates must be strictly positive')
  }
  return roundHalfUpDiv(amountMinor * toPerUsdScaled, fromPerUsdScaled)
}

/** Compute scaled INR-per-1-foreign-unit rate via USD bridge: (inrPerUsd / foreignPerUsd) * RATE_SCALE. */
export function computeCrossRateScaled(fromPerUsdScaled: bigint, toPerUsdScaled: bigint): bigint {
  if (fromPerUsdScaled <= 0n || toPerUsdScaled <= 0n) {
    throw new RangeError('Exchange rates must be strictly positive')
  }
  return roundHalfUpDiv(toPerUsdScaled * RATE_SCALE, fromPerUsdScaled)
}

/** Convert minor units using a direct scaled exchange rate (`toPerFrom * RATE_SCALE`). */
export function convertByRateScaled(amountMinor: bigint, rateScaled: bigint): bigint {
  if (rateScaled <= 0n) {
    throw new RangeError('rateScaled must be strictly positive')
  }
  return roundHalfUpDiv(amountMinor * rateScaled, RATE_SCALE)
}

/** Inverse conversion using a direct scaled exchange rate (`amountInTo -> fromMinor`). */
export function convertByRateInverseScaled(targetMinor: bigint, rateScaled: bigint): bigint {
  if (rateScaled <= 0n) {
    throw new RangeError('rateScaled must be strictly positive')
  }
  return roundHalfUpDiv(targetMinor * RATE_SCALE, rateScaled)
}

function groupDigitsIndian(digits: string): string {
  if (digits.length <= 3) return digits
  const tail = digits.slice(-3)
  let head = digits.slice(0, -3)
  const parts: string[] = []
  while (head.length > 2) {
    parts.unshift(head.slice(-2))
    head = head.slice(0, -2)
  }
  if (head.length > 0) parts.unshift(head)
  return `${parts.join(',')},${tail}`
}

function groupDigitsStandard(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Exact string-based formatting of minor units without float conversion. */
export function formatMinor(amountMinor: bigint | number, currency: CurrencyCode): string {
  const value = typeof amountMinor === 'bigint' ? amountMinor : assertSafeMinor(amountMinor)
  const decimals = CURRENCY_DECIMALS[currency]
  const negative = value < 0n
  const abs = negative ? -value : value
  const divisor = 10n ** BigInt(decimals)
  const wholeRaw = (abs / divisor).toString()
  const fracRaw = (abs % divisor).toString().padStart(decimals, '0')
  const grouped = currency === 'INR' ? groupDigitsIndian(wholeRaw) : groupDigitsStandard(wholeRaw)
  const sign = negative ? '-' : ''
  return `${sign}${CURRENCY_SYMBOLS[currency]}${grouped}.${fracRaw}`
}

/** Exact plain numeric string (e.g. "503584.46") without symbol or grouping. */
export function minorToDecimalString(amountMinor: bigint | number, decimals = 2): string {
  const value = typeof amountMinor === 'bigint' ? amountMinor : assertSafeMinor(amountMinor)
  const negative = value < 0n
  const abs = negative ? -value : value
  const divisor = 10n ** BigInt(decimals)
  const whole = (abs / divisor).toString()
  const frac = (abs % divisor).toString().padStart(decimals, '0')
  return `${negative ? '-' : ''}${whole}.${frac}`
}
