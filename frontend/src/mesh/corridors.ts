import { format } from './amounts'
export type Corridor = {
  name: string
  currency: string
  flag: string
  rail: string
  credit: string
  phase: string
  rate: number
  feeBps: number
  bufferPercent: number
  floating: boolean
  amounts: string[]
  foreignPool: number
  indiaPool: number
  treasury: number
}
export function calculate(foreign: number, invoice: number, c: Corridor) {
  const transfer = convert(foreign, c),
    reserve = Math.ceil((transfer * c.bufferPercent) / 100),
    fees = [c.feeBps, 420, 636].map((bps) => Math.round((transfer * bps) / 10000))
  return {
    transfer,
    reserve,
    matched: Math.min(transfer, invoice),
    gap: Math.abs(transfer - invoice) + reserve,
    fees,
    swift: fees[1] - fees[0],
    legacy: fees[2] - fees[0],
  }
}
export const quote = (c: Corridor) => `1 ${c.currency} = ₹${c.rate.toFixed(c.rate < 1 ? 3 : 2)}`
export function convert(amount: number, c: Corridor) {
  return Math.round((amount * Math.round(c.rate * 1000)) / 1000)
}
export function sample(c: Corridor, index: number) {
  return c.amounts.map((amount, i) =>
    format(Number(amount.replaceAll(',', '')) * (index % 2 === i ? 1 : i === 0 ? 0.8 : 0.7)),
  )
}
