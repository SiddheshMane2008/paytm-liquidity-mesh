import { useEffect, useState } from 'react'
import { ArrowRight, RefreshCw, TrendingUp } from 'lucide-react'
import {
  isAbortError,
  meshApi,
  toFriendlyError,
  type BenchmarkResponse,
  type CorridorDTO,
  type FxMeta,
  type FxQuoteResponse,
} from './api'
import {
  formatBpsPercent,
  formatMinorNumber,
  formatMoneyExact,
  parseMinorBigInt,
} from './amounts'
import { FxRateStrip, WhyThisPrice } from './FxWidgets'
import { Line } from './Transfer'

export default function Savings({
  market: c,
  fx,
  onRefreshFx,
}: {
  market: CorridorDTO
  fx: FxMeta | null
  onRefreshFx: () => void
}) {
  const [rawAmount, setRawAmount] = useState(c.exampleForeign)
  const [comparison, setComparison] = useState<'swift' | 'legacy'>('swift')
  const [quote, setQuote] = useState<FxQuoteResponse | null>(null)
  const [annualBench, setAnnualBench] = useState<BenchmarkResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  const amountMinor = parseMinorBigInt(rawAmount, c.currency)

  useEffect(() => {
    setRawAmount(c.exampleForeign)
    setQuote(null)
    setAnnualBench(null)
    setError('')
  }, [c.currency, c.exampleForeign])

  // Fetch monthly quote + exact annualized benchmark (12 * gross) directly from server to eliminate rounding drift (F-34).
  useEffect(() => {
    if (amountMinor <= 0n) {
      setQuote(null)
      setAnnualBench(null)
      setError('')
      return
    }
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setError('')

    const timer = setTimeout(async () => {
      try {
        const q = await meshApi.fx.quote(
          { corridor: c.currency, direction: 'FOREIGN_TO_INR', amountMinor },
          controller.signal,
        )
        if (!active) return
        setQuote(q)
        const annualGrossPaise = BigInt(q.grossOutputMinor) * 12n
        const bench = await meshApi.benchmark(annualGrossPaise, controller.signal)
        if (!active) return
        setAnnualBench(bench)
      } catch (err) {
        if (!active || isAbortError(err)) return
        setQuote(null)
        setAnnualBench(null)
        setError(toFriendlyError(err, 'Could not calculate annual savings.'))
      } finally {
        if (active) setLoading(false)
      }
    }, 180)

    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [c.currency, amountMinor, attempt])

  const annualSavedMinor =
    annualBench === null
      ? 0
      : comparison === 'swift'
        ? annualBench.savedVsSwiftMinor
        : annualBench.savedVsLegacyMinor
  const monthlySavedMinor =
    quote === null
      ? 0
      : comparison === 'swift'
        ? quote.whyThisPrice.savingsVsSwiftMinor
        : quote.whyThisPrice.savingsVsLegacyMinor
  const altAnnualFeeMinor =
    annualBench === null
      ? 0
      : comparison === 'swift'
        ? annualBench.swiftFeeMinor
        : annualBench.legacyFeeMinor
  const altLabel =
    comparison === 'swift' ? 'Traditional SWIFT · 4.20%' : 'Legacy remit wallet · 6.36%'

  return (
    <main id="main-content" tabIndex={-1} className="desk">
      <div className="titleRow">
        <div>
          <h1>Annual savings estimator</h1>
          <p className="muted">
            {c.name} → India · {c.rail} + UPI · {c.phase} · Simulated
          </p>
        </div>
        <span className="eyebrow">Exact HALF_UP annualized math</span>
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

      <div className="columns">
        <section className="card formBox">
          <h2>How much do you send each month?</h2>
          <label htmlFor="sav-amount">
            Monthly transfer ({c.currency})
            <input
              id="sav-amount"
              inputMode="decimal"
              value={rawAmount}
              onChange={(e) => setRawAmount(e.target.value)}
              onBlur={() => {
                if (amountMinor > 0n) setRawAmount(formatMinorNumber(amountMinor, c.currency))
              }}
            />
          </label>
          {amountMinor <= 0n && (
            <p role="alert">Enter a positive amount with up to two decimals.</p>
          )}

          <label htmlFor="sav-compare">
            Compare with
            <select
              id="sav-compare"
              value={comparison}
              onChange={(e) =>
                setComparison(e.target.value === 'legacy' ? 'legacy' : 'swift')
              }
            >
              <option value="swift">Traditional SWIFT · 4.20%</option>
              <option value="legacy">Legacy remit wallet · 6.36%</option>
            </select>
          </label>

          {error && (
            <div className="inlineAlert" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="fxRetryBtn"
                onClick={() => setAttempt((n) => n + 1)}
              >
                <RefreshCw size={13} />
                Retry
              </button>
            </div>
          )}

          <Line
            name="Indicative rate"
            value={quote ? `1 ${c.currency} = ₹${quote.appliedRate}` : `1 ${c.currency} = ₹${c.indicativeInrRate}`}
          />
          <Line
            name="Monthly INR equivalent"
            value={quote ? formatMoneyExact(quote.grossOutputMinor, 'INR') : loading ? 'Calculating…' : '—'}
          />
          <p className="summary">
            Computed directly on 12× monthly INR volume on the server (<code>HALF_UP</code> integer
            paise) so annual fees show zero rounding drift.
          </p>
        </section>

        <div>
          <section className="card midnight receipt" aria-live="polite">
            <span className="eyebrow">
              <TrendingUp size={18} aria-hidden="true" />
              Estimated yearly savings
            </span>
            <h1>
              {annualBench ? formatMoneyExact(annualSavedMinor, 'INR') : loading ? 'Calculating…' : '—'}
            </h1>
            <Line
              name="Monthly savings"
              value={quote ? formatMoneyExact(monthlySavedMinor, 'INR') : '—'}
            />
          </section>

          <section className="card mt-4">
            <h2>Fees over 12 months</h2>
            <Line
              name={altLabel}
              value={annualBench ? formatMoneyExact(altAnnualFeeMinor, 'INR') : '—'}
            />
            <div className="h-2 rounded-full bg-sky-50">
              <div className="h-full rounded-full bg-slate-500" style={{ width: annualBench ? '100%' : '0%' }} />
            </div>
            <Line
              name={`Paytm Liquidity Mesh · ${formatBpsPercent(annualBench?.meshFeeBps ?? c.feeBps)}`}
              value={annualBench ? formatMoneyExact(annualBench.meshFeeMinor, 'INR') : '—'}
            />
            <div className="h-2 rounded-full bg-sky-50">
              <div
                className="h-full rounded-full bg-sky-600"
                style={{
                  width:
                    annualBench && altAnnualFeeMinor > 0
                      ? `${Math.min(100, (annualBench.meshFeeMinor * 100) / altAnnualFeeMinor)}%`
                      : '0%',
                }}
              />
            </div>

            {quote && (
              <WhyThisPrice
                breakdown={quote.whyThisPrice}
                fromCurrency={quote.inputCurrency}
                toCurrency={quote.outputCurrency}
                settlementFeeMinor={quote.settlementFeeMinor}
                settlementFeeCurrency={quote.settlementFeeCurrency}
                netOutputMinor={quote.netOutputMinor}
                expandedDefault={false}
              />
            )}

            <a href="#send" className="guestRoute mt-4">
              Explore a live transfer <ArrowRight size={16} aria-hidden="true" />
            </a>
          </section>
        </div>
      </div>
    </main>
  )
}
