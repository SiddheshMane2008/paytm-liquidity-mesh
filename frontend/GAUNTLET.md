# Paytm Liquidity Mesh — Gauntlet Log

Approved and frozen · laptop-only. Parts A and B approved; corridor addition authorized; wait after each part. User monitors credits. Separate single-agent build, verification and critique passes; not independent.

## Frozen rubric — twelve criteria per part

Apply 1–3, the relevant row's 4–6, then 7–8 to each part. Run automated checks before reviews.

1. Exercise every control, link and input, Help and return path. Expected state changes, no dead ends or console errors.
2. Test empty, zero, negative, malformed and huge amounts where applicable, rapid clicks and back/retry. Friendly recovery; no invalid output, duplicate actions or stale results.
3. Capture 1366×768, 1440×900 and 1920×1080 screenshots. Check no horizontal overflow, clipped labels or covered controls; verify keyboard operation and visible focus.

| Part | 4 — path | 5 — calculation or state | 6 — result |
|---|---|---|---|
| A Home | All three choices visible on first screen and reach correct flows | Tour advances, skips and closes without losing context | Help opens and returns to same step throughout |
| B Simulator | AED 20,000 default, editable AED/INR, example and reset work | FIFO animation shows local payouts, no SWIFT; simulated rate disclosed; test equal and both unequal directions, matched amount = smaller INR equivalent, buffer = difference | Animated bars and amounts reconcile with benchmark below; varying inputs update savings and delivery labels |
| C NRI | Track AED entry through UPI review and confirmation | Rate, fee and family INR reconcile from quote to receipt | Toggle off bypasses credit; on opens 30-day calculator; check 9% and 11% using disclosed simulated yield basis and buyer-delay risk |
| D SMB | Add export invoice, review before confirming funding | Fee = 1.5% of invoice; net = invoice less fee; timeline agrees | One click produces simulated e-FIRA; FX shield starts at 60 seconds, expires once and updates status without blocking completion |
| E Insights | Simulated AED and INR balances update in correct units | Payday spike triggers buffer warning; recovery clears it; history reconciles with completed actions | Why Paytm matches 4.5 Cr+, 1.64 Cr and ₹8,437 Cr FY26; risks cover imbalance, licensing and buyer delay |

7. Beginner test: cold first attempt, no instructions or guided tour required, under 60 seconds. Record elapsed time and confusion. Tasks: A choose correct route; B run and identify savings; C confirm family transfer; D fund and generate certificate; E identify spike and find latest transaction.
8. Trust and polish: tester can explain result and next action in plain words. Important costs, timing, risks and Simulated labels visible where relevant. Compare hierarchy, legibility and simplicity against reference on all three widths; check deck styling and subtle motion.

### Approved amendment — refrozen before corridor implementation

Original 1–8 retained. Add these four scored checks to **every** part (including A/B regression); execute automated checks before critique:

9. Every click provides visible feedback within 100 ms. Measure input-to-feedback, not end of animation. Report coverage and worst observation.
10. Smooth motion: check frame timing, unexpected layout shifts and content jumps during use.
11. User reduced-motion toggle disables movement, preserves feedback and full functionality including keyboard paths.
12. Run simulator 20 times consecutively; compare first/last timings and verify no residual state or lag. Repeat as a shared check for each part.

Corridor addition only (2 rounds maximum), criteria 4–6:

4. Global selection on Home and simulator; examples, pools, currency, rails, estimates and Help follow selection. UAE AED Aani + UPI; Singapore SGD PayNow + Funding Societies (6–12 months); GCC & Indonesia local Soundbox and MSME credit via local telco JVs (12–24 months).
5. Non-pegged currencies add a simulated FX reserve to B's imbalance amount and show a visible FX-shield step with plain reason; avoid treating every GCC currency as floating.
6. No live-rate claim. Mark all non-UAE rates and savings Simulated, keep ₹19,000+ benchmark UAE-only. Beginner task: switch and run without instructions.

Deferred: Part E FIFO queue and order regression remain required. Final improvement phase: annual savings estimator and 60-second auto-play jury demo. Neither is authorized for this addition.

### B benchmark from supplied rates

₹5,00,000 × 0.40% = ₹2,000 (1.4 seconds); × 4.20% = ₹21,000 (3–5 days); × 6.36% = ₹31,800 (2–4 days). Exact savings ₹19,000 vs SWIFT and ₹29,800 vs legacy. Show “₹19,000+” alongside exact comparisons. No live exchange rate supplied.

