import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium',
  args: ['--no-sandbox'],
})
try {
  for (const [width, height] of [
    [1366, 768],
    [1440, 900],
    [1920, 1080],
  ]) {
    const p = await browser.newPage({ viewport: { width, height } })
    await p.addInitScript(() => {
      window.shifts = []
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          if (!e.hadRecentInput)
            window.shifts.push({
              at: e.startTime,
              score: e.value,
              source: e.sources.map((s) => [
                s.node?.parentElement?.outerHTML.slice(0, 90),
                s.previousRect.x,
                s.currentRect.x,
              ]),
            })
      }).observe({ type: 'layout-shift', buffered: true })
    })
    await p.goto((process.env.MESH_URL || 'http://localhost:3000/') + '#demo')
    await p.click('.routePicker')
    await p.click('#market-1')
    await p.waitForTimeout(600)
    for (let i = 0; i < 5; i++) {
      await p.click('.run')
      await p.locator('.badge').getByText('Complete').waitFor()
    }
    await p.waitForTimeout(300)
    const shifts = await p.evaluate(() => window.shifts)
    let start = -Infinity,
      prev = -Infinity,
      sum = 0,
      max = 0
    for (const { at, score } of shifts) {
      if (at - prev >= 1000 || at - start >= 5000) {
        sum = 0
        start = at
      }
      sum += score
      prev = at
      max = Math.max(sum, max)
    }
    console.log(
      width,
      'CLS',
      max,
      'sum',
      shifts.reduce((s, e) => s + e.score, 0),
      'last shift',
      JSON.stringify(shifts.at(-1)),
    )
    assert.ok(max <= 0.01)
    await p.close()
  }
} finally {
  await browser.close()
}
