# Paytm Liquidity Mesh — Final Report (D1 / D2 / D5 Complete)

> **Workspace:** `C:\Users\siddhesh\.gemini\antigravity\scratch\paytm-hackathon\`
> **Previous Wrap-Up Tag:** `wrapup` (`c6876b5`) · **D1 Fix Commit:** `8178bfd`
> **Rubric:** [docs/RUBRIC.md](docs/RUBRIC.md) (SHA-256 `53d6f8f749a72e0c7fe770f158ca7d8b53c703ab9b7faa0bb4fa80969658ba72`, `verify-rubric.mjs` `PASS`)
> **Scope Note:** Executed D1, D2, and D5 strictly (1 round each, no security/concurrency/resilience rerun, zero weakened or skipped tests).

---

## 1. Fixed & Verified in This Run

| Gate | Status | Exact Result |
| --- | :---: | --- |
| **D1** (install, typecheck, build, all tests) | **`PASS`** | Fixed 1-line hash-only SPA navigation bug in `frontend/tests/p4-browser.mjs:635` (added `await page.goto('about:blank')` before `/#home` cold `/api/v1/corridors` check; committed `8178bfd`). `npm run test:p4` **exit `0`** (passed `L-22`, `L-23`, `L-24` `6.12:1` AA contrast, `2.20s` / `4`-click beginner flow, PDF/HTML, reload, 4 corridors, race-free switching, `0`/`1`/`>=2` snapshot history, `#dashboard`/`#send`/`#savings`/`#jury`/`#home` Retry, `Reset demo data` modal, SMB `1.50%` + e-FIRA PDF, `4×4` overflow sweep, `0` console/page/404/external FX errors). Note: `install`, `typecheck`, `build` (`31/31`), `reconcile`, `checks/ledger.mjs`, `checks/wallet.mjs`, `test:p2`, `test:p3`, and `npm start` (`306ms`, demo login `200 HttpOnly`) had passed immediately prior at `wrapup` with zero app code changes since. |
| **D2** (core financial invariant tests) | **`PASS`** | Added [frontend/tests/d2-invariants.test.ts](frontend/tests/d2-invariants.test.ts) — pure + live isolated SQLite (`data/test-d2.db`, port `3009`). **Exit `0`**: proved zero-sum ledger (`19` journals, `76` entries, `unbalancedJournalCount: 0`), `0` negative customer balances (`overdraft` rejected `400 insufficient_funds`), exact ₹5,00,000 benchmark (`Mesh ₹2,000`, `SWIFT ₹21,000`, `Legacy ₹31,800`, saved **`₹19,000` vs SWIFT** & **`₹29,800` vs Legacy**), exact `0.40%` (`40 bps`) & `1.50%` (`150 bps`) incl. odd minor units (`HALF_UP`), `0`-drift partial-fill cumulative fee sum, and FIFO oldest-first matching (`F1` partially filled first keeping earlier `fifoSeq` head priority before `F2` absorbed spillover). **No app defects found** (only test-script response field names `meshFeeMinor`, `matchCount`, `unbalancedJournalCount` were matched to live API contracts). |
| **D5** (all 4 corridors × pointer + keyboard × all screens) | **`PASS`** | Added [frontend/tests/d5-corridors.mjs](frontend/tests/d5-corridors.mjs) (isolated `data/test-d5.db`, port `3010`, single Chromium). **Exit `0`**: clicked `UAE (AED)`, `Singapore (SGD)`, `Saudi Arabia (SAR)`, and `Indonesia (IDR)` with **both pointer and keyboard** (`Home`/`End`/`ArrowDown`/`ArrowUp`/`Enter`) across all 8 screens (`#home`, `#send`, `#business`, `#demo`, `#wallet`, `#dashboard`, `#savings`, `#jury`) — **`32` pointer + `32` keyboard = `64` selections passed**, `0` console/page errors. **No app defects found.** |

---

## 2. How to Run the App & Tests (Windows PowerShell 5.1)

From `C:\Users\siddhesh\.gemini\antigravity\scratch\paytm-hackathon`:

```powershell
# Install & run app (one command each after initial build)
npm --prefix frontend install --no-audit --no-fund
npm run build
npm start   # auto-seeds SQLite idempotently, serves http://127.0.0.1:3000

# Demo logins (Simulated):
#   NRI: nri.demo@example.com / DemoPass!2026
#   SMB: smb.demo@example.com / DemoPass!2026
```

Run tests:
```powershell
node scripts/verify-rubric.mjs                                             # Frozen rubric SHA-256
npm --prefix frontend run typecheck                                        # Strict tsc --noEmit
npm --prefix frontend run reconcile                                        # Double-entry invariant check
npm --prefix frontend run test:p2                                          # Backend core suite
npm --prefix frontend run test:p3                                          # FX engine, pegs, PDF/print suite
npm --prefix frontend run test:p4                                          # Full P4 Playwright suite
npx --prefix frontend cross-env NODE_OPTIONS=--no-deprecation tsx tests/d2-invariants.test.ts
npx --prefix frontend cross-env NODE_OPTIONS=--no-deprecation node tests/d5-corridors.mjs
```

*(Note: run `d2-invariants.test.ts` and `d5-corridors.mjs` from inside `frontend/` if `npx --prefix` resolves `tests/...` relative to root.)*

```powershell
Set-Location frontend
npx cross-env NODE_OPTIONS=--no-deprecation tsx tests/d2-invariants.test.ts
npx cross-env NODE_OPTIONS=--no-deprecation node tests/d5-corridors.mjs
```

---

## 3. Still Open (Out of Scope for D1/D2/D5)

1. **P4 Round 2 blind critic pass:** Automated `test:p4` is now `100%` green (`L-22`, `L-23`, `L-24` verified in browser), but no fresh blind critic re-score was run under the budget cap.
2. **Phase 3 whole-project integration (`INT-1`–`INT-6`):** Cold fresh-clone bootstrap, combined 4-corridor E2E journey, cold seam review, and live-FX outage UI E2E remain unexecuted.
3. **Skipped per prompt:** Security, concurrency, and resilience re-runs were skipped (last verified passing in P2 R3 / P3 R2).
4. **Minor cosmetic/backlog items:**
   - `GET /api/v1/health` still reports `"fxMode": "seeded_indicative"` even though FX routes serve live `open.er-api.com`.
   - Root `package.json` lacks `test:p3`, `test:p4`, `test:d2`, `test:d5` convenience scripts.
   - 12 legacy Figma-era scripts in `frontend/checks/*.mjs` (excluding `ledger.mjs`, `wallet.mjs`, `browser-path.mjs`) still hardcode `/usr/bin/chromium` / `/tmp/` / Vite `dist/`.
   - Node `v25.8.1` prints `EBADENGINE` warnings for Payload `4.0.0-beta.12` (tests/build/start all succeed).
   - Postgres adapter toggle (`db-adapter.ts`) is unit-verified only; no live PostgreSQL instance tested.
