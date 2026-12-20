import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

function findUnderPlaywrightCache(rootDir) {
  if (!rootDir || !fs.existsSync(rootDir)) return null
  const entries = fs.readdirSync(rootDir, { withFileTypes: true })
  const dirs = entries
    .filter((e) => e.isDirectory() && e.name.startsWith('chromium'))
    .map((e) => e.name)
    .sort()
    .reverse()

  for (const dir of dirs) {
    const base = path.join(rootDir, dir)
    const candidates = [
      path.join(base, 'chrome-win64', 'chrome.exe'),
      path.join(base, 'chrome-win', 'chrome.exe'),
      path.join(base, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
      path.join(base, 'chrome-linux', 'chrome'),
      path.join(base, 'chrome-linux64', 'chrome'),
    ]
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate
    }
  }
  return null
}

/**
 * Dynamically discover Chromium executable on Windows, macOS, or Linux.
 * Never hardcodes `/usr/bin/chromium`.
 */
export function resolveChromiumPath() {
  const envPath = process.env.CHROME_PATH?.trim()
  if (envPath && fs.existsSync(envPath)) return envPath

  if (process.env.LOCALAPPDATA) {
    const found = findUnderPlaywrightCache(path.join(process.env.LOCALAPPDATA, 'ms-playwright'))
    if (found) return found
  }

  if (process.env.HOME) {
    const found = findUnderPlaywrightCache(path.join(process.env.HOME, '.cache', 'ms-playwright'))
    if (found) return found
  }

  for (const systemCandidate of [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ]) {
    if (fs.existsSync(systemCandidate)) return systemCandidate
  }

  const pwPath = chromium.executablePath()
  if (pwPath && fs.existsSync(pwPath)) return pwPath

  throw new Error(
    'Chromium executable not found. Set CHROME_PATH or install Playwright Chromium.',
  )
}
