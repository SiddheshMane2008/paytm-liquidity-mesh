# Paytm Liquidity Mesh — Final Wrap-Up Report

> **Mode:** Quota Wrap-Up (`wrapup` tag) — P0, P1, P2, and P3 API scope **PASSED**; P4 Round 2 code is complete and built cleanly (Playwright Round 2 exited on a 1-line test-script navigation bug before the final P4 Critic & Phase 3 Integration).
> **Workspace:** `C:\Users\siddhesh\.gemini\antigravity\scratch\paytm-hackathon\`
> **Source Deck:** [deck/paytm_final.pptx](deck/paytm_final.pptx) (11 slides, source of truth)
> **Orchestrator Log:** [GAUNTLET.md](GAUNTLET.md) · **Decisions:** [docs/DECISIONS.md](docs/DECISIONS.md) · **Audit:** [docs/AUDIT.md](docs/AUDIT.md) · **Resume:** [RESUME.md](RESUME.md)
> **Frozen Rubric:** [docs/RUBRIC.md](docs/RUBRIC.md) (SHA-256 `53d6f8f749a72e0c7fe770f158ca7d8b53c703ab9b7faa0bb4fa80969658ba72`, `node scripts/verify-rubric.mjs` -> `PASS`)

---

## 1. How to Run (Exact Commands — Windows PowerShell 5.1)

From `C:\Users\siddhesh\.gemini\antigravity\scratch\paytm-hackathon`:

```powershell
# One-command install
npm --prefix frontend install --no-audit --no-fund

# One-command production start (auto-seeds SQLite idempotently, serves http://127.0.0.1:3000)
npm start

# Note: on a brand-new clone before the first `npm start`, build once first:
npm run build
```

Dev mode alternative:
```powershell
npm run dev
```

Seeded **Simulated Demo** Accounts (also available as 1-click buttons on `#login`):
- **NRI Demo User:** `nri.demo@example.com` / `DemoPass!2026`
- **SMB / Business Demo User:** `smb.demo@example.com` / `DemoPass!2026`

Verification commands:
```powershell
node scripts/verify-rubric.mjs          # Frozen rubric SHA-256 check
npm run typecheck                       # Strict tsc --noEmit (0 suppressions)
npm run build                           # Next.js 16 production build (cpus: 1)
npm run reconcile                       # Double-entry zero-sum & non-negative check
npm run test:p2                         # Unit, property, Postgres-swap & live HTTP API suite
npm --prefix frontend run test:p3       # Live FX, pegs, stale cache, 60s lock, PDF/print & leak scan
npm --prefix frontend run test:p4       # Single-browser Playwright E2E + visual suite (see Open Issues)
```

---

## 2. Final Verification Results (Wrap-Up Run)

| Check | Exit | Result |
| --- | :---: | --- |
| `node scripts/verify-rubric.mjs` | `0` | `PASS` (frozen SHA-256 matches) |
| `npm --prefix frontend install --no-audit --no-fund --prefer-offline` | `0` | `up to date in 2s` (EBADENGINE warning only on Node `v25.8.1` vs Payload `4.0.0-beta.12`) |
| `npm --prefix frontend run typecheck` | `0` | `0` TypeScript errors, `0` new suppressions |
| `npm --prefix frontend run build` (`NODE_OPTIONS=--max-old-space-size=2048`) | `0` | `31/31` pages compiled cleanly (`cpus: 1`) |
| `npm --prefix frontend run reconcile` | `0` | `ok: true` (`10` journals, `45` entries, `0` unbalanced / negative / non-integer / orphaned) |
| `node frontend/checks/ledger.mjs` & `wallet.mjs` | `0` | Both legacy domain checks passed |
| `npm --prefix frontend run test:p2` | `0` | `ALL P2 TESTS PASSED!` (incl. 150-iter property tests, 12-parallel overdraft race, 6-parallel same-key idempotency, `L-01`–`L-17`) |
| `npm --prefix frontend run test:p3` | `0` | `ALL P3 TESTS PASSED!` (`0` `open.er-api.com` hits in `134` client files / `108` static chunks, live API verified, `L-18`–`L-21`) |
| `npm start` + login smoke check | `0` | Ready in `306ms`; `GET /api/v1/health` `200`, `GET /` `200`, `POST /api/v1/auth/login` (`nri.demo@example.com`) `200` w/ `HttpOnly` cookie |
| `npm --prefix frontend run test:p4` (R2 last run pre-wrapup) | `1` | Passed `L-22`, `L-23`, `L-24` (`6.12:1`), `1.98s` / `4`-click beginner flow, PDF/HTML, reload, 4 corridors, race safety, `#dashboard`/`#send`/`#savings`/`#jury`; exited at line `636` due to hash-only `#jury -> #home` nav in test script (see Open Issues) |

---

## 3. Part-by-Part Rubric Scores & Gate Summary