## Evidence and gates

1 blocked; 2 major failure; 3 incomplete or needs help; 4 meets all checks; 5 exceeds with evidence. Unverified is not a score. Cite screen, steps and capture per criterion. Calibrate comparable reference tasks only; revise before freeze if below 4. No invented scores.

After approval, B only, then explicit OK. Verification failures return directly to builder. Non-independent reference comparison first; at 4+ review correctness, beginner experience and reproducible edge cases. Every confirmed defect adds a permanent regression check. Builder cannot alter existing checks, rubric or ledger.

Pass only at 4+ on every criterion, clean ledger and tie/win. Stop at three rounds per part, two rounds without gain, or budget gate (70%). Integration: cold seam review, all checks, two fix rounds maximum. Improvement: rank five, trial top three, rerun all checks, retain gains only. Final review includes three most frequent defects and suggested rubric changes.

## Run register

| Stage | Rounds | Scores / evidence | Credit cost |
|---|---:|---|---|
| Reference calibration | 0 | Knowledge-based Wise baseline, not a live test: send/receive quote for clarity, itemized fee for transparency, immediate recalculation for speed, comparable totals and timing for trust. | Unknown; no meter available |
| B pilot | 2/3 | Approved by user | User monitored; unknown |
| A Home | 3/3 | Approved by user | User monitored; unknown |
| C, D, E | 0 each | Not started | — |
| Integration / improvement | 0 | Not started | — |

Credit tracking delegated to user. Report after each round.

## Permanent defect ledger

| ID | Round 1 reproduction / evidence | Permanent check | R2 | Occurrences |
|---|---|---|---|---|
| B01 | pnpm build failed resolving latin.css | Production build must resolve installed font imports | Passed after switching to package index in R1, passed R2 | 1 |
| B02 | 1366×768 initial and complete: document height 794px, bottom edge below fold | Check default document height equals viewport at each size | 768, 900, 1080 respectively; passed | 1 |
| B03 | Try an example → invoice falls to ₹3,50,000 but fees stay unchanged; comparison basis only explained on demand | Show transfer basis alongside chart; assert ₹5,00,000 then ₹4,00,000 for examples | Passed | 1 |

## Part B evidence — separate, non-independent passes

Build: R1 added calculator, local pool animation and fee comparison. R2 tightened compact laptop spacing, clarified inputs, displayed the fee basis, showed destination amounts and standardized fractional money formatting. No other product part started.

Verify: `pnpm build` then `node checks/simulator.mjs` (Chromium at /usr/bin/chromium; production files served via intercepted requests, no server). R2 originals in `checks/evidence/{1366,1440,1920}-{initial,complete}.png`. All three widths tested each round. R1 verification returned defects before scoring; no retroactive scores.

Critique: knowledge-based Wise comparison, not a live review. Overall tie, 4/5: one prominent Run action and two labelled currency fields (clarity); fee, rate, time and exact savings on one screen (transparency); quotes recalculate on edit (speed); simulation and rate explicitly marked, fee basis now visible (trust). Extra matching diagram explains local payouts but makes this denser than a simple quote.

| Frozen criterion | R2 /5 | Evidence |
|---|---|---|
| 1 Controls | 4 | Clicked Help, all three info buttons, each Close, examples, Reset, Run and Run again; edited both fields. No console or page errors. |
| 2 Recovery | 4 | Each input: empty, 0, -2, abc, 99999999999999, 0.001 and 1,2 disabled Run, showed error and cleared match. Double click completed once; Reset mid-run stayed Preview after 1.5s. |
| 3 Laptop layout | 4 | Six captures, no default page overflow; Tab from Reset showed 3px outline on example; Enter selected example and Enter from amount ran it. |
| B4 Inputs | 4 | Default 20,000 and 5,00,000; Reset restored defaults; both examples and decimal edit worked. |
| B5 Matching | 4 | Default ₹5L match, zero reserve. First example ₹3.5L match / ₹1.5L gap, AED 14,000 vendor and ₹5L family. Second ₹4L / ₹1L, AED 20,000 vendor and ₹4L family. Matching → Paying locally → Complete. Single pair visualizes FIFO; no multi-order queue ordering tested. |
| B6 Fees | 4 | Benchmark above verified. AED 1,000.50 / ₹25,000: ₹12.50 gap; fees ₹100.05, ₹1,050.53, ₹1,590.80. Second example saves ₹15,200 vs SWIFT. |
| 7 Beginner proxy | 4 | Initial → Run simulation → Complete without Help; savings visible immediately. Automated click-to-observed-completion 1.865 / 1.868 / 1.879s, not human times or actual transfer speeds. No independent first-time tester. Treasury buffer may be unfamiliar; adjacent info explains the reserve. |
| 8 Trust and polish | 4 | Initial and Complete screenshots: consistent hierarchy, labelled simulated conversion, full comparison visible, local recipient amounts on completion. |

