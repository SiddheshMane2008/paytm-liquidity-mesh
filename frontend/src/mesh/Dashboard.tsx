import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, Layers, Plus, RefreshCw, ShieldCheck, X } from 'lucide-react'
import {
  isAbortError,
  meshApi,
  toFriendlyError,
  type AuthUser,
  type CorridorDTO,
  type FxMeta,
  type OrderDTO,
  type OwnMatchDTO,
  type PoolDTO,
  type TransactionDTO,
} from './api'
import {
  formatBpsPercent,
  formatMinorNumber,
  formatMoneyExact,
  formatUtcTimestamp,
  parseMinorBigInt,
  shortRef,
} from './amounts'
import { FxRateStrip, JargonHint, RateHistoryChart } from './FxWidgets'
import { Line } from './Transfer'

export default function Dashboard({
  market: c,
  user,
  fx,
  onRefreshFx,
  refreshWallet,
}: {
  market: CorridorDTO
  user: AuthUser | null
  fx: FxMeta | null
  onRefreshFx: () => void
  refreshWallet: () => Promise<void>
}) {
  const code = c.currency
  const [pool, setPool] = useState<PoolDTO | null>(null)
  const [orders, setOrders] = useState<OrderDTO[]>([])
  const [txs, setTxs] = useState<TransactionDTO[]>([])
  const [matches, setMatches] = useState<OwnMatchDTO[]>([])
  const [spikeMultiplier, setSpikeMultiplier] = useState<1 | 2 | 3>(1)

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [historyToken, setHistoryToken] = useState(0)

  const [side, setSide] = useState<'FOREIGN' | 'INR'>('INR')
  const [rawAmount, setRawAmount] = useState('5,00,000')

  const reqSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const lockRef = useRef(false)

  const load = useCallback(
    async (nextSpike: 1 | 2 | 3 = spikeMultiplier) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const seq = ++reqSeqRef.current
      setLoading(true)
      setError('')

      try {
        const poolRes = await meshApi.pools(
          { corridor: code, spikeMultiplier: nextSpike },
          controller.signal,
        )
        if (seq !== reqSeqRef.current) return
        setPool(poolRes.pools[0] ?? null)

        if (user) {
          const [ordRes, txRes] = await Promise.all([
            meshApi.orders.list({ corridor: code, limit: 50 }, controller.signal),
            meshApi.transactions({ corridor: code, limit: 30 }, controller.signal),
          ])
          if (seq !== reqSeqRef.current) return
          setOrders(ordRes.orders)
          setTxs(txRes.transactions)
          setMatches(txRes.matches)
        } else {
          setOrders([])
          setTxs([])
          setMatches([])
        }
      } catch (err) {
        if (isAbortError(err) || seq !== reqSeqRef.current) return
        setError(toFriendlyError(err, 'Could not load corridor pools and queues.'))
      } finally {
        if (seq === reqSeqRef.current) setLoading(false)
      }
    },
    [code, user, spikeMultiplier],
  )

  useEffect(() => {
    setRawAmount(side === 'INR' ? '5,00,000' : c.exampleForeign)
  }, [code, c.exampleForeign, side])

  useEffect(() => {
    void load(spikeMultiplier)
    return () => abortRef.current?.abort()
  }, [load, spikeMultiplier])

  const inputCurrency = side === 'INR' ? 'INR' : code
  const amountMinor = parseMinorBigInt(rawAmount, inputCurrency)

  async function addOrder() {
    if (!user || lockRef.current || amountMinor <= 0n || amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) return
    lockRef.current = true
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const created = await meshApi.orders.create({
        corridor: code,
        side,
        amountMinor: Number(amountMinor),
      })
      setStatus(`Order queued (${created.order.orderRef.slice(0, 14)}…).`)
      await Promise.all([load(), refreshWallet()])
    } catch (err) {
      setError(toFriendlyError(err, 'Could not add order. Check your wallet balance and retry.'))
    } finally {
      setBusy(false)
      lockRef.current = false
    }
  }

  async function matchOldest() {
    if (!user || lockRef.current) return
    lockRef.current = true
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const res = await meshApi.orders.match(code)
      const totalMatched = res.matches.reduce((s, m) => s + m.matchedInrMinor, 0)
      setStatus(
        res.matchCount > 0
          ? `Matched ${res.matchCount} pair${res.matchCount === 1 ? '' : 's'} totaling ${formatMoneyExact(totalMatched, 'INR')} (oldest first).`
          : 'Waiting for a compatible order on the opposite side.',
      )
      await Promise.all([load(), refreshWallet()])
    } catch (err) {
      setError(toFriendlyError(err, 'Could not run FIFO matching. Please retry.'))
    } finally {
      setBusy(false)
      lockRef.current = false
    }
  }

  async function cancelOrder(orderRef: string) {
    if (!user || lockRef.current) return
    lockRef.current = true
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const res = await meshApi.orders.cancel(orderRef)
      setStatus(
        `Cancelled ${orderRef.slice(0, 14)}… · Refunded ${formatMoneyExact(res.refundMinor, res.refundCurrency)}.`,
      )
      await Promise.all([load(), refreshWallet()])
    } catch (err) {
      setError(toFriendlyError(err, 'Could not cancel order.'))
    } finally {
      setBusy(false)
      lockRef.current = false
    }
  }

  const pendingOrders = orders.filter((o) => o.status === 'open' || o.status === 'partial')
  const foreignLane = pendingOrders.filter((o) => o.side === 'FOREIGN')
  const inrLane = pendingOrders.filter((o) => o.side === 'INR')
  const preview = pool?.paydaySpikePreview
  const demandPct =
    pool && pool.paydaySpikePreview
      ? Math.max(0, Math.min(100, 100 - pool.paydaySpikePreview.coveragePercent))
      : 0

  return (
    <main id="main-content" tabIndex={-1} className="desk">
      <div className="titleRow">
        <div>
          <h1>Corridor dashboard</h1>
          <p className="muted">
            {c.name} ↔ India · {c.rail} + UPI · {c.phase} · {c.partnerLabel || 'Local partner rails'} · Simulated
          </p>
        </div>
        <button
          type="button"
          className="outlineBtn"
          disabled={loading || busy}
          onClick={() => {
            onRefreshFx()
            setHistoryToken((n) => n + 1)
            void load()
          }}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {loading ? 'Updating…' : 'Refresh'}
        </button>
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

      {error && (
        <div className="inlineAlert mb-4" role="alert">
          <span>{error}</span>
          <button type="button" className="fxRetryBtn" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}

      {loading && !pool ? (
        <section className="card" role="status" aria-busy="true">
          <div className="skeletonLine w60" />
          <div className="skeletonLine w40" />
          <p className="muted mt-2">Loading server-derived pools and order queues…</p>
        </section>
      ) : pool ? (
        <>
          <section className="card midnight metrics">
            <div>
              <span className="eyebrow">
                <Layers size={16} aria-hidden="true" />
                {c.name} pool ({code})
              </span>
              <h2>{formatMoneyExact(pool.foreignPoolMinor, code)}</h2>
              <small className="!text-sky-200">
                Escrow: {formatMoneyExact(pool.escrowForeignMinor, code)}
              </small>
            </div>
            <div>
              <span className="eyebrow">
                <Layers size={16} aria-hidden="true" />
                India pool (INR)
              </span>
              <h2>{formatMoneyExact(pool.indiaPoolMinor, 'INR')}</h2>
              <small className="!text-sky-200">
                Escrow: {formatMoneyExact(pool.escrowIndiaMinor, 'INR')}
              </small>
            </div>
            <div>
              <span className="eyebrow">
                <ShieldCheck size={17} aria-hidden="true" />
                Treasury buffer · {preview?.coveragePercent ?? 100}% covered
              </span>
              <progress
                value={spikeMultiplier > 1 ? demandPct : Math.min(100, pool.openOrderCount * 10)}
                max={100}
                aria-label="Treasury buffer stress pressure"
              />
              <div>
                Available: {formatMoneyExact(pool.treasuryBufferMinor, 'INR')}
                {spikeMultiplier > 1 && preview && (
                  <>
                    {' '}
                    · {spikeMultiplier}× spike demand:{' '}
                    {formatMoneyExact(preview.projectedDemandInrMinor, 'INR')}
                    {!preview.covered && (
                      <>
                        {' '}
                        (shortfall {formatMoneyExact(preview.bufferShortfallInrMinor, 'INR')})
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                className="outlineBtn"
                disabled={loading}
                onClick={() => setSpikeMultiplier((m) => (m === 1 ? 3 : 1))}
              >
                {spikeMultiplier > 1 ? 'End payday spike (1×)' : 'Simulate payday spike (3×)'}
              </button>
              <span className="text-[11px] text-sky-200">
                Server stress preview · read-only
              </span>
            </div>
          </section>

          <RateHistoryChart corridor={code} refreshToken={historyToken} />

          <div className="columns mt-5">
            <section className="card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2>Waiting orders</h2>
                <span className="eyebrow">
                  <JargonHint
                    term="FIFO"
                    hint="First-In, First-Out: oldest compatible orders match first; partial fills retain queue priority."
                  />{' '}
                  · oldest first
                </span>
              </div>
              <p className="muted">
                The oldest unpaid order stays at the head of its lane, even after partial matching.
                Counterparty identifiers remain redacted.
              </p>

              <div className="my-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  { label: `${code} lane`, cur: code, items: foreignLane },
                  { label: 'INR lane', cur: 'INR', items: inrLane },
                ].map((lane) => (
                  <div className="queueLane" style={{ height: 'auto', minHeight: '140px', maxHeight: '260px' }} key={lane.label}>
                    <b>
                      {lane.label} · {lane.items.length} waiting
                    </b>
                    {lane.items.length === 0 && <p className="muted">Queue clear</p>}
                    {lane.items.map((o, i) => (
                      <div className="orderRow" key={o.orderRef}>
                        <div className="orderRowTop">
                          <strong>
                            {i + 1}. {formatMoneyExact(o.originalAmountMinor, lane.cur)}
                          </strong>
                          {user && (
                            <button
                              type="button"
                              className="miniCancelBtn"
                              disabled={busy}
                              aria-label={`Cancel order ${o.orderRef}`}
                              onClick={() => void cancelOrder(o.orderRef)}
                            >
                              <X size={11} aria-hidden="true" />
                              Cancel
                            </button>
                          )}
                        </div>
                        <small>
                          #{o.fifoSeq} · {o.status} · {shortRef(o.orderRef, 14)}
                        </small>
                        <small>
                          {o.side === 'FOREIGN'
                            ? `${formatMoneyExact(o.remainingForeignMinor, code)} left (INR equiv. ${formatMoneyExact(o.remainingInrMinor, 'INR')})`
                            : `${formatMoneyExact(o.remainingInrMinor, 'INR')} left`}
                        </small>
                      </div>
                    ))}
                  </div>
                ))}
              </div>

              {user ? (
                <>
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="w-32">
                      Side
                      <select
                        value={side}
                        onChange={(e) => setSide(e.target.value === 'FOREIGN' ? 'FOREIGN' : 'INR')}
                      >
                        <option value="INR">INR</option>
                        <option value="FOREIGN">{code}</option>
                      </select>
                    </label>
                    <label className="grow">
                      Order amount ({inputCurrency})
                      <input
                        inputMode="decimal"
                        value={rawAmount}
                        onChange={(e) => setRawAmount(e.target.value)}
                        onBlur={() => {
                          if (amountMinor > 0n) setRawAmount(formatMinorNumber(amountMinor, inputCurrency))
                        }}
                      />
                    </label>
                  </div>
                  {amountMinor <= 0n && (
                    <p role="alert">Enter a positive amount with up to two decimals.</p>
                  )}
                  <div className="mt-4 flex flex-wrap gap-3">
                    <button
                      type="button"
                      className="cta"
                      disabled={busy || amountMinor <= 0n}
                      onClick={() => void addOrder()}
                    >
                      <Plus size={17} aria-hidden="true" />
                      Add escrowed order
                    </button>
                    <button
                      type="button"
                      className="outlineBtn"
                      disabled={busy}
                      onClick={() => void matchOldest()}
                    >
                      <ArrowLeftRight size={17} aria-hidden="true" />
                      Match oldest
                    </button>
                  </div>
                  <p className="muted mt-2" role="status">
                    {status || 'Adding an order escrows funds from your server wallet (cancellable before match).'}
                  </p>
                </>
              ) : (
                <div className="inlineInfo">
                  Showing public pool totals.{' '}
                  <a className="font-semibold underline" href="#login">
                    Log in
                  </a>{' '}
                  to inspect your queue, add orders, or run FIFO matching.
                </div>
              )}
            </section>

            <section className="card">
              <h2>Ledger &amp; match history</h2>
              <p className="muted">
                Own entries &amp; redacted matches · {code} / INR · UTC timestamps
              </p>
              <div className="history">
                {!user ? (
                  <p className="summary">Sign in to view your personal corridor ledger activity.</p>
                ) : txs.length === 0 && matches.length === 0 ? (
                  <p className="summary">
                    No activity on the {code} corridor yet. Queue an order or try a simulated transfer.
                  </p>
                ) : (
                  <>
                    {matches.map((m) => (
                      <div className="activity" key={m.matchRef}>
                        <span className="roundIcon" aria-hidden="true">
                          <ArrowLeftRight size={18} />
                        </span>
                        <div className="grow">
                          <b>Local FIFO match ({m.roleInMatch})</b>
                          <small className="block">
                            {formatUtcTimestamp(m.createdAt)} · Own order: {shortRef(m.ownOrderRef, 16)}
                          </small>
                        </div>
                        <div className="text-right">
                          <b>{formatMoneyExact(m.matchedInrMinor, 'INR')}</b>
                          <small className="block">Fee: {formatMoneyExact(m.feeInrMinor, 'INR')}</small>
                        </div>
                      </div>
                    ))}
                    {txs.map((t) => (
                      <div className="activity" key={t.journalId}>
                        <span className="roundIcon" aria-hidden="true">
                          <Layers size={16} />
                        </span>
                        <div className="grow">
                          <b className="capitalize">{t.type}</b>
                          <small className="block">
                            {formatUtcTimestamp(t.createdAt)} · {shortRef(t.referenceId, 16)}
                          </small>
                        </div>
                        <small className="max-w-[48%] text-right">{t.memo || t.corridor}</small>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </section>
          </div>
        </>
      ) : null}

      <div className="columns mt-5">
        <section className="card">
          <h2>Why Paytm — FY26 Moat</h2>
          <p className="muted">
            Source: Paytm FY26 Annual Report &amp; Q2 FY27 Earnings Release
          </p>
          <div className="moatGrid">
            <div className="moatStat">
              <strong>4.5 Cr+</strong>
              <span>MSME merchants</span>
            </div>
            <div className="moatStat">
              <strong>1.64 Cr</strong>
              <span>Soundbox devices (live cash-flow credit telemetry)</span>
            </div>
            <div className="moatStat">
              <strong>₹8,437 Cr</strong>
              <span>FY26 revenue</span>
            </div>
            <div className="moatStat">
              <strong>₹552 Cr</strong>
              <span>FY26 PAT</span>
            </div>
            <div className="moatStat">
              <strong>₹7.1L Cr</strong>
              <span>Quarterly GMV</span>
            </div>
          </div>
          <div className="mt-4 space-y-1 text-xs text-slate-700">
            <Line
              name="Revenue model"
              value={`Netting ${formatBpsPercent(c.feeBps)} · Invoice 1.50% · Soundbox SaaS & Local Float`}
            />
            <Line
              name="Rollout partners"
              value="UAE: Tier-1 UAE bank partner · SG: Funding Societies · GCC/ID: local telco JVs"
            />
          </div>
        </section>

        <section className="card">
          <h2>Risks we manage</h2>
          <p className="muted">Key operational, regulatory, and credit exposures</p>
          <div className="riskList">
            <div className="riskItem">
              <strong>Corridor imbalance:</strong> Payday spikes can drain one local pool; a
              dedicated treasury buffer absorbs directional gaps.
            </div>
            <div className="riskItem">
              <strong>Regulatory hurdles:</strong> Cross-border flows require{' '}
              <JargonHint
                term="RBI PA-CB"
                hint="Reserve Bank of India Payment Aggregator – Cross Border authorization."
              />{' '}
              and UAE Central Bank / local corridor licenses.
            </div>
            <div className="riskItem">
              <strong>Credit default risk:</strong> Late or missed export buyer payments directly
              affect the 9–11% NRI export-invoice yield.
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}
