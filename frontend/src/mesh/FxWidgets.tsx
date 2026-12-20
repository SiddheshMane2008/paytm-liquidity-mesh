import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Clock3, ExternalLink, Info, RefreshCw, ShieldCheck, TrendingDown } from 'lucide-react'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_DISCLAIMER,
  FX_LOCK_NOTE,
} from '@/lib/fx-constants'
import {
  isAbortError,
  meshApi,
  toFriendlyError,
  type CorridorCurrency,
  type FxHistoryPoint,
  type FxHistoryResponse,
  type FxMeta,
  type PegMetadata,
  type ShieldDTO,
  type WhyThisPriceBreakdown,
} from './api'
import { formatBpsPercent, formatMoneyExact, formatUtcDateTimeSeconds, formatUtcTimestamp } from './amounts'

export function JargonHint({ term, hint }: { term: string; hint: string }) {
  const tipId = useId()
  return (
    <span className="jargonHint" tabIndex={0} aria-describedby={tipId}>
      {term}
      <Info size={12} aria-hidden="true" />
      <span id={tipId} className="jargonBubble" role="tooltip">
        {hint}
      </span>
    </span>
  )
}

export function FxRateStrip({
  corridor,
  rate,
  peg,
  fx,
  loading = false,
  error = '',
  onRetry,
  compact = false,
}: {
  corridor: CorridorCurrency
  rate: string
  peg: PegMetadata
  fx: FxMeta | null
  loading?: boolean
  error?: string
  onRetry?: () => void
  compact?: boolean
}) {
  const isStale = Boolean(fx?.stale)
  const attrLabel = fx?.attributionLabel || FX_ATTRIBUTION_LABEL
  const attrUrl = fx?.attributionUrl || FX_ATTRIBUTION_URL
  const disclaimer = fx?.disclaimer || FX_DISCLAIMER

  if (loading && !rate) {
    return (
      <div className={`fxStrip ${compact ? 'compact' : ''}`} aria-busy="true" role="status">
        <span className="skeletonLine w40" />
        <span className="skeletonLine w25" />
      </div>
    )
  }

  if (error) {
    return (
      <div className={`fxStrip fxStripError ${compact ? 'compact' : ''}`} role="alert">
        <AlertTriangle size={15} aria-hidden="true" />
        <span>{error}</span>
        {onRetry && (
          <button type="button" className="fxRetryBtn" onClick={onRetry}>
            <RefreshCw size={13} />
            Retry
          </button>
        )}
      </div>
    )
  }

  return (
    <div className={`fxStrip ${isStale ? 'isStale' : ''} ${compact ? 'compact' : ''}`}>
      <div className="fxStripMain">
        <strong className="fxRateValue">
          1 {corridor} = ₹{rate}
        </strong>
        <span
          className={`pegBadge ${peg.type === 'fixed' ? 'isFixed' : 'isFloating'}`}
          title={peg.authority || 'Market floating rate bridged via USD'}
        >
          {peg.type === 'fixed'
            ? `Fixed USD peg ${peg.usdRate}`
            : 'Floating rate'}
        </span>
        {isStale && (
          <span className="staleBadge" role="status">
            <AlertTriangle size={12} aria-hidden="true" />
            Stale snapshot
          </span>
        )}
        <span className="indicativeLabel">{disclaimer}</span>
        {loading && (
          <span className="fxUpdatingPill" role="status" aria-busy="true">
            Updating…
          </span>
        )}
        {onRetry && (
          <button
            type="button"
            className="fxRefreshBtn"
            onClick={onRetry}
            aria-label="Refresh FX rates"
            title="Refresh FX rates"
          >
            <RefreshCw size={13} />
          </button>
        )}
      </div>
      <div className="fxStripMeta">
        <span>Provider as of: {formatUtcTimestamp(fx?.providerAsOf)}</span>
        <span aria-hidden="true">·</span>
        <span>Fetched: {formatUtcTimestamp(fx?.fetchedAt)}</span>
        <span aria-hidden="true">·</span>
        <span>
          Source:{' '}
          <a href={attrUrl} target="_blank" rel="noopener noreferrer">
            {attrLabel} <ExternalLink size={11} aria-hidden="true" />
          </a>
        </span>
        {isStale && (
          <>
            <span aria-hidden="true">·</span>
            <span className="staleHint">Showing last saved rate while live feed recovers.</span>
          </>
        )}
      </div>
    </div>
  )
}

