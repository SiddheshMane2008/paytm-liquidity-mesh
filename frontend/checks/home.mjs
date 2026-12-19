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
  const capture = async (name) => {
    await p.waitForTimeout(300);
    await p.screenshot({ path: `/tmp/${width}-A-${name}.png` });
    console.log(
      width,
      name,
      await p.evaluate(() => [document.body.scrollHeight, document.body.scrollWidth]),
    );
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
  };
  const help = async (title) => {
    await click("header button");
    assert.equal(await text("dialog h2"), title);
    await click("dialog button");
    assert.ok(await el("dialog").isHidden());
  };
  await p.goto("http://mesh.test/");
  await p.evaluate(() => document.fonts.ready);
  await capture("home");
  assert.ok(await el(".welcomeHero h1").isVisible());
  assert.ok(
    await el(".choice h2").evaluateAll(
      (headings) =>
        headings.length === 3 &&
        headings.every(
          (h) => h.clientHeight <= Math.ceil(parseFloat(getComputedStyle(h).lineHeight)),
        ),
    ),
  );
  assert.equal(await p.evaluate(() => document.documentElement.scrollHeight), height);
  const start = Date.now();
  await click(".choice2");
  await el(".run").waitFor();
  console.log("route ms", Date.now() - start);
  await el("#money0").fill("235");
  await help("How to use the simulator");
  assert.equal(await el("#money0").inputValue(), "235");
  await click(".run");
  await el(".badge").getByText("Complete").waitFor();
  await help("How to use the simulator");
  assert.equal(await text(".badge"), "Complete");
  await click(".homeLink");
  await help("Choose a starting point");
  await click(".quickTour");
  await capture("tour");
  assert.ok(await el(".welcomeHero h1").isHidden());
  assert.ok(await el(".tour").isVisible());
  await click(".next");
  await help("Choose a starting point");
  assert.match(await text(".tourTop"), /2 of 3/);
  await p.getByText("Back", { exact: true }).click();
  await p.getByText("Skip tour").click();
  await el(".tour").waitFor({ state: "hidden" });
  assert.ok(await el(".welcomeHero h1").isVisible());
  await click(".quickTour");
  await click(".tourTop button");
  await click(".quickTour");
  await press("Escape");
  await el(".tour").waitFor({ state: "hidden" });
  await click(".quickTour");
  await click(".quickTour");
  await click(".quickTour");
  await click(".next");
  await click(".next");
  assert.match(await text(".tourTop"), /3 of 3/);
  await click(".next");
  await el(".tour").waitFor({ state: "hidden" });
  for (const i of [0, 1]) {
    await el(".choice" + i).dblclick();
    await el("#quote").waitFor();
    await capture(i ? "business" : "send");
    assert.equal(await text(".total b"), i ? "₹4,92,500" : "₹5,00,000");
    assert.equal(await text('.quoteLine:has-text("fee") b'), i ? "₹7,500" : "₹2,000");
    for (const v of ["", "0", "-1", "bad", "0.001", "99999999999999", "1,2"]) {
      await el("#quote").fill(v);
      assert.ok(await el("small").isVisible());
      assert.equal(await text(".total b"), "—");
    }
    await el("#quote").fill("1000");
    await help(i ? "Funding an invoice" : "Sending money home");
    assert.equal(await text(".total b"), i ? "₹985" : "₹25,000");
    await click(".backLink");
    await el(".welcome").waitFor();
    await p.goBack();
    await el("#quote").waitFor();
    assert.equal(await el("#quote").inputValue(), "1,000");
    await click(".quoteCard a");
    await el(".welcome").waitFor();
  }
  await p.reload();
  await el(".welcome").waitFor();
  await press("Tab");
  await press("Tab");
  const focus = await p.evaluate(() => [
    document.activeElement.className,
    getComputedStyle(document.activeElement).outlineWidth,
  ]);
  console.log("focus", focus);
  assert.match(focus[0], /choice0/);
  assert.equal(focus[1], "3px");
  await press("Enter");
  await el("#quote").waitFor();
  await click(".homeLink");
  await el(".welcome").waitFor();
  console.log("errors", errors);
  assert.deepEqual(errors, []);
  await p.close();
}
await browser.close();
