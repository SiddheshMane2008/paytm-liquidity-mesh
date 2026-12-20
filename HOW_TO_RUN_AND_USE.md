# Paytm Liquidity Mesh — How to Run, Use & Live FX Guide

> **Notice:** This is a **hackathon simulation**. No real money moves, no real bank/UPI/SWIFT/Aani/PayNow payment APIs are called, and no real personal data is stored. Live exchange rates are fetched server-side for **indicative** pricing only (`"Indicative live rate, not executable"`).

---

## 1. Prerequisites
- **Node.js** `>= 22` (tested on `v25.8.1`, `npm 11.11.0`)
- **Windows PowerShell 5.1** (also works on macOS/Linux)
- **Internet access** on first run (to fetch live FX rates from `open.er-api.com` — no API key needed). If the provider is temporarily unreachable after the first fetch, the app serves the last cached rate from SQLite with a visible **`Stale snapshot`** badge.

No Docker, no PostgreSQL server, no paid services, and no `.env` file are required to run locally — SQLite (`frontend/data/mesh.db`) and a local dev secret (`frontend/data/.dev-secret`) are created automatically.

---

## 2. Quick Start — Run Locally (Exact Commands)

Open PowerShell inside this `paytm-hackathon` folder and run:

```powershell
# 1. Install dependencies (one-time)
npm --prefix frontend install --no-audit --no-fund

# 2. Build the production bundle (one-time, or after code changes)
npm run build

# 3. Start the app (auto-seeds SQLite idempotently, serves http://127.0.0.1:3000)
npm start
```

Then open **http://127.0.0.1:3000** in your browser.

*(Optional development mode with hot reload: `npm run dev`.)*
*(To stop the server: press `Ctrl+C` in the PowerShell window.)*

---

## 3. Demo Accounts (Simulated)

You can use the **1-click demo buttons** on the `#login` screen, or enter these credentials directly:

| Role | Email | Password | What It Can Do |
| --- | --- | --- | --- |
| **NRI** | `nri.demo@example.com` | `DemoPass!2026` | Send remittances, lock 60s FX quotes, wallet top-up/withdraw/convert, queue & match orders, download receipts, reset demo data |
| **SMB (Business)** | `smb.demo@example.com` | `DemoPass!2026` | Originate 30-day export invoices (`1.50%` fee, net credited to wallet), generate **one-click simulated e-FIRA** (PDF & printable), plus all wallet/order/corridor features |

You can also register a brand-new fictional account (password is hashed with salted PBKDF2-SHA256 via Payload Auth and stored in SQLite; sessions use `HttpOnly` `SameSite=Lax` cookies revoked server-side on logout).

---

## 4. How to Use Every Screen

1. **Corridor Selector (top bar, available on every screen):**
   Switch between all 4 corridors with mouse **or** keyboard (`ArrowDown`/`ArrowUp`/`Home`/`End`/`Enter`):
   - **India ↔ UAE (`AED`)** — Fixed USD peg **`3.6725`**, Aani + UPI (`0–6 mo` wedge)
   - **India ↔ Singapore (`SGD`)** — Live floating rate, PayNow (`6–12 mo`, Funding Societies partner note)
   - **India ↔ Saudi Arabia (`SAR`)** — Fixed USD peg **`3.75`** (SAMA official peg since June 1986), GCC (`12–24 mo`)
   - **India ↔ Indonesia (`IDR`)** — Live floating rate, localized Soundbox + MSME credit via local telco JVs (`12–24 mo`)
   Also includes the **Reduce motion** switch and **Reset demo data** button (restores baseline balances & open sample orders via immutable compensating ledger journals).

2. **Home (`#home`) & Guest Estimators (`#send` / `#business`):**
   - 3 clear starting choices + 3-step quick tour.
   - Live FX strip, `Why this price` breakdown, and instant cost comparisons with zero sign-in required.

3. **Live Simulator (`#demo`):**
   - Enter any transfer amount and export invoice amount.
   - Shows live USD-bridged FX rate, `Stale snapshot` badge if offline/cached, snapshot-only rate history mini chart, and the **₹5,00,000 benchmark** (`Legacy 6.36% = ₹31,800`, `SWIFT 4.20% = ₹21,000`, `Mesh 0.40% = ₹2,000` → **`₹19,000` saved vs SWIFT**, **`₹29,800` saved vs Legacy**).

4. **Send Money — NRI Flow (`#send`):**
   - Enter amount → view itemized **`Why this price`** breakdown (`0.00%` hidden FX markup, `0.40%` netting spread) → click **Lock 60s rate** → live server-synced countdown timer → **Confirm at locked rate** (executes at the locked rate even if the live market rate moves; expired quotes require a one-click **Re-quote**) → open **Receipt** (`/receipt/[ref]`), **Download PDF**, or **Print view**.

5. **Fund Export Invoice — SMB / Business Flow (`#business`):**
   - Sign in as **Demo Business (SMB)** (`smb.demo@example.com`).
   - Originate a 30-day export invoice → exact **`1.50%` origination fee** deducted, net credited to your INR wallet in one atomic DB transaction, alongside separate **`9–11%` annualized 30-day NRI yield** projection (`30/365` simple interest).
   - Click **Generate simulated e-FIRA** (duplicate-proof per invoice) → download valid **PDF** (`/api/v1/receipts/[ref]/pdf`) or open **Printable e-FIRA** (`/api/v1/receipts/[ref]/print` or `/receipt/[ref]`).

