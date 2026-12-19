import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium',
  args: ['--no-sandbox'],
})
const url = process.env.MESH_URL || 'http://localhost:3000/'
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const q = (s) => page.locator(s),
    click = (s) => q(s).click()
  await page.goto(url + '#demo')
  await q('.run').waitFor()
  await click('.routePicker')
  await click('#market-3')
  await q('#money0').fill('63001234')
  await click('.run')
  await q('.badge').getByText('Complete').waitFor({ timeout: 8000 })
  await page.reload()
  await q('.run').waitFor()
  assert.match(await q('.routePicker').innerText(), /IDR/)
  assert.equal(await q('#money0').inputValue(), '6,30,01,234')
  console.log('Refresh restored IDR 63,001,234')
  const visitor = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await visitor.goto(url + '#demo')
  await visitor.locator('.run').waitFor()
  assert.equal(await visitor.locator('#money0').inputValue(), '20,000')
  await visitor.close()
  console.log('Isolated second visitor')
  await click('.clearDemo')
  await page.getByText('Cancel', { exact: true }).click()
  assert.match(await q('.routePicker').innerText(), /IDR/)
  await click('.clearDemo')
  await page.getByText('Start fresh', { exact: true }).click()
  await q('.routePicker').filter({ hasText: 'AED' }).waitFor()
  await page.reload()
  await q('.run').waitFor()
  assert.equal(await q('#money0').inputValue(), '20,000')
  console.log('Reset archived isolated simulation')
  await page.route('**/mesh-api', (r) => r.abort(), { times: 1 })
  await click('.run')
  await page.getByText('Retry', { exact: true }).click({ timeout: 5000 })
  await q('.badge').getByText('Complete').waitFor({ timeout: 8000 })
  console.log('Offline save failure → Retry → Complete')
  await page.route(
    '**/mesh-api',
    async (r) => {
      await new Promise((res) => setTimeout(res, 1800))
      await r.continue()
    },
    { times: 1 },
  )
  await click('.run')
  await q('.badge').getByText('Saving…').waitFor()
  await q('.badge').getByText('Complete').waitFor()
  console.log('Delayed save → Saving → Complete')
  await page.route('**/mesh-api', (r) => r.abort(), { times: 1 })
  await page.reload()
  await page.getByText('Retry', { exact: true }).click()
  await q('.run').waitFor()
  console.log('Initial load recovery OK')
} finally {
  await browser.close()
}
