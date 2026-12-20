import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Download,
  ExternalLink,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  WalletCards,
  X,
} from 'lucide-react'
import {
  flagClassForCorridor,
  isAbortError,
  meshApi,
  toFriendlyError,
  type CorridorCurrency,
  type CurrencyCode,
  type FxQuoteResponse,
  type ReceiptDTO,
  type ShieldDTO,
  type TransactionDTO,
} from './api'
import {
  convertByRateScaledBigInt,
  formatBpsPercent,
  formatCsvSafe,
  formatMinorNumber,
  formatMoneyExact,
  formatUtcDate,
  formatUtcTimestamp,
  parseMinorBigInt,
  shortRef,
} from './amounts'
import { FxRateStrip, RateLockTimer, WhyThisPrice } from './FxWidgets'
import type { WalletProps } from './Transfer'

export type { WalletProps as Funds }

const ALL_CURRENCIES: CurrencyCode[] = ['INR', 'AED', 'SGD', 'SAR', 'IDR']

function summarizeTx(
  tx: TransactionDTO,
  userId: string,
): { tokens: string[]; negative: boolean } {
  const own = tx.entries.filter(
    (e) => e.accountType === 'customer' && e.accountCode.includes(userId),
  )
  const customerList = own.length > 0 ? own : tx.entries.filter((e) => e.accountType === 'customer')
  if (customerList.length > 0) {
    return {
      tokens: customerList.map(
        (e) => `${e.amountMinor >= 0 ? '+' : ''}${formatMoneyExact(e.amountMinor, e.currency)}`,
      ),
      negative: customerList[0].amountMinor < 0,
    }
  }
  // Fallback for seeded/escrow journals where customer legs are held in escrow or clearing accounts.
  const escrow = tx.entries.filter((e) => e.accountType === 'escrow')
  if (escrow.length > 0) {
    return {
      tokens: escrow.map((e) => `${formatMoneyExact(Math.abs(e.amountMinor), e.currency)} escrowed`),
      negative: false,
    }
  }
  const firstEntry = tx.entries[0]
  if (firstEntry) {
    return {
      tokens: [formatMoneyExact(Math.abs(firstEntry.amountMinor), firstEntry.currency)],
      negative: firstEntry.amountMinor < 0,
    }
  }
  return { tokens: [tx.type === 'order' ? 'Order queued' : tx.type], negative: false }
}

function quickAmountFor(code: CurrencyCode, markets: WalletProps['markets']): string {
  if (code === 'INR') return '10,000'
  if (code === 'IDR') return '1,000,000'
  const found = markets.find((m) => m.currency === code)
  return found ? (code === 'SGD' ? '200' : '500') : '500'
}