Pending user OK. Costs not visible to agent. No publishing.

## Part A — Home and Guided Start

User approved B. A only; transfer and invoice choices are interactive simulated estimates, not full C or D. No publishing. Credit counts unavailable; user monitors.

- R1: illustrated home, three paths, contextual Help, optional tour and Home links. Build passed. Home checks blocked on A01, diagnostic identified A02. B passed through new entry. No scores before fixes.
- R2: constrained decorative skyline and excluded pointer hits; tightened tour spacing. Both test suites passed. Visual review found A03 and A04; no final scores yet.
- R3: replaced heading during tour, capped choice title size, aligned skyline to edges. Final build and both suites passed. Round limit reached. No further work pending approval.

### Permanent ledger additions (one occurrence each)

| ID | Reproduction and evidence | Permanent test in checks/home.mjs | Retest |
|---|---|---|---|
| A01 | Load at 1366×768: document 778px tall | Exact Home scroll height and width | R2/R3 pass |
| A02 | Simulator → Home → Help at 1366×768: east SVG intercepted click | Help opens correct dialog after Home return | R2/R3 pass |
| A03 | 1440 tour step 1: tooltip cut across heading | Hide hero text while touring, restore after skip | R3 pass |
| A04 | 1920 Home: demo title wrapped unlike peers | All three titles occupy one line | R3 pass |

Verify with `pnpm build`, `node checks/home.mjs`, `node checks/demo-entry.mjs` (adds the entry click to the original B suite without changing its checks). Final evidence: `checks/evidence/home/{1366,1440,1920}-A-{home,tour,send,business}.png`.

### Non-independent critique — R3

Wise knowledge benchmark: tie 4/5 for the entry task. Three intent labels (clarity), rate and separate fee in estimate (transparency), no mandatory steps before simulator (speed), simulated header and no-money disclosure (trust). No external or independent test.

| Criterion | Score | Evidence |
|---|---|---|
| 1 Controls | 4 | Exercised all cards, header links, estimate fields, Done, All choices, tour controls and dialogs; both suites logged no console/page errors. |
| 2 Recovery | 4 | Double-click each estimate; empty, 0, -1, bad, 0.001, 99999999999999 and 1,2 hide result and show error. Enter 1000, open Help and go back: ₹25,000 transfer or ₹985 funding, input preserved. |
| 3 Laptop layout | 4 | 12 captures at specified resolutions. Exact viewport dimensions, single-line choice titles. Tab twice showed 3px outline on first choice; Enter opened estimate. |
| A4 Routes | 4 | Home → Send: ₹5L plus separate ₹2,000 fee; Business: ₹4,92,500 after ₹7,500 fee; Demo: B Run control and passing comparison suite. Full C/D deferred. |
| A5 Tour | 4 | Next → Help → back from step 2 → Skip; tested X, Escape, End tour, replay and Finish at step 3. |
| A6 Help | 4 | Home, tour step 2, both edited estimates, simulator input 235 and Complete all retained context after Help close. |
| 7 Beginner proxy | 4 | Cold Home → live demo, one click without tour: 135/107/125ms automated navigation in width order; not human task time. No prerequisite finance input. NRI acronym explained by family-transfer context. |
| 8 Trust and polish | 4 | Home, tour and estimate captures show aligned titles, distinct illustrated actions, fees and simulation disclosures. |

### Later requirement — Part E, not started

Show visible pending AED and INR queues and oldest-first matching. Add permanent queue-order regression with multiple orders on both sides, asserting oldest eligible heads are matched first and partially matched remainders retain priority. Do not treat B’s one-pair animation as queue evidence.

## Corridor amendment — stopped at 2/2, awaiting approval

Separate non-independent build, verification, critique. Credits user-monitored; cost unavailable. A/B prior approvals stand. No C work.

