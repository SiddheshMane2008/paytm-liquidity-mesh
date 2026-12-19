# Architectural Decision Log

> Concise record of key technical and scoping decisions for **Paytm Liquidity Mesh**.

---

### D-001 — Project Directory & Untouched Source Archives
- **Date:** `2026-12-20`
- **Decision:** Build inside `C:\Users\siddhesh\.gemini\antigravity\scratch\paytm-hackathon\`, extracted from `C:\Users\siddhesh\Downloads\code.zip`, with the pitch deck copied from `C:\Users\siddhesh\Downloads\paytm final.pptx` to `deck/paytm_final.pptx`.
- **Reasoning:** Keeps original downloads untouched as immutable reference backups while isolating all git history, docs, builds, and runtime state inside one clean workspace directory.

### D-002 — Parallel Execution Method
- **Date:** `2026-12-20`
- **Decision:** Use parallel `invoke_subagent` calls (Agent Manager parallel agents, capped at `3` concurrent) and record coordination state in `GAUNTLET.md`.
- **Reasoning:** The user did not invoke `/swarm`; parallel `invoke_subagent` is the sanctioned delegation mechanism while respecting laptop memory constraints.

### D-003 — Live FX Rate Provider
- **Date:** `2026-12-20`
- **Decision:** Fetch server-side live FX rates from `https://open.er-api.com/v6/latest/USD` with required visible attribution (`Rates By Exchange Rate API` linked to `exchangerate-api.com`).
- **Reasoning:** Verified live on `2026-12-20` — free, no API key, daily updates, and returns all required currencies (`USD, INR, AED, SGD, SAR, IDR`). Alternative `api.frankfurter.dev` lacks `AED` and `SAR`.

### D-004 — Fixed USD Currency Pegs
- **Date:** `2026-12-20`
- **Decision:** Apply official fixed USD pegs `AED = 3.6725` and `SAR = 3.75` inside the USD-bridged FX engine; use live floating rates for `INR`, `SGD`, and `IDR`.
- **Reasoning:** `AED = 3.6725` matches `deck/paytm_final.pptx` Slide 4 verbatim. `SAR = 3.75` is the verified official Saudi Central Bank (SAMA) peg since June 1986. Explicit `peg: { type: 'fixed' | 'floating', usdRate }` metadata prevents misleading UI labels.

### D-005 — Local Database, Package Manager & Windows PowerShell Compatibility
- **Date:** `2026-12-20`
- **Decision:** Replace Figma Cloud `@payloadcms/figma` (`1.0.0-beta.6`) `buildFigmaConfig` with Payload SQLite (`@payloadcms/db-sqlite@4.0.0-beta.12`), cleanly swappable to `@payloadcms/db-postgres@4.0.0-beta.12` via `DATABASE_URL` env/config toggle. Use `npm` (`v11.11.0`, avoiding global installs since `pnpm` is absent) and `cross-env` for Windows PowerShell 5.1 npm scripts.
- **Reasoning:** Eliminates Figma Cloud runtime lock-in while preserving Postgres portability with zero business-logic rewrites. Note: local runtime is Node `v25.8.1` while `frontend/package.json` specifies `engines.node = "^24.22.3 || >=26.13.1"`; runtime compatibility will be explicitly verified during P2.

### D-006 — Auth Role Mapping (`Business` → `SMB`)
- **Date:** `2026-12-20`
- **Decision:** Backend RBAC enforces roles `NRI | SMB | guest`. The UI label `'Business'` maps directly to backend role `'SMB'`.
- **Reasoning:** Preserves user-friendly UI terminology from the frontend while keeping API/audit/DB role enums strictly aligned to Paytm Liquidity Mesh domain language (`NRI` / `SMB`).

