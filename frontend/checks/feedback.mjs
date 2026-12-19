// Instrument existing suites without changing their checks or approved inputs.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
for (const name of ["home", "simulator"]) {
  const suite = readFileSync(new URL(`./${name}.mjs`, import.meta.url), "utf8");
  const start = 'await p.goto("http://mesh.test/");';
  const input = suite
    .replace(
      start,
      `const feedback=[];
 await p.exposeFunction('reportFeedback',(value)=>feedback.push(value));
 await p.addInitScript(()=>document.addEventListener('pointerdown',e=>{
 const target=e.target.closest('button,a,input,select,label')?.className||e.target.tagName;
 requestAnimationFrame(()=>requestAnimationFrame(()=>window.reportFeedback([target,performance.now()-e.timeStamp])))
 },true));\n` +
        start +
        (name === "home"
          ? ""
          : `await p.click('a[href="#demo"]');await p.waitForSelector('.run');`),
    )
    .replace(
      "await p.close();",
      `await p.waitForTimeout(120); console.log('Feedback ${name}',width,feedback.length,JSON.stringify(feedback.sort((a,b)=>b[1]-a[1]).slice(0,3)));await p.close();`,
    );
  execFileSync(process.execPath, ["--input-type=module"], {
    input,
    stdio: ["pipe", "inherit", "inherit"],
  });
}