export default function WalletView({
  markets,
  market,
  user,
  fx,
  balances,
  walletLoading,
  walletError,
  refreshWallet,
  onRefreshFx,
  page,
}: WalletProps & { page: string }) {
  const [code, setCode] = useState<CurrencyCode>(market.currency)
  const [to, setTo] = useState<CurrencyCode>('INR')
  const [value, setValue] = useState('')
  const [kind, setKind] = useState<'Add money' | 'Withdraw' | 'Convert'>('Add money')
  const [modalOpen, setModalOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [modalError, setModalError] = useState('')
  const [busy, setBusy] = useState(false)

  // Convert live quote & optional 60s FX-shield lock.
  const [convQuote, setConvQuote] = useState<FxQuoteResponse | null>(null)
  const [convQuoteLoading, setConvQuoteLoading] = useState(false)
  const [convQuoteError, setConvQuoteError] = useState('')
  const [convAttempt, setConvAttempt] = useState(0)
  const [convShield, setConvShield] = useState<ShieldDTO | null>(null)
  const [convShieldExpired, setConvShieldExpired] = useState(false)

  // Statement / transactions state.
  const [txs, setTxs] = useState<TransactionDTO[]>([])
  const [receiptsByRef, setReceiptsByRef] = useState<Record<string, ReceiptDTO>>({})
  const [txLoading, setTxLoading] = useState(true)
  const [txError, setTxError] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [currencyFilter, setCurrencyFilter] = useState('')
  const [dateFilter, setDateFilter] = useState('')

  const modal = useRef<HTMLDialogElement>(null)
  const lockRef = useRef(false)
  const modalTitleId = useId()

  const statement = page === '#statement'
  const add = kind === 'Add money'
  const swap = kind === 'Convert'
  const amountMinor = parseMinorBigInt(value, code)
  const balanceMinor = balances ? (balances[code] ?? 0) : 0
  const short = !add && amountMinor > 0n && amountMinor > BigInt(balanceMinor)

  const loadStatement = useCallback(async (signal?: AbortSignal) => {
    setTxLoading(true)
    setTxError('')
    try {
      const [txRes, rcpRes] = await Promise.all([
        meshApi.transactions({ limit: 100 }, signal),
        meshApi.receipts.list({ limit: 100 }, signal),
      ])
      setTxs(txRes.transactions)
      const map: Record<string, ReceiptDTO> = {}
      for (const r of rcpRes.receipts) {
        map[r.relatedRef] = r
        if (r.payload && typeof r.payload.journalId === 'string') {
          map[r.payload.journalId] = r
        }
        if (r.receiptRef) {
          map[r.receiptRef] = r
        }
      }
      setReceiptsByRef(map)
    } catch (err) {
      if (isAbortError(err)) return
      setTxError(toFriendlyError(err, 'Could not load wallet statement.'))
    } finally {
      setTxLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadStatement(controller.signal)
    return () => controller.abort()
  }, [loadStatement])

  // Live quote preview inside Convert dialog when pair bridges corridor <-> INR.
  const quoteCorridor: CorridorCurrency | null =
    code === 'INR' && to !== 'INR'
      ? (to as CorridorCurrency)
      : to === 'INR' && code !== 'INR'
        ? (code as CorridorCurrency)
        : null
  const quoteDirection = code === 'INR' ? 'INR_TO_FOREIGN' : 'FOREIGN_TO_INR'

  useEffect(() => {
    if (!swap || !quoteCorridor || amountMinor <= 0n || !modalOpen) {
      setConvQuote(null)
      setConvQuoteError('')
      return
    }
    const controller = new AbortController()
    let active = true
    setConvQuoteLoading(true)
    setConvQuoteError('')
    const timer = setTimeout(() => {
      meshApi.fx
        .quote(
          { corridor: quoteCorridor, direction: quoteDirection, amountMinor },
          controller.signal,
        )
        .then((res) => {
          if (active) setConvQuote(res)
        })
        .catch((err) => {
          if (!active || isAbortError(err)) return
          setConvQuote(null)
          setConvQuoteError(toFriendlyError(err, 'Could not fetch live conversion quote.'))
        })
        .finally(() => {
          if (active) setConvQuoteLoading(false)
        })
    }, 180)
    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [swap, quoteCorridor, quoteDirection, amountMinor, kind, modalOpen, convAttempt])

  // Fix F-22: NEVER call showModal() on an already-open dialog!
  function openModal(nextKind: 'Add money' | 'Withdraw' | 'Convert') {
    setKind(nextKind)
    setModalError('')
    setConvShield(null)
    setConvShieldExpired(false)
    if (!value) {
      setValue(quickAmountFor(code, markets))
    }
    if (nextKind === 'Convert' && code === to) {
      setTo(code === 'INR' ? 'AED' : 'INR')
    }
    lockRef.current = false
    setModalOpen(true)
    if (modal.current && !modal.current.open) {
      modal.current.showModal()
    }
  }

  function changeCurrency(next: CurrencyCode) {
    setCode(next)
    setConvShield(null)
    setConvShieldExpired(false)
    setModalError('')
    if (next === to) setTo(next === 'INR' ? 'AED' : 'INR')
  }

  async function lockConvertRate() {
    if (!quoteCorridor || amountMinor <= 0n || amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) return
    setBusy(true)
    setModalError('')
    setConvShieldExpired(false)
    try {
      const res = await meshApi.shields.create({
        corridor: quoteCorridor,
        direction: quoteDirection,
        amountMinor: Number(amountMinor),
      })
      setConvShield(res.shield)
    } catch (err) {
      setModalError(toFriendlyError(err, 'Could not lock FX rate.'))
    } finally {
      setBusy(false)
    }
  }

  async function submitModal() {
    if (lockRef.current || short || amountMinor <= 0n || amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) return
    lockRef.current = true
    setBusy(true)
    setModalError('')
    try {
      const amt = Number(amountMinor)
      let nextNotice = ''
      if (add) {
        await meshApi.wallet.topup({ currency: code, amountMinor: amt })
        nextNotice = `Added ${formatMoneyExact(amt, code)} (simulated).`
      } else if (kind === 'Withdraw') {
        await meshApi.wallet.withdraw({ currency: code, amountMinor: amt })
        nextNotice = `Withdrew ${formatMoneyExact(amt, code)} (simulated).`
      } else if (convShield && !convShieldExpired && convShield.status === 'active') {
        const res = await meshApi.shields.confirm(convShield.quoteRef)
        nextNotice = `Converted ${formatMoneyExact(res.inputAmountMinor, res.fromCurrency)} → ${formatMoneyExact(res.netOutputMinor, res.toCurrency)} at locked rate.`
      } else {
        const res = await meshApi.wallet.convert({
          fromCurrency: code,
          toCurrency: to,
          amountMinor: amt,
        })
        nextNotice = `Converted ${formatMoneyExact(res.inputAmountMinor, res.fromCurrency)} → ${formatMoneyExact(res.netOutputMinor, res.toCurrency)}.`
      }
      await Promise.all([refreshWallet(), loadStatement()])
      setNotice(nextNotice)
      setConvShield(null)
      modal.current?.close()
    } catch (err) {
      const msg = toFriendlyError(err, 'Could not update wallet. Please retry.')
      if (msg.toLowerCase().includes('expired')) setConvShieldExpired(true)
      setModalError(msg)
    } finally {
      setBusy(false)
      lockRef.current = false
    }
  }

  // Exact BigInt total INR equivalent across all currencies using live corridor rates.
  const totalInrMinor = (() => {
    if (!balances) return 0n
    let sum = BigInt(balances.INR ?? 0)
    for (const m of markets) {
      const foreign = BigInt(balances[m.currency] ?? 0)
      if (foreign > 0n) {
        sum += convertByRateScaledBigInt(foreign, BigInt(m.indicativeInrRateScaled))
      }
    }
    return sum
  })()

  const filteredTxs = txs.filter((t) => {
    if (typeFilter && t.type !== typeFilter) return false
    if (dateFilter && formatUtcDate(t.createdAt) !== dateFilter) return false
    if (currencyFilter && !t.entries.some((e) => e.currency === currencyFilter)) return false
    return true
  })

  function downloadCsv() {
    const header = ['Timestamp UTC', 'Reference ID', 'Type', 'Corridor', 'Amount Summary', 'Memo']
    const rows = filteredTxs.map((t) => [
      t.createdAt,
      t.referenceId,
      t.type,
      t.corridor ?? '',
      summarizeTx(t, user.id).tokens.join(' / '),
      t.memo,
    ])
    const csv = [header, ...rows].map((r) => r.map(formatCsvSafe).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'paytm-mesh-statement.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1500)
  }

  function renderActivityList(items: TransactionDTO[]) {
    if (txLoading && txs.length === 0) {
      return (
        <div role="status" aria-busy="true" className="py-4">
          <div className="skeletonLine w60" />
          <div className="skeletonLine w40" />
          <div className="skeletonLine w60" />
        </div>
      )
    }
    if (txError) {
      return (
        <div className="inlineAlert" role="alert">
          <span>{txError}</span>
          <button type="button" className="fxRetryBtn" onClick={() => void loadStatement()}>
            <RefreshCw size={13} />
            Retry
          </button>
        </div>
      )
    }
    if (items.length === 0) {
      return (
        <p className="summary">
          No matching ledger entries yet. Try adjusting your filters or adding simulated funds.
        </p>
      )
    }
    return (
      <div>
        {items.map((t) => {
          const sum = summarizeTx(t, user.id)
          const rcp =
            receiptsByRef[t.referenceId] ||
            receiptsByRef[t.journalId] ||
            (t.metadata && typeof t.metadata.receiptRef === 'string'
              ? receiptsByRef[t.metadata.receiptRef]
              : undefined)
          return (
            <div className="activity" key={t.journalId}>
              <span className="roundIcon" aria-hidden="true">
                {sum.negative ? <ArrowUpRight size={18} /> : <ArrowDownLeft size={18} />}
              </span>
              <div className="grow">
                <b className="capitalize">{t.type}</b>
                <small className="block">
                  {formatUtcTimestamp(t.createdAt)} · {shortRef(t.referenceId, 18)}
                </small>
                {rcp && (
                  <div className="mt-1">
                    <a
                      className="receiptMiniLink"
                      href={meshApi.receipts.pageUrl(rcp.receiptRef)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={11} aria-hidden="true" /> Receipt
                    </a>
                    <a
                      className="receiptMiniLink"
                      href={meshApi.receipts.pdfUrl(rcp.receiptRef)}
                    >
                      <Download size={11} aria-hidden="true" /> PDF
                    </a>
                  </div>
                )}
              </div>
              <div className="max-w-[52%] text-right">
                <b className="amtList">
                  {sum.tokens.map((tok, i) => (
                    <span className="amtToken" key={tok + i}>
                      {i > 0 && <span className="amtSep"> / </span>}
                      {tok}
                    </span>
                  ))}
                </b>
                {t.memo && <small className="block">{t.memo}</small>}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <main id="main-content" tabIndex={-1} className="desk">
      <div className="titleRow">
        <h1>{statement ? 'Wallet statement' : 'My wallet'}</h1>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="outlineBtn"
            onClick={() => void Promise.all([refreshWallet(), loadStatement()])}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh
          </button>
          <a className="outlineBtn" href={statement ? '#wallet' : '#statement'}>
            {statement ? 'Back to wallet' : 'View statement →'}
          </a>
        </div>
      </div>

      <div className="mb-4">
        <FxRateStrip
          corridor={market.currency}
          rate={market.indicativeInrRate}
          peg={market.peg}
          fx={fx}
          onRetry={onRefreshFx}
          compact
        />
      </div>

      {statement ? (
        <section className="card">
          <div className="filters mb-3">
            <select
              aria-label="Filter by type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="">All types</option>
              {[...new Set(txs.map((t) => t.type))].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <input
              aria-label="Filter by UTC date"
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
            />
            <select
              aria-label="Filter by currency"
              value={currencyFilter}
              onChange={(e) => setCurrencyFilter(e.target.value)}
            >
              <option value="">All currencies</option>
              {ALL_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="outlineBtn"
              onClick={() => {
                setTypeFilter('')
                setDateFilter('')
                setCurrencyFilter('')
              }}
            >
              Clear
            </button>
            <button type="button" className="cta" onClick={downloadCsv}>
              <Download size={16} aria-hidden="true" />
              CSV
            </button>
            <button type="button" className="outlineBtn" onClick={() => window.print()}>
              <Printer size={16} aria-hidden="true" />
              Print
            </button>
          </div>
          {renderActivityList(filteredTxs)}
        </section>
      ) : (
        <>
          <div className="columns">
            <section className="card midnight moneyHero">
              <span className="eyebrow">
                <WalletCards size={18} aria-hidden="true" />
                LEDGER-DERIVED BALANCE · SIMULATED
              </span>
              {walletLoading && !balances ? (
                <div className="my-4" role="status" aria-busy="true">
                  <div className="skeletonLine w60" />
                </div>
              ) : walletError ? (
                <div className="inlineAlert" role="alert">
                  <span>{walletError}</span>
                  <button type="button" className="fxRetryBtn" onClick={() => void refreshWallet()}>
                    Retry
                  </button>
                </div>
              ) : (
                <>
                  <h1>{formatMoneyExact(totalInrMinor, 'INR')}</h1>
                  <p>{formatMoneyExact(balanceMinor, code)} available ({code})</p>
                </>
              )}
              <div className="mt-6 flex flex-wrap gap-2">
                {(['Add money', 'Withdraw', 'Convert'] as const).map((n) => (
                  <button
                    type="button"
                    key={n}
                    className="outlineBtn"
                    style={{ color: '#002970' }}
                    onClick={() => openModal(n)}
                  >
                    {n === 'Add money' ? (
                      <Plus size={16} aria-hidden="true" />
                    ) : n === 'Withdraw' ? (
                      <ArrowUpRight size={16} aria-hidden="true" />
                    ) : (
                      <ArrowLeftRight size={16} aria-hidden="true" />
                    )}
                    {n}
                  </button>
                ))}
              </div>
              <p className="mt-4 text-sm" role="status">
                {notice || 'Balances derive strictly from immutable double-entry ledger rows.'}
              </p>
            </section>

            <section className="card">
              <h2>Your balances</h2>
              {ALL_CURRENCIES.map((c) => {
                const m = markets.find((x) => x.currency === c)
                return (
                  <button
                    type="button"
                    className="currencyRow"
                    key={c}
                    aria-pressed={code === c}
                    onClick={() => {
                      changeCurrency(c)
                      setNotice('')
                    }}
                  >
                    <span
                      className={'flag ' + (c === 'INR' ? 'india' : flagClassForCorridor(c))}
                      aria-hidden="true"
                    />
                    <strong>{c}</strong>
                    <span className="grow text-left text-xs text-slate-600">
                      {c === 'INR' ? 'India (home)' : m ? `1 ${c} = ₹${m.indicativeInrRate}` : c}
                    </span>
                    <b>{balances ? formatMinorNumber(balances[c] ?? 0, c) : '—'}</b>
                  </button>
                )
              })}
            </section>
          </div>

          <section className="card mt-5">
            <div className="mb-2 flex items-center justify-between">
              <h2>Recent activity</h2>
              <a href="#statement">View all →</a>
            </div>
            {renderActivityList(txs.slice(0, 6))}
          </section>
        </>
      )}

      <dialog
        ref={modal}
        aria-labelledby={modalTitleId}
        onClose={() => setModalOpen(false)}
        onClick={(e) => {
          if (e.target === modal.current && !busy) modal.current.close()
        }}
      >
        <div className="formBox" style={{ padding: '24px' }}>
          <div className="flex items-center justify-between gap-4">
            <h2 id={modalTitleId} style={{ margin: 0 }}>
              {kind}
            </h2>
            <button
              type="button"
              aria-label="Close"
              disabled={busy}
              onClick={() => modal.current?.close()}
            >
              <X size={18} />
            </button>
          </div>
          <p className="muted">Simulated ledger action · No real bank details needed</p>

          <label>
            Currency
            <select
              value={code}
              onChange={(e) => changeCurrency(e.target.value as CurrencyCode)}
            >
              {ALL_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label>
            Amount ({formatMoneyExact(balanceMinor, code)} available)
            <input
              inputMode="decimal"
              value={value}
              onChange={(e) => {
                setValue(e.target.value)
                setConvShield(null)
                setModalError('')
              }}
            />
          </label>

          <div className="mt-3 flex flex-wrap gap-2">
            {[1, 2, 5].map((mult) => {
              const base = parseMinorBigInt(quickAmountFor(code, markets), code) * BigInt(mult)
              const formatted = formatMinorNumber(base, code)
              return (
                <button
                  type="button"
                  key={mult}
                  className="outlineBtn"
                  onClick={() => {
                    setValue(formatted)
                    setConvShield(null)
                  }}
                >
                  {formatted}
                </button>
              )
            })}
          </div>

          {swap && (
            <>
              <label>
                Convert to
                <select
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value as CurrencyCode)
                    setConvShield(null)
                  }}
                >
                  {ALL_CURRENCIES.filter((c) => c !== code).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              {quoteCorridor && convQuote && !convShield && (
                <>
                  <WhyThisPrice
                    breakdown={convQuote.whyThisPrice}
                    fromCurrency={convQuote.inputCurrency}
                    toCurrency={convQuote.outputCurrency}
                    settlementFeeMinor={convQuote.settlementFeeMinor}
                    settlementFeeCurrency={convQuote.settlementFeeCurrency}
                    netOutputMinor={convQuote.netOutputMinor}
                    expandedDefault={false}
                  />
                  <div className="mt-2">
                    <button
                      type="button"
                      className="outlineBtn"
                      disabled={busy || short || amountMinor <= 0n}
                      onClick={() => void lockConvertRate()}
                    >
                      <ShieldCheck size={15} aria-hidden="true" />
                      Lock rate (60s FX shield)
                    </button>
                  </div>
                </>
              )}

              {quoteCorridor && convQuoteLoading && !convQuote && (
                <div className="mt-2 skeletonLine w60" role="status" aria-busy="true" />
              )}

              {quoteCorridor && convQuoteError && (
                <div className="inlineAlert" role="alert">
                  <span>{convQuoteError}</span>
                  <button
                    type="button"
                    className="fxRetryBtn"
                    onClick={() => setConvAttempt((n) => n + 1)}
                  >
                    <RefreshCw size={13} />
                    Retry
                  </button>
                </div>
              )}

              {convShield && (
                <RateLockTimer
                  shield={convShield}
                  onConfirm={() => void submitModal()}
                  onRequote={() => void lockConvertRate()}
                  confirming={busy}
                  requoting={busy}
                  expiredOverride={convShieldExpired}
                  confirmLabel="Confirm convert at locked rate"
                />
              )}

              {!quoteCorridor && amountMinor > 0n && (
                <p className="inlineInfo">
                  Cross-corridor conversion ({code} → {to}) bridges live via USD on the server with
                  a 0.40% netting fee.
                </p>
              )}
            </>
          )}

          {amountMinor <= 0n ? (
            <p role="alert">Enter a positive amount with up to two decimal places.</p>
          ) : short ? (
            <div role="alert" className="inlineAlert">
              <span>Not enough {code}.</span>{' '}
              <button
                type="button"
                className="linkBtn"
                onClick={() => openModal('Add money')}
              >
                Add money
              </button>
            </div>
          ) : null}

          {modalError && <p role="alert">{modalError}</p>}

          {!(swap && convShield) && (
            <button
              type="button"
              className="run"
              disabled={busy || short || amountMinor <= 0n}
              onClick={() => void submitModal()}
            >
              {busy ? 'Saving…' : `Confirm ${kind.toLowerCase()}`}
            </button>
          )}

          <button
            type="button"
            className="mx-auto mt-3"
            disabled={busy}
            onClick={() => modal.current?.close()}
          >
            Cancel
          </button>
        </div>
      </dialog>
    </main>
  )
}
