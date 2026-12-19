import { calculate, convert, type Corridor } from './corridors'
// All amounts are integer minor units. Queue remainders are INR paise.
type Order = {
  id: string
  corridor: string
  amount: number
  side: string
  remaining: number
  created_at: string
  status: string
}
type Row = Record<string, string | number>
export type Ledger = {
  orders: Order[]
  matches: Row[]
  transactions: Row[]
  invoices: Row[]
  receipts: Row[]
  shields: Row[]
  balances: Record<string, number>
  simulation: { currency: string; amounts: string[] } | null
}
export function resetDemoData(routes: Corridor[]): Ledger {
  const balances: Record<string, number> = {}
  for (const c of routes) {
    balances[c.currency] = 100 * c.foreignPool
    balances[c.currency + 'INR'] = 100 * c.indiaPool
    balances[c.currency + 'Buffer'] = 100 * c.treasury
  }
  return {
    orders: [],
    matches: [],
    transactions: [],
    invoices: [],
    receipts: [],
    shields: [],
    balances,
    simulation: null,
  }
}
function check(ok: unknown) {
  if (!ok) throw Error('Invalid operation')
}
function money(n: number) {
  check(Number.isSafeInteger(n) && n > 0 && n <= 99999999900)
}
export function operations(s: Ledger, c: Corridor) {
  const currency = c.currency,
    india = currency + 'INR',
    now = new Date().toISOString()
  const record = () => ({ id: crypto.randomUUID(), corridor: currency, created_at: now })
  function listOrders() {
    return s.orders.filter((o) => o.corridor === currency)
  }
  function createOrder(side: string, amount: number) {
    money(amount)
    check(side === currency || side === 'INR')
    const remaining = side === 'INR' ? amount : convert(amount, c)
    check(remaining > 0)
    const order = { ...record(), amount, side, remaining, status: 'pending' }
    s.orders.push(order)
    s.balances[side === 'INR' ? india : currency] += amount
    s.transactions.push({ ...record(), type: 'order', order: order.id, amount, side })
    return order
  }
  function runFifoMatch() {
    const queue = listOrders().filter((o) => o.remaining > 0)
    const result = []
    while (true) {
      const a = queue.find((o) => o.side === currency && o.remaining),
        b = queue.find((o) => o.side === 'INR' && o.remaining)
      if (!a || !b) break
      const amount = Math.min(a.remaining, b.remaining),
        before = a.remaining
      for (const o of [a, b]) {
        o.remaining -= amount
        o.status = o.remaining ? 'partial' : 'matched'
      }
      const total = convert(a.amount, c)
      const paid = (n: number) => Math.round(a.amount * ((total - n) / total))
      s.balances[currency] -= paid(a.remaining) - paid(before)
      s.balances[india] -= amount
      const match = {
        ...record(),
        foreignOrder: a.id,
        indiaOrder: b.id,
        amount,
        fee:
          Math.round(((total - a.remaining) * c.feeBps) / 10000) -
          Math.round(((total - before) * c.feeBps) / 10000),
        timeMs: 1400,
      }
      s.matches.push(match)
      s.transactions.push({ ...match, type: 'match' })
      result.push(match)
    }
    return result
  }
  function createInvoice(amount: number) {
    money(amount)
    const fee = Math.round((amount * 150) / 10000)
    const invoice = { ...record(), amount, fee, net: amount - fee, status: 'funded' }
    s.invoices.push(invoice)
    s.transactions.push({ ...invoice, type: 'invoice' })
    return invoice
  }
  function generateEFIRA(id: string) {
    check(s.invoices.some((x) => x.id === id && x.corridor === currency))
    const prior = s.receipts.find((x) => x.invoice === id)
    if (prior) return prior
    const receipt = { ...record(), invoice: id, label: 'Simulated e-FIRA' }
    s.receipts.push(receipt)
    return receipt
  }
  function startFxShield() {
    const shield = { ...record(), rate: c.rate, expires: Date.now() + 60000 }
    s.shields.push(shield)
    return shield
  }
  function simulate(foreign: number, invoice: number) {
    money(foreign)
    money(invoice)
    const result = calculate(foreign, invoice, c)
    check(result.transfer)
    s.simulation = {
      currency,
      amounts: [foreign, invoice].map((n) => (n / 100).toLocaleString('en-IN')),
    }
    return result
  }
  return {
    listOrders,
    createOrder,
    runFifoMatch,
    createInvoice,
    generateEFIRA,
    startFxShield,
    simulate,
    getPools: () => ({ foreign: s.balances[currency], india: s.balances[india] }),
    getBuffer: () => s.balances[currency + 'Buffer'],
    getTransactions: () => s.transactions.filter((t) => t.corridor === currency),
  }
}