export function WhyThisPrice({
  breakdown,
  fromCurrency,
  toCurrency,
  settlementFeeMinor,
  settlementFeeCurrency,
  netOutputMinor,
  mode = 'netting',
  invoiceGrossMinor,
  invoiceFeeMinor,
  invoiceNetMinor,
  invoiceFeeBps = 150,
  yieldBps = 1000,
  tenorDays = 30,
  projectedYieldMinor,
  expandedDefault = true,
}: {
  breakdown?: WhyThisPriceBreakdown | null
  fromCurrency?: string
  toCurrency?: string
  settlementFeeMinor?: number
  settlementFeeCurrency?: string
  netOutputMinor?: number
  mode?: 'netting' | 'invoice'
  invoiceGrossMinor?: number
  invoiceFeeMinor?: number
  invoiceNetMinor?: number
  invoiceFeeBps?: number
  yieldBps?: number
  tenorDays?: number
  projectedYieldMinor?: number
  expandedDefault?: boolean
}) {
  const [open, setOpen] = useState(expandedDefault)

  if (mode === 'invoice') {
    return (
      <section className="whyCard" aria-label="Invoice pricing breakdown">
        <div className="whyHeader">
          <div>
            <h3>Why this price</h3>
            <p>Export invoice origination pricing (separate from 0.40% FX netting spread).</p>
          </div>
          <span className="markupPill">Origination {formatBpsPercent(invoiceFeeBps)}</span>
        </div>
        <div className="whyRows">
          <div className="whyRow">
            <span>Invoice gross amount</span>
            <b>{invoiceGrossMinor !== undefined ? formatMoneyExact(invoiceGrossMinor, 'INR') : '—'}</b>
          </div>
          <div className="whyRow">
            <span>
              SMB origination fee ({formatBpsPercent(invoiceFeeBps)} ·{' '}
              <JargonHint term={`${invoiceFeeBps} bps`} hint="Basis points: 100 bps equals 1.00%." />)
            </span>
            <b>{invoiceFeeMinor !== undefined ? formatMoneyExact(invoiceFeeMinor, 'INR') : '—'}</b>
          </div>
          <div className="whyRow total">
            <span>Net credited to SMB INR wallet</span>
            <b>{invoiceNetMinor !== undefined ? formatMoneyExact(invoiceNetMinor, 'INR') : '—'}</b>
          </div>
          {projectedYieldMinor !== undefined && (
            <div className="whyRow yieldRow">
              <span>
                Separate NRI {tenorDays}-day yield ({formatBpsPercent(yieldBps)} p.a. simple)
              </span>
              <b>{formatMoneyExact(projectedYieldMinor, 'INR')}</b>
            </div>
          )}
        </div>
        <p className="whyNote">
          Simulated invoice credit · Simple interest is computed as principal × rate × {tenorDays}/365, separate from the {formatBpsPercent(invoiceFeeBps)} SMB origination fee.
        </p>
      </section>
    )
  }

  if (!breakdown) return null

  const maxBps = Math.max(breakdown.legacyFeeBps, 1)
  const bars = [
    {
      label: 'Paytm Mesh',
      bps: breakdown.feeBps,
      feeMinor: breakdown.feeMinor,
      eta: `${breakdown.etaSimulated} (sim)`,
      cls: 'paytmBar',
    },
    {
      label: 'Traditional SWIFT',
      bps: breakdown.swiftFeeBps,
      feeMinor: breakdown.swiftFeeMinor,
      eta: breakdown.swiftEta,
      cls: 'swift',
    },
    {
      label: 'Legacy remit wallet',
      bps: breakdown.legacyFeeBps,
      feeMinor: breakdown.legacyFeeMinor,
      eta: breakdown.legacyEta,
      cls: 'legacy',
    },
  ]

  return (
    <section className="whyCard" aria-label="Why this price breakdown">
      <button
        type="button"
        className="whyToggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <div>
          <h3>Why this price</h3>
          <p>
            Zero hidden FX markup · Save{' '}
            <strong>{formatMoneyExact(breakdown.savingsVsSwiftMinor, 'INR')}</strong> vs SWIFT
          </p>
        </div>
        <span className="markupPill">
          {formatBpsPercent(breakdown.hiddenMarkupBps)} FX markup
        </span>
      </button>

      {open && (
        <div className="whyBody">
          <div className="whyRows">
            <div className="whyRow">
              <span>Mid-market rate ({fromCurrency ?? 'FX'} → {toCurrency ?? 'INR'})</span>
              <b>{breakdown.midMarketRate}</b>
            </div>
            <div className="whyRow">
              <span>Rate applied (0.0% hidden FX markup)</span>
              <b>{breakdown.appliedRate}</b>
            </div>
            <div className="whyRow">
              <span>
                Netting fee ({formatBpsPercent(breakdown.feeBps)} ·{' '}
                <JargonHint term={`${breakdown.feeBps} bps`} hint="Basis points: 100 bps equals 1.00%." />)
              </span>
              <b>
                {settlementFeeMinor !== undefined && settlementFeeCurrency
                  ? formatMoneyExact(settlementFeeMinor, settlementFeeCurrency)
                  : formatMoneyExact(breakdown.feeMinor, 'INR')}
              </b>
            </div>
            <div className="whyRow total">
              <span>Net received</span>
              <b>
                {netOutputMinor !== undefined && toCurrency
                  ? formatMoneyExact(netOutputMinor, toCurrency)
                  : formatMoneyExact(breakdown.netMinor, 'INR')}
              </b>
            </div>
          </div>

          <div className="whyBars" aria-label="Fee comparison on INR equivalent">
            <div className="whyBarsTitle">
              INR equivalent comparison ({formatMoneyExact(breakdown.basisAmountMinor, 'INR')})
            </div>
            {bars.map((bar) => (
              <div className={`whyBarRow ${bar.cls}`} key={bar.label}>
                <span className="barLabel">{bar.label}</span>
                <span className="barPct">{formatBpsPercent(bar.bps)}</span>
                <div className="barTrack" aria-hidden="true">
                  <div
                    className="barFill"
                    style={{ width: `${Math.min(100, (bar.bps / maxBps) * 100)}%` }}
                  />
                </div>
                <b className="barFee">{formatMoneyExact(bar.feeMinor, 'INR')}</b>
                <span className="barEta">{bar.eta}</span>
              </div>
            ))}
          </div>

          <div className="whySavingsBox">
            <TrendingDown size={16} aria-hidden="true" />
            <span>
              You save <strong>{formatMoneyExact(breakdown.savingsVsSwiftMinor, 'INR')}</strong> vs
              SWIFT ({formatBpsPercent(breakdown.swiftFeeBps)}) and{' '}
              <strong>{formatMoneyExact(breakdown.savingsVsLegacyMinor, 'INR')}</strong> vs Legacy (
              {formatBpsPercent(breakdown.legacyFeeBps)}).
            </span>
          </div>
          <p className="whyNote">{breakdown.lockNote || FX_LOCK_NOTE}</p>
        </div>
      )}
    </section>
  )
}

