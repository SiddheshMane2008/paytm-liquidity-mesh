import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { createClient } from '@libsql/client'
import { sanitizeForAudit } from '../src/lib/audit'
import { canonicalJson, hashCanonicalPayload } from '../src/lib/canonical-json'
import { buildDbAdapter, resolveDbAdapterConfig } from '../src/lib/db-adapter'
import { postJournal, type TxReq } from '../src/lib/ledger-service'
import {
  DEFAULT_BENCHMARK_INR_MINOR,
  INVOICE_FEE_BPS,
  NETTING_FEE_BPS,
  computeBenchmark,
  computeDeltaFeeMinor,
  computeDeltaProportionalMinor,
  computeFeeMinor,
  computeInvoiceBreakdown,
  computeYieldMinor,
} from '../src/lib/fees'
import {
  RATE_SCALE,
  computeCrossRateScaled,
  convertMinor,
  formatMinor,
  formatScaled,
  parseDecimalToScaled,
  roundHalfUpDiv,
  toMinorUnits,
} from '../src/lib/money'

const ROOT_DIR = path.resolve(import.meta.dirname, '..')
const TEST_PORT = 3005
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`
const TEST_DB_REL = './data/test-p2.db'
const TEST_DB_ABS = path.resolve(ROOT_DIR, 'data', 'test-p2.db')

function runPureUnitTests(): void {
  console.log('1) Running pure math, canonical JSON, adapter & sanitization tests...')

  // Exact ₹5,00,000 benchmark (D-007)
  const bench = computeBenchmark(DEFAULT_BENCHMARK_INR_MINOR)
  assert.equal(bench.amountMinor, 50_000_000)
  assert.equal(bench.meshFeeMinor, 200_000)
  assert.equal(bench.swiftFeeMinor, 2_100_000)
  assert.equal(bench.legacyFeeMinor, 3_180_000)
  assert.equal(bench.savedVsSwiftMinor, 1_900_000)
  assert.equal(bench.savedVsLegacyMinor, 2_980_000)

  // Odd & edge minor-unit HALF_UP fee checks (D-012)
  assert.equal(roundHalfUpDiv(1n, 2n), 1n)
  assert.equal(roundHalfUpDiv(1n, 3n), 0n)
  assert.equal(roundHalfUpDiv(2n, 3n), 1n)
  assert.equal(roundHalfUpDiv(3n, 2n), 2n)
  const oddCases: Array<[bigint, bigint, bigint]> = [
    [33n, INVOICE_FEE_BPS, 0n],
    [34n, INVOICE_FEE_BPS, 1n],
    [100n, INVOICE_FEE_BPS, 2n],
    [167n, INVOICE_FEE_BPS, 3n],
    [100_033n, INVOICE_FEE_BPS, 1_500n],
    [12_345n, INVOICE_FEE_BPS, 185n],
    [50_000_000n, INVOICE_FEE_BPS, 750_000n],
    [50_000_000n, NETTING_FEE_BPS, 200_000n],
    [99_999_999_999n, NETTING_FEE_BPS, 400_000_000n],
  ]
  for (const [gross, bps, expectedFee] of oddCases) {
    const res = computeFeeMinor(gross, bps)
    assert.equal(res.feeMinor, expectedFee, `fee mismatch for ${gross} @ ${bps}bps`)
    assert.equal(res.netMinor + res.feeMinor, gross)
  }

  // 150 deterministic randomized partial-fill property tests: 0 drift!
  let seed = 42
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed
  }
  for (let i = 0; i < 150; i++) {
    const totalInr = BigInt(100 + (rand() % 50_000_000))
    const totalForeign = BigInt(1 + (rand() % 5_000_000))
    const expectedTotalFee = computeFeeMinor(totalInr, NETTING_FEE_BPS).feeMinor
    const slices = 2 + (rand() % 8)
    let filled = 0n
    let feeSum = 0n
    let foreignSum = 0n
    for (let s = 0; s < slices; s++) {
      const remaining = totalInr - filled
      if (remaining <= 0n) break
      const step = s === slices - 1 ? remaining : BigInt(1 + (rand() % Number(remaining)))
      const next = filled + step
      feeSum += computeDeltaFeeMinor(filled, next, NETTING_FEE_BPS)
      foreignSum += computeDeltaProportionalMinor(filled, next, totalInr, totalForeign)
      filled = next
    }
    assert.equal(feeSum, expectedTotalFee, `partial fee drift on iteration ${i}`)
    assert.equal(foreignSum, totalForeign, `partial foreign drift on iteration ${i}`)
  }

  // USD-bridged convertMinor precision (>= 6 sig figs even on IDR!)
  const inrPerUsd = parseDecimalToScaled('92.470696')
  const aedPerUsd = parseDecimalToScaled('3.6725')
  const sarPerUsd = parseDecimalToScaled('3.75')
  const sgdPerUsd = parseDecimalToScaled('1.30')
  const idrPerUsd = parseDecimalToScaled('16500')

  const aed20kInr = convertMinor(2_000_000n, aedPerUsd, inrPerUsd)
  assert.equal(aed20kInr, 50_358_446n) // ₹5,03,584.46 (NOT fake ₹5,00,000!)
  assert.equal(convertMinor(1_500_000n, sarPerUsd, inrPerUsd), 36_988_278n)
  assert.equal(convertMinor(600_000n, sgdPerUsd, inrPerUsd), 42_678_783n)
  assert.equal(convertMinor(6_000_000_000n, idrPerUsd, inrPerUsd), 33_625_708n)

  const idrRateScaled = computeCrossRateScaled(idrPerUsd, inrPerUsd)
  assert.ok(idrRateScaled > 0n && idrRateScaled !== parseDecimalToScaled('0.006'))
  assert.ok(formatScaled(idrRateScaled, 12, 8).startsWith('0.005604'))
  assert.ok(RATE_SCALE === 1_000_000_000_000n)

  // Invoice 1.5% origination & separate 30/365 NRI yield (D-012)
  const inv10 = computeInvoiceBreakdown(50_000_000n, 1000n, 30n)
  assert.equal(inv10.feeInrMinor, 750_000n)
  assert.equal(inv10.netInrMinor, 49_250_000n)
  assert.equal(inv10.projectedYieldInrMinor, 410_959n)
  assert.equal(computeYieldMinor(50_000_000n, 900n, 30n), 369_863n)
  assert.equal(computeYieldMinor(50_000_000n, 1100n, 30n), 452_055n)

  // Float-free decimal parsing & formatting
  assert.equal(toMinorUnits('19.99'), 1999n)
  assert.equal(toMinorUnits('1.15'), 115n)
  assert.equal(formatMinor(50_000_000n, 'INR'), '₹5,00,000.00')
  assert.equal(formatMinor(2_000_000n, 'AED'), 'AED 20,000.00')

  // Canonical JSON key-order independence
  const a = { b: 2, a: { z: true, y: [1, { d: 4, c: 3 }] } }
  const b = { a: { y: [1, { c: 3, d: 4 }], z: true }, b: 2 }
  assert.equal(canonicalJson(a), canonicalJson(b))
  assert.equal(hashCanonicalPayload(a), hashCanonicalPayload(b))

  // Audit secret stripping
  const sanitized = sanitizeForAudit({
    email: 'a@test.in',
    password: 'SecretValue99',
    token: 'jwt-123',
    cookie: 'payload-token=xyz',
    hash: 'abc',
    salt: 'def',
    nested: { authorization: 'Bearer 123', ok: true },
  })
  const serialized = JSON.stringify(sanitized)
  assert.ok(!serialized.includes('SecretValue99'))
  assert.ok(!serialized.includes('jwt-123'))
  assert.ok(!serialized.includes('payload-token'))
  assert.ok(!serialized.includes('Bearer 123'))

  // Postgres swap adapter factory check (no live Postgres needed)
  const pgResolved = resolveDbAdapterConfig({
    adapter: 'postgres',
    url: 'postgres://user:pass@localhost:5432/paytm_mesh',
  })
  assert.equal(pgResolved.adapter, 'postgres')
  const pgAdapterObj = buildDbAdapter({
    adapter: 'postgres',
    url: 'postgres://user:pass@localhost:5432/paytm_mesh',
  })
  assert.equal(pgAdapterObj.name, 'postgres')
  assert.throws(() => resolveDbAdapterConfig({ adapter: 'postgres', url: 'file:./data/bad.db' }))
  const sqResolved = resolveDbAdapterConfig({ adapter: 'sqlite', url: 'file:./data/mesh.db' })
  assert.equal(sqResolved.adapter, 'sqlite')
  assert.ok(path.isAbsolute(sqResolved.url.slice('file:'.length)))

  // Ensure zero @payloadcms/figma runtime references in src/ or next.config.ts
  const srcConfig = fs.readFileSync(path.join(ROOT_DIR, 'src', 'payload.config.ts'), 'utf8')
  const nextCfg = fs.readFileSync(path.join(ROOT_DIR, 'next.config.ts'), 'utf8')
  assert.ok(!srcConfig.includes('@payloadcms/figma'))
  assert.ok(!nextCfg.includes('ignoreBuildErrors'))
  assert.ok(!nextCfg.includes('figma-image-loader'))

  // L-08 static check: no UTF-8 mojibake in e-FIRA or seed-service
  const efiraSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'app', 'api', 'v1', 'receipts', 'efira', 'route.ts'),
    'utf8',
  )
  const seedSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'lib', 'seed-service.ts'), 'utf8')
  assert.ok(!/â€|â‚/.test(efiraSrc), 'mojibake detected in efira route')
  assert.ok(!/â€|â‚/.test(seedSrc), 'mojibake detected in seed-service')

  console.log('   OK: Pure unit, property (150 random fills), Postgres-swap & static hygiene checks passed.')
}

async function runPostJournalGuardUnitTest(): Promise<void> {
  // L-11: postJournal must reject `accountType: 'customer'` lines missing `userId` BEFORE any DB write.
  const fakePayload = {} as unknown as TxReq['payload']
  await assert.rejects(
    () =>
      postJournal(
        fakePayload,
        {
          type: 'topup',
          lines: [
            {
              accountCode: 'clearing:external:INR',
              accountType: 'clearing',
              currency: 'INR',
              amountMinor: -100n,
            },
            {
              accountCode: 'user:missing:INR',
              accountType: 'customer',
              currency: 'INR',
              amountMinor: 100n,
            },
          ],
        },
        { payload: fakePayload },
      ),
    (err: unknown) =>
      err instanceof Error && (err as { code?: string }).code === 'missing_customer_user_id',
  )
}

class CookieJar {
  private cookies = new Map<string, string>()

  ingest(response: Response): string[] {
    const rawList =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : response.headers.get('set-cookie')
          ? [response.headers.get('set-cookie')!]
          : []
    for (const raw of rawList) {
      const [pair] = raw.split(';')
      const eq = pair.indexOf('=')
      if (eq === -1) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (!value || /max-age=0/i.test(raw)) {
        this.cookies.delete(name)
      } else {
        this.cookies.set(name, value)
      }
    }
    return rawList
  }

  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')
  }

  clear(): void {
    this.cookies.clear()
  }
}

async function api(
  pathname: string,
  options?: {
    method?: string
    jar?: CookieJar
    body?: unknown
    rawBody?: string
    headers?: Record<string, string>
  },
): Promise<{ res: Response; json: Record<string, unknown>; setCookies: string[] }> {
  const headers: Record<string, string> = { ...(options?.headers ?? {}) }
  if (options?.jar) {
    const cookie = options.jar.header()
    if (cookie) headers.cookie = cookie
  }
  let body: string | undefined
  if (options?.rawBody !== undefined) {
    body = options.rawBody
    if (!headers['content-type'] && !headers['Content-Type']) {
      headers['content-type'] = 'application/json'
    }
  } else if (options?.body !== undefined) {
    body = JSON.stringify(options.body)
    if (!headers['content-type'] && !headers['Content-Type']) {
      headers['content-type'] = 'application/json'
    }
  }
  const res = await fetch(`${BASE_URL}${pathname}`, {
    method: options?.method ?? 'GET',
    headers,
    body,
    redirect: 'manual',
  })
  const setCookies = options?.jar ? options.jar.ingest(res) : []
  const text = await res.text()
  let json: Record<string, unknown> = {}
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    json = { _raw: text }
  }
  return { res, json, setCookies }
}

async function waitForServer(timeoutMs = 45_000, getLogs?: () => string): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastStatus = 'no-response'
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/health`)
      lastStatus = `HTTP ${res.status}`
      if (res.status === 200) return
      const body = await res.text()
      lastStatus += `: ${body.slice(0, 200)}`
    } catch (e) {
      lastStatus = e instanceof Error ? e.message : 'fetch-error'
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(
    `Server did not become ready at ${BASE_URL} within ${timeoutMs}ms (last=${lastStatus})\n${getLogs?.() ?? ''}`,
  )
}

