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
  p.setDefaultTimeout(3000);
  const errors = [];
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/*", (r) =>
    r.fulfill({
      path:
        "dist" +
        (r.request().url() === "http://mesh.test/"
          ? "/index.html"
          : new URL(r.request().url()).pathname),
    }),
  );
  await p.goto("http://mesh.test/");
  await p.evaluate(() => document.fonts.ready);
  const el = (s) => p.locator(s),
    click = (s) => el(s).click(),
    text = (s) => el(s).innerText(),
    fill = (i, v) => el("#money" + i).fill(v);
  const capture = async (name) => {
    await p.waitForTimeout(730);
    await p.screenshot({ path: `/tmp/${width}-${name}.png` });
    console.log(
      width,
      name,
      await p.evaluate(() => [
        document.body.scrollWidth,
        document.body.scrollHeight,
        document.querySelector("aside").getBoundingClientRect().bottom,
      ]),
    );
  };
  await capture("initial");
  assert.ok((await text(".chartHeading")).includes("₹5,00,000 transfer"));
  assert.equal(await p.evaluate(() => document.documentElement.scrollHeight), height);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
  assert.deepEqual(await el(".speed").allTextContents(), ["1.4 sec", "3–5 days", "2–4 days"]);
  const start = Date.now();
  await click(".run");
  await el(".badge").getByText("Complete").waitFor();
  console.log("completion ms", Date.now() - start);
  await capture("complete");
  assert.deepEqual(await el(".row b").allTextContents(), ["₹2,000", "₹21,000", "₹31,800"]);
  assert.match(await text("aside"), /₹19,000\+/);
  assert.match(await text("aside"), /₹29,800/);
  for (const b of await el("header button,.info").all()) {
    await b.click();
    console.log(await text("dialog h2"));
    await click("dialog button");
  }
  await click(".run");
  await click(".reset");
  await p.waitForTimeout(1500);
  assert.equal(await text(".badge"), "Preview");
  for (const expected of [
    ["₹3,50,000", "₹1,50,000"],
    ["₹4,00,000", "₹1,00,000"],
  ]) {
    await click(".example");
    await el(".run").dblclick();
    await el(".badge").getByText("Complete").waitFor();
    assert.deepEqual((await el(".stats strong").allTextContents()).slice(0, 2), expected);
    const first = expected[0] === "₹3,50,000";
    assert.deepEqual(
      await el(".pool div").allTextContents(),
      first ? ["AED 14,000", "₹5,00,000"] : ["AED 20,000", "₹4,00,000"],
    );
    assert.ok((await text(".chartHeading")).includes(first ? "₹5,00,000" : "₹4,00,000"));
    assert.equal(await text("aside strong"), first ? "₹19,000+" : "₹15,200");
    console.log(expected, await text("aside"));
  }
  for (let i = 0; i < 2; i++) {
    for (const value of ["", "0", "-2", "abc", "99999999999999", "0.001", "1,2"]) {
      await fill(i, value);
      assert.ok(await el(".run").isDisabled());
      assert.ok(await el("small").isVisible());
      assert.equal(await text(".stats strong >> nth=0"), "—");
    }
    await click(".reset");
  }
  await fill(0, "999999999");
  await fill(1, "999999999");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
  await click(".reset");
  await fill(0, "1000.50");
  await fill(1, "25000");
  await click(".run");
  assert.deepEqual(await el(".row b").allTextContents(), ["₹100.05", "₹1,050.53", "₹1,590.80"]);
  assert.equal(await text(".stats strong >> nth=1"), "₹12.50");
  await click(".reset");
  await p.keyboard.press("Tab");
  console.log(
    "focus",
    await p.evaluate(() => [
      document.activeElement.outerHTML.slice(0, 60),
      getComputedStyle(document.activeElement).outline,
    ]),
  );
  await p.keyboard.press("Enter");
  assert.equal(await el("#money0").inputValue(), "20,000");
  assert.equal(await el("#money1").inputValue(), "3,50,000");
  await p.keyboard.press("Tab");
  await p.keyboard.press("Enter");
  await el(".badge").getByText("Complete").waitFor();
  console.log("errors", errors);
  assert.equal(errors.length, 0);
  await p.close();
}
await browser.close();