### D-007 — `₹5L` Benchmark vs Slide 9 `AED 20,000`
- **Date:** `2026-12-20`
- **Decision:** Run exact unit-economics benchmark assertions (`Mesh ₹2,000`, `SWIFT ₹21,000`, `Legacy ₹31,800`, saved `₹19,000` vs SWIFT & `₹29,800` vs Legacy) on `₹5,00,000` (`50,000,000` paise). Convert `AED 20,000` dynamically via the USD-bridged live FX rate.
- **Reasoning:** `AED 20,000` does not equal `₹5,00,000` at live FX rates; hardcoding `1 AED = 25 INR` would introduce deceptive math. Separating exact `₹5L` benchmark math from live `AED 20,000` conversion keeps both the deck and FX engine mathematically honest.

### D-008 — RAM-Safe Execution Discipline
- **Date:** `2026-12-20`
- **Decision:** Execute package installs, builds, and Playwright suites strictly one at a time inside a single browser context; favor Node's built-in test runner or lightweight `tsx` scripts over heavy watchers/daemons.
- **Reasoning:** Host machine has `7.4 GB` total RAM (`0.4 GB` free observed at startup). Serializing heavy processes prevents OOM kills and flaky test timeouts.

### D-009 — Orchestrator `GAUNTLET.md` Location
- **Date:** `2026-12-20`
- **Decision:** Maintain the live orchestration tracker at `paytm-hackathon/GAUNTLET.md` and leave `frontend/GAUNTLET.md` untouched.
- **Reasoning:** Preserves the historical Figma Make gauntlet log intact while cleanly tracking the current P1–P4 + Integration execution at the repository root.

### D-010 — Receipt / e-FIRA Export Format
- **Date:** `2026-12-20`
- **Decision:** Generate downloadable e-FIRA / receipt exports using `pdf-lib` (pure JS, zero native/Chromium runtime dependencies) and/or a clean `@media print` printable HTML view, verified in P3.
- **Reasoning:** `pdf-lib` works reliably on Windows without native binary builds or spawning headless Chromium inside API routes (critical given `D-008` RAM constraints), and `@media print` provides instant in-browser print preview.

### D-011 — Mandatory Status for `P4-7`
- **Date:** `2026-12-20`
- **Decision:** Mark rubric criterion `P4-7` (reduced motion + toggle, keyboard/focus/ARIA accessibility, zero horizontal overflow across `1366×768`, `1440×900`, `1920×1080`, `390×844`) as `Mandatory = Yes`.
- **Reasoning:** Directly required by the user prompt; ensures accessibility and multi-viewport polish cannot be skipped to clear P4.

### D-012 — Phase 0 Calibration Standards (Rounding, Contra Accounts, Idempotency, Yield, Peg Override)
- **Date:** `2026-12-20`
- **Decision:** Lock five canonical financial/API contracts across code and evaluation:
  1. **Rounding mode (`HALF_UP`):** `fee = roundHalfUp(grossMinor * bps / 10_000)` with `gross === net + fee`; cumulative partial-fill fees match whole-order fee via deterministic remainder allocation.
  2. **Ledger account sign rule:** Customer/wallet accounts must never go negative; system/clearing/pool/contra/revenue accounts may carry opposite signs so `SUM(amount_minor) === 0` holds strictly per `(journal_id, currency)`. Materialized snapshots are permitted only when strictly reconciled from the immutable ledger.
  3. **Idempotency mismatch & collision status codes:** Repo standardizes on **`400` (`idempotency_error`)** for same-key + altered-payload or cross-endpoint reuse (matching Stripe's API contract) and **`409` (`conflict`)** for concurrent in-flight collision. Rubric accepts `400`/`409`/`422` for altered payload so valid reference APIs score fairly.
  4. **NRI export-invoice yield formula:** Annualized `9–11%` yield uses simple interest `principal * rate * 30 / 365` — explicitly separated from the `1.5%` (`150 bps`) SMB origination fee.
  5. **Fixed peg override rule:** Official pegs `AED = 3.6725` and `SAR = 3.75` explicitly override upstream USD quotes (logging a drift warning if upstream diverges); cross-rates preserve `>= 6` significant digits (preventing 4-decimal collapse on `IDR`).
- **Reasoning:** Resolves Phase 0 Calibration Critic findings so mathematical invariants, Stripe/Wise comparisons, and P2/P3 implementations share one unambiguous, contradiction-free contract.