| Part | Status | Scores (Final Critic) | Ref Benchmark | Notes |
| --- | :---: | --- | :---: | --- |
| **Phase 0** Rubric | `FROZEN` | Cal Try 2: Wise & Stripe `4–5` | Wise / Stripe | SHA-256 verified |
| **P1** Audit | **`PASS`** (R1) | `P1-1:4, P1-2:5, P1-3:4, P1-4:4, P1-5:4, P1-6:4` | Deck + Code | `52` flaws (`10C/14H/21M/7L`), `0` frontend changes |
| **P2** Backend Core | **`PASS`** (R3) | `P2-1:4, P2-2:4, P2-3:5, P2-4:5, P2-5:4, P2-6:4, P2-7:4, P2-8:4` | **Stripe**: `TIES_OR_BEATS` (`pro`) | All `17` defects (`L-01`–`L-17`) closed w/ permanent tests |
| **P3** FX Engine & Features | **`PASS`** (R2, API) | `P3-1:5, P3-2:4, P3-3:4, P3-4:4, P3-5:4, P3-6:5, P3-7:4` | **Wise**: `TIES_OR_BEATS` (`pro`) | All `4` defects (`L-18`–`L-21`) closed w/ permanent tests |
| **P4** Connect + Fix Frontend | **PARTIAL** (wrap-up) | R1 Critic: `4,3,3,4,4,4,3,4` (`REVISE`); R2 fixes built & passing pre-line-636 | Pending R2 Critic | `L-22`, `L-23`, `L-24` + 10 visual fixes implemented; R2 Playwright exited at `p4-browser.mjs:636` |
| **Phase 3** Integration | **NOT DONE** | — | — | Stopped per wrap-up directive |

---

## 4. Defect Ledger Summary (`L-01`–`L-24`)

- **Closed with permanent regression tests (`21`):**
  - P2 (`L-01`–`L-17`): fake logout session revocation, `demo/reset` `isDemo` guard & order restore, `orders/match` cross-user leakage, ledger treasury buffer depletion, spoofable `X-Forwarded-For` rate-limit bypass, idempotency unique-collision `500`/24h lease lock, rolled-back expired shield update, UTF-8 mojibake, `[ref]` `zod` validation & zero-refund cancel & read rate limits, `1`-unit shield quote/settle drift, `reconcileAll` multi-currency fees & `customer` `userId` guard, uniform Payload REST/GraphQL errors, unauthenticated `/api/admins/first-register` takeover, rolled-back cross-user `403` audit rows, UTF-8 byte-length body cap, zero-output shield guard, empty `Idempotency-Key` rejection.
  - P3 (`L-18`–`L-21`): CRITICAL `efira` `withWriteLock` self-deadlock on expired FX cache, `INR_TO_FOREIGN` `/fx/quote` vs `/shields` rounding/fee-currency mismatch, floating `peg.usdRate` persistence & uniform string type, corrupt latest `fx-snapshots` row blind spot.
- **Implemented & built, awaiting final R2 test-script fix + critic closeout (`3`):**
  - `L-22` (`App.tsx` `#demo` `Retry` handler — passed in R2 Playwright run before line 636)
  - `L-23` (`Wallet.tsx` Convert quote error + Retry + expanded interceptions — Wallet + `#dashboard`/`#send`/`#savings`/`#jury` passed before line 636; `#home` cold reload check blocked by hash nav)
  - `L-24` (`.steps li.passed span` contrast `#00679e` — verified `6.12:1 >= 4.5:1` AA in R2 Playwright run)

---

## 5. What Is Real vs Simulated

| Layer | Real | Simulated |
| --- | --- | --- |
| **Auth & Sessions** | Salted PBKDF2-SHA256 password hashing (Payload Auth), `HttpOnly` `SameSite=Lax` cookie sessions, server-side DB session revocation, RBAC (`NRI` / `SMB` / `guest`), CSRF Origin check, `TRUST_PROXY`-gated rate limits, `first-register` disabled by default | Fictional demo accounts (`@example.com`), KYC badge (`simulated_verified`), no email delivery |
| **Ledger & Database** | Payload `4.0.0-beta.12` + SQLite (`wal`, `BEGIN IMMEDIATE`, Postgres-swappable via `DATABASE_ADAPTER=postgres`), append-only `BigInt` minor-unit double-entry journals summing to `0`, derived balances, canonical idempotency keys, DB-backed audit log | All monetary balances, opening pools, treasury buffers, top-ups, withdrawals, order matches, and payouts (no real bank, UPI, Aani, PayNow, or SWIFT rails) |
| **FX & Pricing** | Live server-side fetch from `open.er-api.com/v6/latest/USD` (keyless, verified `INR`, `AED`, `SGD`, `SAR`, `IDR`), fixed USD pegs (`AED = 3.6725`, `SAR = 3.75`), ~1h SQLite cache, single-flight dedupe, honest `stale` fallback, snapshot-only history chart, exact `40 bps`/`150 bps` & `₹5L` benchmark math | Labelled `"Indicative live rate, not executable"`; 60s FX-shield rate lock is simulated (no real FX hedge/bank trade) |
| **Compliance & Docs** | Real binary PDF generation (`pdf-lib`, `%PDF-1.x`), CSP-hardened `@media print` HTML, unique immutable `receiptRef`, DB-unique `invoiceRef` preventing duplicate e-FIRA, ownership `403` + persisted `denied` audit rows | Labelled `"Simulated e-FIRA"` / `"Simulated receipt"` (not a real bank/AD certificate; no real RBI PA-CB licensing or credit underwriting) |
| **Deck Metrics** | Public FY26 / Q2 FY27 figures cited from deck Slide 6 (`4.5 Cr+`, `1.64 Cr`, `₹8,437 Cr`, `₹552 Cr`, `₹7.1L Cr`) | `1.4 secs` simulated settlement target, `9–11%` 30-day NRI yield projection, payday-spike multiplier preview |

