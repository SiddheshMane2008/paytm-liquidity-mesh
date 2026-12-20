# Paytm Liquidity Mesh — Local Backend & App

Simulated cross-border liquidity netting, double-entry ledger, and NRI-backed SMB export credit prototype built with **Next.js 16 + Payload 4** (local **SQLite** by default, cleanly swappable to **Postgres**).

> All balances, corridors, receipts, e-FIRAs, and settlements are **Simulated**. Live FX quotes are fetched strictly server-side from `open.er-api.com` (`Rates By Exchange Rate API`) with official fixed USD pegs (`AED = 3.6725`, `SAR = 3.75`).

## Quick Start (Windows PowerShell 5.1)

Requires **Node.js `>= 22`** and **npm** (tested on Node `v25.8.1`, npm `11.11.0`; `pnpm` is not required).

```powershell
# From paytm-hackathon\frontend
npm install --no-audit --no-fund
npm run seed          # Idempotent; safe to run multiple times
npm run build
npm start             # Serves http://127.0.0.1:3000
```

Or from the repo root (`paytm-hackathon\`):

```powershell
npm run install:all
npm run seed
npm run dev
```

On first API boot, `ensureSeeded()` also seeds idempotently if the DB is empty.

## Demo Accounts (Simulated)

| Role | Email | Password | Opening Simulated Balance |
| --- | --- | --- | --- |
| `NRI` | `nri.demo@example.com` | `DemoPass!2026` | `₹5,00,000`, `AED 25,000`, `SGD 2,000`, `SAR 5,000`, `IDR 20,000,000` |
| `SMB` | `smb.demo@example.com` | `DemoPass!2026` | `₹5,00,000`, `AED 10,000` |

## Postgres Swap (`D-005`)

1. Copy `.env.example` to `.env.local`.
2. Set:
   ```dotenv
   DATABASE_ADAPTER=postgres
   DATABASE_URL=postgres://user:password@localhost:5432/paytm_mesh
   PAYLOAD_SECRET=<at-least-32-random-chars>
   COOKIE_SECURE=true
   REQUIRE_EXPLICIT_SECRET=true
   ```
3. Restart the app — `src/lib/db-adapter.ts` switches automatically to `@payloadcms/db-postgres` with zero business-logic changes (zero SQLite-specific raw SQL exists outside the adapter).
4. **Production migration note:** `@payloadcms/db-sqlite` and `@payloadcms/db-postgres` disable auto-schema-push when `NODE_ENV=production`. Run `npm run seed` (with `NODE_ENV` unset/development) or run Payload Drizzle migrations (`payload migrate`) before starting `next start` against a brand-new database.

## Verification Commands

```powershell
npm run typecheck     # tsc --noEmit (strict, zero suppressions)
npm run seed          # Run twice to confirm idempotency
npm run reconcile     # Verify SUM(amountMinor) === 0 per (journalId, currency) & non-negative wallets
npm run build         # Production Next.js build (capped memory for 7.4 GB hosts)
npm run test:p2       # Full math + Postgres-swap + live HTTP integration test suite
npm run test:p3       # Live FX, pegs, cache/outage, 60s lock, history, PDF/print & breakdown tests
```

## Notes for Production Deployments

- **Rate limiting:** `src/lib/rate-limit.ts` uses an in-memory sliding window (`RATE_LIMIT_AUTH_MAX=20/min`, `RATE_LIMIT_MONEY_MAX=60/min`). Replace the store with Redis for multi-instance deployments.
- **Cookies:** Set `COOKIE_SECURE=true` behind HTTPS (auto-enabled on `https://` / `x-forwarded-proto: https` requests; defaults `false` on local `http://127.0.0.1`).
- **Rounding (`D-012`):** All fee, yield, partial-fill, and conversion math uses `BigInt` integer minor units with `HALF_UP` rounding (`src/lib/money.ts`, `src/lib/fees.ts`).
- **Idempotency (`D-012`):** Send `Idempotency-Key` on money-moving `POST` routes. Replays return identical status/body (`X-Idempotent-Replayed: true`); altered payloads or cross-endpoint reuse return `400 idempotency_error`; concurrent in-flight collisions return `409 idempotency_conflict`.
- **Live FX Engine (`D-003`, `D-004`):** `src/lib/fx-service.ts` fetches server-only from `FX_API_URL` (default `https://open.er-api.com/v6/latest/USD`), applies official fixed USD pegs (`AED = 3.6725`, `SAR = 3.75`), caches snapshots in SQLite (`fx-snapshots`) for `FX_CACHE_TTL_MS` (default 1 hour) with single-flight dedupe, serves the last persisted snapshot marked `stale: true` on warm outages, and fails closed with `503 fx_unavailable` on cold-start outage.
- **P3 Endpoints:** `GET /api/v1/fx/rates`, `GET /api/v1/fx/quote`, `GET /api/v1/fx/history`, `POST /api/v1/shields`, `POST /api/v1/shields/[ref]/confirm`, `GET /api/v1/receipts/[ref]/pdf`, `GET /api/v1/receipts/[ref]/print`, and printable page `/receipt/[ref]`.