R1: added grouped selector, four currencies (Saudi Arabia as simulated GCC example), contextual estimates, local rails and simulated FX reserve, shield stage and motion switch. Existing suites passed. Test harness corrected to accept line break between rate and Simulated. Screenshot review found missing routes outside UAE. Layout observer detected shifts. No release score.

R2: narrowed Dubai skyline rule, preloaded fonts, anchored controls, clarified peg explanation. Production build and existing suites through `node checks/feedback.mjs` passed. `node checks/corridors.mjs` exercised switches and timing. Screens and instrument output: checks/evidence/corridors. Wise knowledge comparison: tie for entry clarity (header selection, marked rates and distinct savings); smoothness gate remains open.

| Criterion | Score | Evidence, all three widths |
|---|---|---|
| 1 | 4 | Home and simulator suites plus four selections, examples, resets and switches; no console errors. |
| 2 | 4 | Switching mid-run restored Preview. Original input edge cases passed. |
| 3 | 4 | 18 screenshots at requested sizes; exact heights; Home keyboard checks passed. |
| 4 | 4 | Singapore → estimate SGD → Home → demo; SGD/SAR/IDR/AED screenshots verify labels and local rails. |
| 5 | 4 | SGD/IDR show FX shield before Matching and simulated ₹3,900/₹3,000 reserves; AED/SAR zero on equal payments. Shield models rate protection, not a live FX service. |
| 6 | 4 | Simulated SGD/SAR/IDR savings ₹14,820/₹12,540/₹11,400 vs SWIFT; only UAE gets ₹19,000+. |
| 7 | 4 | Beginner proxy: select Singapore, open demo, press Run without tour; scripted route within 60s. No human study. |
| 8 | 4 | Home phase, corridor names, marked rate, FX note and savings shown in captures. |
| 9 | 4 | Double animation-frame proxy max A 80.6ms, B 59.3ms, corridor suite 67.1ms. Not direct pixel measurement. |
| 10 | 3 | No frame interval over 16.8ms in R2 running samples but layout-shift observer still reports status changes. |
| 11 | 4 | Toggle on, run SGD to Complete with zero active animations, toggle off, reset. |
| 12 | 4 | 20 consecutive SGD runs per width, first/last five means 1434/1435, 1436/1433, 1435/1435 ms. Stable savings, no running class after completion. |

Shared 9–12 apply to A and B as an integrated path; B's status shift blocks the addition. C–E must rerun shared checks. Ledger X01: non-UAE dashed paths hidden R1; `checks/corridors.mjs` verifies visible routes R2, resolved. X02: R1/2 layout shifts on repeated matching. Permanent check: inspect `shifts` from same suite, require empty at every width. Still failing; largest sampled shift 0.000341. No third round authorized.

## New Phase 1 (authorized amendment)
Two rounds maximum, one X02 pass. Retain criteria 1–12; target cumulative shifts <=0.01 per screen. Require trusted pointer and keyboard corridor transitions both ways on all four screens, interruption/repetition, real Payload persistence, FIFO with partial priority, protected workflow values, reset and error recovery. Phase 2 C/D/E gated separately, then integration, then improvements. Verify production delivery pending: static / and operational /mesh-api.

## Phase 1 — fixes and backend foundation, review gate

Round 1/2 implementation, separate verification and critique (non-independent). X02 received its one permitted pass. User monitors credits; amount unavailable. No publish. Stop before Part C.

**Build:** recovered the pre-transition UI, checks and audit log and ported them into the Next.js frontend group. Figma-managed Payload CLI verified an empty new corridor collection, created four simulated settings with no item errors, independently counted four. The existing template collections were preserved. Settings include rails, FX rates, fees, reserves and starting pool amounts. `demo-ledgers` stores immutable, browser-scoped revisions of orders, matches, balances, transactions, invoices, simulated e-FIRAs, shield timestamps and last run. Reset archives the old state by appending a clean revision after confirmation. The browser cookie identifies the anonymous demo for 30 days; clearing cookies or switching devices creates another demo. No payments, live exchange rates, app login, or user-provided secrets. Simulation saves its inputs, not a real queued order. Only C–E will introduce transactional screens. Quotes and committed calculations share `src/mesh/corridors.ts`; the server recalculates rather than trusting client fees. Order amounts are in minor units; remainders, matches, invoice amounts and fees in paise. FIFO uses immutable insertion order, including partial orders. The demo uses per-revision snapshots, not a production payment ledger.

