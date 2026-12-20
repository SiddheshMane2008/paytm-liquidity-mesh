import { useEffect, useState } from 'react'
import { Pause, Play, RefreshCw, RotateCcw } from 'lucide-react'
import City from './City'
import {
  isAbortError,
  meshApi,
  toFriendlyError,
  type BenchmarkResponse,
  type CorridorDTO,
  type FxMeta,
  type FxQuoteResponse,
  type PoolDTO,
} from './api'
import {
  computeFeeBigInt,
  formatBpsPercent,
  formatMoneyExact,
  parseMinorBigInt,
} from './amounts'
import { FxRateStrip } from './FxWidgets'

export default function Jury({
  market: c,
  fx,
  onRefreshFx,
}: {
  market: CorridorDTO
  fx: FxMeta | null
  onRefreshFx: () => void
}) {
  const [seconds, setSeconds] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [bench, setBench] = useState<BenchmarkResponse | null>(null)
  const [quote, setQuote] = useState<FxQuoteResponse | null>(null)
  const [pool, setPool] = useState<PoolDTO | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  // Read-only live API story fetch (NEVER mutates user wallet or ledger!).
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setError('')
    const sampleMinor = parseMinorBigInt(c.exampleForeign, c.currency)

    Promise.all([
      meshApi.benchmark(50_000_000n, controller.signal), // ₹5,00,000 benchmark
      meshApi.fx.quote(
        {
          corridor: c.currency,
          direction: 'FOREIGN_TO_INR',
          amountMinor: sampleMinor > 0n ? sampleMinor : 2_000_000n,
        },
        controller.signal,
      ),
      meshApi.pools({ corridor: c.currency, spikeMultiplier: 2 }, controller.signal),
    ])
      .then(([b, q, p]) => {
        if (!active) return
        setBench(b)
        setQuote(q)
        setPool(p.pools[0] ?? null)
      })
      .catch((err) => {
        if (!active || isAbortError(err)) return
        setError(toFriendlyError(err, 'Could not load live data for the Jury Demo.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [c.currency, c.exampleForeign, attempt])

  useEffect(() => {
    if (!playing || loading || error) return
    const startedAt = performance.now() - seconds * 1000
    const timer = setInterval(() => {
      const next = Math.min(60, Math.floor((performance.now() - startedAt) / 1000))
      setSeconds(next)
      if (next === 60) setPlaying(false)
    }, 200)
    return () => clearInterval(timer)
  }, [playing, loading, error])

  const invoiceSample = computeFeeBigInt(50_000_000n, 150n)
  const scenes = [
    {
      title: 'Live FX corridor',
      value: quote ? `1 ${c.currency} = ₹${quote.appliedRate}` : `1 ${c.currency} = ₹${c.indicativeInrRate}`,
      detail: `${c.name} ↔ India via ${c.rail} + UPI (${c.phase}). ${c.peg.type === 'fixed' ? `Fixed USD peg ${c.peg.usdRate}.` : 'Floating rate bridged live via USD.'} Read-only preview — your wallet is untouched.`,
    },
    {
      title: 'Zero-SWIFT send quote',
      value: quote ? formatMoneyExact(quote.netOutputMinor, 'INR') : '—',
      detail: quote
        ? `Sending ${formatMoneyExact(quote.inputAmountMinor, c.currency)} at ${formatBpsPercent(quote.nettingFeeBps)} netting fee (${formatMoneyExact(quote.settlementFeeMinor, 'INR')}) with 0.0% hidden FX markup.`
        : 'Calculating live indicative quote…',
    },
    {
      title: 'Local FIFO netting',
      value: pool ? formatMoneyExact(pool.indiaPoolMinor, 'INR') : '—',
      detail: `Oldest compatible orders match first across local pools (${c.rail} + UPI). Partial fills retain FIFO priority.`,
    },
    {
      title: 'Export invoice credit',
      value: formatMoneyExact(invoiceSample.netMinor, 'INR'),
      detail: `On a ₹5,00,000 invoice, the SMB receives net funds after a ${formatMoneyExact(invoiceSample.feeMinor, 'INR')} (1.50%) fee + simulated e-FIRA PDF.`,
    },
    {
      title: 'Treasury buffer protection',
      value: pool ? formatMoneyExact(pool.treasuryBufferMinor, 'INR') : '—',
      detail: `Covers directional payday gaps. Server stress preview (2×): ${pool?.paydaySpikePreview.coveragePercent ?? 100}% covered.`,
    },
    {
      title: 'Exact ₹5L benchmark savings',
      value: bench ? formatMoneyExact(bench.savedVsSwiftMinor, 'INR') : '—',
      detail: bench
        ? `On ₹5,00,000: Mesh ${formatMoneyExact(bench.meshFeeMinor, 'INR')} vs SWIFT ${formatMoneyExact(bench.swiftFeeMinor, 'INR')} (save ${formatMoneyExact(bench.savedVsSwiftMinor, 'INR')}) and Legacy ${formatMoneyExact(bench.legacyFeeMinor, 'INR')} (save ${formatMoneyExact(bench.savedVsLegacyMinor, 'INR')}).`
        : 'Fetching canonical benchmark…',
    },
  ]

  const sceneIdx = Math.min(5, Math.floor(seconds / 10))
  const current = scenes[sceneIdx]

  return (
    <main id="main-content" tabIndex={-1} className="desk">
      <div className="titleRow">
        <div>
          <h1>60-second jury demo</h1>
          <p className="muted">
            Read-only live narrative · Powered by real server FX, pool &amp; benchmark APIs · Simulated
          </p>
        </div>
        <span className="eyebrow" role="timer">
          Simulated · {seconds} / 60 seconds
        </span>
      </div>

      <div className="mb-4">
        <FxRateStrip
          corridor={c.currency}
          rate={c.indicativeInrRate}
          peg={c.peg}
          fx={fx}
          onRetry={onRefreshFx}
          compact
        />
      </div>

      {error ? (
        <section className="card" role="alert">
          <p>{error}</p>
          <button type="button" className="cta mt-3" onClick={() => setAttempt((n) => n + 1)}>
            <RefreshCw size={15} aria-hidden="true" />
            Retry
          </button>
        </section>
      ) : (
        <section className="card midnight receipt text-center">
          <span className="sr-only" aria-live="polite" aria-atomic="true">
            Scene {sceneIdx + 1} of 6: {current.title}. {current.value}
          </span>
          <span className="eyebrow justify-center">
            {sceneIdx + 1} / 6 · {current.title}
          </span>
          <h1>{loading ? 'Loading live data…' : current.value}</h1>
          <p className="mx-auto min-h-14 max-w-2xl text-sky-100">{current.detail}</p>
          <div className="relative h-36">
            <City />
          </div>
          <progress
            className="w-full accent-cyan-400"
            value={seconds}
            max={60}
            aria-label="Jury demo playback progress"
          />
          <p className="mt-4 text-sm italic text-cyan-200">
            “Don’t just move money across borders — net the corridor.”
          </p>
        </section>
      )}

      <div className="mt-5 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          className="cta"
          disabled={loading || Boolean(error)}
          onClick={() => {
            if (seconds === 60) {
              setSeconds(0)
              setPlaying(true)
            } else {
              setPlaying((p) => !p)
            }
          }}
        >
          {seconds === 60 ? (
            <>
              <RotateCcw size={16} aria-hidden="true" /> Replay
            </>
          ) : playing ? (
            <>
              <Pause size={16} aria-hidden="true" /> Pause
            </>
          ) : (
            <>
              <Play size={16} aria-hidden="true" /> Resume
            </>
          )}
        </button>
        <button
          type="button"
          className="outlineBtn"
          onClick={() => {
            setSeconds(0)
            setPlaying(true)
          }}
        >
          <RotateCcw size={16} aria-hidden="true" />
          Restart 0s
        </button>
        <a className="outlineBtn" href="#home">
          Stop &amp; return home
        </a>
      </div>

      <div className="columns mt-6">
        <section className="card">
          <h2>Paytm FY26 Moat</h2>
          <p className="muted">Source: Paytm FY26 Annual Report &amp; Q2 FY27 Earnings Release</p>
          <div className="moatGrid">
            <div className="moatStat"><strong>4.5 Cr+</strong><span>MSME merchants</span></div>
            <div className="moatStat"><strong>1.64 Cr</strong><span>Soundbox devices</span></div>
            <div className="moatStat"><strong>₹8,437 Cr</strong><span>FY26 revenue</span></div>
            <div className="moatStat"><strong>₹552 Cr</strong><span>PAT</span></div>
            <div className="moatStat"><strong>₹7.1L Cr</strong><span>Qtr GMV</span></div>
          </div>
        </section>
        <section className="card">
          <h2>Slide 10 — Risks we manage</h2>
          <div className="riskList">
            <div className="riskItem">
              <strong>Corridor imbalance:</strong> Payday spikes handled by treasury buffer reserves.
            </div>
            <div className="riskItem">
              <strong>Regulatory hurdles:</strong> RBI PA-CB authorization and UAE licenses.
            </div>
            <div className="riskItem">
              <strong>Credit default risk:</strong> Export buyer delays impact NRI invoice yield.
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}