export function RateLockTimer({
  shield,
  onConfirm,
  onRequote,
  confirming = false,
  requoting = false,
  confirmLabel = 'Confirm at locked rate',
  expiredOverride = false,
}: {
  shield: ShieldDTO
  onConfirm?: () => void
  onRequote: () => void
  confirming?: boolean
  requoting?: boolean
  confirmLabel?: string
  expiredOverride?: boolean
}) {
  // Anchor countdown strictly to server clock delta so client clock skew cannot extend locks.
  const serverOffsetRef = useRef<{ quoteRef: string; offsetMs: number }>({
    quoteRef: '',
    offsetMs: 0,
  })
  if (serverOffsetRef.current.quoteRef !== shield.quoteRef) {
    const serverMs = Date.parse(shield.serverNow)
    serverOffsetRef.current = {
      quoteRef: shield.quoteRef,
      offsetMs: Number.isFinite(serverMs) ? serverMs - Date.now() : 0,
    }
  }

  const expiresMs = Date.parse(shield.expiresAt)
  const calcRemaining = () => {
    if (expiredOverride || shield.status === 'expired' || !Number.isFinite(expiresMs)) return 0
    return Math.max(0, Math.ceil((expiresMs - (Date.now() + serverOffsetRef.current.offsetMs)) / 1000))
  }

  const [secondsLeft, setSecondsLeft] = useState<number>(calcRemaining)
  const [announcement, setAnnouncement] = useState('')
  const announcedRef = useRef<{ ref: string; marks: Set<string> }>({
    ref: '',
    marks: new Set(),
  })

  useEffect(() => {
    if (announcedRef.current.ref !== shield.quoteRef) {
      announcedRef.current = { ref: shield.quoteRef, marks: new Set() }
    }
    const update = () => {
      const next = calcRemaining()
      setSecondsLeft(next)
      const marks = announcedRef.current.marks
      if (shield.status === 'confirmed') {
        if (!marks.has('confirmed')) {
          marks.add('confirmed')
          setAnnouncement('Locked rate confirmed.')
        }
      } else if (next <= 0) {
        if (!marks.has('expired')) {
          marks.add('expired')
          setAnnouncement('Rate lock expired. Request a new quote to continue.')
        }
      } else if (next <= 15 && !marks.has('15s')) {
        marks.add('15s')
        setAnnouncement('15 seconds remaining on your FX-shield rate lock.')
      } else if (!marks.has('start')) {
        marks.add('start')
        setAnnouncement(`FX-shield rate locked for ${next} seconds at ${shield.appliedRate}.`)
      }
    }
    update()
    if (shield.status !== 'active' || expiredOverride) return
    const timer = setInterval(update, 250)
    return () => clearInterval(timer)
  }, [shield.quoteRef, shield.expiresAt, shield.status, expiredOverride])

  const expired = shield.status === 'expired' || expiredOverride || secondsLeft <= 0
  const pct = Math.max(0, Math.min(100, (secondsLeft / 60) * 100))

  return (
    <div
      className={`lockBox ${expired ? 'isExpired' : shield.status === 'confirmed' ? 'isConfirmed' : ''}`}
      role="timer"
      aria-label="FX-shield rate lock timer"
    >
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>

      <div className="lockTop">
        <div className="lockTitle">
          {expired ? (
            <AlertTriangle size={16} aria-hidden="true" />
          ) : (
            <ShieldCheck size={16} aria-hidden="true" />
          )}
          <span>
            {shield.status === 'confirmed'
              ? 'Locked rate executed'
              : expired
                ? 'Rate lock expired'
                : '60s FX-shield rate lock'}
          </span>
        </div>
        <span className="lockSeconds">
          <Clock3 size={14} aria-hidden="true" />
          {shield.status === 'confirmed'
            ? 'Confirmed'
            : expired
              ? '0s left'
              : `${secondsLeft}s remaining`}
        </span>
      </div>

      <div className="lockProgress" aria-hidden="true">
        <div className="lockProgressFill" style={{ width: `${shield.status === 'confirmed' ? 100 : pct}%` }} />
      </div>

      <div className="lockDetails">
        <span>
          Locked rate: <strong>1 {shield.fromCurrency} = {shield.appliedRate} {shield.toCurrency}</strong>
        </span>
        <span>
          Ref: <code>{shield.quoteRef.slice(0, 18)}…</code>
        </span>
        <span>Expires: {formatUtcDateTimeSeconds(shield.expiresAt)}</span>
      </div>

      <p className="lockNoteText">{shield.lockNote || FX_LOCK_NOTE}</p>

      <div className="lockActions">
        {!expired && shield.status === 'active' && onConfirm && (
          <button
            type="button"
            className="lockConfirmBtn"
            disabled={confirming}
            onClick={onConfirm}
          >
            {confirming ? 'Confirming…' : confirmLabel}
          </button>
        )}
        {(expired || shield.status !== 'confirmed') && (
          <button
            type="button"
            className={expired ? 'lockConfirmBtn' : 'outlineBtn'}
            disabled={requoting || confirming}
            onClick={onRequote}
          >
            <RefreshCw size={14} />
            {requoting ? 'Re-quoting…' : expired ? 'Re-quote' : 'Refresh lock'}
          </button>
        )}
      </div>
    </div>
  )
}