**Verification:** `pnpm exec tsc --noEmit` and `figma make verify-deploy` passed. Production delivery verification complete for public app: `/` static shell and `/mesh-api` request-time, no-store. Visited both in preview and local production; saved IDR 63,001,234 via UI and reloaded production to see it again. New visitor saw default AED. Runtime data is read on each load, not baked into page output. No publish. Template admin and platform routes are unchanged. Screens and metrics in `checks/evidence/phase1`. Initial test adapter errors (Vite transport skipped simulator navigation; ambiguous reset button locator) corrected before reruns. Access marker shared across Next bundles via Symbol.for after initial denied read. All final runs passed.

**Reproduction:** `node checks/selector.mjs` exercises all directed transitions via trusted events. `node checks/next.mjs home simulator corridors` adapts only transport/navigation/locators for frozen suites and adds timing probes. `node checks/shift.mjs` measures standard Web Vitals windows (1 s inactivity / maximum 5 s). `node checks/persistence.mjs` uses an isolated browser, verifies repeat reads, cancel, archive, failed initial load/save and delayed response. Set MESH_URL to the running production root for production checks. `node checks/ledger.mjs` runs the domain functions in memory; no test orders injected into user data. Domain tests for invoice, receipt and shield are not full UI journeys.

**Non-independent critique:** knowledge-based Wise comparison: tie for calculator transparency; clearly labelled simulated rate, same transfer used across comparisons, separate fees, visible retry. Main remaining risk is that long raw sums are not zero even though the revised standard CLS target passes.

| Criterion | Score | Evidence |
|---|---|---|
| 1 functionality | 4 | Frozen home, tour, Help, quotes and simulator exercised in production at three sizes; no unexpected console errors. |
| 2 recovery | 4 | Empty, malformed, huge, repeated inputs in original suites; production failure injection → Retry → Complete, slow → Saving → Complete. |
| 3 laptop fit | 4 | Home, estimates, demo, menu captures at 1366×768, 1440×900, 1920×1080; keyboard navigation passed. |
| 4 selector | 4 | 12 directed pairs × 4 screens × 3 widths × 2 input modes = 288 trusted transitions. Additional mid-run rapid IDR/SAR/SGD/AED returns Preview. Screens assert relevant labels and amounts, including both pools on demo. |
| 5 backend | 4 | Real Payload save/reload and isolation + archival reset; ledger test four orders with first partial still ahead, no repeat matches, balanced pool reconciliation, invoice net, idempotent certificate and 60s expiry. |
| 6 math | 4 | ₹5L gives ₹2,000 fee and ₹19,000/₹29,800 savings in production and domain checks. SGD/SAR/IDR benchmark results and buffer checks passed. |
| 7 beginner proxy | 4 | Home → demo → Run, no tour or edits. Observed completion under 2s from Run; not a human or independent trial. |
| 8 trust | 4 | Full selectable names with rail labels, Simulated badges, separate reset confirmation, visible error recovery. |
| 9 responsiveness | 4 | Worst double-frame input proxy: Home 70.9ms, simulator 65.2ms, corridor 48.9ms. Sampled timing, not proof for every device. |
| 10 revised smoothness | 4 | X02 measurements below. Largest sampled running frame interval 16.8ms. |
| 11 reduced motion | 4 | Switch → SGD run → zero active animations → Complete; restore switch and reset. |
| 12 endurance | 4 | Production 20 consecutive runs per size. First/last 5 mean ms: 1404/1405, 1405/1405, 1404/1405. Stable savings and no leftover running class. |

**Permanent ledger**
- X03 (closed): native group caption contained “Indonesia” yet was non-selectable; original scripted selection bypassed that target. Original device click not independently reproduced. Replaced menu with one actionable row per country. `checks/selector.mjs` verifies trusted pointer and keyboard on every screen and rapid interruptions. No failed transitions.
- X02 (closed against amended CLS ≤0.01, one pass): reserved 200px for status and fixed control geometry. Max cumulative non-input shift across screen traversal 0.00346. Five-repeat simulator standard CLS by size: 0.00154, 0.00121, 0.00060. Residual text movement in Run again; raw non-windowed sum across entire 20-run suites 0.01847 / 0.01597 / 0.00970. Not a claim of zero movement. Retain both measurements.
- A01–04, B01–03 and X01: no regressions observed with the migrated suites; B01 now covered by the actual Next production build. C, D, E, integration, annual estimator and jury playback still pending.

