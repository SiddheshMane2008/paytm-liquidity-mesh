// Run the frozen suites unchanged except for their Vite transport and DOM locators.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const url = process.env.MESH_URL || 'http://localhost:3000/'
for (const name of process.argv.slice(2)) {
  const suite = readFileSync(new URL(`./${name}.mjs`, import.meta.url), 'utf8')
  const source =
    suite.slice(0, suite.indexOf('  await p.route(')) +
    suite.slice(Math.min(suite.indexOf('  const el ='), suite.indexOf('  await p.goto(')))
  const input = source
    .replaceAll(".quoteCard a", ".quoteCard .primaryLink")
    .replace(
      'await p.goto("http://mesh.test/");',
      `const feedback=[];
 await p.exposeFunction('reportFeedback',v=>feedback.push(v));await p.addInitScript(()=>document.addEventListener('pointerdown',e=>{const t=e.timeStamp;requestAnimationFrame(()=>requestAnimationFrame(()=>window.reportFeedback(performance.now()-t)))},true));
 await p.goto('${url}');await p.waitForSelector('.routePicker',{timeout:12000});${name === 'simulator' ? `await p.click('.choice2');await p.waitForSelector('.run');` : ''}`,
    )
    .replaceAll('"dialog h2"', '"dialog[aria-labelledby=note] h2"')
    .replaceAll('"dialog button"', '"dialog[aria-labelledby=note] button"')
    .replaceAll('el("dialog")', 'el("dialog[aria-labelledby=note]")')
    .replace(
      'await el("select").selectOption(String(i));',
      `await click('.routePicker');await click('#market-'+i);`,
    )
    .replace(
      'shifts: m.shifts.slice(0, 4),',
      `shifts:m.shifts.slice(0,4),cls:m.shifts.reduce((total,[n])=>total+n,0),`,
    )
    .replace(
      'await p.close();',
      `await p.waitForTimeout(130);console.log('${name}',width,'pointer samples',feedback.length,'max',Math.max(...feedback));await p.close();`,
    )
  execFileSync(process.execPath, ['--input-type=module'], {
    input,
    stdio: ['pipe', 'inherit', 'inherit'],
  })
}
