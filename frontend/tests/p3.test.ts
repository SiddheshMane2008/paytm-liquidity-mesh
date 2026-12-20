import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { createClient } from '@libsql/client'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_DISCLAIMER,
  SIMULATED_EFIRA_DISCLAIMER,
} from '../src/lib/fx-constants'
import {
  computeFxQuote,
  formatRateSignificant,
  type FxSnapshotData,
} from '../src/lib/fx-service'
import {
  computeCrossRateScaled,
  parseDecimalToScaled,
} from '../src/lib/money'
import {
  normalizeReceiptDoc,
  renderReceiptHtml,
  renderReceiptPdf,
  toPdfSafeAscii,
} from '../src/lib/receipt-renderer'

const ROOT_DIR = path.resolve(import.meta.dirname, '..')
const TEST_PORT = 3007
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`
const COLD_DB_REL = './data/test-p3-cold.db'
const COLD_DB_ABS = path.resolve(ROOT_DIR, 'data', 'test-p3-cold.db')
const WARM_DB_REL = './data/test-p3.db'
const WARM_DB_ABS = path.resolve(ROOT_DIR, 'data', 'test-p3.db')

function countSigFigs(decimalStr: string): number {
  const cleaned = decimalStr.replace('-', '').replace('.', '')
  const stripped = cleaned.replace(/^0+/, '')
  return stripped.length
}

function cleanupDb(absPath: string): void {
  for (const suffix of ['', '-shm', '-wal']) {
    const file = `${absPath}${suffix}`
    if (fs.existsSync(file)) {
      try {
        fs.unlinkSync(file)
      } catch {
        // ignore briefly locked file
      }
    }
  }
}

class CookieJar {
  private cookies = new Map<string, string>()

  ingest(response: Response): void {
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
  }

  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')
  }
}

async function api(
  pathname: string,
  options?: {
    method?: string
    jar?: CookieJar
    body?: unknown
    headers?: Record<string, string>
  },
): Promise<{ res: Response; text: string; json: Record<string, unknown> }> {
  const headers: Record<string, string> = { ...(options?.headers ?? {}) }
  if (options?.jar) {
    const cookie = options.jar.header()
    if (cookie) headers.cookie = cookie
  }
  let body: string | undefined
  if (options?.body !== undefined) {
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
  if (options?.jar) options.jar.ingest(res)
  const text = await res.text()
  let json: Record<string, unknown> = {}
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    json = { _raw: text }
  }
  return { res, text, json }
}

async function waitForServer(timeoutMs = 45_000, getLogs?: () => string): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastStatus = 'no-response'
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/health`)
      if (res.status === 200) return
      lastStatus = `HTTP ${res.status}`
    } catch (err) {
      lastStatus = err instanceof Error ? err.message : 'fetch-error'
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(
    `Server failed to start at ${BASE_URL} within ${timeoutMs}ms (last=${lastStatus})\n${getLogs?.() ?? ''}`,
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

function collectFilesRecursively(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectFilesRecursively(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

function runStaticClientBundleScan(): void {
  console.log('1) Scanning client bundles & client-safe files for provider URL leaks...')
  const forbidden = 'open.er-api.com'
  const targets = [
    ...collectFilesRecursively(path.join(ROOT_DIR, '.next', 'static')),
    ...collectFilesRecursively(path.join(ROOT_DIR, 'src', 'mesh')),
    path.join(ROOT_DIR, 'src', 'lib', 'fx-constants.ts'),
    path.join(ROOT_DIR, 'src', 'app', '(frontend)', 'receipt', '[ref]', 'page.tsx'),
  ]
  const staticCount = collectFilesRecursively(path.join(ROOT_DIR, '.next', 'static')).length
  assert.ok(staticCount > 0, 'Expected built .next/static assets — run npm run build before test:p3')

  const hits: string[] = []
  for (const file of targets) {
    if (!fs.existsSync(file)) continue
    if (!/\.(js|mjs|cjs|ts|tsx|css|json|html|map)$/i.test(file)) continue
    const content = fs.readFileSync(file, 'utf8')
    if (content.includes(forbidden)) {
      hits.push(path.relative(ROOT_DIR, file))
    }
  }
  assert.deepEqual(hits, [], `Found forbidden "${forbidden}" in client-facing files: ${hits.join(', ')}`)
  console.log(`   OK: 0 occurrences of "${forbidden}" across ${targets.length} scanned client files (${staticCount} built static chunks).`)
}

async function runLiveProviderSmokeTest(): Promise<void> {
  console.log('2) Running live open.er-api.com smoke test (server-side)...')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    assert.equal(res.status, 200, `Live provider returned HTTP ${res.status}`)
    const data = (await res.json()) as {
      result?: string
      base_code?: string
      time_last_update_utc?: string
      rates?: Record<string, number>
    }
    assert.equal(data.result, 'success')
    assert.equal(data.base_code, 'USD')
    assert.ok(Number.isFinite(Date.parse(data.time_last_update_utc ?? '')))
    for (const code of ['USD', 'INR', 'AED', 'SGD', 'SAR', 'IDR']) {
      const rate = data.rates?.[code]
      assert.ok(typeof rate === 'number' && Number.isFinite(rate) && rate > 0, `Missing live rate for ${code}`)
    }
    console.log(
      `   OK: Live open.er-api.com returned USD, INR (${data.rates!.INR}), AED (${data.rates!.AED}), SGD (${data.rates!.SGD}), SAR (${data.rates!.SAR}), IDR (${data.rates!.IDR}).`,
    )
  } finally {
    clearTimeout(timer)
  }
}

async function runPureUnitTests(): Promise<void> {
  console.log('3) Running pure FX math, peg precision, PDF & HTML escaping unit tests...')
  const inr = parseDecimalToScaled('92.470696')
  const aed = parseDecimalToScaled('3.6725')
  const sgd = parseDecimalToScaled('1.30217')
  const sar = parseDecimalToScaled('3.75')
  const idr = parseDecimalToScaled('18434.013973')

  const idrToInrStr = formatRateSignificant(computeCrossRateScaled(idr, inr), 8)
  assert.ok(countSigFigs(idrToInrStr) >= 6, `Expected >= 6 sig figs for IDR->INR, got ${idrToInrStr}`)
  assert.ok(idrToInrStr.startsWith('0.0050163'), `Unexpected IDR->INR: ${idrToInrStr}`)

  const aedToInrStr = formatRateSignificant(computeCrossRateScaled(aed, inr), 8)
  assert.ok(countSigFigs(aedToInrStr) >= 6)
  assert.ok(aedToInrStr.startsWith('25.1792'))

  const snapshot: FxSnapshotData = {
    base: 'USD',
    rates: { USD: '1', INR: '92.470696', AED: '3.6725', SGD: '1.30217', SAR: '3.75', IDR: '18434.013973' },
    unitsPerUsdScaled: { USD: parseDecimalToScaled('1'), INR: inr, AED: aed, SGD: sgd, SAR: sar, IDR: idr },
    providerAsOf: '2026-12-20T00:02:31.000Z',
    fetchedAt: '2026-12-20T01:00:00.000Z',
    stale: false,
    source: 'open.er-api.com',
    cacheTtlSeconds: 3600,
    attributionLabel: FX_ATTRIBUTION_LABEL,
    attributionUrl: FX_ATTRIBUTION_URL,
    disclaimer: FX_DISCLAIMER,
  }

  // Exact ₹5L benchmark in whyThisPrice (D-007) AND canonical toCurrency settlement (L-19)
  const q5l = computeFxQuote({
    snapshot,
    corridor: 'AED',
    direction: 'INR_TO_FOREIGN',
    amountMinor: 50_000_000n,
  })
  assert.equal(q5l.feeCurrency, 'AED')
  assert.equal(q5l.settlementFeeCurrency, 'AED')
  assert.equal(q5l.settlementFeeMinor, q5l.feeMinor)
  assert.equal(q5l.grossOutputMinor, q5l.feeMinor + q5l.netMinor)
  assert.equal(q5l.netOutputMinor, q5l.netMinor)
  assert.equal(q5l.whyThisPrice.comparisonCurrency, 'INR')
  assert.equal(q5l.whyThisPrice.feeCurrency, 'INR')
  assert.equal(q5l.whyThisPrice.feeMinor, 200_000)
  assert.equal(q5l.whyThisPrice.netMinor, 49_800_000)
  assert.equal(q5l.whyThisPrice.hiddenMarkupBps, 0)
  assert.equal(q5l.whyThisPrice.feeBps, 40)
  assert.equal(q5l.whyThisPrice.swiftFeeMinor, 2_100_000)
  assert.equal(q5l.whyThisPrice.legacyFeeMinor, 3_180_000)
  assert.equal(q5l.whyThisPrice.savingsVsSwiftMinor, 1_900_000)
  assert.equal(q5l.whyThisPrice.savingsVsLegacyMinor, 2_980_000)

  // Live AED 20,000 != hardcoded ₹5,00,000
  const qAed20k = computeFxQuote({
    snapshot,
    corridor: 'AED',
    direction: 'FOREIGN_TO_INR',
    amountMinor: 2_000_000n,
  })
  assert.equal(qAed20k.grossOutputMinor, 50_358_446)
  assert.notEqual(qAed20k.grossOutputMinor, 50_000_000)

  // PDF WinAnsi sanitization & rendering with ₹, —, →, control chars, long ref wrapping & XSS text
  assert.equal(toPdfSafeAscii('₹5,00,000 — AED → INR'), 'INR 5,00,000 -- AED -> INR')
  assert.equal(toPdfSafeAscii('foo\nbar\tbaz'), 'foo bar baz')
  const normalized = normalizeReceiptDoc({
    receiptRef: 'efira_unit_001',
    invoiceRef: 'inv_unit_001',
    relatedRef: 'inv_unit_001_extended_reference_identifier_for_wrapping_0123456789abcdef',
    kind: 'efira',
    corridor: 'AED',
    label: 'Simulated e-FIRA',
    createdAt: '2026-12-20T01:00:00.000Z',
    payload: {
      buyerLabel: '<script>alert("xss")</script> LLC — Dubai',
      grossInrMinor: 50_000_000,
      feeBps: 150,
      feeInrMinor: 750_000,
      netInrMinor: 49_250_000,
      yieldBps: 1000,
      tenorDays: 30,
      projectedYieldInrMinor: 410_959,
      indicativeRate: aedToInrStr,
      source: 'open.er-api.com',
      providerAsOf: '2026-12-20T00:02:31.000Z',
      fetchedAt: '2026-12-20T01:00:00.000Z',
      issuedAtUtc: '2026-12-20T01:00:00.000Z',
    },
  })
  const pdfBytes = await renderReceiptPdf(normalized)
  assert.ok(pdfBytes.length > 800, `PDF unexpectedly small: ${pdfBytes.length}`)
  assert.equal(Buffer.from(pdfBytes.subarray(0, 5)).toString('ascii'), '%PDF-')

  const html = renderReceiptHtml(normalized)
  assert.ok(!html.includes('<script>alert('), 'HTML must escape raw <script> tags')
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'))
  assert.ok(html.includes('@media print'))
  assert.ok(html.includes('₹5,00,000.00'))
  assert.ok(html.includes(SIMULATED_EFIRA_DISCLAIMER))
  assert.ok(html.includes(FX_ATTRIBUTION_LABEL))
  assert.ok(html.includes(FX_ATTRIBUTION_URL))
  console.log('   OK: Pure FX math, sig-figs, exact ₹5L, PDF WinAnsi safety & HTML XSS escaping passed.')
}

function spawnNextServer(env: NodeJS.ProcessEnv): {
  proc: ChildProcess
  getLogs: () => string
} {
  const nextBin = path.join(ROOT_DIR, 'node_modules', 'next', 'dist', 'bin', 'next')
  const proc = spawn(
    process.execPath,
    [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(TEST_PORT)],
    {
      cwd: ROOT_DIR,
      env: { ...env, NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let out = ''
  let err = ''
  proc.stdout?.on('data', (d) => {
    out += String(d)
  })
  proc.stderr?.on('data', (d) => {
    err += String(d)
  })
  return {
    proc,
    getLogs: () => `stdout:\n${out.slice(-2000)}\nstderr:\n${err.slice(-2000)}`,
  }
}

async function runColdOutageTests(): Promise<void> {
  console.log('4) Testing cold-start FX outage -> 503 fx_unavailable & 0-snapshot history...')
  cleanupDb(COLD_DB_ABS)

  const failServer = http.createServer((_req, res) => {
    res.writeHead(502, { 'content-type': 'text/plain' })
    res.end('SECRET_UPSTREAM_BODY_MARKER_COLD')
  })
  await new Promise<void>((resolve) => failServer.listen(0, '127.0.0.1', () => resolve()))
  const failPort = (failServer.address() as AddressInfo).port

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_ADAPTER: 'sqlite',
    DATABASE_URL: `file:${COLD_DB_REL}`,
    PAYLOAD_SECRET: 'p3-cold-test-secret-0123456789abcdef',
    COOKIE_SECURE: 'false',
    LOCAL_HTTP: 'true',
    FX_API_URL: `http://127.0.0.1:${failPort}/v6/latest/USD`,
    FX_CACHE_TTL_MS: '1200',
    FX_FETCH_TIMEOUT_MS: '3000',
    NODE_OPTIONS: '--no-deprecation --max-old-space-size=1024',
  }

  const { NODE_ENV: _omit, ...seedEnv } = env
  void _omit
  await runSeedSubprocess(seedEnv)

  const srv = spawnNextServer(env)
  try {
    await waitForServer(45_000, srv.getLogs)

    for (const p of [
      '/api/v1/fx/rates',
      '/api/v1/fx/quote?corridor=AED&direction=FOREIGN_TO_INR&amountMinor=2000000',
      '/api/v1/corridors',
    ]) {
      const r = await api(p)
      assert.equal(r.res.status, 503, `Expected 503 on cold outage for ${p}, got ${r.res.status}: ${r.text}`)
      assert.equal((r.json.error as { code?: string }).code, 'fx_unavailable')
      assert.ok(!r.text.includes('SECRET_UPSTREAM_BODY_MARKER_COLD'), 'Upstream error body leaked!')
    }

    const hist0 = await api('/api/v1/fx/history?corridor=AED')
    assert.equal(hist0.res.status, 200)
    assert.equal(hist0.json.count, 0)
    assert.equal(hist0.json.insufficientData, true)
    assert.deepEqual(hist0.json.points, [])
    console.log('   OK: Cold outage returned sanitized 503 fx_unavailable & honest empty history.')
  } finally {
    await stopProcess(srv.proc)
    await new Promise<void>((resolve) => failServer.close(() => resolve()))
    cleanupDb(COLD_DB_ABS)
  }
}

async function runWarmIntegrationTests(): Promise<void> {
  console.log('5) Testing single-flight, pegs, stale fallback, recovery, 60s lock, history, PDF & print...')
  cleanupDb(WARM_DB_ABS)

  let upstreamHits = 0
  let mockMode: 'ok' | 'fail' | 'malformed' = 'ok'
  let mockPayload = {
    result: 'success',
    base_code: 'USD',
    time_last_update_utc: 'Sat, 20 Dec 2026 00:01:00 +0000',
    rates: {
      USD: 1,
      INR: 92.470696,
      AED: 3.99, // intentionally drifted to verify fixed peg override to 3.6725!
      SGD: 1.30217,
      SAR: 4.10, // intentionally drifted to verify fixed peg override to 3.75!
      IDR: 18434.013973,
    },
  }

  const mockFx = http.createServer((_req, res) => {
    upstreamHits += 1
    if (mockMode === 'fail') {
      res.writeHead(502, { 'content-type': 'text/plain' })
      res.end('RAW_UPSTREAM_BODY_DO_NOT_LEAK')
      return
    }
    if (mockMode === 'malformed') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"result":"error","bad":true}')
      return
    }
    // Slight delay so 8 concurrent cold misses genuinely overlap inside inFlightFetch!
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(mockPayload))
    }, 120)
  })
  await new Promise<void>((resolve) => mockFx.listen(0, '127.0.0.1', () => resolve()))
  const mockPort = (mockFx.address() as AddressInfo).port

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_ADAPTER: 'sqlite',
    DATABASE_URL: `file:${WARM_DB_REL}`,
    PAYLOAD_SECRET: 'p3-warm-test-secret-0123456789abcdef',
    COOKIE_SECURE: 'false',
    LOCAL_HTTP: 'true',
    FX_API_URL: `http://127.0.0.1:${mockPort}/v6/latest/USD`,
    FX_CACHE_TTL_MS: '1200',
    FX_FETCH_TIMEOUT_MS: '4000',
    RATE_LIMIT_AUTH_MAX: '20',
    RATE_LIMIT_MONEY_MAX: '60',
    NODE_OPTIONS: '--no-deprecation --max-old-space-size=1024',
  }

  const { NODE_ENV: _omit, ...seedEnv } = env
  void _omit
  await runSeedSubprocess(seedEnv)

  const srv = spawnNextServer(env)
  try {
    await waitForServer(45_000, srv.getLogs)

    // A) 8 concurrent cache misses -> EXACTLY 1 upstream hit!
    const concurrent = await Promise.all(
      Array.from({ length: 8 }, () => api('/api/v1/fx/rates')),
    )
    for (const r of concurrent) {
      assert.equal(r.res.status, 200, `Expected 200 from concurrent /fx/rates, got ${r.res.status}`)
    }
    assert.equal(upstreamHits, 1, `Expected single-flight dedupe (1 hit), got ${upstreamHits}`)

    // Repeat call within TTL -> still 1 hit!
    const cachedRes = await api('/api/v1/fx/rates')
    assert.equal(cachedRes.res.status, 200)
    assert.equal(upstreamHits, 1, `Expected cache hit within TTL (1 hit), got ${upstreamHits}`)

    const rates1 = cachedRes.json
    assert.equal(rates1.stale, false)
    assert.equal(rates1.source, 'open.er-api.com')
    assert.equal(rates1.attributionLabel, FX_ATTRIBUTION_LABEL)
    assert.equal(rates1.attributionUrl, FX_ATTRIBUTION_URL)
    assert.equal(rates1.disclaimer, FX_DISCLAIMER)
    const origProviderAsOf = String(rates1.providerAsOf)
    const origFetchedAt = String(rates1.fetchedAt)
    assert.notEqual(origProviderAsOf, origFetchedAt)

    const cList = rates1.corridors as Array<{
      currency: string
      foreignToInr: string
      inrToForeign: string
      peg: { type: string; usdRate: string; authority?: string }
    }>
    const byCur = new Map(cList.map((c) => [c.currency, c]))
    assert.equal(byCur.get('AED')!.peg.type, 'fixed')
    assert.equal(byCur.get('AED')!.peg.usdRate, '3.6725')
    assert.equal(byCur.get('SAR')!.peg.type, 'fixed')
    assert.equal(byCur.get('SAR')!.peg.usdRate, '3.75')
    assert.equal(byCur.get('SGD')!.peg.type, 'floating')
    assert.equal(byCur.get('IDR')!.peg.type, 'floating')
    assert.ok(countSigFigs(byCur.get('IDR')!.foreignToInr) >= 6)
    assert.ok(countSigFigs(byCur.get('IDR')!.inrToForeign) >= 6)

    // B) Honest history with 1 snapshot
    const hist1 = await api('/api/v1/fx/history?corridor=AED')
    assert.equal(hist1.res.status, 200)
    assert.equal(hist1.json.count, 1)
    assert.equal(hist1.json.insufficientData, true)
    assert.equal((hist1.json.points as unknown[]).length, 1)

    // C) "Why this price" across ALL 4 corridors + exact ₹5L benchmark + L-19 canonical settlement
    for (const cor of ['AED', 'SGD', 'SAR', 'IDR']) {
      const qr = await api(`/api/v1/fx/quote?corridor=${cor}&direction=INR_TO_FOREIGN&amountMinor=50000000`)
      assert.equal(qr.res.status, 200, `Quote failed for ${cor}: ${qr.text}`)
      assert.equal(qr.json.hiddenMarkupBps, 0)
      assert.equal(qr.json.nettingFeeBps, 40)
      assert.equal(qr.json.feeCurrency, cor)
      assert.equal(qr.json.settlementFeeCurrency, cor)
      assert.equal(qr.json.settlementFeeMinor, qr.json.feeMinor)
      assert.equal(qr.json.grossOutputMinor, Number(qr.json.feeMinor) + Number(qr.json.netMinor))
      assert.equal(qr.json.netOutputMinor, qr.json.netMinor)
      const wtp = qr.json.whyThisPrice as Record<string, unknown>
      assert.equal(wtp.comparisonCurrency, 'INR')
      assert.equal(wtp.feeCurrency, 'INR')
      assert.equal(wtp.hiddenMarkupBps, 0)
      assert.equal(wtp.feeBps, 40)
      assert.equal(wtp.feeMinor, 200_000)
      assert.equal(wtp.netMinor, 49_800_000)
      assert.equal(wtp.swiftFeeBps, 420)
      assert.equal(wtp.swiftFeeMinor, 2_100_000)
      assert.equal(wtp.legacyFeeBps, 636)
      assert.equal(wtp.legacyFeeMinor, 3_180_000)
      assert.equal(wtp.savingsVsSwiftMinor, 1_900_000)
      assert.equal(wtp.savingsVsLegacyMinor, 2_980_000)
      assert.equal(wtp.midMarketRate, wtp.appliedRate)
      assert.equal(qr.json.attributionLabel, FX_ATTRIBUTION_LABEL)
      assert.equal(qr.json.disclaimer, FX_DISCLAIMER)

      // Also test FOREIGN_TO_INR direction
      const qf = await api(`/api/v1/fx/quote?corridor=${cor}&direction=FOREIGN_TO_INR&amountMinor=2000000`)
      assert.equal(qf.res.status, 200)
      assert.equal(qf.json.feeCurrency, 'INR')
      assert.ok(Number(qf.json.grossOutputMinor) === Number(qf.json.feeMinor) + Number(qf.json.netMinor))
    }

    // L-20: verify /corridors returns peg.usdRate as string across all 4 corridors
    const corRes = await api('/api/v1/corridors')
    assert.equal(corRes.res.status, 200)
    const corList = corRes.json.corridors as Array<{ currency: string; peg: { type: string; usdRate: unknown } }>
    for (const c of corList) {
      assert.equal(typeof c.peg.usdRate, 'string', `Expected /corridors ${c.currency} peg.usdRate to be string`)
      assert.ok((c.peg.usdRate as string).length > 0)
    }

    // D) Warm outage -> stale: true with original providerAsOf & fetchedAt
    await new Promise((r) => setTimeout(r, 1350))
    mockMode = 'fail'
    const staleRes = await api('/api/v1/fx/rates')
    assert.equal(staleRes.res.status, 200)
    assert.equal(staleRes.json.stale, true)
    assert.equal(staleRes.json.providerAsOf, origProviderAsOf)
    assert.equal(staleRes.json.fetchedAt, origFetchedAt)
    assert.ok(!staleRes.text.includes('RAW_UPSTREAM_BODY_DO_NOT_LEAK'))

    // Malformed upstream JSON also keeps stale fallback safely
    mockMode = 'malformed'
    const staleRes2 = await api('/api/v1/fx/rates')
    assert.equal(staleRes2.res.status, 200)
    assert.equal(staleRes2.json.stale, true)
    assert.equal(staleRes2.json.fetchedAt, origFetchedAt)

    // E) Recovery clears stale: false & persists snapshot #2
    mockMode = 'ok'
    mockPayload = {
      ...mockPayload,
      time_last_update_utc: 'Sun, 21 Dec 2026 00:01:00 +0000',
      rates: { ...mockPayload.rates, INR: 95.5, SGD: 1.25, IDR: 17000 },
    }
    const recRes = await api('/api/v1/fx/rates')
    assert.equal(recRes.res.status, 200)
    assert.equal(recRes.json.stale, false)
    assert.equal(recRes.json.inrPerUsd, '95.5')

    // Snapshot #3 after TTL expires
    await new Promise((r) => setTimeout(r, 1350))
    mockPayload = {
      ...mockPayload,
      time_last_update_utc: 'Mon, 22 Dec 2026 00:01:00 +0000',
      rates: { ...mockPayload.rates, INR: 93.25, SGD: 1.28, IDR: 17500 },
    }
    const recRes3 = await api('/api/v1/fx/rates')
    assert.equal(recRes3.res.status, 200)
    assert.equal(recRes3.json.stale, false)
    assert.equal(recRes3.json.inrPerUsd, '93.25')

    // Honest history with 3 real ascending snapshots
    const hist3 = await api('/api/v1/fx/history?corridor=AED')
    assert.equal(hist3.res.status, 200)
    assert.equal(hist3.json.count, 3)
    assert.equal(hist3.json.insufficientData, false)
    const pts = hist3.json.points as Array<{ inrPerUsd: string; fetchedAt: string }>
    assert.equal(pts.length, 3)
    assert.equal(pts[0].inrPerUsd, '92.470696')
    assert.equal(pts[1].inrPerUsd, '95.5')
    assert.equal(pts[2].inrPerUsd, '93.25')
    assert.ok(Date.parse(pts[0].fetchedAt) <= Date.parse(pts[1].fetchedAt))
    assert.ok(Date.parse(pts[1].fetchedAt) <= Date.parse(pts[2].fetchedAt))

    // F) Register Alice (NRI) & Bob (SMB) for 60s FX-shield lock + PDF/print tests
    const aliceJar = new CookieJar()
    const bobJar = new CookieJar()
    assert.equal(
      (
        await api('/api/v1/auth/register', {
          method: 'POST',
          jar: aliceJar,
          body: {
            email: 'alice.p3@testdomain.in',
            password: 'AlicePass123',
            displayName: 'Alice P3 NRI',
            role: 'NRI',
            homeCorridor: 'AED',
          },
        })
      ).res.status,
      201,
    )
    assert.equal(
      (
        await api('/api/v1/auth/register', {
          method: 'POST',
          jar: bobJar,
          body: {
            email: 'bob.p3@testdomain.in',
            password: 'BobPass123',
            displayName: 'Bob P3 SMB',
            role: 'SMB',
            homeCorridor: 'AED',
          },
        })
      ).res.status,
      201,
    )
    assert.equal(
      (
        await api('/api/v1/wallet/topup', {
          method: 'POST',
          jar: aliceJar,
          body: { currency: 'AED', amountMinor: 2_000_000 },
        })
      ).res.status,
      200,
    )

    // Create 60s FX shield lock at R3 (INR=93.25)
    const shieldRes = await api('/api/v1/shields', {
      method: 'POST',
      jar: aliceJar,
      body: { corridor: 'AED', direction: 'FOREIGN_TO_INR', amountMinor: 200_000 },
    })
    assert.equal(shieldRes.res.status, 201, shieldRes.text)
    const sh = shieldRes.json.shield as {
      quoteRef: string
      grossOutputMinor: number
      feeMinor: number
      netMinor: number
      appliedRateScaled: string
      providerAsOf: string
      fetchedAt: string
      stale: boolean
      secondsRemaining: number
      disclaimer: string
      lockNote: string
      attributionLabel: string
      attributionUrl: string
      serverNow: string
      expiresAt: string
      whyThisPrice: Record<string, unknown>
    }
    assert.ok(sh.secondsRemaining >= 55)
    assert.equal(sh.stale, false)
    assert.equal(sh.disclaimer, FX_DISCLAIMER)
    assert.equal(sh.attributionLabel, FX_ATTRIBUTION_LABEL)
    assert.equal(sh.attributionUrl, FX_ATTRIBUTION_URL)
    assert.ok(sh.lockNote.includes('60 seconds'))
    assert.ok(sh.providerAsOf && sh.fetchedAt && sh.serverNow && sh.expiresAt)
    assert.ok(sh.whyThisPrice)

    // GET /api/v1/shields/[ref] active, cross-user 403, confirm extra JSON key 400
    const bobReadShield = await api(`/api/v1/shields/${sh.quoteRef}`, { jar: bobJar })
    assert.equal(bobReadShield.res.status, 403)
    const aliceReadShield = await api(`/api/v1/shields/${sh.quoteRef}`, { jar: aliceJar })
    assert.equal(aliceReadShield.res.status, 200)
    assert.equal((aliceReadShield.json.shield as { status: string }).status, 'active')
    const extraKeyConfirm = await api(`/api/v1/shields/${sh.quoteRef}/confirm`, {
      method: 'POST',
      jar: aliceJar,
      body: { unexpected: true },
    })
    assert.equal(extraKeyConfirm.res.status, 400)

    // Move live FX feed to R4 (INR=99.00) and expire cache so live endpoint genuinely reflects 99.00!
    await new Promise((r) => setTimeout(r, 1350))
    mockPayload = {
      ...mockPayload,
      time_last_update_utc: 'Tue, 23 Dec 2026 00:01:00 +0000',
      rates: { ...mockPayload.rates, INR: 99.0 },
    }
    const liveMoved = await api('/api/v1/fx/rates')
    assert.equal(liveMoved.json.inrPerUsd, '99')

    // Confirm Alice's shield via POST /api/v1/shields/[ref]/confirm -> MUST execute at locked R3 (NOT R4!)
    const bobConfirm = await api(`/api/v1/shields/${sh.quoteRef}/confirm`, {
      method: 'POST',
      jar: bobJar,
      headers: { 'Idempotency-Key': 'bob-cross-1' },
      body: {},
    })
    assert.equal(bobConfirm.res.status, 403)

    const confirm1 = await api(`/api/v1/shields/${sh.quoteRef}/confirm`, {
      method: 'POST',
      jar: aliceJar,
      headers: { 'Idempotency-Key': 'shield-key-1' },
      body: {},
    })
    assert.equal(confirm1.res.status, 200, confirm1.text)
    assert.equal(confirm1.json.appliedRateScaled, sh.appliedRateScaled)
    assert.equal(confirm1.json.grossOutputMinor, sh.grossOutputMinor)
    assert.equal(confirm1.json.feeMinor, sh.feeMinor)
    assert.equal(confirm1.json.netOutputMinor, sh.netMinor)
    const convertReceiptRef = String(confirm1.json.receiptRef)

    // SAME Idempotency-Key -> 200 replay!
    const confirmReplay = await api(`/api/v1/shields/${sh.quoteRef}/confirm`, {
      method: 'POST',
      jar: aliceJar,
      headers: { 'Idempotency-Key': 'shield-key-1' },
      body: {},
    })
    assert.equal(confirmReplay.res.status, 200)
    assert.equal(confirmReplay.res.headers.get('x-idempotent-replayed'), 'true')
    assert.equal(confirmReplay.json.receiptRef, convertReceiptRef)

    // NEW Idempotency-Key on already-confirmed quote -> 409 quote_already_confirmed!
    const confirmNewKey = await api(`/api/v1/shields/${sh.quoteRef}/confirm`, {
      method: 'POST',
      jar: aliceJar,
      headers: { 'Idempotency-Key': 'shield-key-2' },
      body: {},
    })
    assert.equal(confirmNewKey.res.status, 409)
    assert.equal((confirmNewKey.json.error as { code: string }).code, 'quote_already_confirmed')

    // Cross-endpoint Idempotency-Key reuse -> 400 idempotency_error
    const crossEndpointKey = await api('/api/v1/wallet/convert', {
      method: 'POST',
      jar: aliceJar,
      headers: { 'Idempotency-Key': 'shield-key-1' },
      body: { fromCurrency: 'AED', toCurrency: 'INR', amountMinor: 200_000, quoteRef: sh.quoteRef },
    })
    assert.equal(crossEndpointKey.res.status, 400)
    assert.equal((crossEndpointKey.json.error as { code: string }).code, 'idempotency_error')

    // L-19 + L-20: INR_TO_FOREIGN exact 0-drift parity across ALL 4 corridors
    // AND floating peg.usdRate persisted on GET /api/v1/shields/[ref]!
    assert.equal(
      (
        await api('/api/v1/wallet/topup', {
          method: 'POST',
          jar: aliceJar,
          body: { currency: 'INR', amountMinor: 120_000_000 },
        })
      ).res.status,
      200,
    )
    const latestRatesNow = (await api('/api/v1/fx/rates')).json.corridors as Array<{
      currency: string
      usdRate: string
    }>
    const usdRateMap = new Map(latestRatesNow.map((c) => [c.currency, c.usdRate]))

    const parityCases: Array<{ corridor: 'AED' | 'SGD' | 'SAR' | 'IDR'; amountMinor: number }> = [
      { corridor: 'AED', amountMinor: 10_000 }, // ₹100
      { corridor: 'SGD', amountMinor: 50_000_000 }, // ₹5L
      { corridor: 'SAR', amountMinor: 50_000_000 }, // ₹5L
      { corridor: 'IDR', amountMinor: 123_456 }, // ₹1,234.56
    ]
    for (const tc of parityCases) {
      const qRes = await api(
        `/api/v1/fx/quote?corridor=${tc.corridor}&direction=INR_TO_FOREIGN&amountMinor=${tc.amountMinor}`,
      )
      assert.equal(qRes.res.status, 200)
      const qGross = Number(qRes.json.grossOutputMinor)
      const qFee = Number(qRes.json.feeMinor)
      const qNet = Number(qRes.json.netOutputMinor)

      const sCreate = await api('/api/v1/shields', {
        method: 'POST',
        jar: aliceJar,
        body: { corridor: tc.corridor, direction: 'INR_TO_FOREIGN', amountMinor: tc.amountMinor },
      })
      assert.equal(sCreate.res.status, 201)
      const sc = sCreate.json.shield as Record<string, unknown>
      assert.equal(sc.grossOutputMinor, qGross, `POST /shields gross mismatch on ${tc.corridor}`)
      assert.equal(sc.feeMinor, qFee, `POST /shields fee mismatch on ${tc.corridor}`)
      assert.equal(sc.netMinor, qNet, `POST /shields net mismatch on ${tc.corridor}`)
      assert.equal(sc.netOutputMinor, qNet, `POST /shields netOutput mismatch on ${tc.corridor}`)
      assert.equal(sc.feeCurrency, tc.corridor)
      assert.equal(sc.settlementFeeCurrency, tc.corridor)

      const sGet = await api(`/api/v1/shields/${String(sc.quoteRef)}`, { jar: aliceJar })
      assert.equal(sGet.res.status, 200)
      const sg = sGet.json.shield as Record<string, unknown>
      assert.equal(sg.grossOutputMinor, qGross, `GET /shields gross mismatch on ${tc.corridor}`)
      assert.equal(sg.feeMinor, qFee, `GET /shields fee mismatch on ${tc.corridor}`)
      assert.equal(sg.netMinor, qNet, `GET /shields net mismatch on ${tc.corridor}`)
      assert.equal(sg.fromCurrency, 'INR')
      assert.equal(sg.toCurrency, tc.corridor)
      assert.equal(sg.feeCurrency, tc.corridor)
      const sgPeg = sg.peg as { type: string; usdRate: string }
      assert.equal(sgPeg.usdRate, usdRateMap.get(tc.corridor), `L-20 peg.usdRate mismatch on ${tc.corridor}`)
      assert.ok(/^\d+(?:\.\d+)?$/.test(sgPeg.usdRate), `L-20 peg.usdRate must be decimal string on ${tc.corridor}`)

      const balBefore = Number(
        ((await api('/api/v1/wallet', { jar: aliceJar })).json.balances as Record<string, number>)[tc.corridor] ?? 0,
      )
      // Settle SGD via direct POST /api/v1/wallet/convert with quoteRef (and others via /shields/[ref]/confirm)
      const settleRes =
        tc.corridor === 'SGD'
          ? await api('/api/v1/wallet/convert', {
              method: 'POST',
              jar: aliceJar,
              body: {
                fromCurrency: 'INR',
                toCurrency: 'SGD',
                amountMinor: tc.amountMinor,
                quoteRef: String(sc.quoteRef),
              },
            })
          : await api(`/api/v1/shields/${String(sc.quoteRef)}/confirm`, {
              method: 'POST',
              jar: aliceJar,
              body: {},
            })
      assert.equal(settleRes.res.status, 200, `Settlement failed on ${tc.corridor}: ${settleRes.text}`)
      assert.equal(settleRes.json.grossOutputMinor, qGross, `Settle gross mismatch on ${tc.corridor}`)
      assert.equal(settleRes.json.feeMinor, qFee, `Settle fee mismatch on ${tc.corridor}`)
      assert.equal(settleRes.json.netOutputMinor, qNet, `Settle net mismatch on ${tc.corridor}`)
      const balAfter = Number((settleRes.json.balances as Record<string, number>)[tc.corridor])
      assert.equal(balAfter - balBefore, qNet, `Wallet credit delta mismatch on ${tc.corridor} (L-19)`)
    }

    // Expired quote -> 410 quote_expired + persisted status: 'expired'
    const expShield = await api('/api/v1/shields', {
      method: 'POST',
      jar: aliceJar,
      body: { corridor: 'AED', direction: 'FOREIGN_TO_INR', amountMinor: 100_000 },
    })
    const expRef = (expShield.json.shield as { quoteRef: string }).quoteRef
    const db = createClient({ url: `file:${WARM_DB_ABS}` })
    try {
      await db.execute({
        sql: 'UPDATE fx_shields SET expires_at = ? WHERE quote_ref = ?',
        args: ['2020-01-01T00:00:00.000Z', expRef],
      })
    } finally {
      db.close()
    }
    const expCheckGet = await api(`/api/v1/shields/${expRef}`, { jar: aliceJar })
    assert.equal(expCheckGet.res.status, 200)
    assert.equal((expCheckGet.json.shield as { status: string }).status, 'expired')

    const expConfirm = await api(`/api/v1/shields/${expRef}/confirm`, {
      method: 'POST',
      jar: aliceJar,
      body: {},
    })
    assert.equal(expConfirm.res.status, 410)
    assert.equal((expConfirm.json.error as { code: string }).code, 'quote_expired')

    const dbCheck = createClient({ url: `file:${WARM_DB_ABS}` })
    try {
      const st = await dbCheck.execute({
        sql: 'SELECT status FROM fx_shields WHERE quote_ref = ?',
        args: [expRef],
      })
      assert.equal(String(st.rows[0]?.status), 'expired')
      const denied = await dbCheck.execute({
        sql: "SELECT action FROM audit_logs WHERE outcome = 'denied' AND reference_id = ?",
        args: [sh.quoteRef],
      })
      assert.ok(denied.rows.some((r) => String(r.action) === 'shield.confirm'))
    } finally {
      dbCheck.close()
    }

    // G) Downloadable PDF & Printable HTML (Conversion receipt + XSS-tested e-FIRA)
    assert.equal((await api(`/api/v1/receipts/${convertReceiptRef}/pdf`)).res.status, 401)
    assert.equal((await api(`/api/v1/receipts/${convertReceiptRef}/print`)).res.status, 401)
    assert.equal((await api(`/api/v1/receipts/${convertReceiptRef}/pdf`, { jar: bobJar })).res.status, 403)
    assert.equal((await api(`/api/v1/receipts/${convertReceiptRef}/print`, { jar: bobJar })).res.status, 403)

    const pdf1 = await fetch(`${BASE_URL}/api/v1/receipts/${convertReceiptRef}/pdf`, {
      headers: { cookie: aliceJar.header() },
    })
    assert.equal(pdf1.status, 200)
    assert.equal(pdf1.headers.get('content-type'), 'application/pdf')
    assert.ok((pdf1.headers.get('content-disposition') ?? '').includes(`paytm-mesh-${convertReceiptRef}.pdf`))
    assert.equal(pdf1.headers.get('cache-control'), 'private, no-store')
    const pdfBuf1 = Buffer.from(await pdf1.arrayBuffer())
    assert.equal(pdfBuf1.subarray(0, 5).toString('ascii'), '%PDF-')
    assert.ok(pdfBuf1.length > 800)

    const pdf2 = await fetch(`${BASE_URL}/api/v1/receipts/${convertReceiptRef}/pdf`, {
      headers: { cookie: aliceJar.header() },
    })
    assert.equal(pdf2.status, 200)
    assert.ok((pdf2.headers.get('content-disposition') ?? '').includes(convertReceiptRef))

    const printRes = await api(`/api/v1/receipts/${convertReceiptRef}/print`, { jar: aliceJar })
    assert.equal(printRes.res.status, 200)
    assert.ok((printRes.res.headers.get('content-type') ?? '').includes('text/html'))
    assert.equal(
      printRes.res.headers.get('content-security-policy'),
      "default-src 'none'; style-src 'unsafe-inline'",
    )
    assert.ok(printRes.text.includes('@media print'))
    assert.ok(printRes.text.includes(convertReceiptRef))
    assert.ok(printRes.text.includes(FX_ATTRIBUTION_LABEL))
    assert.ok(printRes.text.includes(FX_DISCLAIMER))
    assert.ok(printRes.text.includes('₹'))

    // Bob SMB invoice with XSS buyerLabel + Simulated e-FIRA PDF & Print
    const inv = await api('/api/v1/invoices', {
      method: 'POST',
      jar: bobJar,
      body: {
        corridor: 'AED',
        grossInrMinor: 50_000_000,
        yieldBps: 1000,
        tenorDays: 30,
        buyerLabel: '<script>alert("xss")</script> Trading',
      },
    })
    assert.equal(inv.res.status, 201)
    const invRef = (inv.json.invoice as { invoiceRef: string }).invoiceRef
    // L-18 regression: expire FX cache + bump mock rate, then immediately call POST /api/v1/receipts/efira
    // Must complete promptly (zero self-deadlock inside runInTransaction!) AND keep writes unlocked!
    await new Promise((r) => setTimeout(r, 1350))
    mockPayload = {
      ...mockPayload,
      time_last_update_utc: 'Wed, 24 Dec 2026 00:01:00 +0000',
      rates: { ...mockPayload.rates, INR: 94.125 },
    }
    const efiraStart = Date.now()
    const efira = await Promise.race([
      api('/api/v1/receipts/efira', {
        method: 'POST',
        jar: bobJar,
        body: { invoiceRef: invRef },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('L-18 deadlock: POST /api/v1/receipts/efira timed out after 10s')), 10_000),
      ),
    ])
    assert.equal(efira.res.status, 201, efira.text)
    assert.ok(Date.now() - efiraStart < 10_000)
    const efiraRef = (efira.json.receipt as { receiptRef: string }).receiptRef

    // Verify follow-up write lock is completely healthy after L-18 e-FIRA snapshot persist
    assert.equal(
      (
        await api('/api/v1/wallet/topup', {
          method: 'POST',
          jar: bobJar,
          body: { currency: 'INR', amountMinor: 10_000 },
        })
      ).res.status,
      200,
    )

    // Verify L-21: corrupt newest fx-snapshots row skipped on warm outage fallback & /fx/history!
    const validCountBeforeCorrupt = (await api('/api/v1/fx/history?corridor=SGD')).json.count as number
    const lastValidInr = String((await api('/api/v1/fx/rates')).json.inrPerUsd)
    const corruptDb = createClient({ url: `file:${WARM_DB_ABS}` })
    try {
      await corruptDb.execute({
        sql: `INSERT INTO fx_snapshots (base, rates, provider_as_of, fetched_at, source, is_stale, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          'USD',
          '{"INR":"NOT_A_NUMBER","AED":"bad"}',
          '2099-01-01T00:00:00.000Z',
          '2099-01-01T00:00:00.000Z',
          'open.er-api.com',
          0,
          '2099-01-01T00:00:00.000Z',
          '2099-01-01T00:00:00.000Z',
        ],
      })
    } finally {
      corruptDb.close()
    }
    await new Promise((r) => setTimeout(r, 1350))
    mockMode = 'fail'
    const corruptFallback = await api('/api/v1/fx/rates')
    assert.equal(corruptFallback.res.status, 200)
    assert.equal(corruptFallback.json.stale, true)
    assert.equal(corruptFallback.json.inrPerUsd, lastValidInr, 'L-21 must skip corrupted latest snapshot')
    const corruptHist = await api('/api/v1/fx/history?corridor=SGD')
    assert.equal(corruptHist.res.status, 200)
    assert.equal(corruptHist.json.count, validCountBeforeCorrupt, 'L-21 history must skip corrupted snapshot')
    assert.ok(/^\d+(?:\.\d+)?$/.test((corruptHist.json.peg as { usdRate: string }).usdRate))
    mockMode = 'ok'

    const efiraPrint = await api(`/api/v1/receipts/${efiraRef}/print`, { jar: bobJar })
    assert.equal(efiraPrint.res.status, 200)
    assert.ok(!efiraPrint.text.includes('<script>alert('), 'XSS payload must be escaped in printable HTML')
    assert.ok(efiraPrint.text.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'))
    assert.ok(efiraPrint.text.includes('Simulated e-FIRA'))
    assert.ok(efiraPrint.text.includes(FX_ATTRIBUTION_LABEL))
    assert.ok(efiraPrint.text.includes('₹5,00,000.00'))

    const efiraPdf = await fetch(`${BASE_URL}/api/v1/receipts/${efiraRef}/pdf`, {
      headers: { cookie: bobJar.header() },
    })
    assert.equal(efiraPdf.status, 200)
    assert.equal(Buffer.from(await efiraPdf.arrayBuffer()).subarray(0, 5).toString('ascii'), '%PDF-')

    // Standalone printable page route renders 200
    const pageRes = await api(`/receipt/${efiraRef}`, { jar: bobJar })
    assert.equal(pageRes.res.status, 200)

    // Verify denied receipt.pdf & receipt.print audit rows persisted
    const auditDb = createClient({ url: `file:${WARM_DB_ABS}` })
    try {
      const deniedRec = await auditDb.execute({
        sql: "SELECT action FROM audit_logs WHERE outcome = 'denied' AND reference_id = ?",
        args: [convertReceiptRef],
      })
      const acts = new Set(deniedRec.rows.map((r) => String(r.action)))
      assert.ok(acts.has('receipt.pdf'), 'Denied receipt.pdf audit row must persist')
      assert.ok(acts.has('receipt.print'), 'Denied receipt.print audit row must persist')
    } finally {
      auditDb.close()
    }

    // Reconcile ledger after all shield settlements & invoice
    const rec = await api('/api/v1/reconcile', { jar: aliceJar })
    assert.equal(rec.res.status, 200)
    assert.equal(rec.json.ok, true)

    console.log('   OK: All live FX, peg override, dedupe, stale/recovery, history, 60s lock, PDF & print checks passed!')
  } catch (err) {
    console.error(srv.getLogs())
    throw err
  } finally {
    await stopProcess(srv.proc)
    await new Promise<void>((resolve) => mockFx.close(() => resolve()))
    cleanupDb(WARM_DB_ABS)
  }
}

async function main() {
  runStaticClientBundleScan()
  await runLiveProviderSmokeTest()
  await runPureUnitTests()
  await runColdOutageTests()
  await runWarmIntegrationTests()
  console.log('\nALL P3 TESTS PASSED!')
}

main().catch((err) => {
  console.error('\nP3 TESTS FAILED:', err)
  process.exit(1)
})