## Continuous frontend run — approved amendment
Seven ordered groups, two rounds each maximum. Existing technical, financial, beginner, motion, CLS (≤0.01), feedback and stress checks retained. Additional gates: simulated profile onboarding and logout; per-profile five-currency wallet with integer replay, references and rapid-click safety; C/D reviewed and reconciled wallet actions in all markets; E visible partial FIFO and treasury recovery; shared navigation and session continuity; annual comparison, stoppable timed jury tour, five proposals and three measured refinements. No real authentication, funds or personal information. Non-independent build → verification → critique. Verify production delivery pending: static / plus request-time /mesh-api; no new page routes. Cost tracked by user.

### Step 1 · R1 — done
4/5 demo access, non-independent. `node checks/login.mjs` passed signup, three checks, show/hide, reset, refresh, logout, business routing and no sample password in storage. UI-only persona selection, not real security: fictional @example.com/.org/.net aliases scoped to tab; any qualifying sample password, never saved or transmitted. Balance readout depends on step 2. No confirmed functional defect.

### Step 2 · R1 — done
4/5 balance arithmetic. `node checks/wallet.mjs`: ten changes → INR 3499.10, AED 134.96, SGD 60.00; duplicate refs ignored, overdraft rejected. Typecheck clean. Account header and wallet wired; simulator optional wallet mode debits amount plus fee and credits rupees. Browser-only session adapter; not atomic with Payload across device/network failures. Integration checks pending.

### Step 3 · R1 — done
4/5 guided send. `checks/journeys.mjs` four markets: Continue → UPI → review → double-click confirm → receipt → yield → wallet activity → back, 905–936ms automated from amount to receipt. UPI is demo-only, not sent to Payload. Payload order ID is the statement reference. Queue fulfillment intentionally distinct from debit; live tracking link pending integration.

### Step 4 · R1 — done
4/5 funding. `checks/journeys.mjs` four review → fund → generate → download → wallet paths took 2.29–2.33s each without waiting on the timer. `checks/ledger.mjs` asserts ₹4,92,500 net, duplicate e-FIRA guard and 60-second expiry. Session draft restores record and absolute timer. No open functional issue observed in these paths.

### Step 5 · R1 — done
4/5 queue engine; `node checks/ledger.mjs` passed the four-order partial-priority check. Dashboard reads all four Payload services, adds orders and runs FIFO; payday pressure is a local simulated scenario, not a change to actual reserves. Visual integration test pending.

### Step 6 · build and verification R1
`checks/product.mjs` passed three sizes: profile → transfer → invoice → dashboard history/spike/match → wallet add/withdraw/convert → filtered statement and download → simulator. No captured runtime errors or excess document width. Critique: header bottom margin collapses with the main title margin, making the title too close to navigation. Reserve nav height with padding in R2. Dashboard and wallet activity can scroll vertically.

### Step 7a · build R1
Annual savings uses the simulator’s rounded monthly INR fees × 12. Switch between 4.20% and 6.36%, with rate and forecast assumptions shown. Navigation space reserved via padding. Verification pending.
### Step 7b · build R1
Timed isolated demonstration, not a live login. Five proposals: pause/replay, guest wallet explanation, reference matching, multilingual copy, printable charts. Applied first three for rehearsal, orientation and reconciliation.

