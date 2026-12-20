import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowLeftRight, ArrowRight, CirclePlay, RefreshCw, X } from 'lucide-react'
import WelcomeArt, { ArtPalette, Skyline } from './WelcomeArt'
import {
  flagClassForCorridor,
  isAbortError,
  meshApi,
  toFriendlyError,
  type CorridorDTO,
  type FxMeta,
  type FxQuoteResponse,
} from './api'
import {
  computeFeeBigInt,
  formatBpsPercent,
  formatCurrencyCap,
  formatMinorNumber,
  formatMoneyExact,
  isOverCurrencyCap,
  minForeignForOnePaise,
  parseMinorBigInt,
} from './amounts'
import { FxRateStrip, WhyThisPrice } from './FxWidgets'
import './home.css'

const INVOICE_FEE_BPS = 150n

function makeChoices(c: CorridorDTO) {
  return [
    {
      href: '#send',
      title: 'Send money home',
      description: `Send money from ${c.name} to your family in India via ${c.rail} + UPI.`,
      action: 'Estimate transfer',
      tip: `Enter an amount in ${c.currency} to inspect the live indicative rate, 0.0% hidden FX markup, and fees.`,
    },
    {
      href: '#business',
      title: 'Get business funding',
      description: 'Run an Indian business and need cash before a 30-day export invoice settles?',
      action: 'Estimate funding',
      tip: 'Preview net wallet credit after the 1.50% SMB origination fee and simulated e-FIRA.',
    },
    {
      href: '#demo',
      title: 'Show me the live demo',
      description: 'Watch how two local payments replace SWIFT and compare exact fees.',
      action: 'Launch simulator',
      tip: 'Use the example or your own amounts to run FIFO local matching and compare costs.',
    },
  ]
}

