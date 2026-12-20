import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CircleCheck,
  Download,
  ExternalLink,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import {
  isAbortError,
  MeshApiError,
  meshApi,
  toFriendlyError,
  type AuthUser,
  type ConvertSettlementResponse,
  type CorridorDTO,
  type CurrencyCode,
  type FxMeta,
  type FxQuoteResponse,
  type ShieldDTO,
} from './api'
import {
  computeYield30DayBigInt,
  formatBpsPercent,
  formatCurrencyCap,
  formatMinorNumber,
  formatMoneyExact,
  isOverCurrencyCap,
  minForeignForOnePaise,
  parseMinorBigInt,
} from './amounts'
import { FxRateStrip, JargonHint, RateLockTimer, WhyThisPrice } from './FxWidgets'

export function Steps({ labels, step }: { labels: string[]; step: number }) {
  return (
    <ol className="steps">
      {labels.map((label, i) => (
        <li
          key={label}
          aria-current={i === step ? 'step' : undefined}
          className={step >= i ? 'passed' : ''}
        >
          <span>{i < step ? <Check size={16} aria-hidden="true" /> : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  )
}

export function Line({ name, value }: { name: React.ReactNode; value: string }) {
  return (
    <div className="line">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  )
}

export interface WalletProps {
  markets: CorridorDTO[]
  market: CorridorDTO
  user: AuthUser
  fx: FxMeta | null
  balances: Record<CurrencyCode, number> | null
  walletLoading: boolean
  walletError: string
  refreshWallet: () => Promise<void>
  onRefreshFx: () => void
  initialAmount?: string
  initialCorridor?: string
}

export default function Transfer({
  market: c,
  fx,
  balances,
  walletLoading,
  walletError,
  refreshWallet,
  onRefreshFx,
  initialAmount,
  initialCorridor,
}: WalletProps) {
  const code = c.currency
  const matchingCarry = initialCorridor === code && initialAmount ? initialAmount : undefined
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [rawAmount, setRawAmount] = useState(matchingCarry || c.exampleForeign)
  const [upi, setUpi] = useState('family@demo')
  const [quote, setQuote] = useState<FxQuoteResponse | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const [quoteAttempt, setQuoteAttempt] = useState(0)

  const [shield, setShield] = useState<ShieldDTO | null>(null)
  const [shieldExpired, setShieldExpired] = useState(false)
  const [settlement, setSettlement] = useState<ConvertSettlementResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Simulated idle NRE yield estimator state (clearly marked preview, exact BigInt 30/365).
  const [showYield, setShowYield] = useState(false)
  const [investment, setInvestment] = useState('1,00,000')
  const [yieldBps, setYieldBps] = useState(1000)

  const lockRef = useRef(false)
  const amountMinor = parseMinorBigInt(rawAmount, code)
  const upiOk = /^[a-zA-Z0-9][\w.-]{1,40}@[a-zA-Z][a-zA-Z0-9]{1,30}$/.test(upi.trim())
  const availableMinor = balances ? (balances[code] ?? 0) : 0
  const insufficient = balances !== null && amountMinor > 0n && amountMinor > BigInt(availableMinor)
  const overCap = isOverCurrencyCap(rawAmount, code)
  const minHint = minForeignForOnePaise(code, c.indicativeInrRateScaled)

  useEffect(() => {
    const carryForThis = initialCorridor === code && initialAmount ? initialAmount : undefined
    setRawAmount(carryForThis || c.exampleForeign)
    setStep(0)
    setShield(null)
    setShieldExpired(false)
    setSettlement(null)
    setError('')
  }, [code, c.exampleForeign, initialAmount, initialCorridor])

  useEffect(() => {
    if (step !== 0 || amountMinor <= 0n) {
      if (amountMinor <= 0n) setQuote(null)
      return
    }
    const controller = new AbortController()
    let active = true
    setQuoteLoading(true)
    setQuoteError('')
    const timer = setTimeout(() => {
      meshApi.fx
        .quote(
          { corridor: code, direction: 'FOREIGN_TO_INR', amountMinor },
          controller.signal,
        )
        .then((res) => {
          if (active) setQuote(res)
        })
        .catch((err) => {
          if (!active || isAbortError(err)) return
          setQuote(null)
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
  }, [step, code, amountMinor, quoteAttempt])

  async function lockRate() {
    if (lockRef.current || amountMinor <= 0n || !upiOk || insufficient) return
    if (amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
      setError('Amount exceeds maximum supported safe integer range.')
      return
    }
    lockRef.current = true
    setBusy(true)
    setError('')
    setShieldExpired(false)
    try {
      const res = await meshApi.shields.create({
        corridor: code,
        direction: 'FOREIGN_TO_INR',
        amountMinor: Number(amountMinor),
      })
      setShield(res.shield)
      setStep(1)
    } catch (err) {
      setError(toFriendlyError(err, 'Could not lock FX rate. Please retry.'))
    } finally {
      setBusy(false)
      lockRef.current = false
    }
  }

  async function confirmLockedTransfer() {
    if (!shield || lockRef.current) return
    lockRef.current = true
    setBusy(true)
    setError('')
    try {
      const res = await meshApi.shields.confirm(shield.quoteRef)
      setSettlement(res)
      setShield((prev) => (prev ? { ...prev, status: 'confirmed' } : null))
      setStep(2)
      await refreshWallet()
    } catch (err) {
      const msg = toFriendlyError(err, 'Could not confirm transfer. Please retry.')
      if (msg.toLowerCase().includes('expired') || (err instanceof MeshApiError && err.code === 'quote_expired')) {
        setShieldExpired(true)
      }
      setError(msg)
    } finally {
      setBusy(false)
      lockRef.current = false
    }
  }

  const investMinor = parseMinorBigInt(investment, 'INR')
  const yield30DayMinor = computeYield30DayBigInt(investMinor, BigInt(yieldBps), 30n)

  return (
    <main id="main-content" tabIndex={-1} className="desk">
      <div className="titleRow">
        <div>
          <h1>Send money home</h1>
          <p className="muted">
            {c.name} → India · {c.rail} → UPI · {c.phase} · Simulated local settlement
          </p>
        </div>
        <Steps labels={['Amount & quote', 'Lock & review', 'Receipt']} step={step} />
      </div>

      <div className="mb-4">
        <FxRateStrip
          corridor={code}
          rate={c.indicativeInrRate}
          peg={c.peg}
          fx={fx}
          onRetry={onRefreshFx}
        />
      </div>

      <div className="columns">
        <section className="card formBox">
          <span className="eyebrow">{c.rail} → UPI · SIMULATED</span>
          <h2>
            {['Choose amount & recipient', 'Confirm at locked rate', 'Transfer complete'][step]}
          </h2>

          {step === 0 && (
            <>
              <label htmlFor="send-amount">
                You send ({code})
                <input
                  id="send-amount"
                  inputMode="decimal"
                  aria-invalid={amountMinor <= 0n}
                  value={rawAmount}
                  onChange={(e) => {
                    setRawAmount(e.target.value)
                    setError('')
                  }}
                  onBlur={() => {
                    if (amountMinor > 0n) setRawAmount(formatMinorNumber(amountMinor, code))
                  }}
                />
              </label>

              {amountMinor <= 0n && (
                <p role="alert">
                  {!rawAmount.trim()
                    ? 'Enter an amount to continue.'
                    : overCap
                      ? `Enter up to ${formatCurrencyCap(code)} ${code}.`
                      : `Use a positive amount with up to two decimals (at least ${minHint}).`}
                </p>
              )}

              <div className="mt-2">
                {walletLoading && !balances ? (
                  <div className="skeletonLine w60" role="status" aria-busy="true" />
                ) : walletError ? (
                  <div className="inlineAlert" role="alert">
                    <span>{walletError}</span>
                    <button type="button" className="fxRetryBtn" onClick={() => void refreshWallet()}>
                      <RefreshCw size={13} />
                      Retry
                    </button>
                  </div>
                ) : (
                  <Line
                    name="Available in server wallet"
                    value={balances ? formatMoneyExact(availableMinor, code) : '—'}
                  />
                )}
              </div>

              <label htmlFor="send-upi">
                Family UPI ID (simulated only)
                <input
                  id="send-upi"
                  value={upi}
                  maxLength={72}
                  aria-invalid={!upiOk}
                  onChange={(e) => setUpi(e.target.value.trim())}
                />
              </label>
              {!upiOk && (
                <p role="alert">Use a sample UPI format like family@demo.</p>
              )}

              {insufficient && (
                <div className="inlineAlert" role="alert">
                  <span>
                    You need {formatMoneyExact(amountMinor - BigInt(availableMinor), code)} more {code}.
                  </span>
                  <a className="linkBtn" href="#wallet">
                    Add money →
                  </a>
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

              {error && <p role="alert">{error}</p>}

              <button
                type="button"
                className="run"
                disabled={busy || amountMinor <= 0n || !upiOk || insufficient || !balances}
                onClick={() => void lockRate()}
              >
                <ShieldCheck size={18} aria-hidden="true" />
                <span>{busy ? 'Locking rate…' : 'Lock 60s rate & review'}</span>
                <ArrowRight aria-hidden="true" />
              </button>
            </>
          )}

          {step === 1 && shield && (
            <>
              <Line name="Recipient UPI (simulated)" value={upi} />
              <Line name="You send" value={formatMoneyExact(shield.inputAmountMinor, shield.fromCurrency)} />
              <Line
                name={`Netting fee (${formatBpsPercent(shield.feeBps)})`}
                value={formatMoneyExact(shield.settlementFeeMinor, shield.settlementFeeCurrency)}
              />
              <Line
                name="Family receives"
                value={formatMoneyExact(shield.netOutputMinor, shield.toCurrency)}
              />

              <RateLockTimer
                shield={shield}
                onConfirm={() => void confirmLockedTransfer()}
                onRequote={() => void lockRate()}
                confirming={busy}
                requoting={busy}
                expiredOverride={shieldExpired}
                confirmLabel="Confirm at locked rate"
              />

              {error && <p role="alert">{error}</p>}

              <button
                type="button"
                className="mx-auto mt-3"
                disabled={busy}
                onClick={() => {
                  setStep(0)
                  setError('')
                }}
              >
                Edit amount
              </button>
            </>
          )}

          {step === 2 && settlement && (
            <>
              <div className="summary">
                <p className="flex items-center gap-2 font-semibold text-emerald-800">
                  <CircleCheck size={18} aria-hidden="true" />
                  Settled atomically in the double-entry ledger (simulated).
                </p>
                <div className="mt-2">
                  <Line
                    name="Debited"
                    value={formatMoneyExact(settlement.inputAmountMinor, settlement.fromCurrency)}
                  />
                  <Line
                    name="Locked rate applied"
                    value={`1 ${settlement.fromCurrency} = ${settlement.appliedRate} ${settlement.toCurrency}`}
                  />
                  <Line
                    name={`Mesh fee (${formatBpsPercent(settlement.feeBps)})`}
                    value={formatMoneyExact(settlement.settlementFeeMinor, settlement.settlementFeeCurrency)}
                  />
                  <Line
                    name="Net credited (INR)"
                    value={formatMoneyExact(settlement.netOutputMinor, settlement.toCurrency)}
                  />
                </div>
                <small className="block mt-2">Receipt Ref: {settlement.receiptRef}</small>
              </div>

              <div className="receiptActions">
                <a
                  className="linkBtn primary"
                  href={meshApi.receipts.pageUrl(settlement.receiptRef)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={15} aria-hidden="true" />
                  Open receipt
                </a>
                <a
                  className="linkBtn"
                  href={meshApi.receipts.pdfUrl(settlement.receiptRef)}
                >
                  <Download size={15} aria-hidden="true" />
                  Download PDF
                </a>
                <a
                  className="linkBtn"
                  href={meshApi.receipts.printUrl(settlement.receiptRef)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Printer size={15} aria-hidden="true" />
                  Print view
                </a>
              </div>

              <button
                type="button"
                className="run"
                onClick={() => {
                  setStep(0)
                  setShield(null)
                  setSettlement(null)
                  setError('')
                }}
              >
                <span>New transfer</span>
                <ArrowRight aria-hidden="true" />
              </button>
              <a href="#dashboard" className="guestRoute">
                Track corridor pools &amp; matching →
              </a>
            </>
          )}
        </section>

        <div>
          <section className="card midnight receipt">
            <span className="eyebrow">FAMILY RECEIVES · INDIA</span>
            <h1>
              {settlement
                ? formatMoneyExact(settlement.netOutputMinor, settlement.toCurrency)
                : shield
                  ? formatMoneyExact(shield.netOutputMinor, shield.toCurrency)
                  : quote
                    ? formatMoneyExact(quote.netOutputMinor, quote.outputCurrency)
                    : quoteLoading
                      ? 'Calculating…'
                      : '—'}
            </h1>
            <Line
              name="You send"
              value={amountMinor > 0n ? formatMoneyExact(amountMinor, code) : '—'}
            />
            <Line
              name="Rate"
              value={
                shield
                  ? `1 ${code} = ${shield.appliedRate} INR`
                  : `1 ${code} = ${quote?.appliedRate ?? c.indicativeInrRate} INR`
              }
            />
            <Line
              name={`Netting fee (${formatBpsPercent(quote?.nettingFeeBps ?? c.feeBps)})`}
              value={
                settlement
                  ? formatMoneyExact(settlement.settlementFeeMinor, settlement.settlementFeeCurrency)
                  : shield
                    ? formatMoneyExact(shield.settlementFeeMinor, shield.settlementFeeCurrency)
                    : quote
                      ? formatMoneyExact(quote.settlementFeeMinor, quote.settlementFeeCurrency)
                      : '—'
              }
            />
            <Line name="Hidden FX markup" value="0.00% (0 bps)" />
            <Line name="Simulated delivery" value="1.4 secs (target)" />
          </section>

          {(shield?.whyThisPrice || quote?.whyThisPrice) && (
            <WhyThisPrice
              breakdown={(shield ?? quote)!.whyThisPrice}
              fromCurrency={(shield ? shield.fromCurrency : quote!.inputCurrency)}
              toCurrency={(shield ? shield.toCurrency : quote!.outputCurrency)}
              settlementFeeMinor={(shield ?? quote)!.settlementFeeMinor}
              settlementFeeCurrency={(shield ?? quote)!.settlementFeeCurrency}
              netOutputMinor={(shield ?? quote)!.netOutputMinor}
            />
          )}

          <section className="card mt-4">
            <label className="checkboxLabel font-semibold">
              <input
                type="checkbox"
                checked={showYield}
                onChange={(e) => setShowYield(e.target.checked)}
              />
              <span>
                Idle{' '}
                <JargonHint
                  term="NRE"
                  hint="Non-Resident External rupee account held by NRIs in India."
                />{' '}
                yield estimator (preview)
              </span>
            </label>
            <p className="muted">
              Simulated preview: funding 30-day Indian export invoices · 9–11% annualized simple
              interest (separate from the 1.50% SMB origination fee).
            </p>
            {showYield && (
              <>
                <label className="control" htmlFor="nre-deposit">
                  Deposit in INR
                  <input
                    id="nre-deposit"
                    value={investment}
                    onChange={(e) => setInvestment(e.target.value)}
                  />
                </label>
                <label className="control" htmlFor="nre-rate">
                  Annual yield · {formatBpsPercent(yieldBps)}
                  <input
                    id="nre-rate"
                    type="range"
                    min={900}
                    max={1100}
                    step={50}
                    value={yieldBps}
                    className="w-full"
                    onChange={(e) => setYieldBps(Number(e.target.value))}
                  />
                </label>
                <Line
                  name="30-day estimated yield (30/365)"
                  value={investMinor > 0n ? formatMoneyExact(yield30DayMinor, 'INR') : 'Enter an amount'}
                />
                <small>
                  Simple interest preview only — no allocation executes here. Buyer delays or
                  defaults can reduce returns.
                </small>
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  )
}
