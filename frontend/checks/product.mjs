import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] })
try {
  for (const [width, height] of [
    [1366, 768],
    [1440, 900],
    [1920, 1080],
  ]) {
    const p = await b.newPage({ viewport: { width, height } })
    p.setDefaultTimeout(7000)
    const q = (s) => p.locator(s),
      click = (s) => q(s).click(),
      btn = (name) => p.getByRole('button', { name, exact: true }).click(),
      seen = (s) => p.getByText(s, { exact: true }).first().waitFor(),
      nav = (id) => click(`nav a[href="#${id}"]`)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text().slice(0, 100))
    })
    async function snap(name) {
      await p.waitForTimeout(290)
      console.log(
        width,
        name,
        await p.evaluate(() => [document.body.scrollHeight, document.documentElement.scrollWidth]),
      )
      await p.screenshot({ path: `/tmp/${name}-${width}.png` })
    }
    await p.goto(process.env.MESH_URL || 'http://localhost:3000/')
    await p.waitForSelector('.profileLink')
    await snap('welcome')
    await click('.profileLink')
    await snap('login')
    await btn('Demo NRI user')
    await snap('transfer')
    await btn('Continue')
    await btn('Review transfer')
    await btn('Confirm transfer')
    await seen('Payment recorded')
    await nav('business')
    await btn('Review funding')
    await btn('Confirm funding')
    await btn('Generate e-FIRA')
    await seen('Your records are ready')
    await snap('funded')
    await nav('dashboard')
    await seen('Invoice funded')
    await seen('Order received')
    await snap('dashboard')
    await btn('Simulate payday spike')
    await btn('End payday spike')
    await btn('Add order')
    await seen('Local match')
    await nav('wallet')
    await seen('Invoice funding')
    await seen('Family transfer')
    await snap('mywallet')
    await btn('Add money')
    await btn('Confirm add money')
    await btn('Withdraw')
    await btn('Confirm withdraw')
    await btn('Convert')
    await btn('Confirm convert')
    await click('.titleRow a')
    await seen('Wallet statement')
    await q('[aria-label=Type]').selectOption('Convert')
    assert.equal(await q('.activity').count(), 1)
    await btn('Clear')
    const dl = p.waitForEvent('download')
    await btn('Download')
    await dl
    await nav('demo')
    await snap('sim')
    assert.deepEqual(errors, [])
    await p.close()
  }
} finally {
  await b.close()
}