6. **Wallet & Statement (`#wallet` / `#statement`):**
   - Server-derived balances across `INR`, `AED`, `SGD`, `SAR`, and `IDR` (strictly summed from immutable double-entry `ledger_entries` in integer minor units — zero floats, no negative customer balances).
   - **Add money**, **Withdraw**, **Convert** (with inline `Why this price`, 60s lock, and Retry error recovery).
   - Filterable activity statement with short ref IDs and links to PDF/printable receipts.

7. **Mesh Queue Dashboard (`#dashboard`):**
   - Local pool balances, treasury buffer progress bar, and **Simulate payday spike (3×)** server preview.
   - Create orders, run **FIFO match** (oldest first; partial matches retain head priority; DB treasury buffer depletes across sequential matches; counterparty refs redacted for non-owners).
   - Full **Paytm FY26–FY27 moat** stats (`4.5 Cr+` MSME merchants, `1.64 Cr` Soundbox devices, `₹8,437 Cr` revenue, `₹552 Cr` PAT, `₹7.1L Cr` Qtr GMV) and **Slide 10 risks** (Corridor imbalance, Regulatory hurdles / RBI PA-CB, Credit default risk).

8. **Annual Savings (`#savings`) & 60-Second Jury Demo (`#jury`):**
   - Annualized savings estimator (`12×` monthly fee diff vs SWIFT or Legacy across all 4 corridors).
   - Auto-playing 6-scene presentation mode (`Pause` / `Resume` / `Restart` / `Replay`) using live corridor & FX APIs without mutating your wallet.

---

## 5. Accurate Currency Exchange Architecture (Already Built In)

The backend FX engine lives in `frontend/src/lib/fx-service.ts` (strictly **server-side only** — zero browser calls and zero `open.er-api.com` occurrences in client bundles):

- **Provider:** [`open.er-api.com/v6/latest/USD`](https://open.er-api.com/v6/latest/USD) — verified free, keyless, covers `USD`, `INR`, `AED`, `SGD`, `SAR`, and `IDR` with required attribution link **`Rates By Exchange Rate API`** (`https://www.exchangerate-api.com`).
- **USD Bridge & Official Fixed Pegs:**
  - `AED = 3.6725` per USD (fixed peg from deck Slide 4; overrides upstream drift and logs a warning if upstream diverges by `> 0.01`)
  - `SAR = 3.75` per USD (official SAMA peg since June 1986; overrides upstream drift)
  - `INR`, `SGD`, and `IDR` use live USD quotes from the provider
  - Cross-rates use pure **`BigInt` fixed-point math (`10^12` scale)** preserving `>= 6–8` significant digits (no `IDR` 3-decimal truncation bug!).
- **Caching & Outage Resilience:**
  - Cached ~**1 hour** (`FX_CACHE_TTL_MS=3600000`), persisted in SQLite `fx_snapshots`, with **single-flight deduplication** (concurrent misses trigger 1 upstream request).
  - If the upstream feed fails after a snapshot exists, the last valid persisted snapshot is returned with **`stale: true`**, distinct **`Provider as of`** vs **`Fetched`** UTC timestamps, and a visible amber **`Stale snapshot`** badge (corrupt rows are skipped safely).
  - On cold start with zero snapshots and a failed upstream call, returns **`503 fx_unavailable`** (never invents fake rates).
- **60-Second FX-Shield Rate Lock:** `POST /api/v1/shields` persists the locked mid-market rate, fee, and UTC `expiresAt = createdAt + 60s`. Confirming via `POST /api/v1/shields/[ref]/confirm` or `POST /api/v1/wallet/convert` executes at the **locked** rate even if live rates move; expired quotes return `410 quote_expired` and force re-quote.
- **Honest Rate-History Chart:** `GET /api/v1/fx/history` reads strictly persisted SQLite snapshots — zero fabricated trend lines. Displays `"Accumulating live snapshots..."` when `< 2` snapshots exist.
- **FX API Endpoints:**
  - `GET /api/v1/fx/rates`
  - `GET /api/v1/fx/quote?corridor=AED&direction=FOREIGN_TO_INR&amountMinor=2000000`
  - `GET /api/v1/fx/history?corridor=AED&limit=30`
  - `GET /api/v1/benchmark?amountMinor=50000000`
  - `GET /api/v1/health` (`fxMode: "live_open_er_api_cached"`)

---

## 6. Running Tests & Checks

From `paytm-hackathon/`:
```powershell
node scripts/verify-rubric.mjs            # Frozen rubric SHA-256 check
npm run typecheck                         # Strict TypeScript check
npm run reconcile                         # Double-entry zero-sum & non-negative balance check
npm --prefix frontend run test:p2         # Ledger, auth, idempotency, races, audit, rate limits
npm --prefix frontend run test:p3         # Live FX, pegs, stale cache, 60s lock, PDF/print, leak scan
npm --prefix frontend run test:p4         # Single-browser Playwright E2E + responsive + contrast
```

From `paytm-hackathon/frontend/`:
```powershell
npx cross-env NODE_OPTIONS=--no-deprecation tsx tests/d2-invariants.test.ts   # Zero-sum, ₹5L, 0.40%/1.50%, FIFO
npx cross-env NODE_OPTIONS=--no-deprecation node tests/d5-corridors.mjs       # 4 corridors × pointer+keyboard × 8 screens
```

*(Optional PostgreSQL swap: copy `frontend/.env.example` to `frontend/.env`, set `DATABASE_ADAPTER=postgres`, `DATABASE_URL=postgres://...`, and a strong `PAYLOAD_SECRET`. Local dev defaults cleanly to SQLite.)*
