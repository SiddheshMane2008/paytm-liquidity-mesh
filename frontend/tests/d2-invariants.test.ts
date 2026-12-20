/**
 * D2 Core Financial Invariant Tests:
 * 1. Ledger always sums strictly to zero per (journal, currency)
 * 2. No negative customer/wallet balances allowed (overdraft rejected cleanly)
 * 3. Rs 5,00,000 benchmark gives exact Rs 19,000 (vs SWIFT) and Rs 29,800 (vs legacy)
 * 4. Fees 0.40% (40 bps) and 1.50% (150 bps) exact across odd and large minor units
 * 5. FIFO oldest-first matching with a partial match keeping priority on remaining balance
 */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {
  DEFAULT_BENCHMARK_INR_MINOR,
  INVOICE_FEE_BPS,
  NETTING_FEE_BPS,
  computeBenchmark,
  computeDeltaFeeMinor,
  computeFeeMinor,
  computeInvoiceBreakdown,
} from '../src/lib/fees'

const PORT = 3009
const BASE_URL = `http://127.0.0.1:${PORT}`
const FRONTEND_DIR = path.resolve(import.meta.dirname, '..')
const TEST_DB_FILE = path.join(FRONTEND_DIR, 'data', 'test-d2.db')
const TEST_DB_URL = 'file:./data/test-d2.db'

class CookieJar {
  private map = new Map<string, string>()
  ingest(res: Response) {
    const raw = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? []
    for (const c of raw) {
      const [nv] = c.split(';')
      const eq = nv.indexOf('=')
      if (eq <= 0) continue
      const name = nv.slice(0, eq).trim()
      const value = nv.slice(eq + 1).trim()
      if (!value || /max-age=0/i.test(c)) this.map.delete(name)
      else this.map.set(name, value)
    }
  }
  header() {
    return Array.from(this.map.entries()).map(([k, v]) => `${k}=${v}`).join('; ')
  }
}

async function reqJson(
  jar: CookieJar | null,
  method: string,
  route: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
) {
  const headers: Record<string, string> = {
    Origin: BASE_URL,
    ...extraHeaders,
  }
  if (jar && jar.header()) headers.Cookie = jar.header()
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${BASE_URL}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (jar) jar.ingest(res)
  const json = await res.json()
  return { status: res.status, json }
}

function startMockFxServer() {
  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          result: 'success',
          provider: 'https://www.exchangerate-api.com',
          base_code: 'USD',
          time_last_update_utc: 'Sat, 20 Dec 2026 00:00:00 +0000',
          rates: { USD: 1, INR: 92.470696, AED: 3.6725, SGD: 1.30217, SAR: 3.75, IDR: 18434.013973 },
        }),
      )
    })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number }
      resolve({
        url: `http://127.0.0.1:${addr.port}/v6/latest/USD`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      })
    })
  })
}

function removeDbFiles() {
  for (const suffix of ['', '-shm', '-wal']) {
    const p = TEST_DB_FILE + suffix
    if (fs.existsSync(p)) fs.rmSync(p, { force: true })
  }
}

function runCmd(cmd: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: FRONTEND_DIR, env, stdio: 'inherit', shell: true })
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} failed: ${code}`))))
  })
}

async function waitForHealth(timeoutMs = 30_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/health`)
      if (res.status === 200) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error('D2 test server failed to start in time')
}

async function stopServer(child: ChildProcess) {
  if (child.exitCode !== null) return
  if (process.platform === 'win32' && child.pid) {
    await new Promise<void>((r) => {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      killer.on('exit', () => r())
    })
  } else {
    child.kill('SIGTERM')
  }
}

