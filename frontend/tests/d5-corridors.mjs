/**
 * D5 Corridor Selector Verification (single Chromium instance):
 * Clicks EVERY corridor option (UAE/AED, Singapore/SGD, Saudi Arabia/SAR, Indonesia/IDR)
 * with BOTH pointer (mouse click) and keyboard (ArrowDown/ArrowUp/Home/End/Enter)
 * on EVERY screen that displays the corridor selector:
 *   #home, #send, #business, #demo, #wallet, #dashboard, #savings, #jury
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { resolveChromiumPath } from '../checks/browser-path.mjs'

const PORT = 3010
const BASE_URL = `http://127.0.0.1:${PORT}`
const FRONTEND_DIR = path.resolve(import.meta.dirname, '..')
const TEST_DB_FILE = path.join(FRONTEND_DIR, 'data', 'test-d5.db')
const TEST_DB_URL = 'file:./data/test-d5.db'

const CORRIDORS = [
  { name: 'UAE', currency: 'AED', label: 'India ↔ UAE · AED' },
  { name: 'Singapore', currency: 'SGD', label: 'India ↔ Singapore · SGD' },
  { name: 'Saudi Arabia', currency: 'SAR', label: 'India ↔ Saudi Arabia · SAR' },
  { name: 'Indonesia', currency: 'IDR', label: 'India ↔ Indonesia · IDR' },
]

const SCREENS = ['#home', '#send', '#business', '#demo', '#wallet', '#dashboard', '#savings', '#jury']

function removeDbFiles() {
  for (const suffix of ['', '-shm', '-wal']) {
    const p = TEST_DB_FILE + suffix
    if (fs.existsSync(p)) fs.rmSync(p, { force: true })
  }
}

function startMockFxServer() {
  return new Promise((resolve) => {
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
      const addr = server.address()
      resolve({
        url: `http://127.0.0.1:${addr.port}/v6/latest/USD`,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

function runCmd(cmd, args, env) {
  return new Promise((resolve, reject) => {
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
  throw new Error('D5 server failed to start')
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32' && child.pid) {
    await new Promise((r) => {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      killer.on('exit', () => r())
    })
  } else {
    child.kill('SIGTERM')
  }
}

removeDbFiles()
const fx = await startMockFxServer()
const env = {
  ...process.env,
  DATABASE_ADAPTER: 'sqlite',
  DATABASE_URL: TEST_DB_URL,
  PAYLOAD_SECRET: 'd5-isolated-secret-0123456789abcdef0123456789abcdef',
  LOCAL_HTTP: 'true',
  FX_API_URL: fx.url,
  FX_CACHE_TTL_MS: '60000',
  RATE_LIMIT_AUTH_MAX: '50',
  RATE_LIMIT_MONEY_MAX: '100',
  RATE_LIMIT_READ_MAX: '500',
}

let server
let browser
const consoleErrors = []
const pageErrors = []

try {
  await runCmd('npx', ['tsx', 'scripts/seed.ts'], env)
  server = spawn('npx', ['next', 'start', '--hostname', '127.0.0.1', '--port', String(PORT)], {
    cwd: FRONTEND_DIR,
    env,
    stdio: 'pipe',
    shell: true,
  })
  await waitForHealth()

  const executablePath = resolveChromiumPath()
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => pageErrors.push(String(err)))

  // Sign in as Demo NRI so ALL 8 screens (including #wallet, #send, #business, #dashboard) show full view + selector
  await page.goto(`${BASE_URL}/#login`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /Demo NRI user/i }).click()
  await page.locator('.routePicker').waitFor()

  let pointerClicks = 0
  let keyboardSelects = 0

  for (const screen of SCREENS) {
    await page.goto(`${BASE_URL}/${screen}`, { waitUntil: 'networkidle' })
    const picker = page.locator('.routePicker')
    await picker.waitFor()

    // Pointer pass: click all 4 corridor options explicitly
    for (const c of CORRIDORS) {
      await picker.click()
      await page.locator('#markets [role="option"]', { hasText: `${c.name} · ${c.currency}` }).click()
      const text = (await picker.textContent())?.trim() ?? ''
      assert.ok(text.includes(c.name) && text.includes(c.currency), `[${screen}] pointer failed for ${c.currency}: got "${text}"`)
      pointerClicks++
    }

    // Keyboard pass: navigate via Home/End/ArrowDown/ArrowUp + Enter for all 4 corridor options
    // Start at index 0 via Home
    await picker.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    assert.ok((await picker.textContent())?.includes('AED'), `[${screen}] keyboard Home->Enter failed for AED`)
    keyboardSelects++

    // ArrowDown -> SGD
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.ok((await picker.textContent())?.includes('SGD'), `[${screen}] keyboard ArrowDown->Enter failed for SGD`)
    keyboardSelects++

    // End -> IDR
    await page.keyboard.press('Enter')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    assert.ok((await picker.textContent())?.includes('IDR'), `[${screen}] keyboard End->Enter failed for IDR`)
    keyboardSelects++

    // ArrowUp -> SAR
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    assert.ok((await picker.textContent())?.includes('SAR'), `[${screen}] keyboard ArrowUp->Enter failed for SAR`)
    keyboardSelects++

    console.log(`[OK] ${screen}: 4 pointer + 4 keyboard corridor selections passed`)
  }

  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`)
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`)
  console.log(`ALL D5 CORRIDOR CHECKS PASSED (${pointerClicks} pointer + ${keyboardSelects} keyboard = ${pointerClicks + keyboardSelects} verified across ${SCREENS.length} screens)!`)
} finally {
  if (browser) await browser.close()
  await stopServer(server)
  await fx.close()
  removeDbFiles()
}
