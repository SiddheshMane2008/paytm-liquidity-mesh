'use client'

import React, { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_DISCLAIMER,
  SIMULATED_EFIRA_DISCLAIMER,
  SIMULATED_RECEIPT_DISCLAIMER,
} from '@/lib/fx-constants'
import { formatMinor, isCurrencyCode, type CurrencyCode } from '@/lib/money'

interface ReceiptApiPayload {
  receipt: {
    receiptRef: string
    invoiceRef: string | null
    relatedRef: string
    kind: string
    corridor: string | null
    label: string
    payload: Record<string, unknown> | null
    createdAt: string
    simulated: boolean
  }
}

function asStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null
}

function asInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) ? v : null
}

function fmtMoney(minor: number, code: unknown): string {
  const cur: CurrencyCode = typeof code === 'string' && isCurrencyCode(code) ? code : 'INR'
  return formatMinor(minor, cur)
}

function fmtBps(bps: number): string {
  const whole = Math.floor(bps / 100)
  const frac = String(Math.abs(bps % 100)).padStart(2, '0')
  return `${whole}.${frac}% (${bps} bps)`
}

export default function PrintableReceiptPage() {
  const params = useParams<{ ref: string }>()
  const ref = typeof params?.ref === 'string' ? params.ref : ''

  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; code: number; message: string }
    | { status: 'ready'; data: ReceiptApiPayload['receipt'] }
  >({ status: 'loading' })

  useEffect(() => {
    if (!ref) {
      setState({ status: 'error', code: 400, message: 'Missing receipt reference.' })
      return
    }
    const controller = new AbortController()
    setState({ status: 'loading' })
    fetch(`/api/v1/receipts/${encodeURIComponent(ref)}`, {
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as {
          receipt?: ReceiptApiPayload['receipt']
          error?: { message?: string }
        }
        if (!res.ok || !body.receipt) {
          const fallback =
            res.status === 401
              ? 'Please sign in to view this receipt.'
              : res.status === 403
                ? 'You do not have permission to view this receipt.'
                : res.status === 404
                  ? 'Receipt not found.'
                  : 'Could not load receipt.'
          setState({
            status: 'error',
            code: res.status,
            message: body.error?.message || fallback,
          })
          return
        }
        setState({ status: 'ready', data: body.receipt })
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setState({ status: 'error', code: 0, message: 'Network error while loading receipt.' })
      })
    return () => controller.abort()
  }, [ref])

  if (state.status === 'loading') {
    return (
      <main className="mx-auto max-w-2xl px-6 py-16 text-center text-zinc-700">
        <p className="text-sm font-medium">Loading receipt…</p>
      </main>
    )
  }

  if (state.status === 'error') {
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-red-900">
          <h1 className="text-lg font-semibold">
            {state.code === 403
              ? 'Access denied'
              : state.code === 401
                ? 'Sign in required'
                : 'Unable to load receipt'}
          </h1>
          <p className="mt-2 text-sm">{state.message}</p>
          <a
            href="/"
            className="mt-4 inline-block rounded border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-900 hover:bg-red-100"
          >
            Back to Paytm Liquidity Mesh
          </a>
        </div>
      </main>
    )
  }

  const r = state.data
  const p = r.payload ?? {}
  const isEfira = r.kind === 'efira'
  const issuedAtUtc = asStr(p.issuedAtUtc) ?? asStr(p.timestamp) ?? r.createdAt
  const disclaimer = isEfira ? SIMULATED_EFIRA_DISCLAIMER : SIMULATED_RECEIPT_DISCLAIMER
  const lockedRate = asStr(p.appliedRate) ?? asStr(p.indicativeRate)
  const source = asStr(p.source) ?? asStr(p.rateSource)
  const providerAsOf = asStr(p.providerAsOf)
  const fetchedAt = asStr(p.fetchedAt)
  const stale = Boolean(p.stale)
  const journalId = asStr(p.journalId)
  const hasFx = isEfira || r.kind === 'convert' || r.kind === 'transfer' || source !== null

  const rows: Array<{ label: string; value: string; highlight?: boolean }> = []
  if (isEfira || r.kind === 'invoice') {
    const buyer = asStr(p.buyerLabel)
    if (buyer) rows.push({ label: 'Overseas Buyer', value: buyer })
    const gross = asInt(p.grossInrMinor)
    const feeBps = asInt(p.feeBps)
    const fee = asInt(p.feeInrMinor)
    const net = asInt(p.netInrMinor)
    const yieldBps = asInt(p.yieldBps)
    const tenorDays = asInt(p.tenorDays)
    const projYield = asInt(p.projectedYieldInrMinor)
    if (gross !== null) rows.push({ label: 'Invoice Gross Amount', value: fmtMoney(gross, 'INR') })
    if (feeBps !== null) rows.push({ label: 'SMB Origination Fee Rate', value: fmtBps(feeBps) })
    if (fee !== null) rows.push({ label: 'Origination Fee Deducted', value: fmtMoney(fee, 'INR') })
    if (net !== null)
      rows.push({ label: 'Net Credited to SMB Wallet', value: fmtMoney(net, 'INR'), highlight: true })
    if (yieldBps !== null && tenorDays !== null) {
      rows.push({ label: `NRI Yield (${tenorDays}/365 simple)`, value: fmtBps(yieldBps) })
    }
    if (projYield !== null)
      rows.push({ label: 'Projected NRI Yield', value: fmtMoney(projYield, 'INR') })
    if (lockedRate)
      rows.push({ label: `Indicative Rate (${r.corridor ?? 'FX'} → INR)`, value: lockedRate })
  } else if (r.kind === 'convert' || r.kind === 'transfer') {
    const fromCur = asStr(p.fromCurrency) ?? r.corridor ?? 'AED'
    const toCur = asStr(p.toCurrency) ?? 'INR'
    const inp = asInt(p.inputAmountMinor)
    const grossOut = asInt(p.grossOutputMinor)
    const feeBps = asInt(p.feeBps)
    const feeMinor = asInt(p.feeMinor)
    const netOut = asInt(p.netOutputMinor) ?? asInt(p.netMinor)
    const quoteRef = asStr(p.quoteRef)
    const lockNote = asStr(p.lockNote)
    if (inp !== null) rows.push({ label: `Amount Sent (${fromCur})`, value: fmtMoney(inp, fromCur) })
    if (lockedRate)
      rows.push({
        label: quoteRef ? 'Locked Rate Applied' : 'Mid-Market / Applied Rate',
        value: lockedRate,
      })
    rows.push({ label: 'Hidden FX Markup', value: '0.00% (0 bps)' })
    if (grossOut !== null)
      rows.push({ label: `Gross Converted (${toCur})`, value: fmtMoney(grossOut, toCur) })
    if (feeBps !== null) rows.push({ label: 'Mesh Netting Fee Rate', value: fmtBps(feeBps) })
    if (feeMinor !== null)
      rows.push({ label: `Mesh Fee (${toCur})`, value: fmtMoney(feeMinor, toCur) })
    if (netOut !== null)
      rows.push({ label: `Net Received (${toCur})`, value: fmtMoney(netOut, toCur), highlight: true })
    if (quoteRef) rows.push({ label: 'FX-Shield Lock Quote Ref', value: quoteRef })
    if (lockNote) rows.push({ label: 'Rate-Lock Note', value: lockNote })
  } else {
    const cur = asStr(p.currency) ?? r.corridor ?? 'INR'
    const amt = asInt(p.amountMinor) ?? asInt(p.refundMinor)
    const memo = asStr(p.memo)
    if (amt !== null) rows.push({ label: `Amount (${cur})`, value: fmtMoney(amt, cur), highlight: true })
    if (memo) rows.push({ label: 'Memo', value: memo })
  }
  if (source) rows.push({ label: 'FX Source', value: stale ? `${source} (stale snapshot)` : source })
  if (providerAsOf) rows.push({ label: 'Provider As Of (UTC)', value: providerAsOf })
  if (fetchedAt) rows.push({ label: 'Fetched At (UTC)', value: fetchedAt })

  return (
    <main className="min-h-screen bg-slate-100 p-4 print:bg-white print:p-0 sm:p-8">
      <style>{`
        @page { size: A4; margin: 12mm; }
        @media print {
          .no-print { display: none !important; }
        }
      `}</style>
      <div className="no-print mx-auto mb-4 flex max-w-3xl flex-wrap items-center justify-between gap-2">
        <a
          href="/"
          className="text-sm font-medium text-[#002970] underline-offset-2 hover:underline"
        >
          ← Back to Mesh
        </a>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/v1/receipts/${encodeURIComponent(r.receiptRef)}/pdf`}
            className="rounded-md border border-[#002970] bg-white px-3.5 py-2 text-sm font-semibold text-[#002970] hover:bg-slate-50"
          >
            Download PDF
          </a>
          <a
            href={`/api/v1/receipts/${encodeURIComponent(r.receiptRef)}/print`}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Standalone Print View
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-md bg-[#002970] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#001d52]"
          >
            Print
          </button>
        </div>
      </div>

      <article className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm print:max-w-none print:rounded-none print:border-none print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-4 border-[#00baf2] bg-[#002970] px-6 py-6 text-white">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#00baf2]">
              Paytm Liquidity Mesh
            </p>
            <h1 className="mt-1 text-2xl font-bold">{isEfira ? 'Simulated e-FIRA' : r.label}</h1>
            <p className="mt-1 text-xs text-blue-100">
              {isEfira
                ? 'Foreign Inward Remittance Advice — Export Invoice Settlement (Prototype)'
                : 'Itemized Simulated Transaction Statement'}
            </p>
          </div>
          <span className="rounded bg-[#00baf2] px-2.5 py-1 text-xs font-extrabold text-[#002970]">
            {isEfira ? 'SIMULATED e-FIRA' : 'SIMULATED RECEIPT'}
          </span>
        </header>

        <div className="p-6">
          <section
            aria-label="Receipt metadata"
            className="mb-6 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2"
          >
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Reference ID
              </div>
              <div className="break-all font-mono text-xs text-slate-900">{r.receiptRef}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Issued (UTC)
              </div>
              <div className="font-mono text-xs text-slate-900">{issuedAtUtc}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Related Ref
              </div>
              <div className="break-all font-mono text-xs text-slate-900">{r.relatedRef}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Corridor
              </div>
              <div className="text-xs font-medium text-slate-900">{r.corridor ?? 'N/A'}</div>
            </div>
            {journalId && (
              <div className="sm:col-span-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Ledger Journal ID
                </div>
                <div className="break-all font-mono text-xs text-slate-900">{journalId}</div>
              </div>
            )}
          </section>

          <h2 className="mb-2 border-b-2 border-[#002970] pb-1.5 text-xs font-bold uppercase tracking-wider text-[#002970]">
            Itemized Breakdown
          </h2>
          <table className="mb-6 w-full border-collapse text-sm">
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.label}
                  className={
                    row.highlight
                      ? 'border-y border-[#00baf2] bg-sky-50 font-bold text-[#002970]'
                      : 'border-b border-slate-200 even:bg-slate-50/60'
                  }
                >
                  <th className="py-2.5 pr-4 text-left font-medium">{row.label}</th>
                  <td className="py-2.5 text-right tabular-nums">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <aside
            role="note"
            className="rounded-lg border border-amber-400 bg-amber-50 px-4 py-3 text-xs text-amber-950"
          >
            <p className="font-semibold">{disclaimer}</p>
            {hasFx && (
              <p className="mt-1 text-slate-700">
                {FX_DISCLAIMER} ·{' '}
                <a
                  href={FX_ATTRIBUTION_URL}
                  rel="noopener noreferrer"
                  className="underline hover:text-[#002970]"
                >
                  {FX_ATTRIBUTION_LABEL}
                </a>
              </p>
            )}
          </aside>
        </div>
      </article>
    </main>
  )
}
