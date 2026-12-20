/**
 * Pure BigInt-safe monetary parsing and display helpers.
 * Kept dependency-free so standalone Node checks (e.g. `checks/wallet.mjs`) can import it directly.
 */
export const defaults = ['20,000', '5,00,000']

export const RATE_SCALE_DECIMALS = 12
export const RATE_SCALE = 1_000_000_000_000n

export const CURRENCY_MAX_MINOR: Readonly<Record<string, bigint>> = {
  INR: 100_000_000_000n,
  AED: 100_000_000_000n,
  SGD: 100_000_000_000n,
  SAR: 100_000_000_000n,
  IDR: 100_000_000_000_000n,
}

export const CURRENCY_PREFIX: Readonly<Record<string, string>> = {
  INR: '₹',
  AED: 'AED ',
  SGD: 'S$',
  SAR: 'SAR ',
  IDR: 'Rp ',
}

export function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError('Division by zero')
  const negative = (numerator < 0n) !== (denominator < 0n)
  const absNum = numerator < 0n ? -numerator : numerator
  const absDen = denominator < 0n ? -denominator : denominator
  const quotient = absNum / absDen
  const remainder = absNum % absDen
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient
  if (rounded === 0n) return 0n
  return negative ? -rounded : rounded
}

function groupIndian(digits: string): string {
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

function groupStandard(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Exact integer minor-unit parser (zero float multiplication). Returns 0n if invalid or out of cap. */
export function parseMinorBigInt(raw: string, currency = 'INR'): bigint {
  const s = raw.trim()
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(s)) {
    return 0n
  }
  const cleaned = s.replaceAll(',', '')
  const [intPart, fracPart = ''] = cleaned.split('.')
  const minor = BigInt(intPart + fracPart.padEnd(2, '0'))
  if (minor <= 0n) return 0n
  const cap = CURRENCY_MAX_MINOR[currency] ?? CURRENCY_MAX_MINOR.INR
  return minor <= cap ? minor : 0n
}

export function isOverCurrencyCap(raw: string, currency = 'INR'): boolean {
  const s = raw.trim()
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(s)) {
    return false
  }
  const cleaned = s.replaceAll(',', '')
  const [intPart, fracPart = ''] = cleaned.split('.')
  const minor = BigInt(intPart + fracPart.padEnd(2, '0'))
  const cap = CURRENCY_MAX_MINOR[currency] ?? CURRENCY_MAX_MINOR.INR
  return minor > cap
}

/** Format integer minor units as grouped decimal string without currency symbol (exact BigInt). */
export function formatMinorNumber(minor: number | bigint, currency = 'INR'): string {
  const value = typeof minor === 'bigint' ? minor : BigInt(Math.trunc(minor))
  const neg = value < 0n
  const abs = neg ? -value : value
  const whole = (abs / 100n).toString()
  const frac = (abs % 100n).toString().padStart(2, '0')
  const grouped = currency === 'INR' ? groupIndian(whole) : groupStandard(whole)
  const suffix = frac === '00' ? '' : `.${frac}`
  return `${neg ? '-' : ''}${grouped}${suffix}`
}

/** Format integer minor units with currency symbol and exact `.00` decimals (exact BigInt). */
export function formatMoneyExact(minor: number | bigint, currency: string): string {
  const value = typeof minor === 'bigint' ? minor : BigInt(Math.trunc(minor))
  const neg = value < 0n
  const abs = neg ? -value : value
  const whole = (abs / 100n).toString()
  const frac = (abs % 100n).toString().padStart(2, '0')
  const grouped = currency === 'INR' ? groupIndian(whole) : groupStandard(whole)
  const prefix = CURRENCY_PREFIX[currency] ?? `${currency} `
  return `${neg ? '-' : ''}${prefix}${grouped}.${frac}`
}