### Verification pass — R1 → R2 (same agent, not independent)
- R1 production inspection: `figma make verify-deploy` succeeded. Home, profile, four journeys, product, selector, persistence, five-repeat CLS suites passed. The adapted Home Done locator needed narrowing after adding the login link; the estimator test needed to exclude Next’s route announcer. The UI FIFO test was corrected: AED 150 × 25 − ₹1,000 − ₹2,750 leaves zero, not ₹1,250. A ₹1,500 second INR order instead leaves ₹1,250. No frozen benchmark was relaxed.
- R1 simulator regression at 1440×900: measured 910px instead of 900px after reserving nav space. R2 integration narrowed medium-height simulator spacing. Guests now return to the requested wallet after demo profile choice. The NRI receipt describes submission, not unconditional fulfillment, and quotes the configured fee. Invoice preview uses the same integer basis-point calculation as the ledger. Dashboard now rejects amounts converting to zero. Jury Help explains isolated state.
- R2 build: `pnpm exec tsc --noEmit`, `node checks/wallet.mjs`, `node checks/ledger.mjs`, `figma make verify-deploy` completed before standalone checks. Production generated static `/` and `/_not-found` (expected 404); request-time `/mesh-api`; all other paths in the table were platform routes. No new page or collection. Root and API requested, not-found checked, new orders and simulated wallet actions re-read after reload. No deployment. Source audit: no raw images in Mesh; inline widths only for computed fee bars.
- Extra `checks/edges.mjs`: guest → demo → wallet → NRI; invalid, zero, negative, malformed, above-limit and insufficient amounts; ₹1L × 30/365 at 9%/11% gives ₹739.73/₹904.11; invalid UPI rejected. AED 100 converts to ₹2,490; after an AED 20,080 simulator debit and ₹5,00,000 credit, balances AED 19,820 and ₹10,02,490. Four manual FIFO orders, spike and recovery in 6.21s; one remainder ₹1,250 after reload. Reduced motion enabled. 28 pointer-to-two-animation-frame samples, max 53ms (paint opportunity proxy, not pixel verification).

### Ownership / cutover
No real accounts, credentials, payments, KYC, email or beneficiary API. Demo profile, fictional aliases, browser wallet balances and entries, drafts/receipt state, motion and selected corridor live in sessionStorage. Payment review, yield, savings, spike overlay and six jury scenes are simulations. Jury uses the demo persona and runs ledger functions in memory rather than switching the visitor’s active profile or writing six transactions. Payload `corridors` and cookie-scoped `demo-ledgers` hold configurations, simulation, orders, matches, pools, treasury, invoices, e-FIRA records, shields and operational history. Different personas in one browser share that corridor ledger, not wallet entries. Reload fetches current server state. Wallet writes are not atomic with server commits; interrupted confirmations require a history check before retry.

Later: replace persona functions with public Payload Users auth (never Admins), authenticated ownership and verification/reset flows. Replace `readWallet`/`record` with server-owned, balanced journal entries, locked balances and idempotent command IDs. Link orders, invoices, matches, receipts, shields and transaction references to authenticated owners and commit wallet and domain changes together. Reconcile uncertain responses before retry, enforce ownership and validation server-side, provide separately authorized settlement, compliance and FX sources only if approved. No live wiring in this run.

### Final critique — single-agent, not independent
R1 login and wallet; R2 C/D/E and integration including refinements, R2 presentation including contextual Help. No third feature iteration. All final standalone suites exited 0. Evidence: checks/evidence/frontend and named scripts.

|Criterion|Score / evidence|
|---|---|
|1 controls|4 sampled: product, records and login traverse primary paths, Help and Escape, filters, downloads, logout, no reported page errors. Not exhaustive permutations.|
|2 resilience|4 edges + records invalid amounts, double-click one invoice credit; persistence offline retry; ledger replay. Atomic wallet/server retry remains outside demo.|
|3 layout|4 three widths in product, Home and simulator; 1440 scroll resolved. Dashboard/history scroll intentionally. Selector keyboard and focus passed.|
|4 path|4 C/D journeys all four markets; E edges queue and ledger pool checks.|
|5 amounts/state|4 AED 20,080 debit for ₹5L, ₹4,92,500 invoice net, spike clears and history matches product test.|
|6 result|4 yield endpoints above; records measured expiry at 59,956ms after first display, expired after reload. E shows 4.5 Cr+, 1.64 Cr, ₹8,437 Cr and three risks (copy checked, not independently sourced).|
|7 clarity proxy|4 automated only: transfers 884–889ms, invoice to wallet 2259–2322ms, queue scenario 6208ms. Human confusion unmeasured.|
|8 trust|4 simulated labels, visible terms, buyer risk, isolated jury; annual SWIFT ₹2,28,000 vs legacy ₹3,57,600 on default, all markets checked. Replay reached 60,296ms including test overhead.|
|9 feedback|4 sampled edges 53ms, corridor 300 events worst 50.8ms. Not every control measured.|
|10 motion|4 max running frame 16.8ms, five-run window CLS .00476/.00374/.00183. Raw 20-run sums .02505/.02122/.01204 include small Run again changes.|
|11 reduced|4 switch with simulator zero animations, edges and keyboard jury checked.|
|12 endurance|4 shared simulator 20×3 first/last five means 1405/1405ms at each width.|

Production delivery verified, not published. Awaiting approval.
