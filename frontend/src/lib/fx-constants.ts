/**
 * Client- and server-safe FX display constants & simulation disclosures.
 * Provider fetch URL and literal host name stay strictly in server-only `src/lib/fx-service.ts`.
 */

export const FX_DISCLAIMER = 'Indicative live rate, not executable'
export const FX_LOCK_NOTE =
  'Simulated rate lock honors this indicative quote for 60 seconds; no real bank FX trade executes.'
export const FX_ATTRIBUTION_LABEL = 'Rates By Exchange Rate API'
export const FX_ATTRIBUTION_URL = 'https://www.exchangerate-api.com'
export const FX_CACHE_TTL_DEFAULT_MS = 3_600_000
export const FX_LOCK_DURATION_MS = 60_000

export const SIMULATED_EFIRA_DISCLAIMER =
  'Simulated e-FIRA — prototype document only, not a real bank/AD certificate.'
export const SIMULATED_RECEIPT_DISCLAIMER =
  'Simulated receipt — prototype record only, no real bank settlement or FX trade occurred.'

export const FX_PEG_AUTHORITY = {
  AED: 'Central Bank of the UAE (Deck Slide 4)',
  SAR: 'Saudi Central Bank (SAMA) peg since June 1986',
} as const
