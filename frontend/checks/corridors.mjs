import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
for (const [width, height] of [
  [1366, 768],
  [1440, 900],
  [1920, 1080],
]) {
  const p = await browser.newPage({ viewport: { width, height } });
  p.setDefaultTimeout(3200);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await p.route("**/*", (r) =>
    r.fulfill({
      path:
        "dist" +
        (new URL(r.request().url()).pathname === "/"
          ? "/index.html"
          : new URL(r.request().url()).pathname),
    }),
  );
  const el = (s) => p.locator(s),
    click = (s) => el(s).click(),
    text = (s) => el(s).innerText(),
    press = (k) => p.keyboard.press(k);
  await p.addInitScript(() => {
    window.metrics = { feedback: [], frames: [], shifts: [] };
    const m = window.metrics;
    for (const type of ["pointerdown", "input", "click"])
      document.addEventListener(
        type,
        (e) => {
          const t = e.timeStamp;
          const target =
            e.target.closest("button,a,input,select,label")?.className || e.target.tagName;
          requestAnimationFrame(() =>
            requestAnimationFrame(() => m.feedback.push([type, target, performance.now() - t])),
          );
        },
        true,
      );
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        if (!e.hadRecentInput)
          m.shifts.push([e.value, e.sources.map((s) => s.node?.parentElement?.className)]);
    }).observe({ type: "layout-shift", buffered: true });
    let last;
    function frame(t) {
      if (last && document.querySelector(".running")) m.frames.push(t - last);
      last = t;
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  await p.goto("http://mesh.test/");
  await p.evaluate(() => document.fonts.ready);
  const snap = async (name) => {
    await p.waitForTimeout(300);
    await p.screenshot({ path: `/tmp/${width}-${name}.png` });
    assert.equal(await p.evaluate(() => document.documentElement.scrollHeight), height);
  };
  const choose = async (i) => {
    await el("select").selectOption(String(i));
    await p.waitForTimeout(80);
  };
  await snap("routes");
  await choose(1);
  await snap("singapore");
  await click(".choice0");
  assert.match(await text(".quoteCard"), /SGD/);
  await click(".homeLink");
  await click(".choice2");
  await el(".run").waitFor();
  for (const [i, currency, reserve, savings] of [
    [1, "SGD", "₹3,900", "₹14,820"],
    [2, "SAR", "₹0", "₹12,540"],
    [3, "IDR", "₹3,000", "₹11,400"],
    [0, "AED", "₹0", "₹19,000+"],
  ]) {
    await choose(i);
    await snap(currency);
    assert.ok(await el(".routes path").first().isVisible());
    assert.match(await text(".rate"), new RegExp(currency + ".*Simulated", "s"));
    assert.equal(await text("aside strong"), savings);
    assert.equal(await text(".stats strong >> nth=1"), reserve);
    assert.match(await text(".pool0 div"), new RegExp(currency));
    await click(".example");
    assert.notEqual(await text(".stats strong >> nth=1"), reserve);
    await click(".reset");
    assert.equal(await text(".stats strong >> nth=1"), reserve);
    await click(".run");
    assert.equal(await text(".badge"), i % 2 ? "FX shield" : "Matching");
    await choose((i + 1) % 4);
    assert.equal(await text(".badge"), "Preview");
  }
  await click(".motionControl");
  await click(".run");
  assert.equal(await p.evaluate(() => document.getAnimations().length), 0);
  await el(".badge").getByText("Complete").waitFor();
  await click(".motionControl");
  await click(".reset");
  await p.waitForTimeout(350);
  const runs = [];
  for (let i = 0; i < 20; i++) {
    const time = await p.evaluate(
      () =>
        new Promise((resolve) => {
          const b = document.querySelector(".badge");
          const observer = new MutationObserver(() => {
            if (b.textContent === "Complete") {
              observer.disconnect();
              resolve(performance.now() - start);
            }
          });
          observer.observe(b, { subtree: true, childList: true, characterData: true });
          const start = performance.now();
          document.querySelector(".run").click();
        }),
    );
    runs.push(time);
    assert.equal(await text("aside strong"), "₹14,820");
    assert.equal(await text(".run"), "Run again");
    assert.equal(await el(".running").count(), 0);
  }
  await click(".reset");
  await p.waitForTimeout(200);
  assert.equal(await text(".badge"), "Preview");
  const m = await p.evaluate(() => window.metrics);
  const mean = (a) => Math.round(a.reduce((s, t) => s + t, 0) / a.length);
  console.log(
    width,
    JSON.stringify({
      errors,
      events: m.feedback.length,
      slow: m.feedback.sort((a, b) => b[2] - a[2]).slice(0, 3),
      frames: m.frames.length,
      frameMax: Math.max(...m.frames),
      over34: m.frames.filter((f) => f > 34).length,
      shifts: m.shifts.slice(0, 4),
      first5: mean(runs.slice(0, 5)),
      last5: mean(runs.slice(-5)),
      runs: runs.map(Math.round),
    }),
  );
  assert.deepEqual(errors, []);
  assert.ok(m.feedback.every((e) => e[2] < 100));
  assert.ok(mean(runs.slice(-5)) <= mean(runs.slice(0, 5)) + 16.7);
  await p.close();
}
await browser.close();