/** Format integer minor units with currency symbol, omitting `.00` when whole for compact UI metrics. */
export function formatMoneyCompact(minor: number | bigint, currency: string): string {
  const value = typeof minor === 'bigint' ? minor : BigInt(Math.trunc(minor))
  const neg = value < 0n
  const abs = neg ? -value : value
  const whole = (abs / 100n).toString()
  const frac = (abs % 100n).toString().padStart(2, '0')
  const grouped = currency === 'INR' ? groupIndian(whole) : groupStandard(whole)
  const prefix = CURRENCY_PREFIX[currency] ?? `${currency} `
  return `${neg ? '-' : ''}${prefix}${grouped}${frac === '00' ? '' : `.${frac}`}`
}

export function formatBpsPercent(bps: number): string {
  const whole = Math.floor(bps / 100)
  const frac = String(Math.abs(bps % 100)).padStart(2, '0')
  return `${whole}.${frac}%`
}

export function convertByRateScaledBigInt(amountMinor: bigint, rateScaled: bigint): bigint {
  if (amountMinor <= 0n || rateScaled <= 0n) return 0n
  return roundHalfUpDiv(amountMinor * rateScaled, RATE_SCALE)
}

export function computeFeeBigInt(grossMinor: bigint, bps: bigint): { feeMinor: bigint; netMinor: bigint } {
  const feeMinor = roundHalfUpDiv(grossMinor * bps, 10_000n)
  return { feeMinor, netMinor: grossMinor - feeMinor }
}

export function computeYield30DayBigInt(
  principalMinor: bigint,
  annualBps: bigint,
  tenorDays = 30n,
): bigint {
  if (principalMinor <= 0n) return 0n
  return roundHalfUpDiv(principalMinor * annualBps * tenorDays, 365n * 10_000n)
}

export function formatUtcDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return '—'
  return d.toISOString().slice(0, 10)
}

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return '—'
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

export function formatUtcDateTimeSeconds(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return '—'
  return `${d.toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

/** Legacy-compatible exports used by `checks/wallet.mjs` & `checks/ledger.mjs`. */
export const format = (n: number) =>
  n.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })
export const rupees = (paise: number | bigint) => formatMoneyCompact(paise, 'INR')
export function parse(s: string): number {
  const minor = parseMinorBigInt(s, 'INR')
  return minor > BigInt(Number.MAX_SAFE_INTEGER) ? 0 : Number(minor)
}

/** Format minimum foreign amount that converts to at least 1 paise (₹0.01) using scaled rate. */
export function minForeignForOnePaise(currency: string, rateScaledStr: string): string {
  try {
    const rateScaled = BigInt(rateScaledStr)
    if (rateScaled <= 0n) return `1 ${currency}`
    // Need roundHalfUp(amountMinor * rateScaled / 1e12) >= 1 => amountMinor >= ceil(0.5e12 / rateScaled)
    const num = RATE_SCALE / 2n
    const minMinor = (num + rateScaled - 1n) / rateScaled
    const clamped = minMinor > 0n ? minMinor : 1n
    return `${formatMinorNumber(clamped, currency)} ${currency}`
  } catch {
    return `1 ${currency}`
  }
}

export function formatCurrencyCap(currency: string): string {
  const cap = CURRENCY_MAX_MINOR[currency] ?? CURRENCY_MAX_MINOR.INR
  return formatMinorNumber(cap, currency)
}

export function formatCsvSafe(cell: string): string {
  const needsQuote = /[",\n\r]/.test(cell)
  const neutralized = /^[=+\-@]/.test(cell) ? `'${cell}` : cell
  return needsQuote ? `"${neutralized.replaceAll('"', '""')}"` : neutralized
}

/** Clean reference truncation with ellipsis (never mid-token chop without indicator). */
export function shortRef(ref: string, maxLen = 18): string {
  if (!ref) return '—'
  return ref.length > maxLen ? `${ref.slice(0, maxLen - 2)}…` : ref
}
