import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] })
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } })
  const base = process.env.MESH_URL || 'http://localhost:3000/'
  p.setDefaultTimeout(10000)
  const btn = (name) => p.getByRole('button', { name, exact: true }),
    q = (s) => p.locator(s),
    nav = (id) => q(`nav a[href="#${id}"]`).click()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(base + '#login')
  await btn('Demo business owner').click()
  const amount = q('.desk .formBox input')
  for (const invalid of ['', '0', '-1', '1p', '9999999999']) {
    await amount.fill(invalid)
    assert.ok(await btn('Review funding').isDisabled())
  }
  await amount.fill('500000')
  await btn('Review funding').click()
  await btn('Edit invoice').click()
  await btn('Review funding').click()
  await btn('Confirm funding').dblclick()
  await btn('Generate e-FIRA').click()
  await q('.summary')
    .getByText(/FX shield · \d+s remaining/)
    .waitFor()
  const start = Date.now()
  assert.match(await q('.desk').innerText(), /₹4,92,500/)
  await nav('wallet')
  await q('.activity').first().waitFor()
  assert.equal(await q('.activity').count(), 2)
  await q('.titleRow a').click()
  await q('[aria-label="Currency"]').selectOption('AED')
  assert.equal(await q('.activity').count(), 1)
  await q('[aria-label="Date"]').fill('2001-01-01')
  await q('.summary').waitFor()
  await btn('Clear').click()
  assert.equal(await q('.activity').count(), 2)
  for (const id of ['statement', 'wallet', 'business', 'send', 'dashboard', 'savings', 'jury']) {
    if (id !== 'statement') await nav(id)
    await q('.desk').waitFor()
    await btn('Help').click()
    await btn('Close').press('Escape')
    assert.equal(await q('dialog[open]').count(), 0)
    if (id === 'savings' || id === 'jury') await p.screenshot({ path: `/tmp/${id}-1440.png` })
  }
  await nav('business')
  await q('.summary')
    .getByText(/FX shield · Expired/)
    .waitFor({ timeout: 65000 })
  const ms = Date.now() - start
  assert.ok(ms >= 58000 && ms < 63000)
  await p.reload()
  await p.getByText('Expired', { exact: true }).waitFor()
  await btn('Add another invoice').click()
  await amount.waitFor()
  console.log(
    'Business validation, one credit, date/currency filters, Help return, actual expiry + reload ms:',
    ms,
  )
  assert.deepEqual(errors, [])
} finally {
  await b.close()
}
