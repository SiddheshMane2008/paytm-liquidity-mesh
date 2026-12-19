import { AED_USD_PEG, AED_USD_PEG_STR, SAR_USD_PEG, SAR_USD_PEG_STR } from './fees'
import {
  computeCrossRateScaled,
  parseDecimalToScaled,
  type CorridorCurrency,
} from './money'

/**
 * Explicit seeded indicative rates for P2 (NO live HTTP FX fetch in P2 — P3 plugs in open.er-api.com).
 * USD/INR illustrative baseline: 92.470696 (matches docs/AUDIT.md Section 3.4).
 * Fixed pegs override USD rates per D-004: AED = 3.6725, SAR = 3.75.
 */
export const SEEDED_INDICATIVE_USD_INR = '92.470696'
export const SEEDED_INDICATIVE_SOURCE = 'seeded_indicative'

export interface CorridorSeed {
  currency: CorridorCurrency
  name: string
  rail: string
  flag: string
  phase: string
  credit: string
  partnerLabel: string
  pegType: 'fixed' | 'floating'
  usdPegRate: number | null
  unitsPerUsd: string
  feeBps: number
  bufferPercent: number
  foreignPoolMinor: number
  indiaPoolMinor: number
  treasuryMinor: number
  exampleForeign: string
  label: string
}

export const CORRIDOR_SEEDS: readonly CorridorSeed[] = [
  {
    currency: 'AED',
    name: 'UAE',
    rail: 'Aani',
    flag: '🇦🇪',
    phase: '0–6 mo',
    credit: '30-day export credit · Tier-1 UAE bank partner',
    partnerLabel: 'Tier-1 UAE bank partner',
    pegType: 'fixed',
    usdPegRate: AED_USD_PEG,
    unitsPerUsd: AED_USD_PEG_STR,
    feeBps: 40,
    bufferPercent: 0,
    foreignPoolMinor: 20_000_000, // AED 200,000.00
    indiaPoolMinor: 500_000_000, // ₹50,00,000.00
    treasuryMinor: 100_000_000, // ₹10,00,000.00
    exampleForeign: '20,000',
    label: 'Transfer from UAE',
  },
  {
    currency: 'SGD',
    name: 'Singapore',
    rail: 'PayNow',
    flag: '🇸🇬',
    phase: '6–12 mo',
    credit: 'Tuition rails & SMB credit · Funding Societies',
    partnerLabel: 'Funding Societies',
    pegType: 'floating',
    usdPegRate: null,
    unitsPerUsd: '1.30',
    feeBps: 40,
    bufferPercent: 1,
    foreignPoolMinor: 8_000_000, // SGD 80,000.00
    indiaPoolMinor: 500_000_000, // ₹50,00,000.00
    treasuryMinor: 120_000_000, // ₹12,00,000.00
    exampleForeign: '6,000',
    label: 'Transfer from Singapore',
  },
  {
    currency: 'SAR',
    name: 'Saudi Arabia',
    rail: 'Local Soundbox',
    flag: '🇸🇦',
    phase: '12–24 mo',
    credit: 'Localized Soundbox & MSME credit · local telco JVs',
    partnerLabel: 'Local telco JVs',
    pegType: 'fixed',
    usdPegRate: SAR_USD_PEG,
    unitsPerUsd: SAR_USD_PEG_STR,
    feeBps: 40,
    bufferPercent: 1,
    foreignPoolMinor: 20_000_000, // SAR 200,000.00
    indiaPoolMinor: 500_000_000, // ₹50,00,000.00
    treasuryMinor: 100_000_000, // ₹10,00,000.00
    exampleForeign: '15,000',
    label: 'Transfer from Saudi Arabia',
  },
  {
    currency: 'IDR',
    name: 'Indonesia',
    rail: 'Local Soundbox',
    flag: '🇮🇩',
    phase: '12–24 mo',
    credit: 'Localized Soundbox & MSME credit · local telco JVs',
    partnerLabel: 'Local telco JVs',
    pegType: 'floating',
    usdPegRate: null,
    unitsPerUsd: '16500',
    feeBps: 40,
    bufferPercent: 2,
    foreignPoolMinor: 6_000_000_000, // IDR 60,000,000.00
    indiaPoolMinor: 500_000_000, // ₹50,00,000.00
    treasuryMinor: 150_000_000, // ₹15,00,000.00
    exampleForeign: '60,000,000',
    label: 'Transfer from Indonesia',
  },
] as const

export const SEEDED_INR_PER_USD_SCALED = parseDecimalToScaled(SEEDED_INDICATIVE_USD_INR)

export function getSeededIndicativeRates(seed: CorridorSeed): {
  indicativeUnitsPerUsdScaled: string
  indicativeInrRateScaled: string
} {
  const fromPerUsdScaled = parseDecimalToScaled(seed.unitsPerUsd)
  const inrRateScaled = computeCrossRateScaled(fromPerUsdScaled, SEEDED_INR_PER_USD_SCALED)
  return {
    indicativeUnitsPerUsdScaled: fromPerUsdScaled.toString(),
    indicativeInrRateScaled: inrRateScaled.toString(),
  }
}

export const DEMO_USERS = [
  {
    email: 'nri.demo@example.com',
    password: process.env.DEMO_USER_PASSWORD || 'DemoPass!2026',
    role: 'NRI' as const,
    displayName: 'Aarav Demo (NRI)',
    homeCorridor: 'AED' as const,
    openingBalances: {
      INR: 50_000_000, // ₹5,00,000.00
      AED: 2_500_000, // AED 25,000.00
      SGD: 200_000, // SGD 2,000.00
      SAR: 500_000, // SAR 5,000.00
      IDR: 2_000_000_000, // IDR 20,000,000.00
    },
  },
  {
    email: 'smb.demo@example.com',
    password: process.env.DEMO_USER_PASSWORD || 'DemoPass!2026',
    role: 'SMB' as const,
    displayName: 'Meera Exports Demo (SMB)',
    homeCorridor: 'AED' as const,
    openingBalances: {
      INR: 50_000_000, // ₹5,00,000.00
      AED: 1_000_000, // AED 10,000.00
    },
  },
] as const
