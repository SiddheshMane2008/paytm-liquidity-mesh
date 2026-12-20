import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Download,
  ExternalLink,
  FileCheck2,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import {
  isAbortError,
  meshApi,
  toFriendlyError,
  type InvoiceDTO,
  type ReceiptDTO,
  type ShieldDTO,
} from './api'
import {
  computeFeeBigInt,
  computeYield30DayBigInt,
  formatBpsPercent,
  formatCurrencyCap,
  formatMinorNumber,
  formatMoneyExact,
  formatUtcTimestamp,
  isOverCurrencyCap,
  parseMinorBigInt,
} from './amounts'
import { FxRateStrip, JargonHint, RateLockTimer, WhyThisPrice } from './FxWidgets'
import { Line, Steps, type WalletProps } from './Transfer'
import { SIMULATED_EFIRA_DISCLAIMER } from '@/lib/fx-constants'

const INVOICE_FEE_BPS = 150n

export default function Business({
  market: c,
  user,
  fx,
  balances,
  refreshWallet,
  onRefreshFx,
  initialAmount,
}: WalletProps) {
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0)
  const [rawAmount, setRawAmount] = useState(initialAmount || '5,00,000')
  const [buyerLabel, setBuyerLabel] = useState('Dubai Retail LLC (Simulated)')
  const [yieldBps, setYieldBps] = useState(1000)

  const [activeInvoice, setActiveInvoice] = useState<InvoiceDTO | null>(null)
  const [efira, setEfira] = useState<ReceiptDTO | null>(null)
  const [shield, setShield] = useState<ShieldDTO | null>(null)
  const [shieldExpired, setShieldExpired] = useState(false)
  const [busy, setBusy] = useState(false)
  const [shieldBusy, setShieldBusy] = useState(false)
  const [error, setError] = useState('')

  const [history, setHistory] = useState<InvoiceDTO[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [efiraByInvoice, setEfiraByInvoice] = useState<Record<string, ReceiptDTO>>({})
  const lockRef = useRef(false)

  const isSmb = user.role === 'SMB'
  const grossMinor = parseMinorBigInt(rawAmount, 'INR')
  const overCap = isOverCurrencyCap(rawAmount, 'INR')
  const { feeMinor, netMinor } =
    grossMinor > 0n ? computeFeeBigInt(grossMinor, INVOICE_FEE_BPS) : { feeMinor: 0n, netMinor: 0n }
  const projectedYieldMinor =
    grossMinor > 0n ? computeYield30DayBigInt(grossMinor, BigInt(yieldBps), 30n) : 0n

  const loadInvoices = useCallback(
    async (signal?: AbortSignal) => {
      if (!isSmb) return
      setHistoryLoading(true)
      setHistoryError('')
      try {
        const [invRes, rcpRes] = await Promise.all([
          meshApi.invoices.list({ limit: 20 }, signal),
          meshApi.receipts.list({ type: 'efira', limit: 50 }, signal),
        ])
        setHistory(invRes.invoices)
        const map: Record<string, ReceiptDTO> = {}
        for (const r of rcpRes.receipts) {
          if (r.invoiceRef) map[r.invoiceRef] = r
        }
        setEfiraByInvoice(map)
      } catch (err) {
        if (isAbortError(err)) return
        setHistoryError(toFriendlyError(err, 'Could not load invoice history.'))
      } finally {
        setHistoryLoading(false)
      }
    },
    [isSmb],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadInvoices(controller.signal)
    return () => controller.abort()
  }, [loadInvoices])

  if (!isSmb) {
    return (
      <main id="main-content" tabIndex={-1} className="desk">
        <div className="titleRow">
          <h1>Get business funding</h1>
          <span className="eyebrow">Business (SMB) role required</span>
        </div>
        <section className="card max-w-xl">
          <h2>Switch to a Business (SMB) account</h2>
          <p className="mt-2 text-sm text-slate-700">
            You are currently signed in as <strong>{user.displayName}</strong> ({user.role}).
            Export invoice origination and{' '}
            <JargonHint
              term="e-FIRA"
              hint="Electronic Foreign Inward Remittance Advice confirming export proceeds."
            />{' '}
            generation are restricted to Business (SMB) accounts.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <a className="cta" href="#login">
              Sign in as Demo Business (SMB)
              <ArrowRight size={16} aria-hidden="true" />
            </a>
            <a className="outlineBtn" href="#send">
              Go to Send money
            </a>
          </div>
        </section>
      </main>
    )
  }

  async function lockIndicativeFx() {
    if (shieldBusy || grossMinor <= 0n || grossMinor > BigInt(Number.MAX_SAFE_INTEGER)) return
    setShieldBusy(true)
    setError('')
    setShieldExpired(false)
    try {
      const res = await meshApi.shields.create({
        corridor: c.currency,
        direction: 'INR_TO_FOREIGN',
        amountMinor: Number(grossMinor),
      })
      setShield(res.shield)
    } catch (err) {
      setError(toFriendlyError(err, 'Could not lock FX rate. Please retry.'))
    } finally {
      setShieldBusy(false)
    }
  }

  async function createInvoice() {
    if (lockRef.current || grossMinor <= 0n || grossMinor > BigInt(Number.MAX_SAFE_INTEGER)) return
    lockRef.current = true
    setBusy(true)
    setError('')
    try {
      const res = await meshApi.invoices.create({
        corridor: c.currency,
        grossInrMinor: Number(grossMinor),
        yieldBps,
        tenorDays: 30,
        buyerLabel: buyerLabel.trim() || undefined,
      })
      setActiveInvoice(res.invoice)
      setEfira(null)
      setStep(2)
      await Promise.all([refreshWallet(), loadInvoices()])
    } catch (err) {
      setError(toFriendlyError(err, 'Could not fund export invoice. Please retry.'))
    } finally {
      setBusy(false)
      lockRef.current = false
    }
  }

  async function issueEfira(invoiceRef: string, openInWizard = true) {
    if (lockRef.current) return
    lockRef.current = true
    setBusy(true)
    setError('')
    try {
      const res = await meshApi.receipts.issueEfira(invoiceRef)
      setEfiraByInvoice((prev) => ({ ...prev, [invoiceRef]: res.receipt }))
      if (openInWizard) {
        setEfira(res.receipt)
        setStep(3)
      }
    } catch (err) {
      setError(toFriendlyError(err, 'Could not generate simulated e-FIRA. Please retry.'))
    } finally {
      setBusy(false)
      lockRef.current = false
    }
  }

  const inrBalance = balances ? (balances.INR ?? 0) : 0

  return (
    <main id="main-content" tabIndex={-1} className="desk">
      <div className="titleRow">
        <div>
          <h1>Get business funding</h1>
          <p className="muted">
            {c.name} → India · 30-day export invoice credit · Simulated
          </p>
        </div>
        <Steps step={step} labels={['Invoice', 'Review', 'Funding', 'e-FIRA']} />
      </div>

      <div className="mb-4">
        <FxRateStrip
          corridor={c.currency}
          rate={c.indicativeInrRate}
          peg={c.peg}
          fx={fx}
          onRetry={onRefreshFx}
        />
      </div>

      <div className="columns">
        <section className="card formBox">
          <span className="eyebrow">{c.name} → INDIA · SMB CREDIT · SIMULATED</span>
          <h2>
            {[
              'Add your export invoice',
              'Review funding terms',
              'Funds credited to INR wallet',
              'Simulated e-FIRA ready',
            ][step]}
          </h2>

          {step === 0 && (
            <>
              <p className="muted">
                Origination fee is 1.50% (150{' '}
                <JargonHint term="bps" hint="Basis points: 100 bps equals 1.00%." />). Net funds
                credit immediately to your server INR wallet.
              </p>
              <label htmlFor="inv-amount">
                Invoice amount (INR)
                <input
                  id="inv-amount"
                  inputMode="decimal"
                  aria-invalid={grossMinor <= 0n}
                  value={rawAmount}
                  onChange={(e) => setRawAmount(e.target.value)}
                  onBlur={() => {
                    if (grossMinor > 0n) setRawAmount(formatMinorNumber(grossMinor, 'INR'))
                  }}
                />
              </label>
              {grossMinor <= 0n && (
                <p role="alert">
                  {!rawAmount.trim()
                    ? 'Enter an invoice amount to continue.'
                    : overCap
                      ? `Enter up to ₹${formatCurrencyCap('INR')}.`
                      : 'Use a positive amount with up to two decimals.'}
                </p>
              )}

              <label htmlFor="inv-buyer">
                Overseas buyer label (simulated)
                <input
                  id="inv-buyer"
                  value={buyerLabel}
                  maxLength={100}
                  onChange={(e) => setBuyerLabel(e.target.value)}
                />
              </label>

              <label htmlFor="inv-yield" className="control">
                NRI investor yield rate (30/365 simple): {formatBpsPercent(yieldBps)}
                <input
                  id="inv-yield"
                  type="range"
                  min={900}
                  max={1100}
                  step={50}
                  value={yieldBps}
                  className="w-full"
                  onChange={(e) => setYieldBps(Number(e.target.value))}
                />
              </label>

              {!shield && grossMinor > 0n && (
                <button
                  type="button"
                  className="outlineBtn mt-4"
                  disabled={shieldBusy}
                  onClick={() => void lockIndicativeFx()}
                >
                  <ShieldCheck size={16} aria-hidden="true" />
                  {shieldBusy ? 'Locking FX…' : `Lock indicative ${c.currency}/INR FX (60s)`}
                </button>
              )}

              {shield && (
                <RateLockTimer
                  shield={shield}
                  onRequote={() => void lockIndicativeFx()}
                  requoting={shieldBusy}
                  expiredOverride={shieldExpired}
                />
              )}

              {error && <p role="alert">{error}</p>}
              <button
                type="button"
                className="run"
                disabled={grossMinor <= 0n}
                onClick={() => setStep(1)}
              >
                <span>Review funding</span>
                <ArrowRight aria-hidden="true" />
              </button>
            </>
          )}

          {step === 1 && (
            <>
              <Line name="Buyer" value={buyerLabel || 'Overseas Buyer (Simulated)'} />
              <Line name="Invoice gross" value={formatMoneyExact(grossMinor, 'INR')} />
              <Line name="Origination fee (1.50%)" value={formatMoneyExact(feeMinor, 'INR')} />
              <Line name="Net credited to wallet" value={formatMoneyExact(netMinor, 'INR')} />
              <Line
                name="Projected wallet INR after funding"
                value={balances ? formatMoneyExact(BigInt(inrBalance) + netMinor, 'INR') : '—'}
              />
              <p className="summary">
                Atomic double-entry journal credits net funds to your INR wallet and posts the
                1.50% origination fee separately to platform revenue.
              </p>
              {error && <p role="alert">{error}</p>}
              <button
                type="button"
                className="run"
                disabled={busy}
                onClick={() => void createInvoice()}
              >
                <span>{busy ? 'Funding invoice…' : 'Confirm & fund invoice'}</span>
                <ArrowRight aria-hidden="true" />
              </button>
              <button
                type="button"
                className="mx-auto mt-3"
                disabled={busy}
                onClick={() => setStep(0)}
              >
                Edit invoice
              </button>
            </>
          )}

          {step === 2 && activeInvoice && (
            <>
              <Line name="Invoice reference" value={activeInvoice.invoiceRef} />
              <Line name="Net wallet credit" value={formatMoneyExact(activeInvoice.netInrMinor, 'INR')} />
              <p className="summary">
                Invoice funded cleanly. Generate your one-click{' '}
                <JargonHint
                  term="e-FIRA"
                  hint="Electronic Foreign Inward Remittance Advice (simulated prototype document)."
                />{' '}
                PDF &amp; printable record — duplicate requests always return the same stable ref.
              </p>
              {error && <p role="alert">{error}</p>}
              <button
                type="button"
                className="run"
                disabled={busy}
                onClick={() => void issueEfira(activeInvoice.invoiceRef)}
              >
                <FileCheck2 size={18} aria-hidden="true" />
                <span>{busy ? 'Generating e-FIRA…' : 'Generate simulated e-FIRA'}</span>
                <ArrowRight aria-hidden="true" />
              </button>
              {activeInvoice.receiptRef && (
                <a
                  className="guestRoute"
                  href={meshApi.receipts.pageUrl(activeInvoice.receiptRef)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open funding receipt →
                </a>
              )}
            </>
          )}

          {step === 3 && activeInvoice && efira && (
            <>
              <div className="summary">
                <strong>Simulated e-FIRA issued</strong>
                <div className="mt-2">
                  <Line name="e-FIRA Ref" value={efira.receiptRef} />
                  <Line name="Invoice Ref" value={activeInvoice.invoiceRef} />
                  <Line name="Net Credited" value={formatMoneyExact(activeInvoice.netInrMinor, 'INR')} />
                  <Line name="Issued (UTC)" value={formatUtcTimestamp(efira.createdAt)} />
                </div>
                <small className="block mt-2">{SIMULATED_EFIRA_DISCLAIMER}</small>
              </div>
              <div className="receiptActions">
                <a className="linkBtn primary" href={meshApi.receipts.pdfUrl(efira.receiptRef)}>
                  <Download size={15} aria-hidden="true" />
                  Download e-FIRA PDF
                </a>
                <a
                  className="linkBtn"
                  href={meshApi.receipts.pageUrl(efira.receiptRef)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={15} aria-hidden="true" />
                  Open printable e-FIRA
                </a>
                <a
                  className="linkBtn"
                  href={meshApi.receipts.printUrl(efira.receiptRef)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Printer size={15} aria-hidden="true" />
                  Standalone print
                </a>
              </div>
              <button
                type="button"
                className="run"
                onClick={() => {
                  setStep(0)
                  setActiveInvoice(null)
                  setEfira(null)
                  setShield(null)
                  setError('')
                }}
              >
                <span>Fund another invoice</span>
                <ArrowRight aria-hidden="true" />
              </button>
            </>
          )}
        </section>

        <div>
          <section className="card midnight receipt">
            <span className="eyebrow">NET WALLET CREDIT · INR</span>
            <h1>{grossMinor > 0n ? formatMoneyExact(activeInvoice?.netInrMinor ?? netMinor, 'INR') : '—'}</h1>
            <Line
              name="Invoice gross"
              value={grossMinor > 0n ? formatMoneyExact(activeInvoice?.grossInrMinor ?? grossMinor, 'INR') : '—'}
            />
            <Line
              name="SMB origination fee (1.50%)"
              value={grossMinor > 0n ? formatMoneyExact(activeInvoice?.feeInrMinor ?? feeMinor, 'INR') : '—'}
            />
            <Line
              name={`Separate NRI yield (${formatBpsPercent(yieldBps)} · 30/365)`}
              value={
                grossMinor > 0n
                  ? formatMoneyExact(activeInvoice?.projectedYieldInrMinor ?? projectedYieldMinor, 'INR')
                  : '—'
              }
            />
          </section>

          <WhyThisPrice
            mode="invoice"
            invoiceGrossMinor={grossMinor > 0n ? Number(activeInvoice?.grossInrMinor ?? grossMinor) : undefined}
            invoiceFeeMinor={grossMinor > 0n ? Number(activeInvoice?.feeInrMinor ?? feeMinor) : undefined}
            invoiceNetMinor={grossMinor > 0n ? Number(activeInvoice?.netInrMinor ?? netMinor) : undefined}
            invoiceFeeBps={150}
            yieldBps={yieldBps}
            tenorDays={30}
            projectedYieldMinor={grossMinor > 0n ? Number(activeInvoice?.projectedYieldInrMinor ?? projectedYieldMinor) : undefined}
          />
        </div>
      </div>

      <section className="card mt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>Recent export invoices</h2>
          <button
            type="button"
            className="outlineBtn"
            disabled={historyLoading}
            onClick={() => void loadInvoices()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            {historyLoading ? 'Loading…' : 'Refresh'}
          </button>
        </div>

        {historyLoading && history.length === 0 ? (
          <div className="mt-4" role="status" aria-busy="true">
            <div className="skeletonLine w60" />
            <div className="skeletonLine w40" />
          </div>
        ) : historyError ? (
          <div className="inlineAlert" role="alert">
            <span>{historyError}</span>
            <button type="button" className="fxRetryBtn" onClick={() => void loadInvoices()}>
              Retry
            </button>
          </div>
        ) : history.length === 0 ? (
          <p className="summary">No export invoices funded yet. Submit your first simulated invoice above.</p>
        ) : (
          <div className="mt-3">
            {history.map((inv) => {
              const issued = efiraByInvoice[inv.invoiceRef]
              return (
                <div className="activity" key={inv.invoiceRef}>
                  <div className="grow">
                    <b>{inv.buyerLabel || 'Overseas Buyer'} · {inv.corridor}</b>
                    <small className="block">
                      {formatUtcTimestamp(inv.createdAt)} · {inv.invoiceRef} · Fee{' '}
                      {formatMoneyExact(inv.feeInrMinor, 'INR')} ({formatBpsPercent(inv.feeBps)})
                    </small>
                    <div className="mt-1">
                      {issued ? (
                        <>
                          <a
                            className="receiptMiniLink"
                            href={meshApi.receipts.pageUrl(issued.receiptRef)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            View e-FIRA
                          </a>
                          <a
                            className="receiptMiniLink"
                            href={meshApi.receipts.pdfUrl(issued.receiptRef)}
                          >
                            PDF
                          </a>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="receiptMiniLink"
                          disabled={busy}
                          onClick={() => void issueEfira(inv.invoiceRef, false)}
                        >
                          Issue e-FIRA
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <b>{formatMoneyExact(inv.netInrMinor, 'INR')}</b>
                    <small className="block">Net credited</small>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </main>
  )
}
