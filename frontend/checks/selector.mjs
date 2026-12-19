import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium',
  args: ['--no-sandbox'],
})
const url = process.env.MESH_URL || 'http://localhost:3000/'
const codes = ['AED', 'SGD', 'SAR', 'IDR'],
  names = ['UAE', 'Singapore', 'Saudi Arabia', 'Indonesia'],
  rails = ['Aani', 'PayNow', 'Local Soundbox', 'Local Soundbox'],
  numbers = ['20,000', '6,000', '15,000', '6,00,00,000'],
  india = ['5,00,000', '3,90,000', '3,30,000', '3,00,000']
try {
  for (const [width, height] of [
    [1366, 768],
    [1440, 900],
    [1920, 1080],
  ]) {
    const page = await browser.newPage({ viewport: { width, height } })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 180))
    })
    await page.addInitScript(() => {
      window.shifts = 0
      window.trusted = { key: 0, mouse: 0 }
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) if (!e.hadRecentInput) window.shifts += e.value
      }).observe({ type: 'layout-shift', buffered: true })
      document.addEventListener(
        'click',
        (e) => {
          if (e.target.closest('[role=option]') && e.isTrusted && e.detail) window.trusted.mouse++
        },
        true,
      )
      document.addEventListener(
        'keydown',
        (e) => {
          if (e.isTrusted && e.key === 'Enter' && e.target.getAttribute('aria-expanded') === 'true')
            window.trusted.key++
        },
        true,
      )
    })
    const q = (s) => page.locator(s),
      key = (k) => page.keyboard.press(k),
      click = async (s) => {
        const box = await q(s).boundingBox()
        assert.ok(box, s)
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      }
    const trigger = '.routePicker'
    async function choose(i, keyboard = false) {
      if (keyboard) {
        if (!(await q(trigger).evaluate((e) => e === document.activeElement)))
          for (let j = 0; j < 20; j++) {
            await key('Tab')
            if (await q(trigger).evaluate((e) => e === document.activeElement)) break
          }
        await key('Enter')
        await key('Home')
        for (let j = 0; j < i; j++) await key('ArrowDown')
        await key('Enter')
      } else {
        await click(trigger)
        await q('#market-' + i).waitFor()
        await click('#market-' + i)
      }
      await q(trigger).filter({ hasText: codes[i] }).waitFor()
    }
    for (const screen of ['home', 'demo', 'send', 'business']) {
      await page.goto(url + '#' + screen)
      await q(trigger).waitFor()
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(270)
      const before = await page.evaluate(() => ({ ...window.trusted }))
      for (const keyboard of [false, true]) {
        // Euler cycle: all 12 directed edges of the four-country graph.
        for (const i of [1, 2, 3, 2, 1, 3, 1, 0, 2, 0, 3, 0]) {
          await choose(i, keyboard)
          assert.ok((await q('main').innerText()).includes(rails[i]), screen + codes[i])
          assert.ok((await q(trigger).innerText()).includes(names[i]))
          if (screen === 'demo') {
            assert.equal(await q('#money0').inputValue(), numbers[i])
            assert.equal(await q('#money1').inputValue(), india[i])
            assert.equal(await q('.pool0 div').innerText(), codes[i] + ' ' + numbers[i])
            assert.equal(await q('.pool1 div').innerText(), '₹' + india[i])
            assert.equal(
              await q('aside strong').innerText(),
              ['₹19,000+', '₹14,820', '₹12,540', '₹11,400'][i],
            )
          } else if (screen === 'home')
            assert.ok((await q('.countryPair').innerText()).includes(names[i]))
          else {
            assert.equal(await q('#quote').inputValue(), screen === 'send' ? numbers[i] : india[i])
            assert.ok((await q('.quoteCard').innerText()).includes(codes[i]))
          }
        }
      }
      const after = await page.evaluate(() => ({ ...window.trusted, cls: window.shifts }))
      console.log(width, screen, after)
      assert.equal(after.key - before.key, 12)
      assert.equal(after.mouse - before.mouse, 12)
      assert.ok(after.cls <= 0.01)
      await page.screenshot({ path: `/tmp/phase1-${screen}-${width}.png` })
      if (screen === 'demo') {
        await click('.run')
        await choose(3)
        await choose(2)
        await choose(1)
        await choose(0)
        await page.waitForTimeout(1500)
        assert.equal(await q('.badge').innerText(), 'Preview')
        await click('.run')
        await q('.badge').getByText('Complete').waitFor()
        await page.waitForTimeout(300)
        console.log('run CLS', await page.evaluate(() => window.shifts))
        assert.ok(await page.evaluate(() => window.shifts <= 0.01))
      }
    }
    await click(trigger)
    await q('#market-3').waitFor()
    await page.screenshot({ path: `/tmp/phase1-menu-${width}.png` })
    await key('Escape')
    await q('#market-3').waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
}
