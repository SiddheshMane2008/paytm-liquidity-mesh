import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const b = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] })
try {
  const p = await b.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' }),
    q = (s) => p.locator(s),
    btn = (name) => p.getByRole('button', { name, exact: true }).click()
  p.setDefaultTimeout(12000)
  await p.goto((process.env.MESH_URL || 'http://localhost:3000/') + '#savings')
  for (const [i, v] of ['₹2,28,000', '₹1,77,840', '₹1,50,480', '₹1,36,800'].entries()) {
    await q('.routePicker').click()
    await q('#market-' + i).click()
    await p.getByText(v, { exact: true }).waitFor()
    if (!i) {
      await q('.desk select').selectOption('2')
      await p.getByText('₹3,57,600').waitFor()
    }
    await q('.desk input').fill('-1')
    await q('.desk [role=alert]').waitFor()
  }
  await q('nav a[href="#jury"]').press('Enter')
  await btn('Pause')
  await btn('Resume')
  const start = Date.now()
  await p.getByText('Replay', { exact: true }).waitFor({ timeout: 65000 })
  console.log('annual x4 and playback ms', Date.now() - start)
  await btn('Replay')
  await q('.desk a').click()
  await q('.choice0').waitFor()
  assert.equal(await q('.avatar').count(), 0)
} finally {
  await b.close()
}
