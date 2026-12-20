import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowDownUp,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CircleHelp,
  Clock3,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Shuffle,
  TrendingDown,
  WalletCards,
  X,
  Zap,
} from 'lucide-react'
import City from './City'
import CorridorControls from './CorridorControls'
import Home from './Home'
import Login from './Login'
import Nav from './Nav'
import WalletView from './Wallet'
import Dashboard from './Dashboard'
import Business from './Business'
import Transfer from './Transfer'
import Jury from './Jury'
import Savings from './Savings'
import { FxRateStrip, JargonHint, RateHistoryChart, RateLockTimer, WhyThisPrice } from './FxWidgets'
import {
  flagClassForCorridor,
  isAbortError,
  meshApi,
  toFriendlyError,
  type AuthUser,
  type BenchmarkResponse,
  type CorridorDTO,
  type CurrencyCode,
  type FxMeta,
  type FxQuoteResponse,
  type ShieldDTO,
} from './api'
import {
  convertByRateScaledBigInt,
  formatBpsPercent,
  formatCurrencyCap,
  formatMinorNumber,
  formatMoneyExact,
  isOverCurrencyCap,
  minForeignForOnePaise,
  parseMinorBigInt,
  roundHalfUpDiv,
  RATE_SCALE,
} from './amounts'
import './mesh.css'
import './corridors.css'
import './product.css'
import './widgets.css'

type NoteKey =
  | 'Jury walkthrough'
  | 'Annual savings'
  | 'Demo profiles'
  | 'Using the wallet'
  | 'Reading the dashboard'
  | 'Choose a starting point'
  | 'Sending money home'
  | 'Funding an invoice'
  | 'How to use the simulator'
  | 'How local matching works'
  | 'Treasury buffer'
  | 'How fees are compared'

function getHelpNote(key: NoteKey, c: CorridorDTO): string {
  switch (key) {
    case 'Jury walkthrough':
      return 'Six ten-second read-only scenes backed by real FX, pool, and benchmark endpoints. Pause or replay anytime without modifying your wallet.'
    case 'Annual savings':
      return 'Enter a monthly amount and pick SWIFT or Legacy. The server computes the exact 12× annualized cost and savings in integer paise.'
    case 'Demo profiles':
      return 'Sign in with real server-backed httpOnly cookie sessions. Use the 1-click Demo NRI or Demo Business (SMB) buttons or register your own sandbox email.'
    case 'Using the wallet':
      return 'Balances derive strictly from immutable double-entry ledger rows. Top up, withdraw, convert (with optional 60s FX-shield lock), or export your UTC statement.'
    case 'Reading the dashboard':
      return 'FIFO matching clears the oldest compatible orders first across local pools. Partial fills keep their place at the head of the queue.'
    case 'Choose a starting point':
      return 'Pick Send money home, Get business funding, or launch the live corridor simulator. Everything here is simulated — no real money moves.'
    case 'Sending money home':
      return `Enter an amount in ${c.currency} to lock an indicative live rate for 60 seconds and settle into INR via simulated ${c.rail} → UPI rails.`
    case 'Funding an invoice':
      return 'Enter an Indian export invoice in INR (Business/SMB role). Net funds credit after the 1.50% origination fee alongside a downloadable simulated e-FIRA PDF.'
    case 'How to use the simulator':
      return `Keep the example amounts for ${c.name} ↔ India or type your own. Live quotes and fee bars come straight from /api/v1/fx/quote and /api/v1/benchmark.`
    case 'How local matching works':
      return `A sender in ${c.name} pays ${c.currency} through ${c.rail}. An Indian business pays INR through UPI or NEFT. Oldest compatible payments match first (FIFO) with zero SWIFT hop.`
    case 'Treasury buffer':
      return c.peg.type === 'floating'
        ? `When the two amounts differ, Paytm’s reserve covers the gap plus a simulated ${c.bufferPercent}% buffer for ${c.currency} exchange-rate volatility (not a fee).`
        : `When the two amounts differ, Paytm’s reserve covers the gap in INR. ${c.currency} is pegged to USD at ${c.peg.usdRate}.`
    case 'How fees are compared':
      return `We compare the exact INR equivalent at ${formatBpsPercent(c.feeBps)} (Mesh) vs 4.20% (SWIFT) and 6.36% (Legacy) using canonical integer HALF_UP math.`
  }
}

