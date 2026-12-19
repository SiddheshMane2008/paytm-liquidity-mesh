import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] })
try {
  const p = await b.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(7000)
  const click = (s) => p.locator(s).click(),
    btn = (name) => p.getByRole('button', { name, exact: true }).click(),
    seen = (s) => p.getByText(s, { exact: true }).first().waitFor(),
    code = async (i) => {
      await click('.routePicker')
      await click('#market-' + i)
    }
  const base = process.env.MESH_URL || 'http://localhost:3000/'
  await p.goto(base)
  await click('.profileLink')
  await btn('Demo NRI user')
  await seen('How much are you sending?')
  for (const i of [0, 1, 2, 3]) {
    if (i) await code(i)
    const t = Date.now()
    await btn('Continue')
    await btn('Review transfer')
    await p.getByRole('button', { name: 'Confirm transfer' }).dblclick()
    await seen('Payment recorded')
    console.log(i, 'send ms', Date.now() - t)
    await click('.desk input[type=checkbox]')
    await seen('30-day earnings')
    await click('.walletLink')
    await seen('Family transfer')
    await p.goBack()
    await seen('Payment recorded')
  }
  await p.goto(base + '#business')
  await seen('Review funding')
  for (const i of [0, 1, 2, 3]) {
    await code(i)
    const t = Date.now()
    await btn('Review funding')
    await btn('Confirm funding')
    await seen('Funds added to wallet')
    await btn('Generate e-FIRA')
    await seen('Your records are ready')
    const dl = p.waitForEvent('download')
    await btn('Download e-FIRA')
    await dl
    await click('.desk .primaryLink')
    await seen('Invoice funding')
    console.log(i, 'invoice to wallet ms', Date.now() - t)
    await p.goBack()
    await seen('Your records are ready')
  }
} finally {
  await b.close()
}
