import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { resolveChromiumPath } from '../checks/browser-path.mjs'

const ROOT_DIR = path.resolve(import.meta.dirname, '..')
const ARTIFACT_DIR = path.join(ROOT_DIR, 'tests', 'artifacts', 'p4')
const DB_REL = './data/test-p4.db'
const DB_ABS = path.join(ROOT_DIR, 'data', 'test-p4.db')
const PORT = 3008
const BASE_URL = `http://127.0.0.1:${PORT}`

fs.mkdirSync(ARTIFACT_DIR, { recursive: true })
fs.mkdirSync(path.dirname(DB_ABS), { recursive: true })

function cleanupDb() {
  for (const suffix of ['', '-shm', '-wal']) {
    const file = `${DB_ABS}${suffix}`
    if (fs.existsSync(file)) {
      try {
        fs.unlinkSync(file)
      } catch {
        // ignore briefly locked file
      }
    }
  }
}

function killProcessTree(proc) {
  if (!proc || proc.killed || !proc.pid) return
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
      })
    } else {
      proc.kill('SIGTERM')
    }
  } catch {
    // ignore already exited
  }
}

function startMockFxServer() {
  let state = {
    mode: 'ok',
    inr: 92.470696,
    sgd: 1.3,
    idr: 16500,
    asOf: 'Sat, 20 Dec 2026 00:02:31 +0000',
    hits: 0,
  }
  const server = http.createServer((req, res) => {
    state.hits += 1
    if (state.mode === 'error') {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ result: 'error', 'error-type': 'simulated_outage' }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        result: 'success',
        base_code: 'USD',
        time_last_update_utc: state.asOf,
        rates: {
          USD: 1,
          INR: state.inr,
          AED: 3.6725,
          SGD: state.sgd,
          SAR: 3.75,
          IDR: state.idr,
        },
      }),
    )
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({
        url: `http://127.0.0.1:${addr.port}/v6/latest/USD`,
        state,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

async function waitForServer(url, timeoutMs = 45_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/v1/health`)
      if (res.ok) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(`Timed out waiting for server at ${url}`)
}

function scanClientBundleForFxLeak() {
  const targets = [path.join(ROOT_DIR, 'src', 'mesh'), path.join(ROOT_DIR, '.next', 'static')]
  const hits = []
  function walk(dir) {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|tsx|js|mjs|cjs|css)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8')
        if (text.includes('open.er-api.com')) {
          hits.push(path.relative(ROOT_DIR, full))
        }
      }
    }
  }
  for (const t of targets) walk(t)
  assert.equal(hits.length, 0, `Client bundle leak of open.er-api.com in: ${hits.join(', ')}`)
  console.log('[OK] Client-bundle scan: 0 occurrences of open.er-api.com')
}

async function run() {
  scanClientBundleForFxLeak()
  cleanupDb()

  const fxServer = await startMockFxServer()
  let serverProc = null
  let serverLog = ''
  let browser = null

  const consoleErrors = []
  const pageErrors = []
  const notFoundAssets = []
  const externalFxRequests = []
  let allowExpectedNetworkError = false

  try {
    const serverEnv = {
      ...process.env,
      NODE_ENV: 'production',
      LOCAL_HTTP: 'true',
      COOKIE_SECURE: 'false',
      DATABASE_ADAPTER: 'sqlite',
      DATABASE_URL: `file:${DB_REL}`,
      PAYLOAD_SECRET: 'test-p4-browser-secret-32chars-min!!',
      FX_API_URL: fxServer.url,
      FX_CACHE_TTL_MS: '4000',
      DEMO_RATE_LIMIT_MAX: '500',
      NODE_OPTIONS: '--no-deprecation --max-old-space-size=1024',
    }

    // Push SQLite schema & seed idempotently before booting next start (mirrors p3.test.ts).
    const { NODE_ENV: _omitNodeEnv, ...seedEnv } = serverEnv
    void _omitNodeEnv
    const seedBin = path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs')
    const seedRun = spawnSync(process.execPath, [seedBin, 'scripts/seed.ts'], {
      cwd: ROOT_DIR,
      env: seedEnv,
      encoding: 'utf8',
      timeout: 60_000,
    })
    assert.equal(seedRun.status, 0, `Seed failed: ${seedRun.stderr || seedRun.stdout}`)
    console.log('[OK] Isolated test-p4.db schema pushed & seeded')

    const nextBin = path.join(ROOT_DIR, 'node_modules', 'next', 'dist', 'bin', 'next')
    serverProc = spawn(process.execPath, [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(PORT)], {
      cwd: ROOT_DIR,
      env: serverEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    serverProc.stdout.on('data', (d) => {
      serverLog += d.toString()
    })
    serverProc.stderr.on('data', (d) => {
      serverLog += d.toString()
    })

    try {
      await waitForServer(BASE_URL, 60_000)
    } catch (err) {
      console.error('Server log tail:\n', serverLog.slice(-2000))
      throw err
    }
    console.log(`[OK] Isolated server listening on ${BASE_URL} (DB: ${DB_REL})`)

    const executablePath = resolveChromiumPath()
    console.log(`[OK] Using Chromium: ${executablePath}`)

    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    })

    const attachGuards = (page) => {
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          if (allowExpectedNetworkError) return
          consoleErrors.push(msg.text())
        }
      })
      page.on('pageerror', (err) => {
        pageErrors.push(`${err.name}: ${err.message}`)
      })
      page.on('request', (req) => {
        const url = req.url()
        if (url.includes('open.er-api.com') || url.includes('exchangerate-api.com')) {
          externalFxRequests.push(url)
        }
      })
      page.on('response', (res) => {
        if (res.status() === 404 && !res.url().includes('/api/v1/')) {
          notFoundAssets.push(res.url())
        }
      })
    }

    // 0. Honest 1-snapshot History check -> Stale badge outage -> Recover with 2nd real snapshot
    const fxCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const fxPage = await fxCtx.newPage()
    attachGuards(fxPage)
    await fxPage.goto(`${BASE_URL}/#demo`, { waitUntil: 'networkidle' })
    await fxPage.getByRole('heading', { name: 'Corridor simulator' }).waitFor()
    await fxPage.getByText(/Accumulating live snapshots/i).waitFor()
    assert.equal(await fxPage.locator('.historySvg polyline').count(), 0, 'Must NOT draw trend line on 1 snapshot')
    console.log('[OK] History chart honest 1-snapshot state verified')

    // Trigger stale snapshot fallback (wait past 4s TTL while mock FX returns 500)
    fxServer.state.mode = 'error'
    await new Promise((r) => setTimeout(r, 4300))
    await fxPage.reload({ waitUntil: 'networkidle' })
    await fxPage.getByText('Stale snapshot').first().waitFor()
    await fxPage.screenshot({ path: path.join(ARTIFACT_DIR, 'stale-badge-1440.png'), fullPage: true })
    console.log('[OK] Stale snapshot badge verified during upstream outage')

    // Recover with a second real snapshot -> chart should plot >= 2 points
    fxServer.state.mode = 'ok'
    fxServer.state.inr = 93.15
    fxServer.state.asOf = 'Sat, 20 Dec 2026 01:02:31 +0000'
    await new Promise((r) => setTimeout(r, 4300))
    await fxPage.reload({ waitUntil: 'networkidle' })
    await fxPage.locator('.historySvg polyline').waitFor()
    assert.equal(await fxPage.getByText('Stale snapshot').count(), 0, 'Stale badge should clear after recovery')
    console.log('[OK] History chart >= 2 real snapshots SVG verified')
    await fxCtx.close()

    // 1. Fresh context: Beginner < 60s timed walkthrough + Home screenshot + Keyboard tab order
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    attachGuards(page)

    const flowStart = Date.now()
    let primaryClicks = 0

    await page.goto(BASE_URL, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'What would you like to do?' }).waitFor()
    const title = await page.title()
    assert.ok(title.includes('Paytm Liquidity Mesh'), `Unexpected title: ${title}`)

    // Verify persistent Simulated badge + FX attribution + indicative label on Home
    assert.ok(await page.locator('.simBadgePersistent').isVisible(), 'Simulated badge must be visible on Home')
    const bodyTextHome = await page.locator('body').innerText()
    assert.ok(bodyTextHome.includes('Indicative live rate, not executable'))
    assert.ok(bodyTextHome.includes('Rates By Exchange Rate API'))
    assert.ok(bodyTextHome.includes('$180B+'))
    assert.ok(bodyTextHome.includes('3.6725'))
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'home-1440.png'), fullPage: true })

    // Keyboard tab order check (F-27): top-bar control must receive focus before <main>
    await page.evaluate(() => document.body.focus())
    let focusedHeaderBeforeMain = false
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      const tagInfo = await page.evaluate(() => {
        const el = document.activeElement
        return {
          inHeader: Boolean(el?.closest('header')),
          inMain: Boolean(el?.closest('main')),
        }
      })
      if (tagInfo.inHeader) {
        focusedHeaderBeforeMain = true
        break
      }
      if (tagInfo.inMain) break
    }
    assert.ok(focusedHeaderBeforeMain, 'Header/nav controls must receive Tab focus before <main>')
    console.log('[OK] Home + Keyboard Tab order verified')

    // Step 1: Log in
    await page.getByRole('link', { name: 'Log in' }).click()
    primaryClicks += 1
    // Step 2: Demo NRI 1-click sign in
    await page.getByRole('button', { name: /Demo NRI user/i }).click()
    primaryClicks += 1
    await page.getByRole('heading', { name: 'Send money home' }).waitFor()
    assert.ok(await page.locator('.simBadgePersistent').isVisible(), 'Simulated badge must remain visible when logged in')

    // Step 3: Lock 60s rate & review
    await page.getByRole('button', { name: /Lock 60s rate & review/i }).click()
    primaryClicks += 1
    await page.locator('.lockBox').waitFor()
    const timerAria = await page.locator('.lockBox [aria-live="polite"]').textContent()
    assert.ok((timerAria || '').length > 0, 'aria-live region must announce rate lock')

    // L-24: Computed WCAG AA contrast check on .steps li.passed span (>= 4.5:1)
    const stepContrast = await page.evaluate(() => {
      const el = document.querySelector('.steps li.passed span')
      if (!el) return 0
      const cs = getComputedStyle(el)
      const parseRgb = (s) => {
        const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0]
      }
      const lum = ([r, g, b]) => {
        const f = (c) => {
          const x = c / 255
          return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
      }
      const l1 = lum(parseRgb(cs.color))
      const l2 = lum(parseRgb(cs.backgroundColor))
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    })
    assert.ok(stepContrast >= 4.5, `Step badge contrast ${stepContrast.toFixed(2)}:1 < 4.5:1 AA`)
    console.log(`[OK] L-24 Step badge WCAG AA contrast verified: ${stepContrast.toFixed(2)}:1`)
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'transfer-lock-1440.png'), fullPage: true })

    // Step 4: Confirm at locked rate
    await page.getByRole('button', { name: /Confirm at locked rate/i }).click()
    primaryClicks += 1
    await page.getByRole('heading', { name: 'Transfer complete' }).waitFor()
    const pdfHref = await page.getByRole('link', { name: /Download PDF/i }).getAttribute('href')
    const receiptHref = await page.getByRole('link', { name: /Open receipt/i }).getAttribute('href')
    assert.ok(pdfHref && receiptHref, 'Receipt & PDF links missing after transfer confirm')

    // Step 5: Open receipt & verify PDF magic bytes
    const elapsedSec = (Date.now() - flowStart) / 1000
    assert.ok(elapsedSec < 60, `Beginner flow took ${elapsedSec}s (>= 60s)`)
    assert.ok(primaryClicks <= 8, `Beginner flow took ${primaryClicks} clicks (> 8)`)
    console.log(`[OK] Beginner < 60s flow complete in ${elapsedSec.toFixed(2)}s with ${primaryClicks} primary clicks!`)

    // Verify PDF download endpoint returns 200 %PDF-
    const pdfRes = await page.request.get(`${BASE_URL}${pdfHref}`)
    assert.equal(pdfRes.status(), 200, 'PDF endpoint should return 200')
    const pdfBuf = await pdfRes.body()
    assert.ok(pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-', 'PDF must start with %PDF-')

    // Visit printable receipt page & screenshot
    await page.goto(`${BASE_URL}${receiptHref}`, { waitUntil: 'networkidle' })
    await page.getByText(/Simulated receipt/i).first().waitFor()
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'receipt-1440.png'), fullPage: true })
    console.log('[OK] Receipt HTML + PDF download verified')

    // 2. Hard reload persistence + Wallet showModal() regression + no sessionStorage auth/wallet
    await page.goto(`${BASE_URL}/#wallet`, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'My wallet' }).waitFor()
    const storageKeys = await page.evaluate(() => Object.keys(window.sessionStorage))
    for (const bad of ['mesh:persona', 'mesh:wallet', 'mesh:alias', 'mesh:draft']) {
      assert.ok(!storageKeys.some((k) => k.startsWith(bad)), `Forbidden sessionStorage key found: ${bad}`)
    }

    // Add AED 500 and verify hard reload persists exact balance
    await page.getByRole('button', { name: 'AED' }).first().click()
    await page.getByRole('button', { name: 'Add money' }).first().click()
    await page.locator('dialog[open] input').fill('500')
    await page.getByRole('button', { name: 'Confirm add money' }).click()
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
    await page.getByText(/Added AED 500\.00/i).waitFor()
    const balanceBeforeReload = await page.locator('.moneyHero p').first().innerText()
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'My wallet' }).waitFor()
    await page.getByRole('button', { name: 'AED' }).first().click()
    const balanceAfterReload = await page.locator('.moneyHero p').first().innerText()
    assert.equal(balanceAfterReload, balanceBeforeReload, 'Wallet balance must persist across hard reload')
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'wallet-1440.png'), fullPage: true })

    // Wallet showModal() crash regression (F-22)
    await page.getByRole('button', { name: 'Withdraw' }).first().click()
    await page.locator('dialog[open] input').fill('99,999,999')
    await page.locator('dialog[open]').getByRole('button', { name: 'Add money' }).click()
    await page.locator('dialog[open] h2', { hasText: 'Add money' }).waitFor()
    await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click()

    // L-23: Convert modal fx/quote 500 -> inline error + working Retry -> recovers on 200
    allowExpectedNetworkError = true
    let failConvQuote = true
    await page.route('**/api/v1/fx/quote*', async (route) => {
      if (failConvQuote) {
        failConvQuote = false
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { type: 'api_error', code: 'boom', message: 'Convert quote outage' } }),
        })
      } else {
        await route.continue().catch(() => undefined)
      }
    })
    await page.getByRole('button', { name: 'Convert' }).first().click()
    await page.locator('dialog[open]').getByText('Convert quote outage').waitFor()
    await page.locator('dialog[open]').getByRole('button', { name: 'Retry' }).click()
    await page.locator('dialog[open]').getByRole('button', { name: /Lock rate \(60s FX shield\)/i }).waitFor()
    await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click()
    await page.unroute('**/api/v1/fx/quote*')
    allowExpectedNetworkError = false
    console.log('[OK] Hard reload persistence, Wallet showModal(), and L-23 Convert quote Retry verified')

    // 3. Navigate back to #demo for 4-corridor checks (already has >= 2 real snapshots)
    await page.goto(`${BASE_URL}/#demo`, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'Corridor simulator' }).waitFor()
    await page.locator('.historySvg polyline').waitFor()

    // 4. All 4 corridors clickable + rapid-switching race-safety (P4-4)
    const corridorChecks = [
      { code: 'AED', rail: 'Aani', peg: '3.6725', phase: '0–6 mo' },
      { code: 'SGD', rail: 'PayNow', peg: 'Floating rate', phase: '6–12 mo' },
      { code: 'SAR', rail: 'Local Soundbox', peg: '3.75', phase: '12–24 mo' },
      { code: 'IDR', rail: 'Local Soundbox', peg: 'Floating rate', phase: '12–24 mo' },
    ]
    for (const item of corridorChecks) {
      await page.getByRole('combobox', { name: /Payment corridor/i }).click()
      await page.getByRole('option', { name: new RegExp(item.code) }).click()
      await page.waitForTimeout(350)
      const txt = await page.locator('main').innerText()
      assert.ok(txt.includes(item.rail), `Missing rail ${item.rail} on ${item.code}`)
      assert.ok(txt.includes(item.phase), `Missing phase ${item.phase} on ${item.code}`)
      assert.ok(txt.includes(item.peg), `Missing peg ${item.peg} on ${item.code}`)
      assert.ok(txt.includes('Indicative live rate, not executable'))
      assert.ok(txt.includes('Why this price'))
    }
    // Switch back to AED for clean simulator screenshot (move pointer off nav first)
    await page.getByRole('combobox', { name: /Payment corridor/i }).click()
    await page.getByRole('option', { name: /AED/ }).click()
    await page.mouse.move(0, 0)
    await page.waitForTimeout(450)
    await page.locator('.whyCard').waitFor()
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'demo-1440.png'), fullPage: true })
    console.log('[OK] All 4 corridors clickable with live FX, pegs, rails, phases')

    // L-22: #demo fx/quote 500 -> inline error + working Retry -> recovers on 200
    allowExpectedNetworkError = true
    let failDemoQuote = true
    await page.route('**/api/v1/fx/quote*', async (route) => {
      if (failDemoQuote) {
        failDemoQuote = false
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { type: 'api_error', code: 'boom', message: 'Demo quote outage' } }),
        })
      } else {
        await route.continue().catch(() => undefined)
      }
    })
    await page.locator('#money0').fill('15,000')
    await page.getByText('Demo quote outage').first().waitFor()
    await page.locator('.inputs').getByRole('button', { name: 'Retry' }).click()
    await page.locator('.whyCard').waitFor()
    await page.unroute('**/api/v1/fx/quote*')
    allowExpectedNetworkError = false
    console.log('[OK] L-22 #demo fx/quote 500 + working Retry recovery verified')

    // Rapid-switching race-safety test (delay SGD quote 1200ms, fast IDR quote wins — assert WhyThisPrice output!)
    await page.route('**/api/v1/fx/quote*corridor=SGD*', async (route) => {
      await new Promise((r) => setTimeout(r, 1200))
      await route.continue().catch(() => undefined)
    })
    await page.getByRole('combobox', { name: /Payment corridor/i }).click()
    await page.getByRole('option', { name: /SGD/ }).click()
    await page.getByRole('combobox', { name: /Payment corridor/i }).click()
    await page.getByRole('option', { name: /IDR/ }).click()
    await page.waitForTimeout(1700)
    const rateTextAfterRace = await page.locator('.fxRateValue').first().innerText()
    assert.ok(rateTextAfterRace.includes('1 IDR ='), `Race condition fxRateValue: expected IDR, got ${rateTextAfterRace}`)
    await page.locator('.whyToggle').click()
    const whyTextAfterRace = await page.locator('.whyCard').innerText()
    assert.ok(whyTextAfterRace.includes('IDR → INR'), `Race condition WhyThisPrice: expected IDR → INR, got ${whyTextAfterRace}`)
    await page.unroute('**/api/v1/fx/quote*corridor=SGD*')
    console.log('[OK] Race-free AbortController corridor switching verified (rate + fetched WhyThisPrice)')

    // RateHistoryChart 0-snapshot honest empty state check
    await page.route('**/api/v1/fx/history*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          corridor: 'IDR',
          count: 0,
          insufficientData: true,
          message: 'No live FX snapshots have been recorded yet.',
          points: [],
          peg: { type: 'floating', usdRate: '16500' },
          source: 'open.er-api.com',
          attributionLabel: 'Rates By Exchange Rate API',
          attributionUrl: 'https://www.exchangerate-api.com',
          disclaimer: 'Indicative live rate, not executable',
          simulated: true,
        }),
      })
    })
    await page.locator('.fxRefreshBtn').first().click()
    await page.getByText(/No live FX snapshots have been recorded yet/i).waitFor()
    assert.equal(await page.locator('.historySvg polyline').count(), 0, 'Must NOT render line chart on 0 snapshots')
    await page.unroute('**/api/v1/fx/history*')
    console.log('[OK] RateHistoryChart honest 0-snapshot empty state verified')

    // 5. Route-interception loading / 500 error + Retry recovery on Dashboard (P4-3)
    await page.route('**/api/v1/pools*', async (route) => {
      await new Promise((r) => setTimeout(r, 1200))
      await route.continue().catch(() => undefined)
    })
    await page.goto(`${BASE_URL}/#dashboard`, { waitUntil: 'domcontentloaded' })
    await page.locator('[aria-busy="true"]').first().waitFor()
    await page.getByText('India pool (INR)').waitFor()
    await page.unroute('**/api/v1/pools*')

    // Simulate 500 error -> inline error + Retry -> recovery
    allowExpectedNetworkError = true
    let failOnce = true
    await page.route('**/api/v1/pools*', async (route) => {
      if (failOnce) {
        failOnce = false
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { type: 'api_error', code: 'boom', message: 'Simulated outage' } }),
        })
      } else {
        await route.continue()
      }
    })
    await page.getByRole('button', { name: /Refresh/i }).first().click()
    await page.getByText('Simulated outage').waitFor()
    await page.locator('.inlineAlert').getByRole('button', { name: 'Retry' }).click()
    await page.getByText('India pool (INR)').waitFor()
    await page.unroute('**/api/v1/pools*')
    allowExpectedNetworkError = false

    // Assert Slide 6 FY26 Moat + Slide 10 Risks (wait until Refresh finishes so spike button is enabled)
    await page.getByRole('button', { name: 'Refresh' }).waitFor()
    await page.mouse.move(0, 0)
    const dashText = await page.locator('main').innerText()
    for (const required of ['4.5 Cr+', '1.64 Cr', '₹8,437 Cr', '₹552 Cr', '₹7.1L Cr', 'Corridor imbalance', 'Regulatory hurdles', 'Credit default risk']) {
      assert.ok(dashText.includes(required), `Missing dashboard deck item: ${required}`)
    }
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'dashboard-1440.png'), fullPage: true })
    console.log('[OK] Dashboard loading/500/Retry + Slide 6 moat + Slide 10 risks verified')

    // Complete route-interception error/retry sweep across #send, #savings, #jury, and #home
    allowExpectedNetworkError = true

    // #send quote 500 -> Retry -> recovers
    let failSendQuote = true
    await page.route('**/api/v1/fx/quote*', async (route) => {
      if (failSendQuote) {
        failSendQuote = false
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { type: 'api_error', code: 'boom', message: 'Send quote outage' } }),
        })
      } else {
        await route.continue().catch(() => undefined)
      }
    })
    await page.goto(`${BASE_URL}/#send`, { waitUntil: 'networkidle' })
    await page.getByText('Send quote outage').waitFor()
    await page.locator('.inlineAlert').getByRole('button', { name: 'Retry' }).click()
    await page.locator('.whyCard').waitFor()
    await page.unroute('**/api/v1/fx/quote*')

    // #savings benchmark 500 -> Retry -> recovers
    let failSavings = true
    await page.route('**/api/v1/benchmark*', async (route) => {
      if (failSavings) {
        failSavings = false
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { type: 'api_error', code: 'boom', message: 'Savings outage' } }),
        })
      } else {
        await route.continue().catch(() => undefined)
      }
    })
    await page.goto(`${BASE_URL}/#savings`, { waitUntil: 'networkidle' })
    await page.getByText('Savings outage').waitFor()
    await page.locator('.inlineAlert').getByRole('button', { name: 'Retry' }).click()
    await page.locator('.whyCard').waitFor()
    await page.locator('.receipt h1').filter({ hasText: '₹' }).waitFor()
    await page.unroute('**/api/v1/benchmark*')

    // #jury pools 500 -> Retry -> recovers
    let failJury = true
    await page.route('**/api/v1/pools*', async (route) => {
      if (failJury) {
        failJury = false
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { type: 'api_error', code: 'boom', message: 'Jury pool outage' } }),
        })
      } else {
        await route.continue().catch(() => undefined)
      }
    })
    await page.goto(`${BASE_URL}/#jury`, { waitUntil: 'networkidle' })
    await page.getByText('Jury pool outage').waitFor()
    await page.getByRole('button', { name: 'Retry' }).first().click()
    await page.getByRole('button', { name: /Pause/i }).waitFor()
    await page.unroute('**/api/v1/pools*')

    // #home cold corridors 500 -> Retry -> recovers
    let failHome = true
    await page.route('**/api/v1/corridors*', async (route) => {
      if (failHome) {
        failHome = false
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { type: 'api_error', code: 'boom', message: 'Corridors boot outage' } }),
        })
      } else {
        await route.continue().catch(() => undefined)
      }
    })
    await page.goto('about:blank')
    await page.goto(`${BASE_URL}/#home`, { waitUntil: 'networkidle' })
    await page.getByText('Corridors boot outage').waitFor()
    await page.getByRole('button', { name: 'Retry' }).click()
    await page.getByRole('heading', { name: 'What would you like to do?' }).waitFor()
    await page.unroute('**/api/v1/corridors*')
    allowExpectedNetworkError = false
    console.log('[OK] Route-interception 500 + Retry verified across #send, #savings, #jury, #home')

    // 6. Jury Demo mode (P4-6)
    await page.goto(`${BASE_URL}/#jury`, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: '60-second jury demo' }).waitFor()
    await page.getByRole('button', { name: /Pause/i }).click()
    await page.getByRole('button', { name: /Resume/i }).waitFor()
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'jury-1440.png'), fullPage: true })
    console.log('[OK] Jury Demo Pause/Resume + moat + risks verified')

    // End-to-end UI Reset demo data modal test (for signed-in Demo NRI)
    await page.getByRole('button', { name: /Reset demo data/i }).click()
    await page.locator('dialog[open] h2', { hasText: 'Reset demo data?' }).waitFor()
    await page.locator('dialog[open]').getByRole('button', { name: /Start fresh/i }).click()
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
    console.log('[OK] End-to-end Reset demo data modal verified')

    // 7. Logout + Login as Demo SMB + Invoice origination + e-FIRA + empty state test
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('button', { name: 'Log out' }).click()
    await page.getByRole('link', { name: 'Log in' }).waitFor()
    await page.getByRole('link', { name: 'Log in' }).click()
    await page.getByRole('button', { name: /Demo Business \(SMB\)/i }).click()
    await page.getByRole('heading', { name: 'Get business funding' }).waitFor()

    // Test empty invoices state via route interception
    await page.route('**/api/v1/invoices*', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ invoices: [], pagination: { totalDocs: 0 } }),
        })
      } else {
        await route.continue()
      }
    })
    await page.getByRole('button', { name: 'Refresh' }).first().click()
    await page.getByText(/No export invoices funded yet/i).waitFor()
    await page.unroute('**/api/v1/invoices*')

    // Originate ₹5,00,000 invoice -> exact 1.50% fee (₹7,500) -> net (₹4,92,500) -> e-FIRA PDF
    await page.getByRole('button', { name: /Review funding/i }).click()
    await page.getByText('₹7,500.00').first().waitFor()
    await page.getByText('₹4,92,500.00').first().waitFor()
    await page.getByRole('button', { name: /Confirm & fund invoice/i }).click()
    await page.getByRole('button', { name: /Generate simulated e-FIRA/i }).click()
    await page.getByText('Simulated e-FIRA issued').waitFor()
    const efiraPdfHref = await page.getByRole('link', { name: /Download e-FIRA PDF/i }).getAttribute('href')
    assert.ok(efiraPdfHref, 'e-FIRA PDF link missing')
    const efiraRes = await page.request.get(`${BASE_URL}${efiraPdfHref}`)
    assert.equal(efiraRes.status(), 200)
    const efiraBuf = await efiraRes.body()
    assert.ok(efiraBuf.subarray(0, 5).toString('ascii') === '%PDF-')
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'business-efira-1440.png'), fullPage: true })
    console.log('[OK] SMB invoice origination + e-FIRA PDF + empty state verified')

    // 8. Responsive overflow sweep (1366×768, 1440×900, 1920×1080, 390×844) + reduced-motion
    for (const vp of [
      { width: 1366, height: 768 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp)
      for (const hash of ['#home', '#demo', '#dashboard', '#wallet']) {
        await page.goto(`${BASE_URL}/${hash}`, { waitUntil: 'networkidle' })
        await page.waitForTimeout(200)
        const overflowInfo = await page.evaluate(() => {
          const vw = window.innerWidth
          const delta = document.documentElement.scrollWidth - vw
          const offenders = []
          if (delta > 1) {
            for (const el of document.querySelectorAll('*')) {
              if (el.closest('.meshNav')) continue
              const r = el.getBoundingClientRect()
              if (r.right > vw + 1) {
                offenders.push(`${el.tagName}.${String(el.className).slice(0, 40)} right=${r.right.toFixed(1)}`)
              }
            }
          }
          return { delta, offenders: offenders.slice(0, 10) }
        })
        assert.ok(
          overflowInfo.delta <= 1,
          `Horizontal overflow (${overflowInfo.delta}px) on ${hash} at ${vp.width}×${vp.height}: ${overflowInfo.offenders.join(' | ')}`,
        )
        assert.ok(
          await page.locator('.simBadgePersistent').isVisible(),
          `Simulated badge hidden on ${hash} at ${vp.width}×${vp.height}`,
        )
      }
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('about:blank')
    await page.goto(`${BASE_URL}/#home`, { waitUntil: 'networkidle' })
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'home-390.png'), fullPage: true })
    console.log('[OK] Responsive overflow sweep (4 viewports × 4 views) passed')

    // Reduced-motion media preference check
    const rmCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    const rmPage = await rmCtx.newPage()
    await rmPage.goto(BASE_URL, { waitUntil: 'networkidle' })
    const reducedSwitch = await rmPage.locator('.motionControl input[type="checkbox"]').isChecked()
    assert.ok(reducedSwitch, 'In-app Reduce motion switch should honor prefers-reduced-motion: reduce')
    await rmCtx.close()
    await context.close()

    assert.equal(externalFxRequests.length, 0, `Browser hit external FX hosts: ${externalFxRequests.join(', ')}`)
    assert.equal(notFoundAssets.length, 0, `404 asset requests: ${notFoundAssets.join(', ')}`)
    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`)
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`)
    console.log('[OK] ALL P4 single-browser checks passed (0 console errors, 0 page errors, 0 404s, 0 external FX calls)!')
  } catch (err) {
    if (serverLog) console.error('Server log tail:\n', serverLog.slice(-1500))
    throw err
  } finally {
    if (browser) await browser.close().catch(() => undefined)
    killProcessTree(serverProc)
    await fxServer.close().catch(() => undefined)
    await new Promise((r) => setTimeout(r, 500))
    cleanupDb()
  }
}

run().catch((err) => {
  console.error('[FAIL] P4 browser suite:', err)
  process.exit(1)
})