function readUiPref(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function writeUiPref(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value)
  } catch {
    // ignore storage quota/privacy mode errors
  }
}

export default function App({
  corridors: initialCorridors,
  initialFx,
  initialUser,
}: {
  corridors: CorridorDTO[]
  initialFx: FxMeta
  initialUser: AuthUser | null
}) {
  const [corridors, setCorridors] = useState<CorridorDTO[]>(initialCorridors)
  const [fx, setFx] = useState<FxMeta | null>(initialFx)
  const [user, setUser] = useState<AuthUser | null>(initialUser)
  const [menuOpen, setMenuOpen] = useState(false)

  // Non-authoritative UI preference only (clamped strictly to [0, corridors.length - 1], fixes F-31).
  const [index, setIndex] = useState<number>(() => {
    const saved = readUiPref('mesh:market')
    if (saved !== null && /^\d+$/.test(saved)) {
      const n = Number.parseInt(saved, 10)
      if (n >= 0 && n < initialCorridors.length) return n
    }
    if (initialUser) {
      const homeIdx = initialCorridors.findIndex((c) => c.currency === initialUser.homeCorridor)
      if (homeIdx >= 0) return homeIdx
    }
    return 0
  })

  const [reduced, setReduced] = useState<boolean>(() => {
    const saved = readUiPref('mesh:reduced')
    if (saved === 'true') return true
    if (saved === 'false') return false
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })

  const [page, setPage] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.hash : '',
  )
  const [generation, setGeneration] = useState(0)
  const [carriedDraft, setCarriedDraft] = useState<{
    kind: 'send' | 'business'
    amount: string
    corridor: string
  } | null>(null)

  // Server-backed wallet balances for authenticated users (zero sessionStorage truth!).
  const [balances, setBalances] = useState<Record<CurrencyCode, number> | null>(null)
  const [walletLoading, setWalletLoading] = useState(false)
  const [walletError, setWalletError] = useState('')

  // Simulator state (#demo).
  const safeIndex = Math.max(0, Math.min(corridors.length - 1, index))
  const corridor = corridors[safeIndex]
  const [rawAmounts, setRawAmounts] = useState<[string, string]>([corridor.exampleForeign, '5,00,000'])
  const [exampleIdx, setExampleIdx] = useState(0)
  const [stage, setStage] = useState<'Preview' | 'FX shield' | 'Matching' | 'Paying locally' | 'Complete'>('Preview')
  const [simQuote, setSimQuote] = useState<FxQuoteResponse | null>(null)
  const [simBench, setSimBench] = useState<BenchmarkResponse | null>(null)
  const [simLoading, setSimLoading] = useState(false)
  const [simError, setSimError] = useState('')
  const [simAttempt, setSimAttempt] = useState(0)
  const [corridorsError, setCorridorsError] = useState('')
  const [simShield, setSimShield] = useState<ShieldDTO | null>(null)
  const [simShieldExpired, setSimShieldExpired] = useState(false)
  const [simBusy, setSimBusy] = useState(false)
  const [simHistoryToken, setSimHistoryToken] = useState(0)
  const [simNotice, setSimNotice] = useState('')

  const [note, setNote] = useState<NoteKey>('How to use the simulator')
  const dialog = useRef<HTMLDialogElement>(null)
  const simAbortRef = useRef<AbortController | null>(null)
  const corridorsAbortRef = useRef<AbortController | null>(null)
  const corridorsSeqRef = useRef(0)

  useEffect(() => {
    const onHash = () => {
      dialog.current?.close()
      setMenuOpen(false)
      setPage(window.location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const refreshCorridors = useCallback(async () => {
    corridorsAbortRef.current?.abort()
    const controller = new AbortController()
    corridorsAbortRef.current = controller
    const seq = ++corridorsSeqRef.current
    setCorridorsError('')
    try {
      const res = await meshApi.corridors(controller.signal)
      if (seq !== corridorsSeqRef.current) return
      if (res.corridors.length > 0) {
        setCorridors(res.corridors)
        setFx({
          source: res.source,
          providerAsOf: res.providerAsOf,
          fetchedAt: res.fetchedAt,
          stale: res.stale,
          cacheTtlSeconds: res.cacheTtlSeconds,
          attributionLabel: res.attributionLabel,
          attributionUrl: res.attributionUrl,
          disclaimer: res.disclaimer,
        })
        setSimHistoryToken((n) => n + 1)
      }
    } catch (err) {
      if (isAbortError(err) || seq !== corridorsSeqRef.current) return
      setCorridorsError(toFriendlyError(err, 'Could not refresh live FX rates. Please retry.'))
    }
  }, [])

  const refreshWallet = useCallback(async () => {
    if (!user) {
      setBalances(null)
      setWalletError('')
      return
    }
    setWalletLoading(true)
    setWalletError('')
    try {
      const res = await meshApi.wallet.get()
      setBalances(res.balances)
    } catch (err) {
      setWalletError(toFriendlyError(err, 'Could not load wallet balances.'))
    } finally {
      setWalletLoading(false)
    }
  }, [user])

  useEffect(() => {
    void refreshWallet()
  }, [refreshWallet, generation])

  function selectCorridor(next: number) {
    const clamped = Math.max(0, Math.min(corridors.length - 1, next))
    writeUiPref('mesh:market', String(clamped))
    setIndex(clamped)
    setExampleIdx(0)
    setRawAmounts([corridors[clamped].exampleForeign, '5,00,000'])
    setStage('Preview')
    setSimQuote(null)
    setSimBench(null)
    setSimShield(null)
    setSimShieldExpired(false)
    setSimError('')
    setCorridorsError('')
    setSimNotice('')
    setCarriedDraft((prev) => (prev && prev.corridor === corridors[clamped].currency ? prev : null))
  }

  // Exact BigInt simulator calculation paired with live server `/api/v1/fx/quote` & `/api/v1/benchmark`.
  const foreignMinor = parseMinorBigInt(rawAmounts[0], corridor.currency)
  const invoiceMinor = parseMinorBigInt(rawAmounts[1], 'INR')
  const rateScaled = BigInt(corridor.indicativeInrRateScaled)
  const localTransferMinor =
    foreignMinor > 0n ? convertByRateScaledBigInt(foreignMinor, rateScaled) : 0n
  const transferMinor =
    simQuote && simQuote.corridor === corridor.currency && BigInt(simQuote.inputAmountMinor) === foreignMinor
      ? BigInt(simQuote.grossOutputMinor)
      : localTransferMinor
  const validSim = transferMinor > 0n && invoiceMinor > 0n
  const matchedMinor = validSim ? (transferMinor < invoiceMinor ? transferMinor : invoiceMinor) : 0n
  const diffMinor = validSim
    ? transferMinor >= invoiceMinor
      ? transferMinor - invoiceMinor
      : invoiceMinor - transferMinor
    : 0n
  const fxVolatilityBufferMinor = validSim
    ? roundHalfUpDiv(transferMinor * BigInt(corridor.bufferPercent), 100n)
    : 0n
  const gapMinor = validSim ? diffMinor + fxVolatilityBufferMinor : 0n
  const invoiceForeignEquivMinor =
    validSim && rateScaled > 0n ? roundHalfUpDiv(invoiceMinor * RATE_SCALE, rateScaled) : 0n

  // Race-safe live FX quote + benchmark fetch for `#demo` Simulator (`F-33`).
  const isDemo = page === '#demo'
  useEffect(() => {
    if (!isDemo || foreignMinor <= 0n) return
    simAbortRef.current?.abort()
    const controller = new AbortController()
    simAbortRef.current = controller
    let active = true
    setSimLoading(true)
    setSimError('')

    const timer = setTimeout(async () => {
      try {
        const q = await meshApi.fx.quote(
          { corridor: corridor.currency, direction: 'FOREIGN_TO_INR', amountMinor: foreignMinor },
          controller.signal,
        )
        if (!active) return
        setSimQuote(q)
        const b = await meshApi.benchmark(q.grossOutputMinor, controller.signal)
        if (!active) return
        setSimBench(b)
      } catch (err) {
        if (!active || isAbortError(err)) return
        setSimQuote(null)
        setSimBench(null)
        setSimError(toFriendlyError(err, 'Could not refresh live FX quote.'))
      } finally {
        if (active) setSimLoading(false)
      }
    }, 180)

    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [isDemo, corridor.currency, foreignMinor, simAttempt])

  // Visual simulation step animation (respects reduced motion).
  const running = stage === 'FX shield' || stage === 'Matching' || stage === 'Paying locally'
  const done = stage === 'Complete'
  const paying = stage === 'Paying locally' || done

  useEffect(() => {
    if (!running) return
    if (reduced) {
      setStage('Complete')
      return
    }
    const t1 =
      stage === 'FX shield' ? setTimeout(() => setStage('Matching'), 380) : undefined
    const t2 = setTimeout(() => setStage('Paying locally'), corridor.peg.type === 'floating' ? 760 : 420)
    const t3 = setTimeout(() => setStage('Complete'), corridor.peg.type === 'floating' ? 1200 : 850)
    return () => {
      if (t1) clearTimeout(t1)
      clearTimeout(t2)
      clearTimeout(t3)
    }
  }, [running, stage, reduced, corridor.peg.type])

  async function lockSimulatorShield() {
    if (!user) {
      window.location.hash = 'login'
      return
    }
    if (foreignMinor <= 0n || foreignMinor > BigInt(Number.MAX_SAFE_INTEGER)) return
    setSimBusy(true)
    setSimError('')
    setSimNotice('')
    setSimShieldExpired(false)
    try {
      const res = await meshApi.shields.create({
        corridor: corridor.currency,
        direction: 'FOREIGN_TO_INR',
        amountMinor: Number(foreignMinor),
      })
      setSimShield(res.shield)
    } catch (err) {
      setSimError(toFriendlyError(err, 'Could not create 60s FX-shield lock.'))
    } finally {
      setSimBusy(false)
    }
  }

  async function confirmSimulatorShield() {
    if (!simShield) return
    setSimBusy(true)
    setSimError('')
    try {
      const res = await meshApi.shields.confirm(simShield.quoteRef)
      setSimShield((prev) => (prev ? { ...prev, status: 'confirmed' } : null))
      setSimNotice(
        `Locked rate executed! Net ${formatMoneyExact(res.netOutputMinor, res.toCurrency)}. Receipt: ${res.receiptRef}`,
      )
      setStage('Complete')
      await refreshWallet()
    } catch (err) {
      const msg = toFriendlyError(err, 'Could not confirm locked FX quote.')
      if (msg.toLowerCase().includes('expired')) setSimShieldExpired(true)
      setSimError(msg)
    } finally {
      setSimBusy(false)
    }
  }

  async function handleLogout() {
    setMenuOpen(false)
    try {
      await meshApi.auth.logout()
    } finally {
      setUser(null)
      setBalances(null)
      setSimShield(null)
      window.location.hash = 'home'
    }
  }

  function handleEnter(profile: AuthUser | null) {
    setMenuOpen(false)
    setUser(profile)
    if (profile) {
      const homeIdx = corridors.findIndex((c) => c.currency === profile.homeCorridor)
      if (homeIdx >= 0) selectCorridor(homeIdx)
      const targetHash =
        page === '#wallet' || page === '#statement'
          ? page
          : carriedDraft?.kind === 'business' && profile.role === 'SMB'
            ? '#business'
            : profile.role === 'NRI'
              ? '#send'
              : '#business'
      window.location.hash = targetHash
    } else {
      window.location.hash = '#home'
    }
  }

  async function handleDemoReset() {
    if (!user) {
      throw new Error('Sign in as Demo NRI or Demo Business (SMB) to reset sandbox data.')
    }
    await meshApi.demoReset()
    await Promise.all([refreshCorridors(), refreshWallet()])
    setSimShield(null)
    setSimShieldExpired(false)
    setSimNotice('')
    setStage('Preview')
    setGeneration((g) => g + 1)
  }

  function showHelp(title: NoteKey) {
    setNote(title)
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal()
    }
  }

  const helpTopic: NoteKey =
    page === '#jury'
      ? 'Jury walkthrough'
      : page === '#savings'
        ? 'Annual savings'
        : page === '#wallet' || page === '#statement'
          ? 'Using the wallet'
          : page === '#dashboard'
            ? 'Reading the dashboard'
            : page === '#login'
              ? 'Demo profiles'
              : isDemo
                ? 'How to use the simulator'
                : page === '#send'
                  ? 'Sending money home'
                  : page === '#business'
                    ? 'Funding an invoice'
                    : 'Choose a starting point'

  const infoBtn = (title: NoteKey) => (
    <button type="button" className="info" aria-label={title} onClick={() => showHelp(title)}>
      <CircleHelp size={15} aria-hidden="true" />
    </button>
  )

  const sharedWalletProps = {
    markets: corridors,
    market: corridor,
    fx,
    balances,
    walletLoading,
    walletError,
    refreshWallet,
    onRefreshFx: () => void refreshCorridors(),
  }

  const minHint = minForeignForOnePaise(corridor.currency, corridor.indicativeInrRateScaled)

  return (
    <div className="mesh" data-reduced={reduced} data-market={flagClassForCorridor(corridor.currency)}>
      {/* Semantic header + logical Tab order (fixes F-26, F-27) */}
      <header className="siteHeader">
        <div className="headerBar">
          <div className="brandGroup">
            <a href="#home" className="flex items-center no-underline" aria-label="Paytm Liquidity Mesh home">
              <span className="brand">
                pay<b>tm</b>
              </span>
              <span className="product">Liquidity Mesh</span>
            </a>
          </div>

          <CorridorControls
            corridors={corridors}
            index={safeIndex}
            choose={selectCorridor}
            reduced={reduced}
            toggle={() => {
              const next = !reduced
              writeUiPref('mesh:reduced', String(next))
              setReduced(next)
            }}
            reset={handleDemoReset}
          />

          <div className="headerActions">
            <span className="simBadgePersistent" aria-label="Simulated prototype mode">
              <i aria-hidden="true" />
              Simulated
            </span>
            <button type="button" className="outlineBtn" onClick={() => showHelp(helpTopic)}>
              <CircleHelp size={16} aria-hidden="true" />
              Help
            </button>
            <div
              className="account"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setMenuOpen(false)
              }}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setMenuOpen(false)
              }}
            >
              {user ? (
                <>
                  <a href="#wallet" className="walletLink">
                    <WalletCards size={16} aria-hidden="true" />
                    {balances ? formatMoneyExact(balances[corridor.currency] ?? 0, corridor.currency) : 'Wallet'}
                  </a>
                  <button
                    type="button"
                    className="avatar"
                    aria-expanded={menuOpen}
                    aria-label="Account menu"
                    onClick={() => setMenuOpen((o) => !o)}
                  >
                    {user.displayName.slice(0, 2).toUpperCase()}
                  </button>
                  {menuOpen && (
                    <div className="dropdown">
                      <strong>{user.displayName}</strong>
                      <span className="text-xs text-slate-600">
                        {user.role === 'SMB' ? 'Business (SMB)' : 'NRI'} · {user.email}
                      </span>
                      <a href="#wallet">Wallet</a>
                      <a href="#dashboard">Dashboard</a>
                      <button type="button" onClick={() => void handleLogout()}>
                        Log out
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <a className="profileLink" href="#login">
                  Log in
                </a>
              )}
            </div>
          </div>
        </div>
        <div className="meshNavWrap">
          <Nav page={page} />
        </div>
      </header>

      {page === '#jury' ? (
        <Jury key={corridor.currency + generation} market={corridor} fx={fx} onRefreshFx={() => void refreshCorridors()} />
      ) : page === '#savings' ? (
        <Savings key={corridor.currency + generation} market={corridor} fx={fx} onRefreshFx={() => void refreshCorridors()} />
      ) : page === '#dashboard' ? (
        <Dashboard
          key={corridor.currency + generation}
          market={corridor}
          user={user}
          fx={fx}
          onRefreshFx={() => void refreshCorridors()}
          refreshWallet={refreshWallet}
        />
      ) : user && page === '#business' ? (
        <Business
          key={corridor.currency + user.id + generation}
          user={user}
          initialAmount={carriedDraft?.kind === 'business' ? carriedDraft.amount : undefined}
          {...sharedWalletProps}
        />
      ) : user && page === '#send' ? (
        <Transfer
          key={corridor.currency + user.id + generation}
          user={user}
          initialAmount={carriedDraft?.kind === 'send' ? carriedDraft.amount : undefined}
          initialCorridor={carriedDraft?.kind === 'send' ? carriedDraft.corridor : undefined}
          {...sharedWalletProps}
        />
      ) : user && (page === '#wallet' || page === '#statement') ? (
        <WalletView
          key={corridor.currency + user.id + generation}
          user={user}
          page={page}
          {...sharedWalletProps}
        />
      ) : page === '#login' || page === '#wallet' || page === '#statement' ? (
        <>
          {page !== '#login' && (
            <p className="guestRoute mt-4">Sign in or pick a Simulated Demo account to open your wallet.</p>
          )}
          <Login markets={corridors} index={safeIndex} enter={handleEnter} />
        </>
      ) : !isDemo ? (
        <Home
          key={corridor.currency + generation}
          page={page}
          corridor={corridor}
          fx={fx}
          onRefreshFx={() => void refreshCorridors()}
          onCarryAmount={(kind, amount) =>
            setCarriedDraft({ kind, amount, corridor: corridor.currency })
          }
        />
      ) : (
        <main id="main-content" tabIndex={-1} className="wrap">
          <div className="intro flex items-center justify-between">
            <div>
              <h1>Corridor simulator</h1>
              <p>
                {corridor.rail} + UPI · {corridor.phase} · {corridor.partnerLabel || 'Local partner rails'} ·{' '}
                {corridor.peg.type === 'fixed'
                  ? `Fixed USD peg ${corridor.peg.usdRate}`
                  : 'Floating live rate'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="reset"
                onClick={() => {
                  setRawAmounts([corridor.exampleForeign, '5,00,000'])
                  setExampleIdx(0)
                  setStage('Preview')
                  setSimShield(null)
                }}
              >
                <RotateCcw size={16} aria-hidden="true" />
                Reset
              </button>
              <button
                type="button"
                className="outlineBtn example"
                onClick={() => {
                  const mults = [
                    [8n, 10n],
                    [10n, 7n],
                  ] as const
                  const [m0, m1] = mults[exampleIdx % 2]
                  const base0 = parseMinorBigInt(corridor.exampleForeign, corridor.currency)
                  const base1 = 50_000_000n
                  setRawAmounts([
                    formatMinorNumber(roundHalfUpDiv(base0 * m0, 10n), corridor.currency),
                    formatMinorNumber(roundHalfUpDiv(base1 * m1, 10n), 'INR'),
                  ])
                  setExampleIdx((n) => n + 1)
                  setStage('Preview')
                  setSimShield(null)
                }}
              >
                <Shuffle size={17} aria-hidden="true" />
                Try an example
              </button>
            </div>
          </div>

          <div className="mb-4">
            <FxRateStrip
              corridor={corridor.currency}
              rate={corridor.indicativeInrRate}
              peg={corridor.peg}
              fx={fx}
              loading={simLoading}
              error={corridorsError || simError}
              onRetry={() => {
                setSimAttempt((n) => n + 1)
                void refreshCorridors()
              }}
            />
          </div>

          <div className="topGrid">
            <form
              className="card inputs"
              onSubmit={(e) => {
                e.preventDefault()
                if (validSim && !running) {
                  setStage(corridor.peg.type === 'floating' ? 'FX shield' : 'Matching')
                }
              }}
            >
              <h2>Payment amounts</h2>

              {([0, 1] as const).map((i) => {
                const isInv = i === 1
                const cur = isInv ? 'INR' : corridor.currency
                const val = rawAmounts[i]
                const parsed = isInv ? invoiceMinor : foreignMinor
                const invalid = isInv ? invoiceMinor <= 0n : transferMinor <= 0n
                const overCap = isOverCurrencyCap(val, cur)

                return (
                  <div className="field" key={cur + i}>
                    {i === 1 && (
                      <div className="rate">
                        <ArrowDownUp size={15} aria-hidden="true" />
                        1 {corridor.currency} = ₹{simQuote?.appliedRate ?? corridor.indicativeInrRate}{' '}
                        <span>· {simQuote?.disclaimer ?? 'Indicative live rate, not executable'}</span>
                      </div>
                    )}
                    <label htmlFor={'money' + i}>
                      {isInv ? 'Indian business invoice' : `Transfer from ${corridor.name}`}
                    </label>
                    <div className={'amount ' + (invalid ? 'invalid' : '')}>
                      <input
                        id={'money' + i}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        aria-invalid={invalid}
                        aria-describedby={invalid ? 'error' + i : undefined}
                        value={val}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const next: [string, string] = isInv
                            ? [rawAmounts[0], e.target.value]
                            : [e.target.value, rawAmounts[1]]
                          setRawAmounts(next)
                          setStage('Preview')
                          setSimShield(null)
                        }}
                        onBlur={() => {
                          if (parsed > 0n) {
                            const next: [string, string] = isInv
                              ? [rawAmounts[0], formatMinorNumber(parsed, cur)]
                              : [formatMinorNumber(parsed, cur), rawAmounts[1]]
                            setRawAmounts(next)
                          }
                        }}
                      />
                      <span
                        className={'flag ' + (isInv ? 'india' : flagClassForCorridor(corridor.currency))}
                        aria-hidden="true"
                      />
                      {cur}
                    </div>
                    {invalid && (
                      <small id={'error' + i} role="alert">
                        {!val.trim()
                          ? 'Enter an amount to continue.'
                          : overCap
                            ? `Try a smaller amount (up to ${formatCurrencyCap(cur)} ${cur}).`
                            : `Use a positive amount with up to two decimals (at least ${isInv ? '₹0.01' : minHint}).`}
                      </small>
                    )}
                  </div>
                )
              })}

              <button type="submit" className="run" disabled={!validSim || running}>
                <span>{running ? 'Running simulation…' : done ? 'Run again' : 'Run simulation'}</span>
                {done ? <RotateCcw size={19} aria-hidden="true" /> : <ArrowRight size={20} aria-hidden="true" />}
              </button>

              <button
                type="button"
                className="outlineBtn mt-3 w-full"
                disabled={!validSim || simBusy}
                onClick={() => void lockSimulatorShield()}
              >
                <ShieldCheck size={16} aria-hidden="true" />
                {user ? 'Lock 60s FX-shield quote' : 'Log in to lock 60s FX rate'}
              </button>

              {simShield && (
                <RateLockTimer
                  shield={simShield}
                  onConfirm={() => void confirmSimulatorShield()}
                  onRequote={() => void lockSimulatorShield()}
                  confirming={simBusy}
                  requoting={simBusy}
                  expiredOverride={simShieldExpired}
                  confirmLabel="Execute locked conversion"
                />
              )}

              {simNotice && <p className="inlineInfo" role="status">{simNotice}</p>}
              {simError && (
                <div className="inlineAlert" role="alert">
                  <span>{simError}</span>
                  <button
                    type="button"
                    className="fxRetryBtn"
                    onClick={() => {
                      setSimAttempt((n) => n + 1)
                      if (corridorsError) void refreshCorridors()
                    }}
                  >
                    <RefreshCw size={13} />
                    Retry
                  </button>
                </div>
              )}
            </form>

            <section className={'network ' + (running ? 'running' : '')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2>Local matching {infoBtn('How local matching works')}</h2>
                <span className="badge" role="status">
                  {done ? <Check size={15} aria-hidden="true" /> : <i aria-hidden="true" />}
                  {!validSim ? 'Waiting for amounts' : stage}
                </span>
              </div>
              <div className="visual">
                <City />
                <div className="hub" aria-hidden="true">
                  <ArrowLeftRight size={34} strokeWidth={2.4} />
                </div>
                {[`${corridor.name} pool`, 'India pool'].map((label, i) => (
                  <div className={'pool pool' + i} key={label}>
                    <strong>{paying ? (i ? 'Family receives' : 'Vendor receives') : label}</strong>
                    <div>
                      {!validSim
                        ? '—'
                        : i
                          ? formatMoneyExact(paying ? transferMinor : invoiceMinor, 'INR')
                          : formatMoneyExact(paying ? invoiceForeignEquivMinor : foreignMinor, corridor.currency)}
                    </div>
                  </div>
                ))}
              </div>
              <div key={stage} className="caption" aria-live="polite">
                {running ? (
                  stage === 'FX shield'
                    ? 'FX shield · Holding indicative rate window (60s)…'
                    : stage === 'Matching'
                      ? 'Matching oldest compatible payments first (FIFO)…'
                      : `Paying vendor in ${corridor.currency} and family in INR…`
                ) : done ? (
                  `Vendor paid in ${corridor.currency} · Family paid in INR · No SWIFT (simulated)`
                ) : (
                  <>
                    <Zap size={15} fill="currentColor" aria-hidden="true" />
                    {corridor.peg.type === 'floating'
                      ? `Floating ${corridor.currency} rate · ${corridor.bufferPercent}% simulated FX buffer included.`
                      : `Fixed USD peg ${corridor.peg.usdRate} · Local payouts only · No SWIFT`}
                  </>
                )}
              </div>
              <div className="stats">
                <div>
                  <span>
                    <Layers aria-hidden="true" />
                    Matched amount
                  </span>
                  <strong>{validSim ? formatMoneyExact(matchedMinor, 'INR') : '—'}</strong>
                </div>
                <div>
                  <span>
                    <ShieldCheck aria-hidden="true" />
                    Treasury buffer {infoBtn('Treasury buffer')}
                  </span>
                  <strong>{validSim ? formatMoneyExact(gapMinor, 'INR') : '—'}</strong>
                </div>
                <div>
                  <span>
                    <Clock3 aria-hidden="true" />
                    Delivery (sim target)
                  </span>
                  <strong>{validSim ? (simBench?.estimatedMeshSeconds.replace(' (simulated target)', '') ?? '1.4 secs') : '—'}</strong>
                </div>
              </div>
            </section>
          </div>

          <section className="card comparison">
            <div className="chart">
              <div className="chartHeading">
                <h2>Fee comparison {infoBtn('How fees are compared')}</h2>
                <span>
                  {validSim
                    ? `On INR equiv. ${formatMoneyExact(transferMinor, 'INR')}`
                    : 'Enter both amounts to compare'}
                </span>
              </div>
              {simBench ? (
                [
                  { name: 'Paytm Liquidity Mesh', bps: simBench.meshFeeBps, fee: simBench.meshFeeMinor, eta: '1.4 secs (sim)', cls: 'r0' },
                  { name: 'Traditional SWIFT', bps: simBench.swiftFeeBps, fee: simBench.swiftFeeMinor, eta: simBench.estimatedSwiftDays, cls: 'r1' },
                  { name: 'Legacy remit wallet', bps: simBench.legacyFeeBps, fee: simBench.legacyFeeMinor, eta: simBench.estimatedLegacyDays, cls: 'r2' },
                ].map((row) => (
                  <div key={row.name} className={`row ${row.cls}`}>
                    <div>{row.name}</div>
                    <span>{formatBpsPercent(row.bps)}</span>
                    <div className="track">
                      <div style={{ width: `${Math.min(100, (row.bps / Math.max(simBench.legacyFeeBps, 1)) * 100)}%` }} />
                    </div>
                    <b>{formatMoneyExact(row.fee, 'INR')}</b>
                    <span className="speed">{row.eta}</span>
                  </div>
                ))
              ) : (
                <div role="status" aria-busy={simLoading}>
                  <div className="skeletonLine w60" />
                  <div className="skeletonLine w40" />
                </div>
              )}
            </div>
            <aside>
              <div className="flex items-center gap-2">
                <TrendingDown size={20} aria-hidden="true" />
                You save with Paytm
              </div>
              <strong>
                {simBench ? formatMoneyExact(simBench.savedVsSwiftMinor, 'INR') : '—'}
              </strong>
              <p>
                {simBench ? formatMoneyExact(simBench.savedVsSwiftMinor, 'INR') : '—'} vs SWIFT
              </p>
              <p>
                {simBench ? formatMoneyExact(simBench.savedVsLegacyMinor, 'INR') : '—'} vs legacy wallet
              </p>
              <p className="mt-2 text-xs">
                <JargonHint
                  term="LRS"
                  hint="Liberalised Remittance Scheme — RBI outward remittance framework."
                />{' '}
                ·{' '}
                <JargonHint
                  term="PA-CB"
                  hint="Payment Aggregator – Cross Border license required from RBI."
                />
              </p>
            </aside>
          </section>

          {simQuote && (
            <WhyThisPrice
              breakdown={simQuote.whyThisPrice}
              fromCurrency={simQuote.inputCurrency}
              toCurrency={simQuote.outputCurrency}
              settlementFeeMinor={simQuote.settlementFeeMinor}
              settlementFeeCurrency={simQuote.settlementFeeCurrency}
              netOutputMinor={simQuote.netOutputMinor}
              expandedDefault={false}
            />
          )}

          <RateHistoryChart corridor={corridor.currency} refreshToken={simHistoryToken} />
        </main>
      )}

      <dialog
        ref={dialog}
        aria-labelledby="note-title"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close()
        }}
      >
        <div>
          <div className="flex items-center justify-between gap-4">
            <h2 id="note-title">{note}</h2>
            <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </div>
          <p>{getHelpNote(note, corridor)}</p>
        </div>
      </dialog>
    </div>
  )
}
