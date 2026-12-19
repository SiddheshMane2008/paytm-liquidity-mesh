import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
registerHooks({
  resolve(s, c, n) {
    return n(s === './amounts' ? s + '.ts' : s, c)
  },
})
const { post } = await import('../src/mesh/demo.ts')
let wallet = { balance: { INR: 0, AED: 0, SGD: 0 }, entries: [] }
const ops = [
  { INR: 300000 },
  { AED: 5000 },
  { INR: -20000 },
  { AED: -500, INR: 12450 },
  { AED: -1004 },
  { INR: 98500 },
  { SGD: 10000 },
  { SGD: -4000, INR: 258960 },
  { INR: -300000 },
  { AED: 10000 },
]
for (const [i, delta] of ops.entries()) {
  const e = { type: 'replay', ref: String(i), delta }
  wallet = post(wallet, e)
  assert.equal(post(wallet, e), wallet)
}
assert.deepEqual(wallet.balance, { INR: 349910, AED: 13496, SGD: 6000 })
assert.throws(() => post(wallet, { ref: 'short', delta: { AED: -13500 } }))
console.log('10 deltas reconciled; duplicate and overdraft rejected')