// ── 1. Pure Math Checks (Rs 5L benchmark, 0.40% & 1.50% exact, 0-drift partials) ──
function runPureChecks() {
  const bm = computeBenchmark(DEFAULT_BENCHMARK_INR_MINOR)
  assert.equal(bm.amountMinor, 50_000_000, 'Rs 5,00,000 = 50,000,000 paise')
  assert.equal(bm.meshFeeMinor, 200_000, 'Mesh 0.40% of Rs 5L = Rs 2,000')
  assert.equal(bm.swiftFeeMinor, 2_100_000, 'SWIFT 4.20% of Rs 5L = Rs 21,000')
  assert.equal(bm.legacyFeeMinor, 3_180_000, 'Legacy 6.36% of Rs 5L = Rs 31,800')
  assert.equal(bm.savedVsSwiftMinor, 1_900_000, 'Saved vs SWIFT must be exactly Rs 19,000')
  assert.equal(bm.savedVsLegacyMinor, 2_980_000, 'Saved vs Legacy must be exactly Rs 29,800')

  // Exact 0.40% (40 bps) checks including odd minor units (HALF_UP)
  const nettingCases: Array<[bigint, bigint]> = [
    [50_000_000n, 200_000n], // Rs 5,00,000.00 -> Rs 2,000.00
    [10_000n, 40n],          // Rs 100.00 -> Rs 0.40
    [125n, 1n],              // 125 * 40 / 10000 = 0.5 -> HALF_UP = 1
    [124n, 0n],              // 124 * 40 / 10000 = 0.496 -> HALF_UP = 0
    [99_999_999n, 400_000n], // 399,999.996 -> 400,000
  ]
  for (const [gross, expectedFee] of nettingCases) {
    const r = computeFeeMinor(gross, NETTING_FEE_BPS)
    assert.equal(r.feeMinor, expectedFee, `0.40% fee mismatch for ${gross}`)
    assert.equal(r.grossMinor, r.netMinor + r.feeMinor, 'gross === net + fee')
  }

  // Exact 1.50% (150 bps) invoice origination checks
  const invCases: Array<[bigint, bigint]> = [
    [50_000_000n, 750_000n],   // Rs 5,00,000 -> Rs 7,500
    [10_000_000n, 150_000n],   // Rs 1,00,000 -> Rs 1,500
    [34n, 1n],                 // 34 * 150 / 10000 = 0.51 -> 1
    [33n, 0n],                 // 33 * 150 / 10000 = 0.495 -> 0
    [1_234_567n, 18_519n],     // 18518.505 -> 18519
  ]
  for (const [gross, expectedFee] of invCases) {
    const b = computeInvoiceBreakdown(gross, 1000n, 30n)
    assert.equal(b.feeInrMinor, expectedFee, `1.50% fee mismatch for ${gross}`)
    assert.equal(b.netInrMinor, gross - expectedFee, 'net === gross - fee')
    assert.equal(b.feeBps, Number(INVOICE_FEE_BPS))
  }

  // Zero-drift partial-fill cumulative fees (125 split into 60 + 65 -> 0 + 1 = 1)
  const f1 = computeDeltaFeeMinor(0n, 60n, NETTING_FEE_BPS)
  const f2 = computeDeltaFeeMinor(60n, 125n, NETTING_FEE_BPS)
  assert.equal(f1 + f2, computeFeeMinor(125n, NETTING_FEE_BPS).feeMinor)

  console.log('[OK] D2 pure math checks passed (Rs 5L = 19,000 / 29,800; 0.40% & 1.50% exact)')
}

