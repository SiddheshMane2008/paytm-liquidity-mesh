# Paytm Liquidity Mesh — GAUNTLET Orchestrator Log

> **Orchestrator Role:** Coordination only (never builds or judges).
> **Workspace:** `C:\Users\siddhesh\.gemini\antigravity\scratch\paytm-hackathon\`
> **Source Deck:** `deck/paytm_final.pptx` (copied from `C:\Users\siddhesh\Downloads\paytm final.pptx`, 11 slides)
> **Source Frontend:** `frontend/` (extracted from `C:\Users\siddhesh\Downloads\code.zip`, Figma Make Next.js 16 + Payload 4 beta export; `frontend/GAUNTLET.md` preserved untouched as historical Figma Make record)
> **Parallel Agent Mechanism:** `invoke_subagent` (Agent Manager parallel sub-agents, max 3 concurrent) — `/swarm` slash command was not invoked by user.
> **Constraints:** CPU-only laptop (7.4 GB RAM total), no Docker, no global installs, no deploy/publish, no real secrets/APIs/PII, single headless browser worker (`workers: 1`).
> **Limits:** Max 3 rounds per part (max 2 fix rounds in Phase 3 Integration); plateau = no score gain in 2 rounds.

## Frozen Phase 0 Rubric

- **File:** [docs/RUBRIC.md](docs/RUBRIC.md)
- **Frozen SHA-256:** `53d6f8f749a72e0c7fe770f158ca7d8b53c703ab9b7faa0bb4fa80969658ba72`
- **Integrity Check:** `node scripts/verify-rubric.mjs` (fails non-zero if `docs/RUBRIC.md` changes)
- **Reference Traits:** [docs/REFERENCE_TRAITS.md](docs/REFERENCE_TRAITS.md)
- **Decisions Log:** [docs/DECISIONS.md](docs/DECISIONS.md)

### Phase 0 Calibration Log
| Try | Critic | Verdict | Notes |
| --- | --- | --- | --- |
| 1 | Phase 0 Calibration Critic (blind) | `CALIBRATION: REVISE` | Caught 4 literal contradictions/traps (negative contra accounts vs zero-sum, Stripe `400 idempotency_error` vs `409`, cross-user `403/404`, in-app reduced-motion toggle vs OS `prefers-reduced-motion`) + 22 precision/wording improvements. All applied. |
| 2 | Phase 0 Calibration Critic v2 (fresh blind) | `CALIBRATION: PASS` | Every applicable general-bar criterion scored `4-5` on Wise & Stripe. Zero contradictions or unfair traps. Minor polish notes noted without mutating frozen intent. |

## Defect Ledger (Permanent Regression Tests)

*Each confirmed defect discovered by critics becomes a permanent automated test re-run every round.*

| Ledger ID | Part | Round | Defect Summary | Permanent Test File / Check | Status |
| --- | --- | --- | --- | --- | --- |
| `L-01` | P2 | R1 | Fake logout: DB session in `users_sessions` not revoked server-side (`auth/logout` & `admin/logout`) | `frontend/tests/p2.test.ts` (pre-logout token replay -> `401`) | CLOSED |
| `L-02` | P2 | R1 | `demo/reset` missing `user.isDemo` guard (free ₹5L mint) & cancels seeded AED orders without restoring them | `frontend/tests/p2.test.ts` (non-demo reset -> `403`; demo reset restores seeded orders) | CLOSED |
| `L-03` | P2 | R1 | `POST /api/v1/orders/match` stamps caller `userId` on system match journal, leaking counterparty refs/amounts in caller's `/transactions` | `frontend/tests/p2.test.ts` (unrelated caller tx list excludes counterparty refs) | CLOSED |
| `L-04` | P2 | R1 | Treasury buffer decremented only in JS memory in `orders/match`, never depleted/reserved in ledger across sequential matches | `frontend/tests/p2.test.ts` (sequential match cannot exceed DB buffer) | CLOSED |
| `L-05` | P2 | R1 | Auth rate limiter trusts client-spoofable `X-Forwarded-For` / `X-Real-IP` unconditionally (`rate-limit.ts`) | `frontend/tests/p2.test.ts` (rotating spoofed `X-Forwarded-For` still triggers `429`) | CLOSED |
| `L-06` | P2 | R1 | Idempotency unique collision throws `500` instead of `409`, 24h stuck `in_progress` lock, `undefined` reclaim fields, missing same-key concurrency test | `frontend/tests/p2.test.ts` (parallel same-key collision -> `409` or replay, `0` x `500`) | CLOSED |
| `L-07` | P2 | R1 | `wallet/convert` updates `fx-shields` to `expired` inside rolled-back `410` tx & uses `<` instead of `<=` | `frontend/tests/p2.test.ts` (expired shield persists `status: 'expired'` after `410`) | CLOSED |
| `L-08` | P2 | R1 | UTF-8 mojibake (`â€”`, `â‚¹`) in `receipts/efira/route.ts:114` and `seed-service.ts:364` | `frontend/tests/p2.test.ts` (assert exact UTF-8 `—`, no `â€”`/`â‚¹`) | CLOSED |
| `L-09` | P2 | R1 | Missing `zod` validation on `[ref]` path-param routes (`cancel`, `receipts/[ref]`, `shields/[ref]`), `refundMinor===0n` `500`, unrate-limited `GET /reconcile` | `frontend/tests/p2.test.ts` (invalid path refs -> `400` uniform error; zero-refund cancel safe) | CLOSED |
| `L-10` | P2 | R1 | Shield quote (`convertMinor`) vs convert settle (`convertByRateScaled`) 1-minor-unit drift on large amounts | `frontend/tests/p2.test.ts` (large `AED`/`SGD`/`IDR` shield settles exact quoted `outputAmountMinor`) | CLOSED |
| `L-11` | P2 | R1 | `reconcileAll` ignores non-INR `fee:mesh:<CUR>` & runs outside single snapshot; `postJournal` skips `line.userId` check for `customer` lines | `frontend/tests/p2.test.ts` (verify non-INR fees included & missing customer `userId` rejected) | CLOSED |
| `L-12` | P2 | R1 | Payload `/api/[...slug]` & `/graphql` emit non-uniform `{ errors: [...] }` format instead of standard error envelope (or admin-only gate) | `frontend/tests/p2.test.ts` (verify unauthenticated user-facing routes use uniform error envelope) | CLOSED |
| `L-13` | P2 | R2 | Unauthenticated `POST /api/admins/first-register` creates full-access admin JWT on freshly seeded DB (zero admins seeded) | `frontend/tests/p2.test.ts` (`POST /api/admins/first-register` returns `403`/`404` uniform `{ error }`) | CLOSED |
| `L-14` | P2 | R2 | Cross-user `403` denied audit rows silently rolled back inside tx in `orders/[ref]/cancel` & `receipts/efira` (and missing in `wallet/convert` cross-user `quoteRef`) | `frontend/tests/p2.test.ts` (denied audit rows persist in `GET /api/v1/audit` after `403`) | CLOSED |
| `L-15` | P2 | R2 | 64 KB body cap checks UTF-16 `rawText.length` instead of UTF-8 `Buffer.byteLength(rawText, 'utf8')` | `frontend/tests/p2.test.ts` (25k × `'₹'` 75 KB payload -> `400 payload_too_large`) | CLOSED |
| `L-16` | P2 | R2 | `POST /api/v1/shields` allows `grossOutputMinor === 0` (`1` sen `IDR->INR`) instead of `400 amount_too_small` | `frontend/tests/p2.test.ts` (`IDR` `1` sen shield -> `400 amount_too_small`) | CLOSED |
| `L-17` | P2 | R2 | Empty/whitespace explicit `Idempotency-Key` header silently ignored instead of `400 invalid_idempotency_key` | `frontend/tests/p2.test.ts` (`Idempotency-Key: "   "` -> `400 invalid_idempotency_key`) | CLOSED |
| `L-18` | P3 | R1 | CRITICAL self-deadlock: `POST /api/v1/receipts/efira` calls `getCorridorByCurrency` -> `persistSnapshotToDb` -> `withWriteLock` inside `runInTransaction`'s non-reentrant `withWriteLock` on cold/expired FX cache | `frontend/tests/p3.test.ts` (`/receipts/efira` on cold/expired FX cache succeeds without hanging) | CLOSED |
| `L-19` | P3 | R1 | `INR_TO_FOREIGN` rounding/fee-currency mismatch between `GET /api/v1/fx/quote` and `POST /api/v1/shields` (1–35 minor-unit drift) + missing `fromCurrency`/`toCurrency`/`feeCurrency` on `GET /shields/[ref]` | `frontend/tests/p3.test.ts` (`INR_TO_FOREIGN` `/fx/quote` === `/shields` === settled across all 4 corridors) | CLOSED |
| `L-20` | P3 | R1 | `GET /api/v1/shields/[ref]` returns `peg.usdRate: ""` for floating `SGD`/`IDR`; `peg.usdRate` type drift (`string` vs `number \| null`) across `/fx/rates` and `/corridors` | `frontend/tests/p3.test.ts` (`GET /shields/[ref]` returns populated `peg.usdRate` string consistently) | CLOSED |
| `L-21` | P3 | R1 | `readLatestSnapshotFromDb` uses `limit: 1` (single corrupt row drops stale fallback); `getFxHistory` unsafely sorts `NaN` timestamps & derives `latestHydrated` from raw last row | `frontend/tests/p3.test.ts` (corrupt latest `fx-snapshots` row falls back to prior valid snapshot) | CLOSED |
| `L-22` | P4 | R1 | Broken `Retry` button on `#demo` `simError` (`App.tsx:284-319,785-796` calls `refreshCorridors()` instead of re-fetching quote/benchmark) | `frontend/tests/p4-browser.mjs` (intercept `/api/v1/fx/quote` `500` -> click `Retry` -> recovers on `200`) | FIXED (awaiting R2 closeout) |
| `L-23` | P4 | R1 | Swallowed Convert quote error in `Wallet.tsx:169-172` + incomplete route-interception tests across primary screens (`#home`, `#demo`, `#send`, `#wallet`, `#savings`, `#jury`, `0`-snapshot chart) | `frontend/tests/p4-browser.mjs` (interception checks for loading/error+retry/empty across all primary screens) | FIXED (p4-browser.mjs:636 hash-nav pending) |
| `L-24` | P4 | R1 | WCAG AA contrast fail on `.steps li.passed span` (`product.css:328-332`, `#fff` on `#007fbc` = `4.41:1` < `4.5:1`) | `frontend/tests/p4-browser.mjs` (computed contrast assertion >= `4.5:1` on step badges) | FIXED (`6.12:1` verified; awaiting R2 closeout) |

