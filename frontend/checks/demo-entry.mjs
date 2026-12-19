// Reuse the approved simulator suite verbatim, adding only the Home entry step.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const suite = readFileSync(new URL("./simulator.mjs", import.meta.url), "utf8");
const start = 'await p.goto("http://mesh.test/");';
if (!suite.includes(start)) throw Error("Missing simulator entry point");
execFileSync(process.execPath, ["--input-type=module"], {
  input: suite.replace(
    start,
    start + `\nawait p.click('a[href="#demo"]');await p.waitForSelector('.run');`,
  ),
  stdio: ["pipe", "inherit", "inherit"],
});