// ── 2. Live DB Checks (zero-sum ledger, no negative balances, FIFO oldest-first + partial priority) ──
async function runLiveChecks() {
  removeDbFiles()
  const fx = await startMockFxServer()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_ADAPTER: 'sqlite',
    DATABASE_URL: TEST_DB_URL,
    PAYLOAD_SECRET: 'd2-isolated-secret-0123456789abcdef0123456789abcdef',
    LOCAL_HTTP: 'true',
    FX_API_URL: fx.url,
    FX_CACHE_TTL_MS: '60000',
    RATE_LIMIT_AUTH_MAX: '50',
    RATE_LIMIT_MONEY_MAX: '100',
  }

  let server: ChildProcess | null = null
  try {
    await runCmd('npx', ['tsx', 'scripts/seed.ts'], env)
    server = spawn(
      'npx',
      ['next', 'start', '--hostname', '127.0.0.1', '--port', String(PORT)],
      { cwd: FRONTEND_DIR, env, stdio: 'pipe', shell: true },
    )
    await waitForHealth()

    // Benchmark API exact check
    const bmApi = await reqJson(null, 'GET', '/api/v1/benchmark?amountMinor=50000000')
    assert.equal(bmApi.status, 200)
    assert.equal(bmApi.json.meshFeeMinor, 200_000)
    assert.equal(bmApi.json.swiftFeeMinor, 2_100_000)
    assert.equal(bmApi.json.legacyFeeMinor, 3_180_000)
    assert.equal(bmApi.json.savedVsSwiftMinor, 1_900_000)
    assert.equal(bmApi.json.savedVsLegacyMinor, 2_980_000)

    // Register fresh NRI & SMB users (isolated SAR corridor with clean queue!)
    const nri1 = new CookieJar()
    const nri2 = new CookieJar()
    const smb = new CookieJar()
    assert.equal((await reqJson(nri1, 'POST', '/api/v1/auth/register', { email: 'd2.nri1@example.com', password: 'Password123!', displayName: 'D2 NRI 1', role: 'NRI', homeCorridor: 'SAR' })).status, 201)
    assert.equal((await reqJson(nri2, 'POST', '/api/v1/auth/register', { email: 'd2.nri2@example.com', password: 'Password123!', displayName: 'D2 NRI 2', role: 'NRI', homeCorridor: 'SAR' })).status, 201)
    assert.equal((await reqJson(smb, 'POST', '/api/v1/auth/register', { email: 'd2.smb@example.com', password: 'Password123!', displayName: 'D2 SMB', role: 'SMB', homeCorridor: 'SAR' })).status, 201)

    // Top up accounts
    assert.equal((await reqJson(nri1, 'POST', '/api/v1/wallet/topup', { currency: 'SAR', amountMinor: 100_000 }, { 'Idempotency-Key': 'd2-top-nri1' })).status, 200)
    assert.equal((await reqJson(nri2, 'POST', '/api/v1/wallet/topup', { currency: 'SAR', amountMinor: 100_000 }, { 'Idempotency-Key': 'd2-top-nri2' })).status, 200)
    assert.equal((await reqJson(smb, 'POST', '/api/v1/wallet/topup', { currency: 'INR', amountMinor: 100_000_000 }, { 'Idempotency-Key': 'd2-top-smb' })).status, 200)

    // No negative customer balance check (overdraft rejected)
    const overdraft = await reqJson(nri1, 'POST', '/api/v1/wallet/withdraw', { currency: 'SAR', amountMinor: 100_001 }, { 'Idempotency-Key': 'd2-overdraft-1' })
    assert.equal(overdraft.status, 400)
    assert.equal(overdraft.json.error.code, 'insufficient_funds')

    // Exact 1.50% invoice origination fee credited net to SMB wallet
    const invBefore = await reqJson(smb, 'GET', '/api/v1/wallet')
    const inrBefore = BigInt(invBefore.json.balances.INR)
    const inv = await reqJson(smb, 'POST', '/api/v1/invoices', { corridor: 'SAR', grossInrMinor: 50_000_000, yieldBps: 1000, tenorDays: 30 }, { 'Idempotency-Key': 'd2-inv-1' })
    assert.equal(inv.status, 201)
    assert.equal(inv.json.invoice.feeInrMinor, 750_000)
    assert.equal(inv.json.invoice.netInrMinor, 49_250_000)
    const invAfter = await reqJson(smb, 'GET', '/api/v1/wallet')
    assert.equal(BigInt(invAfter.json.balances.INR) - inrBefore, 49_250_000n)

    // FIFO oldest-first with partial match retaining head priority on SAR:
    // Queue foreign orders: F1 (oldest, SAR 600.00 = 60,000), F2 (newer, SAR 400.00 = 40,000)
    // Match against INR order I1 smaller than F1 (SAR 250 eq), then I2 (SAR 500 eq):
    //   Match 1 MUST fill F1 partially (F1 remains head as 'partial'; F2 stays untouched 'open').
    //   Match 2 MUST finish F1 FIRST before touching F2!
    const f1 = await reqJson(nri1, 'POST', '/api/v1/orders', { corridor: 'SAR', side: 'FOREIGN', amountMinor: 60_000 }, { 'Idempotency-Key': 'd2-f1' })
    assert.equal(f1.status, 201)
    const f2 = await reqJson(nri2, 'POST', '/api/v1/orders', { corridor: 'SAR', side: 'FOREIGN', amountMinor: 40_000 }, { 'Idempotency-Key': 'd2-f2' })
    assert.equal(f2.status, 201)
    const f1Ref = f1.json.order.orderRef
    const f2Ref = f2.json.order.orderRef
    const f1Inr = Number(f1.json.order.originalInrMinor)
    const partialInr = Math.floor(f1Inr / 2)

    const i1 = await reqJson(smb, 'POST', '/api/v1/orders', { corridor: 'SAR', side: 'INR', amountMinor: partialInr }, { 'Idempotency-Key': 'd2-i1' })
    assert.equal(i1.status, 201)
    const m1 = await reqJson(smb, 'POST', '/api/v1/orders/match', { corridor: 'SAR' }, { 'Idempotency-Key': 'd2-m1' })
    assert.equal(m1.status, 200)
    assert.equal(m1.json.matchCount, 1)

    const afterM1_nri1 = await reqJson(nri1, 'GET', '/api/v1/orders?corridor=SAR')
    const afterM1_nri2 = await reqJson(nri2, 'GET', '/api/v1/orders?corridor=SAR')
    const f1State1 = afterM1_nri1.json.orders.find((o: { orderRef: string }) => o.orderRef === f1Ref)
    const f2State1 = afterM1_nri2.json.orders.find((o: { orderRef: string }) => o.orderRef === f2Ref)
    assert.equal(f1State1.status, 'partial', 'Oldest order F1 must be partially filled first')
    assert.equal(f2State1.status, 'open', 'Newer order F2 must remain untouched')
    assert.ok(f1State1.fifoSeq < f2State1.fifoSeq, 'F1 must keep earlier fifoSeq head priority')
    assert.equal(Number(f1State1.remainingInrMinor), f1Inr - partialInr)

    // Second INR order finishes remaining F1 and spills into F2
    const remF1 = Number(f1State1.remainingInrMinor)
    const spill = 100_000
    const i2 = await reqJson(smb, 'POST', '/api/v1/orders', { corridor: 'SAR', side: 'INR', amountMinor: remF1 + spill }, { 'Idempotency-Key': 'd2-i2' })
    assert.equal(i2.status, 201)
    const m2 = await reqJson(smb, 'POST', '/api/v1/orders/match', { corridor: 'SAR' }, { 'Idempotency-Key': 'd2-m2' })
    assert.equal(m2.status, 200)
    assert.equal(m2.json.matchCount, 2, 'Should finish F1 first then partially fill F2')

    const afterM2_nri1 = await reqJson(nri1, 'GET', '/api/v1/orders?corridor=SAR')
    const afterM2_nri2 = await reqJson(nri2, 'GET', '/api/v1/orders?corridor=SAR')
    const f1State2 = afterM2_nri1.json.orders.find((o: { orderRef: string }) => o.orderRef === f1Ref)
    const f2State2 = afterM2_nri2.json.orders.find((o: { orderRef: string }) => o.orderRef === f2Ref)
    assert.equal(f1State2.status, 'matched', 'F1 must be fully matched before F2 completes')
    assert.equal(f2State2.status, 'partial', 'F2 must only absorb the leftover spill')
    assert.equal(Number(f2State2.remainingInrMinor), Number(f2State1.originalInrMinor) - spill)

    // Exact 0.40% match fee summed across the matches (zero drift against total filled INR!)
    const totalMatchedInr = BigInt(m1.json.matches[0].matchedInrMinor) + BigInt(m2.json.matches[0].matchedInrMinor) + BigInt(m2.json.matches[1].matchedInrMinor)
    const totalMatchFee = BigInt(m1.json.matches[0].feeInrMinor) + BigInt(m2.json.matches[0].feeInrMinor) + BigInt(m2.json.matches[1].feeInrMinor)
    assert.equal(totalMatchedInr, BigInt(f1Inr + spill))
    // F1 partial fee sum must equal exact computeFeeMinor(f1Inr, 40n)
    const f1TotalFee = BigInt(m1.json.matches[0].feeInrMinor) + BigInt(m2.json.matches[0].feeInrMinor)
    assert.equal(f1TotalFee, computeFeeMinor(BigInt(f1Inr), NETTING_FEE_BPS).feeMinor, 'Partial fill fees for F1 must sum exactly to 0.40% of F1 with 0 drift')
    assert.ok(totalMatchFee > 0n)

    // Reconcile entire DB ledger: zero-sum per journal & currency, 0 negative customer balances
    const rec = await reqJson(nri1, 'GET', '/api/v1/reconcile')
    assert.equal(rec.status, 200)
    assert.equal(rec.json.ok, true)
    assert.equal(rec.json.unbalancedJournalCount, 0)
    assert.equal(rec.json.negativeCustomerAccountCount, 0)
    assert.equal(rec.json.nonIntegerEntryCount, 0)
    assert.equal(rec.json.orphanedEntryCount, 0)

    console.log(`[OK] D2 live ledger/FIFO checks passed (journals=${rec.json.journalCount}, entries=${rec.json.entryCount}, zero-sum=true, negatives=0, FIFO partial priority verified)`)
  } finally {
    if (server) await stopServer(server)
    await fx.close()
    removeDbFiles()
  }
}

runPureChecks()
await runLiveChecks()
console.log('ALL D2 INVARIANT TESTS PASSED!')