export function RateHistoryChart({
  corridor,
  refreshToken = 0,
}: {
  corridor: CorridorCurrency
  refreshToken?: number
}) {
  const titleId = useId()
  const [data, setData] = useState<FxHistoryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeIdx, setActiveIdx] = useState<number | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setError('')
    setActiveIdx(null)

    meshApi.fx
      .history(corridor, 30, controller.signal)
      .then((res) => {
        if (!active) return
        setData(res)
      })
      .catch((err) => {
        if (!active || isAbortError(err)) return
        setError(toFriendlyError(err, 'Could not load snapshot rate history.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [corridor, refreshToken, attempt])

  const geometry = useMemo(() => {
    if (!data || data.points.length < 2) return null
    const pts = data.points
    const values = pts.map((p) => Number(p.foreignToInr))
    if (values.some((v) => !Number.isFinite(v))) return null
    const minVal = Math.min(...values)
    const maxVal = Math.max(...values)
    const span = maxVal - minVal
    const width = 520
    const height = 148
    const padX = 16
    const padY = 18
    const plotW = width - padX * 2
    const plotH = height - padY * 2

    const coords = pts.map((p, i) => {
      const val = values[i]
      const x = padX + (pts.length === 1 ? plotW / 2 : (i / (pts.length - 1)) * plotW)
      const normY = span === 0 ? 0.5 : (val - minVal) / span
      const y = padY + (1 - normY) * plotH
      return { x, y, point: p, value: val }
    })
    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
    return { coords, polyline, minVal, maxVal, width, height, flat: span === 0 }
  }, [data])

  const hoveredPoint: FxHistoryPoint | null =
    activeIdx !== null && data?.points[activeIdx] ? data.points[activeIdx] : null

  return (
    <section className="historyCard" aria-labelledby={titleId}>
      <div className="historyHeader">
        <div>
          <h3 id={titleId}>{corridor} → INR snapshot history</h3>
          <span className="historySub">
            Real SQLite snapshots only · Zero simulated or interpolated points
          </span>
        </div>
        {data && (
          <span className="historyCount">
            {data.count} snapshot{data.count === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {loading && !data ? (
        <div className="historyEmpty" role="status" aria-busy="true">
          <div className="skeletonLine w60" />
          <div className="skeletonLine w40" />
        </div>
      ) : error ? (
        <div className="historyError" role="alert">
          <span>{error}</span>
          <button type="button" className="fxRetryBtn" onClick={() => setAttempt((n) => n + 1)}>
            <RefreshCw size={13} />
            Retry
          </button>
        </div>
      ) : !data || data.insufficientData || !geometry ? (
        <div className="historyEmpty" role="status">
          <p>
            <strong>Accumulating live snapshots…</strong> {data?.message ?? 'No snapshots stored yet.'}
          </p>
          {data?.points.length === 1 && (
            <div className="singleSnapshotChip">
              <span>Latest saved: 1 {corridor} = ₹{data.points[0].foreignToInr}</span>
              <span>· {formatUtcTimestamp(data.points[0].fetchedAt)}</span>
              {data.points[0].stale && <span className="staleBadge">Stale</span>}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="historySvgWrap">
            <svg
              viewBox={`0 0 ${geometry.width} ${geometry.height}`}
              className="historySvg"
              role="img"
              aria-label={`Line chart of ${data.count} persisted ${corridor} to INR exchange rate snapshots from ${data.points[0].fetchedAt} to ${data.points[data.points.length - 1].fetchedAt}`}
            >
              <line x1="16" y1="18" x2="504" y2="18" className="gridLine" />
              <line x1="16" y1="74" x2="504" y2="74" className="gridLine" />
              <line x1="16" y1="130" x2="504" y2="130" className="gridLine" />
              <polyline points={geometry.polyline} className="historyLine" fill="none" />
              {geometry.coords.map((c, idx) => (
                <circle
                  key={`${c.point.fetchedAt}-${idx}`}
                  cx={c.x}
                  cy={c.y}
                  r={activeIdx === idx ? 6 : 4.5}
                  className={`historyDot ${c.point.stale ? 'stale' : ''} ${activeIdx === idx ? 'active' : ''}`}
                  tabIndex={0}
                  role="button"
                  aria-label={`${formatUtcTimestamp(c.point.fetchedAt)}: 1 ${corridor} = ₹${c.point.foreignToInr}${c.point.stale ? ' (stale)' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onMouseLeave={() => setActiveIdx(null)}
                  onFocus={() => setActiveIdx(idx)}
                  onBlur={() => setActiveIdx(null)}
                />
              ))}
            </svg>
            <div className="historyAxisLabels">
              {(() => {
                const firstIso = data.points[0].fetchedAt
                const lastIso = data.points[data.points.length - 1].fetchedAt
                const sameMinute = formatUtcTimestamp(firstIso) === formatUtcTimestamp(lastIso)
                const fmt = sameMinute ? formatUtcDateTimeSeconds : formatUtcTimestamp
                return (
                  <>
                    <span>{fmt(firstIso)}</span>
                    <span>
                      Range: ₹{data.points.reduce((m, p) => (Number(p.foreignToInr) < Number(m) ? p.foreignToInr : m), data.points[0].foreignToInr)} – ₹
                      {data.points.reduce((m, p) => (Number(p.foreignToInr) > Number(m) ? p.foreignToInr : m), data.points[0].foreignToInr)}
                      {geometry.flat ? ' (flat across snapshots)' : ''}
                    </span>
                    <span>{fmt(lastIso)}</span>
                  </>
                )
              })()}
            </div>
            {hoveredPoint && (
              <div className="historyTooltip" role="status">
                <strong>1 {corridor} = ₹{hoveredPoint.foreignToInr}</strong>
                <span>{formatUtcDateTimeSeconds(hoveredPoint.fetchedAt)}</span>
                <span>Source: {hoveredPoint.source}</span>
                {hoveredPoint.stale && <span className="staleBadge">Stale</span>}
              </div>
            )}
          </div>

          <table className="sr-only">
            <caption>{corridor} to INR persisted FX snapshot history</caption>
            <thead>
              <tr>
                <th>Fetched (UTC)</th>
                <th>Rate (INR per {corridor})</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.points.map((p, i) => (
                <tr key={`${p.fetchedAt}-${i}`}>
                  <td>{formatUtcDateTimeSeconds(p.fetchedAt)}</td>
                  <td>₹{p.foreignToInr}</td>
                  <td>{p.stale ? 'Stale' : 'Fresh'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}
