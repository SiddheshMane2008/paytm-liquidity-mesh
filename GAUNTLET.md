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
| `L-01` | P2 | R1 | Fake logout: DB session in `users_sessions` not revoked server-side (`auth/logout` & `admin/logout`) | `frontend/tests/p2.test.ts` (pre-logout token replay -> `401`) | OPEN |
| `L-02` | P2 | R1 | `demo/reset` missing `user.isDemo` guard (free ₹5L mint) & cancels seeded AED orders without restoring them | `frontend/tests/p2.test.ts` (non-demo reset -> `403`; demo reset restores seeded orders) | OPEN |
| `L-03` | P2 | R1 | `POST /api/v1/orders/match` stamps caller `userId` on system match journal, leaking counterparty refs/amounts in caller's `/transactions` | `frontend/tests/p2.test.ts` (unrelated caller tx list excludes counterparty refs) | OPEN |
| `L-04` | P2 | R1 | Treasury buffer decremented only in JS memory in `orders/match`, never depleted/reserved in ledger across sequential matches | `frontend/tests/p2.test.ts` (sequential match cannot exceed DB buffer) | OPEN |
| `L-05` | P2 | R1 | Auth rate limiter trusts client-spoofable `X-Forwarded-For` / `X-Real-IP` unconditionally (`rate-limit.ts`) | `frontend/tests/p2.test.ts` (rotating spoofed `X-Forwarded-For` still triggers `429`) | OPEN |
| `L-06` | P2 | R1 | Idempotency unique collision throws `500` instead of `409`, 24h stuck `in_progress` lock, `undefined` reclaim fields, missing same-key concurrency test | `frontend/tests/p2.test.ts` (parallel same-key collision -> `409` or replay, `0` x `500`) | OPEN |
| `L-07` | P2 | R1 | `wallet/convert` updates `fx-shields` to `expired` inside rolled-back `410` tx & uses `<` instead of `<=` | `frontend/tests/p2.test.ts` (expired shield persists `status: 'expired'` after `410`) | OPEN |
| `L-08` | P2 | R1 | UTF-8 mojibake (`â€”`, `â‚¹`) in `receipts/efira/route.ts:114` and `seed-service.ts:364` | `frontend/tests/p2.test.ts` (assert exact UTF-8 `—`, no `â€”`/`â‚¹`) | OPEN |
| `L-09` | P2 | R1 | Missing `zod` validation on `[ref]` path-param routes (`cancel`, `receipts/[ref]`, `shields/[ref]`), `refundMinor===0n` `500`, unrate-limited `GET /reconcile` | `frontend/tests/p2.test.ts` (invalid path refs -> `400` uniform error; zero-refund cancel safe) | OPEN |
| `L-10` | P2 | R1 | Shield quote (`convertMinor`) vs convert settle (`convertByRateScaled`) 1-minor-unit drift on large amounts | `frontend/tests/p2.test.ts` (large `AED`/`SGD`/`IDR` shield settles exact quoted `outputAmountMinor`) | OPEN |
| `L-11` | P2 | R1 | `reconcileAll` ignores non-INR `fee:mesh:<CUR>` & runs outside single snapshot; `postJournal` skips `line.userId` check for `customer` lines | `frontend/tests/p2.test.ts` (verify non-INR fees included & missing customer `userId` rejected) | OPEN |
| `L-12` | P2 | R1 | Payload `/api/[...slug]` & `/graphql` emit non-uniform `{ errors: [...] }` format instead of standard error envelope (or admin-only gate) | `frontend/tests/p2.test.ts` (verify unauthenticated user-facing routes use uniform error envelope) | OPEN |

## Round Scores & Gate Log

| Part | Round | Verify Checks | Critic Panel Scores | Verdict / Gate | Commit / Notes |
| --- | --- | --- | --- | --- | --- |
| Phase 0 | Cal 1-2 | `verify-rubric.mjs` PASS | Cal2: Wise & Stripe 4-5 | FROZEN (`PASS`) | Tag: `before-p1` |
| P1 | R1 | `verify-rubric.mjs` PASS; 0 changes under `frontend/`; 42 cited paths verified | P1-1:4, P1-2:5, P1-3:4, P1-4:4, P1-5:4, P1-6:4 | `P1: PASS` | 52 flaws (10C/14H/21M/7L); Tag: `before-p2` |
| P2 | R1 | `verify-rubric`, `typecheck`, `reconcile`, `checks/ledger`, `checks/wallet`, `test:p2` PASS | `vs-ref` (`pro`): P2-1:3, P2-2:2, P2-3:4, P2-4:4, P2-5:3, P2-6:3, P2-7:3, P2-8:4 | `P2_VS_REF: REVISE` (`BELOW_BAR`) | 12 defects logged to Ledger (`L-01`..`L-12`); returning to P2 Builder for R2 |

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
