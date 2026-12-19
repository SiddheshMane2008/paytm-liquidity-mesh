import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium',
  args: ['--no-sandbox'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } }),
    q = (s) => p.locator(s),
    btn = (name) => p.getByRole('button', { name, exact: true }),
    nav = (id) => q(`nav [href="#${id}"]`).click(),
    seen = (s) => p.getByText(s, { exact: true }).first().waitFor()
  p.setDefaultTimeout(10000)
  await p.addInitScript(() => {
    window.samples = []
    document.addEventListener(
      'pointerdown',
      (e) => {
        const t = e.timeStamp
        requestAnimationFrame(() =>
          requestAnimationFrame(() => window.samples.push(performance.now() - t)),
        )
      },
      true,
    )
  })
  await p.goto(process.env.MESH_URL || 'http://localhost:3000/')
  await nav('wallet')
  await seen('Choose a demo profile to open your wallet.')
  await btn('Demo NRI user').click()
  await seen('My wallet')
  await nav('send')
  await q('[role=switch]').check()
  const field = q('.desk .formBox input').first()
  for (const v of ['', '0', '-1', '1a', '10000000000', '41000']) {
    await field.fill(v)
    assert.ok(await btn('Continue').isDisabled())
  }
  await field.fill('20000')
  await q('.desk input[type=checkbox]').check()
  const range = q('[type=range]')
  await range.press('Home')
  await seen('₹739.73')
  await range.press('End')
  await seen('₹904.11')
  await btn('Continue').click()
  await field.fill('invalid')
  assert.ok(await btn('Review transfer').isDisabled())
  await field.fill('family@demo')
  await btn('Review transfer').click()
  await seen('AED 20,080')
  await seen('₹5,00,000')
  await btn('Back').click()
  await nav('wallet')
  await btn('Withdraw').click()
  await q('dialog[open] input').fill('50000')
  assert.ok(await btn('Confirm withdraw').isDisabled())
  await btn('Cancel').click()
  await btn('Convert').click()
  await q('dialog[open] input').fill('100')
  await seen('You get INR 2,490')
  await btn('Confirm convert').dblclick()
  await seen('AED 39,900 available')
  await seen('5,02,490')
  await nav('demo')
  await q('.inputs input[type=checkbox]').check()
  await q('.run').click()
  await seen('Complete')
  await nav('wallet')
  await seen('AED 19,820 available')
  await seen('10,02,490')
  await seen('Simulation')
  await nav('dashboard')
  await q('.desk input[type=checkbox]').uncheck()
  const start = Date.now()
  await btn('Simulate payday spike').click()
  await p.getByText(/High demand/).waitFor()
  await btn('End payday spike').click()
  assert.equal(await p.getByText(/High demand/).count(), 0)
  for (const [side, amount] of [
    [0, 100],
    [0, 50],
    [1, 1000],
    [1, 1500],
  ]) {
    await q('.desk select').selectOption(String(side))
    await q('.desk input[inputmode]').fill(String(amount))
    await btn('Add order').click()
    await seen('Order queued')
    if (side) {
      await btn('Match oldest').click()
      await p.getByText(/Matched ₹/).waitFor()
      await p.getByText('Local match', { exact: true }).first().waitFor()
    }
  }
  assert.equal(await q('.queueOrder').count(), 1)
  assert.match(await q('.queueOrder').innerText(), /₹1,250 left/)
  console.log(
    'queue ms',
    Date.now() - start,
    'samples/max',
    await p.evaluate(() => [window.samples.length, Math.max(...window.samples)]),
  )
  await p.reload()
  await q('.queueOrder').waitFor()
  await nav('wallet')
  await seen('AED 19,820 available')
  console.log('Wallet replay, reduced motion, yield endpoints, FIFO and refresh passed')
} finally {
  await browser.close()
}