export default function Home({
  page,
  corridor,
  fx,
  onRefreshFx,
  onCarryAmount,
}: {
  page: string
  corridor: CorridorDTO
  fx: FxMeta | null
  onRefreshFx: () => void
  onCarryAmount: (kind: 'send' | 'business', rawAmount: string) => void
}) {
  const choices = makeChoices(corridor)
  const [step, setStep] = useState(-1)
  const tourStart = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const [quotes, setQuotes] = useState<[string, string]>([corridor.exampleForeign, '5,00,000'])
  const [quoteData, setQuoteData] = useState<FxQuoteResponse | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const [quoteAttempt, setQuoteAttempt] = useState(0)

  const selected = choices.findIndex((choice) => choice.href === page)
  const isBusiness = selected === 1
  const rawInput = selected >= 0 ? quotes[selected] : corridor.exampleForeign
  const inputCurrency = isBusiness ? 'INR' : corridor.currency
  const amountMinor = parseMinorBigInt(rawInput, inputCurrency)

  useEffect(() => {
    setQuotes([corridor.exampleForeign, '5,00,000'])
    setQuoteData(null)
    setQuoteError('')
  }, [corridor.currency, corridor.exampleForeign])

  useEffect(() => {
    setStep(-1)
  }, [page])

  useEffect(() => {
    if (step < 0) return
    next.current?.focus()
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) stopTour()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [step])

  // Fetch live server quote for guest `#send` preview (AbortController race-safe).
  useEffect(() => {
    if (selected !== 0) return
    if (amountMinor <= 0n) {
      setQuoteData(null)
      setQuoteError('')
      return
    }
    const controller = new AbortController()
    let active = true
    setQuoteLoading(true)
    setQuoteError('')

    const timer = setTimeout(() => {
      meshApi.fx
        .quote(
          {
            corridor: corridor.currency,
            direction: 'FOREIGN_TO_INR',
            amountMinor,
          },
          controller.signal,
        )
        .then((res) => {
          if (!active) return
          setQuoteData(res)
        })
        .catch((err) => {
          if (!active || isAbortError(err)) return
          setQuoteData(null)
          setQuoteError(toFriendlyError(err, 'Could not fetch live FX quote.'))
        })
        .finally(() => {
          if (active) setQuoteLoading(false)
        })
    }, 180)

    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [selected, corridor.currency, amountMinor, quoteAttempt])

  function stopTour() {
    setStep(-1)
    tourStart.current?.focus()
  }

  if (selected >= 0) {
    const invoiceBreakdown =
      isBusiness && amountMinor > 0n ? computeFeeBigInt(amountMinor, INVOICE_FEE_BPS) : null
    const setValue = (s: string) =>
      setQuotes(isBusiness ? [quotes[0], s] : [s, quotes[1]])
    const overCap = isOverCurrencyCap(rawInput, inputCurrency)
    const minHint = minForeignForOnePaise(corridor.currency, corridor.indicativeInrRateScaled)

    return (
      <main id="main-content" tabIndex={-1} className="wrap startScreen" key={selected}>
        <a href="#home" className="backLink">
          <ArrowLeft size={17} aria-hidden="true" />
          All choices
        </a>
        <section className="card quoteCard" style={{ maxWidth: '620px' }}>
          <WelcomeArt index={selected} />
          <ArtPalette />
          <h1>{choices[selected].title}</h1>
          <p>
            {isBusiness
              ? 'Estimate net funding for a 30-day export invoice.'
              : `Estimate a simulated ${corridor.rail} → UPI payment to India.`}
          </p>

          <div className="mt-4">
            <FxRateStrip
              corridor={corridor.currency}
              rate={corridor.indicativeInrRate}
              peg={corridor.peg}
              fx={fx}
              onRetry={onRefreshFx}
              compact
            />
          </div>

          <label htmlFor="quote">{isBusiness ? 'Export invoice amount (INR)' : `You send (${corridor.currency})`}</label>
          <div className={'amount ' + (amountMinor <= 0n ? 'invalid' : '')}>
            <input
              id="quote"
              inputMode="decimal"
              aria-invalid={amountMinor <= 0n}
              value={rawInput}
              onChange={(e) => setValue(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={() => {
                if (amountMinor > 0n) setValue(formatMinorNumber(amountMinor, inputCurrency))
              }}
            />
            <span
              className={'flag ' + (isBusiness ? 'india' : flagClassForCorridor(corridor.currency))}
              aria-hidden="true"
            />
            {inputCurrency}
          </div>

          {amountMinor <= 0n && (
            <small role="alert" className="block text-left">
              {!rawInput.trim()
                ? 'Enter an amount to see your estimate.'
                : overCap
                  ? `Enter up to ${formatCurrencyCap(inputCurrency)} ${inputCurrency}.`
                  : `Use a positive amount with up to two decimals (at least ${isBusiness ? '₹0.01' : minHint}).`}
            </small>
          )}

          {isBusiness ? (
            <WhyThisPrice
              mode="invoice"
              invoiceGrossMinor={amountMinor > 0n ? Number(amountMinor) : undefined}
              invoiceFeeMinor={invoiceBreakdown ? Number(invoiceBreakdown.feeMinor) : undefined}
              invoiceNetMinor={invoiceBreakdown ? Number(invoiceBreakdown.netMinor) : undefined}
              invoiceFeeBps={150}
            />
          ) : (
            <div className="mt-3 text-left">
              {quoteLoading && !quoteData && (
                <div className="whyCard" role="status" aria-busy="true">
                  <div className="skeletonLine w60" />
                  <div className="skeletonLine w40" />
                </div>
              )}
              {quoteError && (
                <div className="inlineAlert" role="alert">
                  <span>{quoteError}</span>
                  <button
                    type="button"
                    className="fxRetryBtn"
                    onClick={() => setQuoteAttempt((n) => n + 1)}
                  >
                    <RefreshCw size={13} />
                    Retry
                  </button>
                </div>
              )}
              {quoteData && (
                <>
                  <div className="quoteLine">
                    <span>Netting fee ({formatBpsPercent(quoteData.nettingFeeBps)})</span>
                    <b>{formatMoneyExact(quoteData.settlementFeeMinor, quoteData.settlementFeeCurrency)}</b>
                  </div>
                  <div className="quoteLine total" aria-live="polite">
                    <span>Your family gets</span>
                    <b>{formatMoneyExact(quoteData.netOutputMinor, quoteData.outputCurrency)}</b>
                  </div>
                  <WhyThisPrice
                    breakdown={quoteData.whyThisPrice}
                    fromCurrency={quoteData.inputCurrency}
                    toCurrency={quoteData.outputCurrency}
                    settlementFeeMinor={quoteData.settlementFeeMinor}
                    settlementFeeCurrency={quoteData.settlementFeeCurrency}
                    netOutputMinor={quoteData.netOutputMinor}
                  />
                </>
              )}
            </div>
          )}

          <p className="disclosure">
            {corridor.currency} · {corridor.rail} + UPI · {corridor.phase} · Simulated estimate only. No money moves.
          </p>
          <a
            href="#login"
            className="primaryLink"
            onClick={() => {
              if (amountMinor > 0n) {
                onCarryAmount(isBusiness ? 'business' : 'send', rawInput)
              }
            }}
          >
            Log in to continue with this amount <ArrowRight size={17} aria-hidden="true" />
          </a>
          <a className="guestRoute" href="#demo">
            Or run the live corridor simulator →
          </a>
        </section>
      </main>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="welcome">
      <ArtPalette />
      <div className="welcomeHero">
        <Skyline />
        <Skyline india />
        <div className="countryPair">
          <span className={'flag ' + flagClassForCorridor(corridor.currency)} aria-hidden="true" />
          {corridor.name} <ArrowLeftRight size={18} aria-hidden="true" />
          <span className="flag india" aria-hidden="true" />
          India
        </div>
        <h1>What would you like to do?</h1>
        <p>
          Simulated · {corridor.phase} · {corridor.rail} + UPI · {corridor.partnerLabel || 'Local partner rails'}
        </p>
        <p className="marketBanner">
          India cross-border flows: $180B+ annually ($151.8B inbound + $29.0B outbound LRS) · 3.5M+
          UAE diaspora · Fixed 3.6725 AED &amp; 3.75 SAR USD pegs.
        </p>
        <div className="homeFxWrap">
          <FxRateStrip
            corridor={corridor.currency}
            rate={corridor.indicativeInrRate}
            peg={corridor.peg}
            fx={fx}
            onRetry={onRefreshFx}
            compact
          />
        </div>
      </div>

      <div className="wrap options">
        {choices.map(({ href, title, description, action, tip }, i) => (
          <div className={'choiceSlot ' + (step === i ? 'current' : '')} key={href}>
            <a className={'choice card choice' + i} href={href}>
              <WelcomeArt index={i} />
              <h2>{title}</h2>
              <p>{description}</p>
              <span className="primaryLink">
                {action}
                <ArrowRight size={19} aria-hidden="true" />
              </span>
            </a>
            {step === i && (
              <section className="tour" aria-label="Quick tour">
                <div className="tourTop">
                  <span>Quick tour · {step + 1} of 3</span>
                  <button type="button" aria-label="Close tour" onClick={stopTour}>
                    <X size={17} />
                  </button>
                </div>
                <strong>{title}</strong>
                <p aria-live="polite">{tip}</p>
                <div className="tourActions">
                  <button type="button" onClick={stopTour}>
                    Skip tour
                  </button>
                  <div className="flex gap-3">
                    {step > 0 && (
                      <button type="button" onClick={() => setStep(step - 1)}>
                        Back
                      </button>
                    )}
                    <button
                      type="button"
                      ref={next}
                      className="next"
                      onClick={() => (step === 2 ? stopTour() : setStep(step + 1))}
                    >
                      {step === 2 ? 'Finish' : 'Next'}
                      <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        ))}
      </div>

      <button
        type="button"
        className="quickTour"
        ref={tourStart}
        onClick={() => (step < 0 ? setStep(0) : stopTour())}
      >
        <CirclePlay size={21} aria-hidden="true" />
        {step < 0 ? 'Take a quick tour' : 'End tour'}
      </button>
    </main>
  )
}