## Round Scores & Gate Log

| Part | Round | Verify Checks | Critic Panel Scores | Verdict / Gate | Commit / Notes |
| --- | --- | --- | --- | --- | --- |
| Phase 0 | Cal 1-2 | `verify-rubric.mjs` PASS | Cal2: Wise & Stripe 4-5 | FROZEN (`PASS`) | Tag: `before-p1` |
| P1 | R1 | `verify-rubric.mjs` PASS; 0 changes under `frontend/`; 42 cited paths verified | P1-1:4, P1-2:5, P1-3:4, P1-4:4, P1-5:4, P1-6:4 | `P1: PASS` | 52 flaws (10C/14H/21M/7L); Tag: `before-p2` |
| P2 | R1 | `verify-rubric`, `typecheck`, `reconcile`, `checks/ledger`, `checks/wallet`, `test:p2` PASS | `vs-ref` (`pro`): P2-1:3, P2-2:2, P2-3:4, P2-4:4, P2-5:3, P2-6:3, P2-7:3, P2-8:4 | `P2_VS_REF: REVISE` (`BELOW_BAR`) | 12 defects logged to Ledger (`L-01`..`L-12`); returning to P2 Builder for R2 |
| P2 | R2 | ALL verify gates + `test:p2` PASS | `vs-ref` (`pro`): **PASS** (4,4,4,5,4,4,4,4); `correctness`: **REVISE** (`P2-8:3`, 2 rolled-back audit rows); `attacker`: **DEFECTS_FOUND** (`first-register` HIGH + 3 LOW) | `P2: REVISE` -> Round 3 | `L-01`..`L-12` CLOSED; `L-13`..`L-17` logged for final P2 R3 |
| P2 | R3 | ALL verify gates + `test:p2` PASS | Final Critic (`pro`): `4,4,5,5,4,4,4,4`, `TIES_OR_BEATS` | **`P2: PASS`** | `L-13`..`L-17` CLOSED; Pilot passed! Tag: `before-p3` |
| P3 | R1 | `verify-rubric`, `typecheck`, `test:p3`, `test:p2` PASS | `vs-ref` (`pro`): P3-1:5, P3-2:3, P3-3:3, P3-4:3, P3-5:4*, P3-6:3, P3-7:3 | `P3_VS_REF: REVISE` (`BELOW_BAR`) | Logged `L-18`..`L-21` (incl. CRITICAL `efira` `withWriteLock` deadlock); returning to P3 Builder for R2 |
| P3 | R2 | ALL verify gates (`test:p3`, `test:p2`, `reconcile`, `typecheck`) PASS | Blind Critic (`pro`): `5,4,4,4,4,5,4` (`API scope`), `TIES_OR_BEATS` | **`P3: PASS`** | `L-18`..`L-21` CLOSED; UI panels handed to P4; Tag: `before-p4` |
| P4 | R1 | `verify-rubric`, `typecheck`, `test:p4` PASS (`1.77s`, `4` clicks) | Blind Critic (`pro`, code + 10 PNGs): `4,3,3,4,4,4,3,4`, `BELOW_BAR` | `P4: REVISE` -> Round 2 | Logged `L-22`..`L-24` + screenshot polish fixes |
| P4 / Wrap-up | R2 | `verify-rubric`, `install`, `typecheck`, `build`, `reconcile`, `ledger`, `wallet`, `test:p2`, `test:p3`, `npm start` + demo login PASS; `test:p4` exited line `636` (hash-nav test bug) | *(skipped — quota wrap-up mode)* | **WRAP-UP (`PARTIAL`)** | Tag: `wrapup`; see `RESUME.md` & `FINAL_REPORT.md` |

