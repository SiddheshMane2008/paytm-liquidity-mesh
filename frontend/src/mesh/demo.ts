// Temporary browser-only demo adapter. A persona is not an authentication boundary.
export type Persona = { id: string; name: string; role: 'NRI' | 'Business'; home: number }
export function demoUser(role: Persona['role'], home: number): Persona {
  return { id: role, name: role === 'NRI' ? 'Demo NRI user' : 'Demo business owner', role, home }
}
export function currentPersona(): Persona | null {
  return JSON.parse(sessionStorage.getItem('mesh:persona') || 'null')
}
export function choosePersona(p: Persona | null) {
  if (p) sessionStorage.setItem('mesh:persona', JSON.stringify(p))
  else sessionStorage.removeItem('mesh:persona')
}
export function demoProfile(email: string, create?: Omit<Persona, 'id'>): Persona {
  const key = 'mesh:alias:' + email.trim().toLowerCase()
  const saved = sessionStorage.getItem(key)
  if (create) {
    if (saved) throw Error('This demo email is in use. Choose Log in instead.')
    const p = { ...create, id: crypto.randomUUID() }
    sessionStorage.setItem(key, JSON.stringify(p))
    return p
  }
  if (!saved) throw Error('No demo profile here yet. Sign up or choose a demo account.')
  return JSON.parse(saved)
}
import { format, parse } from './amounts'
import type { Corridor } from './corridors'
export type Money = Record<string, number>
export type Entry = { ref: string; at: string; type: string; delta: Money; fee?: string }
export type Wallet = { balance: Money; entries: Entry[] }
export const cash = (code: string, n: number) => `${code} ${format(n / 100)}`
export const walletKey = (user: Persona) => 'mesh:wallet:' + user.id
export function readWallet(user: Persona | null, markets: Corridor[]): Wallet {
  const saved = user && sessionStorage.getItem(walletKey(user))
  if (saved) return JSON.parse(saved)
  const balance: Money = { INR: 50000000 }
  for (const c of markets) balance[c.currency] = parse(c.amounts[0]) * 2
  return {
    balance,
    entries: [
      {
        ref: 'OPEN-' + (user?.id.slice(0, 6) || 'guest'),
        type: 'Opening balance',
        at: new Date().toISOString(),
        delta: balance,
      },
    ],
  }
}
export function post(wallet: Wallet, entry: Entry): Wallet {
  if (wallet.entries.some((e) => e.ref === entry.ref)) return wallet
  const balance = { ...wallet.balance }
  for (const [currency, n] of Object.entries(entry.delta)) {
    const next = balance[currency] + n
    if (!Number.isSafeInteger(next) || next < 0 || n === 0)
      throw Error('Check your balance and amount.')
    balance[currency] = next
  }
  return { balance, entries: [entry, ...wallet.entries] }
}
export function record(
  user: Persona,
  markets: Corridor[],
  type: string,
  delta: Money,
  ref: string = crypto.randomUUID(),
  fee?: string,
) {
  const wallet = post(readWallet(user, markets), {
    type,
    delta,
    ref,
    fee,
    at: new Date().toISOString(),
  })
  sessionStorage.setItem(walletKey(user), JSON.stringify(wallet))
  return wallet
}
export const rateOf = (markets: Corridor[], code: string) =>
  markets.find((m) => m.currency === code)?.rate ?? 1
export const totalINR = (wallet: Wallet, markets: Corridor[]) =>
  Object.entries(wallet.balance).reduce(
    (sum, [code, n]) => sum + Math.round(n * rateOf(markets, code)),
    0,
  )
export function download(name: string, text: string) {
  const a = document.createElement('a')
  a.download = name
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1500)
}

export async function send(action: string, currency: string, details = {}) {
  const response = await fetch('/mesh-api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currency, action, ...details }),
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw Error('Sync failed')
  return response.json()
}
export const draftKey = (user: Persona, c: Corridor, type: string) =>
  `mesh:draft:${user.id}:${c.currency}:${type}`
export function readDraft<T>(key: string, initial: T): T {
  return JSON.parse(sessionStorage.getItem(key) || 'null') ?? initial
}
export function saveDraft<T>(key: string, value: T) {
  sessionStorage.setItem(key, JSON.stringify(value))
}
export function clearDemo() {
  for (const key of Object.keys(sessionStorage))
    if (key.startsWith('mesh:draft:') || key.startsWith('mesh:wallet:'))
      sessionStorage.removeItem(key)
}