async function stopProcess(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null) return
  proc.kill('SIGTERM')
  await Promise.race([
    new Promise<void>((resolve) => proc.once('exit', () => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 4000)),
  ])
  if (proc.exitCode === null && process.platform === 'win32' && proc.pid) {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
  }
}

function cleanupTestDb(): void {
  for (const suffix of ['', '-shm', '-wal']) {
    const file = `${TEST_DB_ABS}${suffix}`
    if (fs.existsSync(file)) {
      try {
        fs.unlinkSync(file)
      } catch {
        // ignore if locked briefly
      }
    }
  }
}

async function runSeedSubprocess(env: Record<string, string | undefined>): Promise<void> {
  const tsxBin = path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [tsxBin, path.join('scripts', 'seed.ts')], {
      cwd: ROOT_DIR,
      env: { ...env, NODE_ENV: 'development' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    child.stdout?.on('data', (d) => {
      out += String(d)
    })
    child.stderr?.on('data', (d) => {
      err += String(d)
    })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`seed.ts exited ${code}\nstdout:${out}\nstderr:${err}`))
    })
  })
}

async function runLiveHttpTests(): Promise<void> {
  console.log('2) Initializing isolated SQLite test DB & booting local server on port 3005...')
  cleanupTestDb()

  // Spin up in-process mock FX HTTP server returning open.er-api.com-shaped JSON.
  const mockFxServer = http.createServer((req, res) => {
    if (req.url === '/v6/latest/USD') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          result: 'success',
          base_code: 'USD',
          time_last_update_utc: 'Sat, 20 Dec 2026 00:02:31 +0000',
          rates: {
            USD: 1,
            INR: 92.470696,
            AED: 3.6725,
            SGD: 1.30217,
            SAR: 3.75,
            IDR: 18434.013973,
          },
        }),
      )
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  await new Promise<void>((resolve) => mockFxServer.listen(0, '127.0.0.1', () => resolve()))
  const mockFxPort = (mockFxServer.address() as AddressInfo).port
  const mockFxUrl = `http://127.0.0.1:${mockFxPort}/v6/latest/USD`

  const baseTestEnv: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_ADAPTER: 'sqlite',
    DATABASE_URL: `file:${TEST_DB_REL}`,
    PAYLOAD_SECRET: 'p2-integration-test-secret-0123456789abcdef',
    COOKIE_SECURE: 'false',
    LOCAL_HTTP: 'true',
    FX_API_URL: mockFxUrl,
    FX_CACHE_TTL_MS: '3600000',
    RATE_LIMIT_AUTH_MAX: '20',
    RATE_LIMIT_MONEY_MAX: '60',
    NODE_OPTIONS: '--no-deprecation --max-old-space-size=1024',
  }

  // Push schema & run initial idempotent seed (NODE_ENV unset so Payload pushes SQLite schema).
  const { NODE_ENV: _omitNodeEnv, ...seedEnv } = baseTestEnv
  void _omitNodeEnv
  await runSeedSubprocess(seedEnv)

  const nextBin = path.join(ROOT_DIR, 'node_modules', 'next', 'dist', 'bin', 'next')
  const server = spawn(process.execPath, [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(TEST_PORT)], {
    cwd: ROOT_DIR,
    env: {
      ...baseTestEnv,
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stdoutBuf = ''
  let stderrBuf = ''
  server.stdout?.on('data', (chunk) => {
    stdoutBuf += String(chunk)
  })
  server.stderr?.on('data', (chunk) => {
    stderrBuf += String(chunk)
  })

  try {
    await waitForServer(45_000, () => `stdout:\n${stdoutBuf}\nstderr:\n${stderrBuf}`)

    // Health + security headers + request ID
    const health = await api('/api/v1/health')
    assert.equal(health.res.status, 200, `health failed: ${stderrBuf}`)
    assert.equal(health.json.status, 'ok')
    assert.equal(health.json.dbAdapter, 'sqlite')
    assert.ok(health.res.headers.get('x-request-id'))
    assert.equal(health.res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(health.res.headers.get('x-frame-options'), 'DENY')
    assert.equal(health.res.headers.get('referrer-policy'), 'same-origin')

    // Corridors & Benchmark
    const corridors = await api('/api/v1/corridors')
    assert.equal(corridors.res.status, 200)
    const cList = corridors.json.corridors as Array<{ currency: string; peg: { type: string; usdRate: string } }>
    assert.deepEqual(cList.map((c) => c.currency), ['AED', 'SGD', 'SAR', 'IDR'])
    assert.equal(cList[0].peg.usdRate, '3.6725')
    assert.equal(cList[2].peg.usdRate, '3.75')

    const bm = await api('/api/v1/benchmark?amountMinor=50000000')
    assert.equal(bm.res.status, 200)
    assert.equal(bm.json.meshFeeMinor, 200_000)
    assert.equal(bm.json.swiftFeeMinor, 2_100_000)
    assert.equal(bm.json.legacyFeeMinor, 3_180_000)
    assert.equal(bm.json.savedVsSwiftMinor, 1_900_000)
    assert.equal(bm.json.savedVsLegacyMinor, 2_980_000)

    // Legacy POST /mesh-api blocked (410)
    const legacyPost = await api('/mesh-api', { method: 'POST', body: { action: 'resetDemoData' } })
    assert.equal(legacyPost.res.status, 410)
    assert.equal((legacyPost.json.error as { code: string }).code, 'deprecated_endpoint')

    // Legacy GET /mesh-api still renders read-only corridors for pre-P4 landing page
    const legacyGet = await api('/mesh-api')
    assert.equal(legacyGet.res.status, 200)
    assert.equal((legacyGet.json.routes as unknown[]).length, 4)

    // Guest blocked (401) from mutations & private reads
    for (const [m, p, b] of [
      ['GET', '/api/v1/auth/me', undefined],
      ['GET', '/api/v1/wallet', undefined],
      ['GET', '/api/v1/audit', undefined],
      ['GET', '/api/v1/reconcile', undefined],
      ['POST', '/api/v1/wallet/topup', { currency: 'INR', amountMinor: 1000 }],
      ['POST', '/api/v1/invoices', { corridor: 'AED', grossInrMinor: 100000 }],
      ['POST', '/api/v1/orders', { corridor: 'AED', side: 'INR', amountMinor: 100000 }],
      ['POST', '/api/v1/orders/match', { corridor: 'AED' }],
      ['POST', '/api/v1/shields', { corridor: 'AED', direction: 'FOREIGN_TO_INR', amountMinor: 1000 }],
      ['POST', '/api/v1/demo/reset', {}],
    ] as const) {
      const r = await api(p, { method: m, body: b })
      assert.equal(r.res.status, 401, `guest should get 401 on ${m} ${p}, got ${r.res.status}`)
      assert.ok((r.json.error as { type: string; code: string; message: string }).code)
    }

    // CSRF Origin mismatch blocked (403)
    const csrf = await api('/api/v1/auth/login', {
      method: 'POST',
      headers: { origin: 'https://evil.attacker.invalid' },
      body: { email: 'nri.demo@example.com', password: 'DemoPass!2026' },
    })
    assert.equal(csrf.res.status, 403)
    assert.equal((csrf.json.error as { code: string }).code, 'csrf_origin_mismatch')

    // Host-header injection check on admin logout
    const logoutCheck = await api('/admin/logout', {
      headers: { host: 'evil.attacker.invalid' },
    })
    assert.equal(logoutCheck.res.status, 302)
    const loc = logoutCheck.res.headers.get('location') ?? ''
    assert.ok(!loc.includes('evil.attacker.invalid'), `Host injection leaked: ${loc}`)

    // Register NRI & Business->SMB with non-example.com emails + forged balance/admin fields ignored
    const aliceJar = new CookieJar()
    const regAlice = await api('/api/v1/auth/register', {
      method: 'POST',
      jar: aliceJar,
      headers: { 'content-type': 'application/json; charset=utf-8' }, // charset accepted!
      body: {
        email: 'alice.nri@testdomain.in',
        password: 'AlicePass123',
        displayName: 'Alice NRI Test',
        role: 'NRI',
        homeCorridor: 'AED',
        balance: 999_999_999,
        isAdmin: true,
      },
    })
    assert.equal(regAlice.res.status, 201, JSON.stringify(regAlice.json))
    assert.ok(regAlice.setCookies.some((c) => /httponly/i.test(c) && /samesite=lax/i.test(c)))
    const aliceUser = regAlice.json.user as { id: string; role: string }
    assert.equal(aliceUser.role, 'NRI')
    assert.equal('hash' in aliceUser, false)
    assert.equal('salt' in aliceUser, false)

    // Verify salted hashed password directly in SQLite (not plaintext!)
    const dbClient = createClient({ url: `file:${TEST_DB_ABS}` })
    try {
      const userRow = await dbClient.execute({
        sql: 'SELECT email, hash, salt FROM users WHERE email = ?',
        args: ['alice.nri@testdomain.in'],
      })
      assert.equal(userRow.rows.length, 1)
      const hashVal = String(userRow.rows[0].hash ?? '')
      const saltVal = String(userRow.rows[0].salt ?? '')
      assert.ok(hashVal.length >= 32 && hashVal !== 'AlicePass123')
      assert.ok(saltVal.length >= 16)
    } finally {
      dbClient.close()
    }

    // Business maps cleanly to SMB (D-006)
    const bobJar = new CookieJar()
    const regBob = await api('/api/v1/auth/register', {
      method: 'POST',
      jar: bobJar,
      body: {
        email: 'bob.biz@testdomain.in',
        password: 'BobPass123',
        displayName: 'Bob Exports Test',
        role: 'Business',
        homeCorridor: 'AED',
      },
    })
    assert.equal(regBob.res.status, 201, JSON.stringify(regBob.json))
    const bobUser = regBob.json.user as { id: string; role: string }
    assert.equal(bobUser.role, 'SMB')

    // Forged balance ignored on register -> Alice starts at 0!
    const aliceWallet0 = await api('/api/v1/wallet', { jar: aliceJar })
    assert.equal(aliceWallet0.res.status, 200)
    assert.equal((aliceWallet0.json.balances as Record<string, number>).INR, 0)

    // Failed login (401) + L-01 server-side DB session revocation (replayed pre-logout cookie -> 401!) + Re-login
    const badLogin = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'alice.nri@testdomain.in', password: 'WrongPassword1' },
    })
    assert.equal(badLogin.res.status, 401)
    assert.equal((badLogin.json.error as { code: string }).code, 'invalid_credentials')

    const capturedPreLogoutCookie = aliceJar.header()
    assert.ok(capturedPreLogoutCookie.includes('payload-token='))
    const logoutResp = await api('/api/v1/auth/logout', { method: 'POST', jar: aliceJar })
    assert.equal(logoutResp.res.status, 200)
    assert.equal(logoutResp.json.sessionRevoked, true)
    const meAfterLogout = await api('/api/v1/auth/me', { jar: aliceJar })
    assert.equal(meAfterLogout.res.status, 401)
    // L-01 regression: replay the CAPTURED pre-logout JWT cookie directly -> must be 401!
    const meWithReplayedCookie = await api('/api/v1/auth/me', {
      headers: { cookie: capturedPreLogoutCookie },
    })
    assert.equal(meWithReplayedCookie.res.status, 401, 'Pre-logout JWT must be revoked server-side (L-01)')

    const goodLogin = await api('/api/v1/auth/login', {
      method: 'POST',
      jar: aliceJar,
      body: { email: 'alice.nri@testdomain.in', password: 'AlicePass123' },
    })
    assert.equal(goodLogin.res.status, 200)
    const meOk = await api('/api/v1/auth/me', { jar: aliceJar })
    assert.equal(meOk.res.status, 200)

    // L-12 regression: unauthenticated Payload REST & GraphQL return uniform `{ error }` JSON (not `{ errors: [...] }`)
    const payloadRestDenied = await api('/api/ledger-entries')
    assert.equal(payloadRestDenied.res.status, 401)
    assert.equal((payloadRestDenied.json.error as { code: string }).code, 'admin_only')
    assert.equal('errors' in payloadRestDenied.json, false)

    const graphqlDenied = await api('/api/graphql', {
      method: 'POST',
      body: { query: '{ Users { docs { email } } }' },
    })
    assert.equal(graphqlDenied.res.status, 401)
    assert.equal((graphqlDenied.json.error as { code: string }).code, 'admin_only')
    assert.equal('errors' in graphqlDenied.json, false)

    // L-13 regression: unauthenticated POST /api/admins/first-register disabled by default (403 uniform error, 0 admins created!)
    const adminTakeover = await api('/api/admins/first-register', {
      method: 'POST',
      body: { email: 'evil.admin@testdomain.in', password: 'EvilPassword123!' },
    })
    assert.equal(adminTakeover.res.status, 403)
    assert.equal((adminTakeover.json.error as { code: string }).code, 'admin_only')
    const adminCheckDb = createClient({ url: `file:${TEST_DB_ABS}` })
    try {
      const adminCnt = await adminCheckDb.execute({ sql: 'SELECT COUNT(*) as cnt FROM admins', args: [] })
      assert.equal(Number(adminCnt.rows[0]?.cnt), 0, 'first-register must create 0 admins (L-13)')
    } finally {
      adminCheckDb.close()
    }

    // Polish: unauthenticated invalid [ref] must return 401 (before 400 param validation)
    const unauthBadRef = await api('/api/v1/receipts/bad$ref!')
    assert.equal(unauthBadRef.res.status, 401)

    // L-09 regression: authenticated invalid [ref] path params & enum query validation return uniform 400
    for (const [m, p] of [
      ['GET', '/api/v1/receipts/bad$ref!'],
      ['GET', '/api/v1/shields/a'],
      ['POST', '/api/v1/orders/bad$ref!/cancel'],
    ] as const) {
      const badRef = await api(p, { method: m, jar: aliceJar, body: m === 'POST' ? {} : undefined })
      assert.equal(badRef.res.status, 400, `Expected 400 for invalid ref on ${m} ${p}`)
      assert.equal((badRef.json.error as { code: string }).code, 'invalid_reference')
    }
    const badTxType = await api('/api/v1/transactions?type=bogus', { jar: aliceJar })
    assert.equal(badTxType.res.status, 400)
    assert.equal((badTxType.json.error as { code: string }).code, 'validation_error')

    // L-06 regression: concurrent duplicate email signup returns 201 + 409 (zero 500!)
    const dupReg = await Promise.all([
      api('/api/v1/auth/register', {
        method: 'POST',
        body: {
          email: 'dup.race@testdomain.in',
          password: 'DupPass123',
          displayName: 'Dup User',
          role: 'NRI',
          homeCorridor: 'AED',
        },
      }),
      api('/api/v1/auth/register', {
        method: 'POST',
        body: {
          email: 'dup.race@testdomain.in',
          password: 'DupPass123',
          displayName: 'Dup User',
          role: 'NRI',
          homeCorridor: 'AED',
        },
      }),
    ])
    assert.equal(dupReg.filter((r) => r.res.status === 201).length, 1)
    assert.equal(dupReg.filter((r) => r.res.status === 409).length, 1)
    assert.equal(dupReg.filter((r) => r.res.status >= 500).length, 0)

    // Malformed JSON -> 400 (NOT 503!) & zod param errors
    const badJson = await api('/api/v1/wallet/topup', {
      method: 'POST',
      jar: aliceJar,
      rawBody: '{not valid json',
    })
    assert.equal(badJson.res.status, 400)
    assert.equal((badJson.json.error as { code: string }).code, 'invalid_json')

    const badZod = await api('/api/v1/wallet/topup', {
      method: 'POST',
      jar: aliceJar,
      body: { currency: 'INR', amountMinor: 12.34 },
    })
    assert.equal(badZod.res.status, 400)
    assert.equal((badZod.json.error as { code: string; param?: string }).code, 'validation_error')
    assert.equal((badZod.json.error as { param?: string }).param, 'amountMinor')

    // L-15 regression: UTF-8 byte cap (>64KB bytes even though <64K JS chars) -> 400 payload_too_large
    const utf8Over = await api('/api/v1/wallet/topup', {
      method: 'POST',
      jar: aliceJar,
      body: { currency: 'INR', amountMinor: 1000, memo: '₹'.repeat(25_000) },
    })
    assert.equal(utf8Over.res.status, 400)
    assert.equal((utf8Over.json.error as { code: string }).code, 'payload_too_large')

    // L-16 regression: POST /api/v1/shields zero-output IDR quote -> 400 amount_too_small
    const zeroShield = await api('/api/v1/shields', {
      method: 'POST',
      jar: aliceJar,
      body: { corridor: 'IDR', direction: 'FOREIGN_TO_INR', amountMinor: 1 },
    })
    assert.equal(zeroShield.res.status, 400)
    assert.equal((zeroShield.json.error as { code: string }).code, 'amount_too_small')

    // L-17 regression: explicit empty / whitespace Idempotency-Key -> 400 invalid_idempotency_key
    for (const badKey of ['', '   ']) {
      const emptyKeyResp = await api('/api/v1/wallet/topup', {
        method: 'POST',
        jar: aliceJar,
        headers: { 'Idempotency-Key': badKey },
        body: { currency: 'INR', amountMinor: 1000 },
      })
      assert.equal(emptyKeyResp.res.status, 400)
      assert.equal((emptyKeyResp.json.error as { code: string }).code, 'invalid_idempotency_key')
    }

    // NRI blocked from SMB-only invoice origination & listing (403)
    const nriInvPost = await api('/api/v1/invoices', {
      method: 'POST',
      jar: aliceJar,
      body: { corridor: 'AED', grossInrMinor: 500_000 },
    })
    assert.equal(nriInvPost.res.status, 403)
    const nriInvGet = await api('/api/v1/invoices', { jar: aliceJar })
    assert.equal(nriInvGet.res.status, 403)

    // Top-up + Idempotency Suite (replay, key-order canonical hash, 400 mismatch, cross-endpoint, cross-user)
    const auditBefore = await api('/api/v1/audit?limit=100', { jar: aliceJar })
    const auditCountBefore = (auditBefore.json.pagination as { totalDocs: number }).totalDocs

    const topup1 = await api('/api/v1/wallet/topup', {
      method: 'POST',
      jar: aliceJar,
      headers: { 'Idempotency-Key': 'idem-topup-001' },
      rawBody: '{"amountMinor":100000,"currency":"INR"}',
    })
    assert.equal(topup1.res.status, 200)
    const topupReplay = await api('/api/v1/wallet/topup', {
      method: 'POST',
      jar: aliceJar,
      headers: { 'Idempotency-Key': 'idem-topup-001' },
      // Swapped JSON key order -> same canonical hash -> exact replay!
      rawBody: '{"currency":"INR","amountMinor":100000}',
    })
    assert.equal(topupReplay.res.status, 200)
    assert.equal(topupReplay.res.headers.get('x-idempotent-replayed'), 'true')
    assert.deepEqual(topupReplay.json, topup1.json)

    const auditAfterReplay = await api('/api/v1/audit?limit=100', { jar: aliceJar })
    const auditCountAfterReplay = (auditAfterReplay.json.pagination as { totalDocs: number }).totalDocs
    assert.equal(auditCountAfterReplay, auditCountBefore + 1, 'idempotent replay must emit 0 extra audit rows')

    // Altered payload -> 400 idempotency_error (D-012)
    const idemMismatch = await api('/api/v1/wallet/topup', {
      method: 'POST',
      jar: aliceJar,
      headers: { 'Idempotency-Key': 'idem-topup-001' },
      body: { currency: 'INR', amountMinor: 200_000 },
    })
    assert.equal(idemMismatch.res.status, 400)
    assert.equal((idemMismatch.json.error as { code: string }).code, 'idempotency_error')

    // Cross-endpoint reuse -> 400 idempotency_error
    const idemCrossEndpoint = await api('/api/v1/wallet/withdraw', {
      method: 'POST',
      jar: aliceJar,
      headers: { 'Idempotency-Key': 'idem-topup-001' },
      body: { currency: 'INR', amountMinor: 100_000 },
    })
    assert.equal(idemCrossEndpoint.res.status, 400)
    assert.equal((idemCrossEndpoint.json.error as { code: string }).code, 'idempotency_error')

    // Cross-user same key -> isolated & allowed!
    const bobSameKey = await api('/api/v1/wallet/topup', {
      method: 'POST',
      jar: bobJar,
      headers: { 'Idempotency-Key': 'idem-topup-001' },
      body: { currency: 'INR', amountMinor: 50_000 },
    })
    assert.equal(bobSameKey.res.status, 200)

    // L-06 regression: 6 simultaneous parallel top-ups with the SAME Idempotency-Key -> 0x500, exactly 1x credit!
    const bobBalBeforeSameKey = ((await api('/api/v1/wallet', { jar: bobJar })).json.balances as Record<string, number>).INR
    const sameKeyRace = await Promise.all(
      Array.from({ length: 6 }, () =>
        api('/api/v1/wallet/topup', {
          method: 'POST',
          jar: bobJar,
          headers: { 'Idempotency-Key': 'parallel-same-key-01' },
          body: { currency: 'INR', amountMinor: 25_000 },
        }),
      ),
    )
    assert.equal(sameKeyRace.filter((r) => r.res.status >= 500).length, 0)
    assert.ok(
      sameKeyRace.every((r) => r.res.status === 200 || r.res.status === 409),
      `Expected only 200/409, got: ${sameKeyRace.map((r) => r.res.status).join(',')}`,
    )
    const bobBalAfterSameKey = ((await api('/api/v1/wallet', { jar: bobJar })).json.balances as Record<string, number>).INR
    assert.equal(bobBalAfterSameKey, bobBalBeforeSameKey + 25_000, 'Same-key parallel race must credit exactly 1x')

    // 12 concurrent parallel withdraw requests against balance for 1 (100,000 paise)
    const parallelWithdraws = await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        api('/api/v1/wallet/withdraw', {
          method: 'POST',
          jar: aliceJar,
          headers: { 'Idempotency-Key': `race-wdr-${idx}` },
          body: { currency: 'INR', amountMinor: 100_000 },
        }),
      ),
    )
    const okCount = parallelWithdraws.filter((r) => r.res.status === 200).length
    const insuffCount = parallelWithdraws.filter(
      (r) => r.res.status === 400 && (r.json.error as { code?: string }).code === 'insufficient_funds',
    ).length
    const err500Count = parallelWithdraws.filter((r) => r.res.status >= 500).length
    assert.equal(okCount, 1, `Expected 1 winning withdraw, got ${okCount}`)
    assert.equal(insuffCount, 11, `Expected 11 insufficient_funds rejections, got ${insuffCount}`)
    assert.equal(err500Count, 0, 'Zero 500 errors allowed under concurrency')

    const aliceWalletAfterRace = await api('/api/v1/wallet', { jar: aliceJar })
    assert.equal((aliceWalletAfterRace.json.balances as Record<string, number>).INR, 0)

    // Fund Alice & Bob for FIFO match, partial-fill priority, cancel/refund, shield & convert
    await api('/api/v1/wallet/topup', { method: 'POST', jar: aliceJar, body: { currency: 'SGD', amountMinor: 2_000_000 } })
    await api('/api/v1/wallet/topup', { method: 'POST', jar: aliceJar, body: { currency: 'SAR', amountMinor: 500_000 } })
    await api('/api/v1/wallet/topup', { method: 'POST', jar: bobJar, body: { currency: 'INR', amountMinor: 100_000_000 } })

    // Register unrelated 3rd user Charlie for L-03 match isolation test
    const charlieJar = new CookieJar()
    const regCharlie = await api('/api/v1/auth/register', {
      method: 'POST',
      jar: charlieJar,
      body: {
        email: 'charlie.third@testdomain.in',
        password: 'CharliePass123',
        displayName: 'Charlie Third Party',
        role: 'NRI',
        homeCorridor: 'SGD',
      },
    })
    assert.equal(regCharlie.res.status, 201)

    // L-04: capture SGD DB treasury buffer before sequential matches
    const sgdPoolsBefore = await api('/api/v1/pools?corridor=SGD')
    const sgdBufBefore = ((sgdPoolsBefore.json.pools as Array<{ treasuryBufferMinor: number }>)[0]).treasuryBufferMinor

    // FIFO 4-order test on SGD corridor
    const f1 = await api('/api/v1/orders', { method: 'POST', jar: aliceJar, body: { corridor: 'SGD', side: 'FOREIGN', amountMinor: 100_000 } }) // SGD 1,000
    const f2 = await api('/api/v1/orders', { method: 'POST', jar: aliceJar, body: { corridor: 'SGD', side: 'FOREIGN', amountMinor: 50_000 } }) // SGD 500
    const i1 = await api('/api/v1/orders', { method: 'POST', jar: bobJar, body: { corridor: 'SGD', side: 'INR', amountMinor: 2_000_000 } }) // ₹20,000 (partial on F1!)
    assert.equal(f1.res.status, 201)
    assert.equal(f2.res.status, 201)
    assert.equal(i1.res.status, 201)
    const f1Ref = (f1.json.order as { orderRef: string; originalInrMinor: number }).orderRef
    const f1OrigInr = (f1.json.order as { originalInrMinor: number }).originalInrMinor
    const f2Ref = (f2.json.order as { orderRef: string }).orderRef

    // L-03: unrelated Charlie triggers match -> response & transactions must NOT leak Alice/Bob orderRefs!
    const match1 = await api('/api/v1/orders/match', { method: 'POST', jar: charlieJar, body: { corridor: 'SGD' } })
    assert.equal(match1.res.status, 200)
    const m1List = match1.json.matches as Array<{ foreignOrderRef?: string; inrOrderRef?: string; matchedInrMinor: number; feeInrMinor: number; bufferUsedMinor: number }>
    assert.equal(m1List.length, 1)
    assert.equal(m1List[0].foreignOrderRef, undefined, 'Unrelated caller must not receive foreignOrderRef (L-03)')
    assert.equal(m1List[0].inrOrderRef, undefined, 'Unrelated caller must not receive inrOrderRef (L-03)')
    assert.equal(m1List[0].matchedInrMinor, 2_000_000)
    assert.ok(m1List[0].bufferUsedMinor > 0, 'SGD 1% treasury buffer must be tracked')

    const charlieTx = await api('/api/v1/transactions?limit=50', { jar: charlieJar })
    const charlieTxStr = JSON.stringify(charlieTx.json)
    assert.ok(!charlieTxStr.includes(f1Ref), 'Charlie transactions must not leak Alice orderRef (L-03)')
    assert.ok(!charlieTxStr.includes(f2Ref), 'Charlie transactions must not leak Alice orderRef (L-03)')

    // L-04: verify SGD treasury buffer genuinely depleted in DB after match 1!
    const sgdPoolsAfter1 = await api('/api/v1/pools?corridor=SGD')
    const sgdBufAfter1 = ((sgdPoolsAfter1.json.pools as Array<{ treasuryBufferMinor: number }>)[0]).treasuryBufferMinor
    assert.equal(sgdBufAfter1, sgdBufBefore - m1List[0].bufferUsedMinor, 'DB treasury buffer must deplete after match 1 (L-04)')

    // Match remaining F1 + all of F2: F1 MUST retain FIFO head priority!
    const f1Remaining = f1OrigInr - 2_000_000
    const i2 = await api('/api/v1/orders', { method: 'POST', jar: bobJar, body: { corridor: 'SGD', side: 'INR', amountMinor: f1Remaining + 1_000_000 } })
    assert.equal(i2.res.status, 201)
    // Run as Alice (foreign side owner) so we see her own `foreignOrderRef` (and NOT Bob's `inrOrderRef`!)
    const match2 = await api('/api/v1/orders/match', { method: 'POST', jar: aliceJar, body: { corridor: 'SGD' } })
    assert.equal(match2.res.status, 200)
    const m2List = match2.json.matches as Array<{ foreignOrderRef?: string; inrOrderRef?: string; matchedInrMinor: number; feeInrMinor: number; bufferUsedMinor: number }>
    assert.equal(m2List[0].foreignOrderRef, f1Ref, 'Partial F1 must retain FIFO head priority!')
    assert.equal(m2List[1].foreignOrderRef, f2Ref)
    assert.equal(m2List[0].inrOrderRef, undefined, 'Alice must not see counterparty inrOrderRef (L-03)')

    // L-04: verify SGD treasury buffer depleted again after match 2!
    const m2BufTotal = m2List.reduce((acc, m) => acc + m.bufferUsedMinor, 0)
    const sgdPoolsAfter2 = await api('/api/v1/pools?corridor=SGD')
    const sgdBufAfter2 = ((sgdPoolsAfter2.json.pools as Array<{ treasuryBufferMinor: number }>)[0]).treasuryBufferMinor
    assert.equal(sgdBufAfter2, sgdBufAfter1 - m2BufTotal, 'DB treasury buffer must deplete across sequential matches (L-04)')

    // Verify Alice's transactions include her own match record cleanly
    const aliceTx = await api('/api/v1/transactions?limit=25', { jar: aliceJar })
    assert.ok((aliceTx.json.matches as Array<{ ownOrderRef: string }>).some((m) => m.ownOrderRef === f1Ref))

    // Verify zero cumulative fee drift on F1!
    const f1ExpectedFee = computeFeeMinor(BigInt(f1OrigInr), NETTING_FEE_BPS).feeMinor
    assert.equal(BigInt(m1List[0].feeInrMinor + m2List[0].feeInrMinor), f1ExpectedFee)

    // Cancel unmatched SAR order -> full escrow refund
    const sarOrd = await api('/api/v1/orders', { method: 'POST', jar: aliceJar, body: { corridor: 'SAR', side: 'FOREIGN', amountMinor: 100_000 } })
    const sarRef = (sarOrd.json.order as { orderRef: string }).orderRef
    // Cross-user cancel forbidden (403)
    const bobCancelAlice = await api(`/api/v1/orders/${sarRef}/cancel`, { method: 'POST', jar: bobJar, body: {} })
    assert.equal(bobCancelAlice.res.status, 403)
    const aliceCancel = await api(`/api/v1/orders/${sarRef}/cancel`, { method: 'POST', jar: aliceJar, body: {} })
    assert.equal(aliceCancel.res.status, 200)
    const aliceAfterCancel = await api('/api/v1/wallet', { jar: aliceJar })
    assert.equal((aliceAfterCancel.json.balances as Record<string, number>).SAR, 500_000)

    // Pools payday-spike preview (read-only stress simulation)
    const pools = await api('/api/v1/pools?corridor=SGD&spikeMultiplier=3')
    assert.equal(pools.res.status, 200)
    const sgdPool = (pools.json.pools as Array<{ paydaySpikePreview: { mode: string; spikeMultiplier: number } }>)[0]
    assert.equal(sgdPool.paydaySpikePreview.mode, 'read_only_stress_preview')
    assert.equal(sgdPool.paydaySpikePreview.spikeMultiplier, 3)

    // SMB Invoice (150 bps fee + net credited + 30/365 yield) + Unique e-FIRA
    const bobWalletBeforeInv = await api('/api/v1/wallet', { jar: bobJar })
    const bobInrBefore = (bobWalletBeforeInv.json.balances as Record<string, number>).INR
    const inv = await api('/api/v1/invoices', {
      method: 'POST',
      jar: bobJar,
      body: { corridor: 'AED', grossInrMinor: 50_000_000, yieldBps: 1000, tenorDays: 30, buyerLabel: 'Gulf Trading Sim LLC' },
    })
    assert.equal(inv.res.status, 201)
    const invData = inv.json.invoice as { invoiceRef: string; feeInrMinor: number; netInrMinor: number; projectedYieldInrMinor: number; receiptRef: string }
    assert.equal(invData.feeInrMinor, 750_000)
    assert.equal(invData.netInrMinor, 49_250_000)
    assert.equal(invData.projectedYieldInrMinor, 410_959)
    assert.equal((inv.json.balances as Record<string, number>).INR, bobInrBefore + 49_250_000)

    // Duplicate e-FIRA returns exact same receiptRef & L-08 real UTF-8 em-dash disclaimer
    const efira1 = await api('/api/v1/receipts/efira', { method: 'POST', jar: bobJar, body: { invoiceRef: invData.invoiceRef } })
    assert.equal(efira1.res.status, 201)
    const efiraReceipt1 = efira1.json.receipt as { receiptRef: string; label: string; payload: { disclaimer: string } }
    const efiraRef1 = efiraReceipt1.receiptRef
    assert.equal(efiraReceipt1.label, 'Simulated e-FIRA')
    assert.ok(efiraReceipt1.payload.disclaimer.includes('—'), 'e-FIRA disclaimer must contain real em-dash (L-08)')
    assert.ok(!/â€|â‚/.test(efiraReceipt1.payload.disclaimer), 'e-FIRA disclaimer must not contain mojibake (L-08)')
    const efira2 = await api('/api/v1/receipts/efira', { method: 'POST', jar: bobJar, body: { invoiceRef: invData.invoiceRef } })
    assert.equal(efira2.res.status, 200)
    assert.equal(efira2.json.reusedExisting, true)
    assert.equal((efira2.json.receipt as { receiptRef: string }).receiptRef, efiraRef1)

    // Cross-user isolation on receipt & e-FIRA
    const aliceReadBobReceipt = await api(`/api/v1/receipts/${efiraRef1}`, { jar: aliceJar })
    assert.equal(aliceReadBobReceipt.res.status, 403)
    const aliceEfiraBobInv = await api('/api/v1/receipts/efira', { method: 'POST', jar: aliceJar, body: { invoiceRef: invData.invoiceRef } })
    assert.equal(aliceEfiraBobInv.res.status, 403)

    // 60s FX shield persistence + cross-user isolation + confirm + replay guard
    const shield = await api('/api/v1/shields', {
      method: 'POST',
      jar: aliceJar,
      body: { corridor: 'SGD', direction: 'FOREIGN_TO_INR', amountMinor: 100_000 },
    })
    assert.equal(shield.res.status, 201)
    const quoteRef = (shield.json.shield as { quoteRef: string; secondsRemaining: number }).quoteRef
    assert.ok((shield.json.shield as { secondsRemaining: number }).secondsRemaining >= 55)

    const bobReadAliceShield = await api(`/api/v1/shields/${quoteRef}`, { jar: bobJar })
    assert.equal(bobReadAliceShield.res.status, 403)

    // L-14 regression: Bob cross-user confirm using Alice's quoteRef -> 403 + persisted denied audit rows!
    const bobConfirmAliceShield = await api('/api/v1/wallet/convert', {
      method: 'POST',
      jar: bobJar,
      body: { fromCurrency: 'SGD', toCurrency: 'INR', amountMinor: 100_000, quoteRef },
    })
    assert.equal(bobConfirmAliceShield.res.status, 403)
    const deniedAuditDb = createClient({ url: `file:${TEST_DB_ABS}` })
    try {
      const deniedRows = await deniedAuditDb.execute({
        sql: "SELECT action, outcome, reference_id FROM audit_logs WHERE outcome = 'denied' AND action IN ('order.cancel', 'receipt.efira', 'wallet.convert')",
        args: [],
      })
      const actions = new Set(deniedRows.rows.map((r) => String(r.action)))
      assert.ok(actions.has('order.cancel'), 'Denied order.cancel audit row must persist (L-14)')
      assert.ok(actions.has('receipt.efira'), 'Denied receipt.efira audit row must persist (L-14)')
      assert.ok(actions.has('wallet.convert'), 'Denied wallet.convert audit row must persist (L-14)')
    } finally {
      deniedAuditDb.close()
    }

    const aliceConfirm = await api('/api/v1/wallet/convert', {
      method: 'POST',
      jar: aliceJar,
      body: { fromCurrency: 'SGD', toCurrency: 'INR', amountMinor: 100_000, quoteRef },
    })
    assert.equal(aliceConfirm.res.status, 200)

    const aliceConfirmAgain = await api('/api/v1/wallet/convert', {
      method: 'POST',
      jar: aliceJar,
      body: { fromCurrency: 'SGD', toCurrency: 'INR', amountMinor: 100_000, quoteRef },
    })
    assert.equal(aliceConfirmAgain.res.status, 409)
    assert.equal((aliceConfirmAgain.json.error as { code: string }).code, 'quote_already_confirmed')

    // L-07 regression: expired shield persists `status: 'expired'` OUTSIDE the rolled-back 410 tx!
    const expShield = await api('/api/v1/shields', {
      method: 'POST',
      jar: aliceJar,
      body: { corridor: 'AED', direction: 'FOREIGN_TO_INR', amountMinor: 100_000 },
    })
    assert.equal(expShield.res.status, 201)
    const expQuoteRef = (expShield.json.shield as { quoteRef: string }).quoteRef
    const expDb = createClient({ url: `file:${TEST_DB_ABS}` })
    try {
      await expDb.execute({
        sql: 'UPDATE fx_shields SET expires_at = ? WHERE quote_ref = ?',
        args: ['2020-01-01T00:00:00.000Z', expQuoteRef],
      })
    } finally {
      expDb.close()
    }
    const expConfirm = await api('/api/v1/wallet/convert', {
      method: 'POST',
      jar: aliceJar,
      body: { fromCurrency: 'AED', toCurrency: 'INR', amountMinor: 100_000, quoteRef: expQuoteRef },
    })
    assert.equal(expConfirm.res.status, 410)
    assert.equal((expConfirm.json.error as { code: string }).code, 'quote_expired')
    const expDbCheck = createClient({ url: `file:${TEST_DB_ABS}` })
    try {
      const row = await expDbCheck.execute({
        sql: 'SELECT status FROM fx_shields WHERE quote_ref = ?',
        args: [expQuoteRef],
      })
      assert.equal(String(row.rows[0]?.status), 'expired', 'Expired status must persist in SQLite after 410 rollback (L-07)')
    } finally {
      expDbCheck.close()
    }

    // L-10 regression: large AED amount settles exact locked quote minor units with 0 drift!
    const hugeAed = 17_199_995_302 // AED 171,999,953.02
    await api('/api/v1/wallet/topup', { method: 'POST', jar: aliceJar, body: { currency: 'AED', amountMinor: hugeAed } })
    const largeShield = await api('/api/v1/shields', {
      method: 'POST',
      jar: aliceJar,
      body: { corridor: 'AED', direction: 'FOREIGN_TO_INR', amountMinor: hugeAed },
    })
    assert.equal(largeShield.res.status, 201)
    const ls = largeShield.json.shield as { quoteRef: string; grossOutputMinor: number; feeMinor: number; netMinor: number }
    const largeBalBefore = ((await api('/api/v1/wallet', { jar: aliceJar })).json.balances as Record<string, number>).INR
    const largeSettle = await api('/api/v1/wallet/convert', {
      method: 'POST',
      jar: aliceJar,
      body: { fromCurrency: 'AED', toCurrency: 'INR', amountMinor: hugeAed, quoteRef: ls.quoteRef },
    })
    assert.equal(largeSettle.res.status, 200)
    assert.equal(largeSettle.json.grossOutputMinor, ls.grossOutputMinor)
    assert.equal(largeSettle.json.feeMinor, ls.feeMinor)
    assert.equal(largeSettle.json.netOutputMinor, ls.netMinor)
    assert.equal((largeSettle.json.balances as Record<string, number>).INR, largeBalBefore + ls.netMinor)

    // L-11 regression: INR -> AED conversion posts fee into non-INR feeRevenueByCurrency.AED!
    await api('/api/v1/wallet/topup', { method: 'POST', jar: aliceJar, body: { currency: 'INR', amountMinor: 5_000_000 } })
    const inrToAed = await api('/api/v1/wallet/convert', {
      method: 'POST',
      jar: aliceJar,
      body: { fromCurrency: 'INR', toCurrency: 'AED', amountMinor: 5_000_000 },
    })
    assert.equal(inrToAed.res.status, 200)
    assert.ok(Number(inrToAed.json.feeMinor) > 0)

    // Transactions pagination
    const txRes = await api('/api/v1/transactions?limit=10', { jar: aliceJar })
    assert.equal(txRes.res.status, 200)
    assert.ok((txRes.json.transactions as unknown[]).length >= 3)

    // Audit immutability (POST/PUT/PATCH/DELETE -> 405) & zero secret leakage
    for (const verb of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const m = await api('/api/v1/audit', { method: verb, jar: aliceJar })
      assert.equal(m.res.status, 405, `Expected 405 for ${verb} /api/v1/audit`)
      assert.equal((m.json.error as { code: string }).code, 'method_not_allowed')
      assert.equal(m.res.headers.get('allow'), 'GET')
    }
    const aliceAudit = await api('/api/v1/audit?limit=100', { jar: aliceJar })
    const auditText = JSON.stringify(aliceAudit.json)
    assert.ok(!auditText.includes('AlicePass123'))
    assert.ok(!auditText.includes('BobPass123'))
    assert.ok(!auditText.includes('DemoPass!2026'))
    assert.ok(auditText.includes('invoice.create')) // denied event logged!

    // L-02 regression: non-demo user gets 403 on demo/reset; demo user resets balances & restores >=2 open AED orders!
    const nonDemoReset = await api('/api/v1/demo/reset', { method: 'POST', jar: aliceJar })
    assert.equal(nonDemoReset.res.status, 403)
    assert.equal((nonDemoReset.json.error as { code: string }).code, 'forbidden')

    const demoJar = new CookieJar()
    const demoLogin = await api('/api/v1/auth/login', {
      method: 'POST',
      jar: demoJar,
      body: { email: 'nri.demo@example.com', password: 'DemoPass!2026' },
    })
    assert.equal(demoLogin.res.status, 200)
    await api('/api/v1/wallet/topup', { method: 'POST', jar: demoJar, body: { currency: 'INR', amountMinor: 123_456 } })
    // Match seeded AED orders first so reset must actually restore open demo orders!
    await api('/api/v1/orders/match', { method: 'POST', jar: demoJar, body: { corridor: 'AED' } })
    // Empty body WITHOUT Content-Type header must succeed!
    const resetRes = await api('/api/v1/demo/reset', { method: 'POST', jar: demoJar })
    assert.equal(resetRes.res.status, 200)
    assert.equal((resetRes.json.balances as Record<string, number>).INR, 50_000_000)
    assert.ok(Number(resetRes.json.restoredOrders) >= 1, 'Demo reset must restore open FIFO orders (L-02)')
    const openAedDb = createClient({ url: `file:${TEST_DB_ABS}` })
    try {
      const openRows = await openAedDb.execute({
        sql: "SELECT COUNT(*) as cnt FROM orders WHERE corridor = 'AED' AND status IN ('open', 'partial')",
        args: [],
      })
      assert.ok(Number(openRows.rows[0]?.cnt) >= 2, 'AED must have >= 2 open orders after demo reset (L-02)')
    } finally {
      openAedDb.close()
    }

    // Polish: treasury buffer exhaustion returns 409 treasury_buffer_exhausted cleanly without corrupting state
    const hugeIdrMinor = 15_000_000_000_000 // IDR 150B (> ₹15L buffer at 2%)
    const hugeInrMinor = 80_000_000_000 // ₹80 Cr
    await api('/api/v1/wallet/topup', { method: 'POST', jar: aliceJar, body: { currency: 'IDR', amountMinor: hugeIdrMinor } })
    await api('/api/v1/wallet/topup', { method: 'POST', jar: bobJar, body: { currency: 'INR', amountMinor: hugeInrMinor } })
    const bigF = await api('/api/v1/orders', { method: 'POST', jar: aliceJar, body: { corridor: 'IDR', side: 'FOREIGN', amountMinor: hugeIdrMinor } })
    const bigI = await api('/api/v1/orders', { method: 'POST', jar: bobJar, body: { corridor: 'IDR', side: 'INR', amountMinor: hugeInrMinor } })
    assert.equal(bigF.res.status, 201)
    assert.equal(bigI.res.status, 201)
    const bufExhausted = await api('/api/v1/orders/match', { method: 'POST', jar: bobJar, body: { corridor: 'IDR' } })
    assert.equal(bufExhausted.res.status, 409)
    assert.equal((bufExhausted.json.error as { code: string }).code, 'treasury_buffer_exhausted')

    // Global reconciliation check (all journals sum to 0 per currency, zero negative wallets, non-INR fees tracked!)
    const rec = await api('/api/v1/reconcile', { jar: demoJar })
    assert.equal(rec.res.status, 200)
    assert.equal(rec.json.ok, true)
    assert.equal(rec.json.unbalancedJournalCount, 0)
    assert.equal(rec.json.negativeCustomerAccountCount, 0)
    assert.equal(rec.json.nonIntegerEntryCount, 0)
    assert.equal(rec.json.orphanedEntryCount, 0)
    assert.ok(
      ((rec.json.feeRevenueByCurrency as Record<string, number>).AED ?? 0) > 0,
      'Non-INR mesh fee revenue must appear in feeRevenueByCurrency.AED (L-11)',
    )

    // L-05 regression: rate limit burst rotating spoofed X-Forwarded-For / X-Real-IP STILL hits 429!
    let saw429 = false
    let retryAfter = ''
    for (let i = 0; i < 25; i++) {
      const r = await api('/api/v1/auth/login', {
        method: 'POST',
        headers: {
          'x-forwarded-for': `203.0.113.${i + 1}`,
          'x-real-ip': `198.51.100.${i + 1}`,
        },
        body: { email: 'nobody@testdomain.in', password: 'WrongPassword1' },
      })
      if (r.res.status === 429) {
        saw429 = true
        retryAfter = r.res.headers.get('retry-after') ?? ''
        assert.equal((r.json.error as { type: string }).type, 'rate_limit_error')
        break
      }
    }
    assert.ok(saw429, 'Expected 429 rate_limit_exceeded even when rotating X-Forwarded-For (L-05)')
    assert.ok(Number(retryAfter) >= 1, `Expected positive Retry-After header, got "${retryAfter}"`)

    console.log('   OK: All live HTTP auth, RBAC, isolation, race, idempotency, FIFO, invoice, e-FIRA, shield, audit, reset, reconcile & 429 checks passed!')
  } catch (err) {
    console.error('--- Server stdout ---\n' + stdoutBuf.slice(-2000))
    console.error('--- Server stderr ---\n' + stderrBuf.slice(-2000))
    throw err
  } finally {
    await stopProcess(server)
    await new Promise<void>((resolve) => mockFxServer.close(() => resolve()))
    cleanupTestDb()
  }
}

async function main() {
  runPureUnitTests()
  await runPostJournalGuardUnitTest()
  await runLiveHttpTests()
  console.log('\nALL P2 TESTS PASSED!')
}

main().catch((err) => {
  console.error('\nP2 TESTS FAILED:', err)
  process.exit(1)
})