## Key Decisions Index

See [docs/DECISIONS.md](docs/DECISIONS.md) (`D-001` to `D-012`):
- `D-001` Workspace path & untouched originals
- `D-002` Parallel `invoke_subagent` (Agent Manager) instead of `/swarm`
- `D-003` FX provider: `open.er-api.com/v6/latest/USD` (free, keyless, covers INR/AED/SGD/SAR/IDR, attribution required)
- `D-004` Fixed USD pegs: `AED = 3.6725` (deck), `SAR = 3.75` (SAMA)
- `D-005` Local DB: Payload SQLite (`@payloadcms/db-sqlite@4.0.0-beta.12`), Postgres-swappable (`@payloadcms/db-postgres@4.0.0-beta.12`), `npm` + `cross-env`
- `D-006` UI `Business` label maps to backend role `SMB`
- `D-007` Exact `₹5L` benchmark vs live `AED 20,000` conversion
- `D-008` RAM safety (`7.4 GB`, `workers: 1`)
- `D-009` Separate orchestrator `GAUNTLET.md` vs `frontend/GAUNTLET.md`
- `D-010` Downloadable PDF (`pdf-lib`) and/or printable `@media print` HTML receipt
- `D-011` `P4-7` promoted to Mandatory `Yes`
- `D-012` Calibration rules (`HALF_UP`, customer-vs-contra sign rule, `400 idempotency_error` / `409` conflict, `30/365` simple NRI yield, fixed peg overrides)