---

## 6. NOT Done / Known Open Issues

- **P4 Round 2 closeout not completed:** `frontend/tests/p4-browser.mjs:636` used hash-only navigation (`/#jury` -> `/#home`) instead of reloading for the `#home` cold `/api/v1/corridors` interception test, leaving the `Reset demo data` UI modal assertion, `business-efira-1440.png` / `home-390.png` recapture, and the P4 R2 blind critic pass undone.
- **Phase 3 — INTEGRATE (`INT-1`–`INT-6`) not executed:** Fresh-clone PS 5.1 install test, combined 4-corridor full-journey E2E script, cold whole-project seam review, live-FX outage UI E2E (`INT-4`), and final `INT-5` security sweep remain open.
- **Minor cosmetic / backlog items:**
  1. `GET /api/v1/health` still reports `"fxMode": "seeded_indicative"` even though live FX endpoints pull from `open.er-api.com`.
  2. Root `package.json` omits `test:p3` and `test:p4` convenience aliases (run with `npm --prefix frontend run test:p3` / `test:p4`).
  3. Node `v25.8.1` prints `EBADENGINE` warnings against Payload `4.0.0-beta.12`'s declared range (`^24.22.3 || >=26.13.1`); runtime, build, and tests all passed.
  4. Legacy Figma-era scripts under `frontend/checks/*.mjs` (excluding `ledger.mjs`, `wallet.mjs`, and `browser-path.mjs`) still hardcode `/usr/bin/chromium` / `/tmp/` / Vite `dist/`.
  5. Postgres adapter factory (`db-adapter.ts`) is unit-verified only; no live PostgreSQL instance was run (SQLite is the local CPU-only default; production Postgres requires generated Drizzle migrations).
  6. `frontend/src/lib/fx-service.ts` / `orders/match`: minor non-blocking items logged in P2/P3 critic reports (e.g., no dedicated `/api/admins/login` `429` test, `POST /api/v1/wallet/convert` `lockNote` PDF/HTML parity, `receipts/[ref]/{pdf,print}` denied audit without `withWriteLock`).

---

## 7. Top 3 Defects Caught Most Often & Rubric Tweaks

1. **Non-atomic / rolled-back side effects inside DB transactions** — hit in `L-07` (expired FX shield update rolled back on `410`), `L-14` (cross-user `403` denied audit rows rolled back), and `L-18` (CRITICAL `withWriteLock` self-deadlock calling `persistSnapshotToDb` inside `runInTransaction`).
   - *Rubric tweak:* Add an explicit `P2`/`P3` sub-check: **"Every failure-path state transition & `denied` audit row MUST assert DB persistence after the error status returns, and every write-lock helper MUST be audited for zero nested `withWriteLock` calls (tested on cold/expired cache)."**
2. **Auth/trust-boundary bypasses on edge endpoints** — hit in `L-01` (cookie-only fake logout without DB session revocation), `L-02` (`demo/reset` missing `isDemo` guard), `L-05` (spoofable `X-Forwarded-For` bypassing rate limit), and `L-13` (unauthenticated `/api/admins/first-register` admin takeover).
   - *Rubric tweak:* Require in `P2-2` / `P2-7`: **"Explicit adversarial tests must (a) replay captured pre-logout raw cookies/JWTs expecting `401`, (b) probe every allowlisted framework auth/bootstrap route (incl. `first-register`) on a freshly seeded DB, and (c) rotate spoofed proxy headers during rate-limit burst tests."**
3. **Cross-endpoint formula / type / contract drift** — hit in `L-10` (1-unit quote-vs-settle drift), `L-19` (`INR_TO_FOREIGN` fee-basis mismatch causing `1–35` minor-unit drift between `/fx/quote` and `/shields`), `L-20` (`peg.usdRate` `string` vs `number | null` / empty floating rate), and `L-22`/`L-23` (broken `#demo` Retry & swallowed Wallet error).
   - *Rubric tweak:* Mandate in `P3-2`/`P3-4`/`P4-3`: **"Run bidirectional 4-corridor round-trip assertions verifying `quote === lock === get-lock === settle === wallet delta` to `0` minor units AND run route-interception `500` -> `Retry` -> `200` on every primary UI screen, not just one representative page."**
