import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
registerHooks({
  resolve(specifier, context, next) {
    return next(
      ['./corridors', './amounts'].includes(specifier) ? specifier + '.ts' : specifier,
      context,
    )
  },
})
const { resetDemoData, operations } = await import('../src/mesh/ledger.ts')
const c = {
  currency: 'AED',
  rate: 25,
  feeBps: 40,
  foreignPool: 200000,
  indiaPool: 5000000,
  treasury: 1000000,
  bufferPercent: 0,
}
const state = resetDemoData([c]),
  ops = operations(state, c)
const quote = ops.simulate(2000000, 50000000)
assert.deepEqual([quote.swift, quote.legacy], [1900000, 2980000])
assert.equal(ops.getBuffer(), 100000000)
const a = ops.createOrder('AED', 10000),
  b = ops.createOrder('AED', 5000),
  x = ops.createOrder('INR', 100000)
assert.equal(ops.runFifoMatch()[0].amount, 100000)
assert.equal(a.status, 'partial')
assert.equal(a.remaining, 150000)
const y = ops.createOrder('INR', 275000)
assert.deepEqual(
  ops.runFifoMatch().map((m) => [m.foreignOrder, m.indiaOrder, m.amount]),
  [
    [a.id, y.id, 150000],
    [b.id, y.id, 125000],
  ],
)
assert.equal(
  ops.listOrders().every((o) => o.status === 'matched'),
  true,
)
assert.deepEqual(ops.getPools(), { foreign: 20000000, india: 500000000 })
assert.equal(ops.runFifoMatch().length, 0)
assert.throws(() => ops.createOrder('IDR', 500))
assert.throws(() => ops.createInvoice(-10))
const invoice = ops.createInvoice(50000000)
assert.equal(invoice.net, 49250000)
assert.equal(invoice.fee, 750000)
assert.throws(() => ops.generateEFIRA(x.id))
assert.equal(ops.generateEFIRA(invoice.id).id, ops.generateEFIRA(invoice.id).id)
const time = Date.now()
assert.ok(ops.startFxShield().expires >= time + 60000)
assert.equal(ops.getTransactions().length, 8)
console.log(
  'Ledger math, 4-order FIFO partial priority, pools, transactions, invoices, e-FIRA, eligibility, shield OK',
)
