/**
 * Receipt & Simulated e-FIRA document normalizer, pure-JS PDF renderer (`pdf-lib`),
 * and strict XSS-escaped `@media print` HTML renderer.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_DISCLAIMER,
  SIMULATED_EFIRA_DISCLAIMER,
  SIMULATED_RECEIPT_DISCLAIMER,
} from './fx-constants'
import { formatMinor, isCurrencyCode, type CurrencyCode } from './money'

export interface RawReceiptRecord {
  receiptRef: string
  invoiceRef?: string | null
  relatedRef: string
  kind: string
  corridor?: string | null
  label: string
  payload: unknown
  createdAt: string
}

export interface ReceiptDocRow {
  label: string
  value: string
  highlight?: boolean
}

export interface NormalizedReceiptDoc {
  receiptRef: string
  kind: string
  title: string
  subtitle: string
  badge: string
  corridor: string | null
  relatedRef: string
  invoiceRef: string | null
  journalId: string | null
  issuedAtUtc: string
  disclaimer: string
  hasFxAttribution: boolean
  attributionLabel: string
  attributionUrl: string
  fxDisclaimer: string
  fxMeta: {
    source: string | null
    providerAsOf: string | null
    fetchedAt: string | null
    stale: boolean
    lockedRate: string | null
  }
  rows: ReceiptDocRow[]
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function asSafeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

function formatBpsPercent(bps: number): string {
  const whole = Math.floor(bps / 100)
  const frac = String(Math.abs(bps % 100)).padStart(2, '0')
  return `${whole}.${frac}% (${bps} bps)`
}

function formatCurrencyValue(amountMinor: number, code: unknown): string {
  const cur: CurrencyCode = typeof code === 'string' && isCurrencyCode(code) ? code : 'INR'
  return formatMinor(amountMinor, cur)
}

export function normalizeReceiptDoc(raw: RawReceiptRecord): NormalizedReceiptDoc {
  const p = asRecord(raw.payload)
  const kind = raw.kind
  const isEfira = kind === 'efira'
  const issuedAtUtc =
    asString(p.issuedAtUtc) ?? asString(p.timestamp) ?? raw.createdAt ?? new Date().toISOString()
  const journalId = asString(p.journalId)
  const source = asString(p.source) ?? asString(p.rateSource)
  const providerAsOf = asString(p.providerAsOf)
  const fetchedAt = asString(p.fetchedAt)
  const stale = Boolean(p.stale)
  const lockedRate = asString(p.appliedRate) ?? asString(p.indicativeRate)

  const rows: ReceiptDocRow[] = []

  if (isEfira || kind === 'invoice') {
    const buyer = asString(p.buyerLabel)
    if (buyer) rows.push({ label: 'Overseas Buyer', value: buyer })
    const gross = asSafeInt(p.grossInrMinor)
    const fee = asSafeInt(p.feeInrMinor)
    const net = asSafeInt(p.netInrMinor)
    const feeBps = asSafeInt(p.feeBps)
    const yieldBps = asSafeInt(p.yieldBps)
    const tenorDays = asSafeInt(p.tenorDays)
    const projectedYield = asSafeInt(p.projectedYieldInrMinor)
    if (gross !== null) rows.push({ label: 'Invoice Gross Amount', value: formatMinor(gross, 'INR') })
    if (feeBps !== null) rows.push({ label: 'SMB Origination Fee Rate', value: formatBpsPercent(feeBps) })
    if (fee !== null) rows.push({ label: 'Origination Fee Deducted', value: formatMinor(fee, 'INR') })
    if (net !== null) {
      rows.push({
        label: 'Net Credited to SMB Wallet',
        value: formatMinor(net, 'INR'),
        highlight: true,
      })
    }
    if (yieldBps !== null && tenorDays !== null) {
      rows.push({
        label: `NRI Export-Invoice Yield (${tenorDays}/365 simple)`,
        value: formatBpsPercent(yieldBps),
      })
    }
    if (projectedYield !== null) {
      rows.push({
        label: 'Projected NRI Yield (separate from SMB fee)',
        value: formatMinor(projectedYield, 'INR'),
      })
    }
    if (lockedRate) {
      rows.push({
        label: `Indicative Rate (${raw.corridor ?? 'FX'} -> INR)`,
        value: lockedRate,
      })
    }
  } else if (kind === 'convert' || kind === 'transfer') {
    const fromCur = asString(p.fromCurrency) ?? raw.corridor ?? 'AED'
    const toCur = asString(p.toCurrency) ?? 'INR'
    const inputMinor = asSafeInt(p.inputAmountMinor)
    const grossOut = asSafeInt(p.grossOutputMinor)
    const feeMinor = asSafeInt(p.feeMinor)
    const feeBps = asSafeInt(p.feeBps)
    const netOut = asSafeInt(p.netOutputMinor) ?? asSafeInt(p.netMinor)
    const quoteRef = asString(p.quoteRef)
    const lockNote = asString(p.lockNote)
    if (inputMinor !== null) {
      rows.push({ label: `Amount Sent (${fromCur})`, value: formatCurrencyValue(inputMinor, fromCur) })
    }
    if (lockedRate) {
      rows.push({
        label: quoteRef
          ? `Locked Rate Applied (${fromCur} -> ${toCur})`
          : `Mid-Market / Applied Rate (${fromCur} -> ${toCur})`,
        value: lockedRate,
      })
    }
    rows.push({ label: 'Hidden FX Markup', value: '0.00% (0 bps)' })
    if (grossOut !== null) {
      rows.push({ label: `Gross Converted (${toCur})`, value: formatCurrencyValue(grossOut, toCur) })
    }
    if (feeBps !== null) {
      rows.push({ label: 'Mesh Netting Fee Rate', value: formatBpsPercent(feeBps) })
    }
    if (feeMinor !== null) {
      rows.push({ label: `Mesh Fee (${toCur})`, value: formatCurrencyValue(feeMinor, toCur) })
    }
    if (netOut !== null) {
      rows.push({
        label: `Net Received (${toCur})`,
        value: formatCurrencyValue(netOut, toCur),
        highlight: true,
      })
    }
    if (quoteRef) {
      rows.push({ label: 'FX-Shield Lock Quote Ref', value: quoteRef })
    }
    if (lockNote) {
      rows.push({ label: 'Rate-Lock Note', value: lockNote })
    }
  } else {
    // topup / withdraw / cancel
    const cur = asString(p.currency) ?? raw.corridor ?? 'INR'
    const amountMinor = asSafeInt(p.amountMinor) ?? asSafeInt(p.refundMinor)
    const memo = asString(p.memo)
    if (amountMinor !== null) {
      rows.push({
        label: `Amount (${cur})`,
        value: formatCurrencyValue(amountMinor, cur),
        highlight: true,
      })
    }
    if (memo) rows.push({ label: 'Memo / Note', value: memo })
  }

  if (source) {
    rows.push({
      label: 'FX Rate Source',
      value: stale ? `${source} (STALE CACHED SNAPSHOT)` : source,
    })
  }
  if (providerAsOf) rows.push({ label: 'Provider Rate Timestamp (UTC)', value: providerAsOf })
  if (fetchedAt) rows.push({ label: 'Snapshot Fetched (UTC)', value: fetchedAt })

  const hasFxAttribution =
    isEfira || kind === 'convert' || kind === 'transfer' || source !== null || lockedRate !== null

  const title = isEfira
    ? 'Simulated e-FIRA'
    : raw.label || `Simulated ${kind.toUpperCase()} Receipt`

  const subtitle = isEfira
    ? 'Foreign Inward Remittance Advice — Export Invoice Settlement (Prototype)'
    : 'Paytm Liquidity Mesh — Itemized Transaction Statement (Prototype)'

  return {
    receiptRef: raw.receiptRef,
    kind,
    title,
    subtitle,
    badge: isEfira ? 'SIMULATED e-FIRA' : 'SIMULATED RECEIPT',
    corridor: raw.corridor ?? null,
    relatedRef: raw.relatedRef,
    invoiceRef: raw.invoiceRef ?? asString(p.invoiceRef),
    journalId,
    issuedAtUtc,
    disclaimer: isEfira ? SIMULATED_EFIRA_DISCLAIMER : SIMULATED_RECEIPT_DISCLAIMER,
    hasFxAttribution,
    attributionLabel: FX_ATTRIBUTION_LABEL,
    attributionUrl: FX_ATTRIBUTION_URL,
    fxDisclaimer: FX_DISCLAIMER,
    fxMeta: {
      source,
      providerAsOf,
      fetchedAt,
      stale,
      lockedRate,
    },
    rows,
  }
}

/**
 * Standard Helvetica/WinAnsi in `pdf-lib` cannot encode ₹, —, →, etc.
 * Convert cleanly to readable ASCII so PDF generation never throws!
 */
export function toPdfSafeAscii(input: string): string {
  return input
    .replaceAll('₹', 'INR ')
    .replaceAll('—', '--')
    .replaceAll('–', '-')
    .replaceAll('→', '->')
    .replaceAll('↔', '<->')
    .replaceAll('·', '|')
    .replaceAll('•', '*')
    .replaceAll('\u00A0', ' ')
    .replace(/[\x00-\x1F\x7F]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safe = toPdfSafeAscii(text)
  if (!safe) return ['']
  const words = safe.split(' ')
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate
    } else {
      if (current) lines.push(current)
      // Hard-break a single long token (like UUID/URL) if wider than maxWidth.
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let chunk = ''
        for (const ch of word) {
          const next = chunk + ch
          if (font.widthOfTextAtSize(next, fontSize) > maxWidth && chunk) {
            lines.push(chunk)
            chunk = ch
          } else {
            chunk = next
          }
        }
        current = chunk
      } else {
        current = word
      }
    }
  }
  if (current) lines.push(current)
  return lines
}

export async function renderReceiptPdf(doc: NormalizedReceiptDoc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(toPdfSafeAscii(`${doc.title} - ${doc.receiptRef}`))
  pdf.setAuthor('Paytm Liquidity Mesh (Simulated Prototype)')
  pdf.setSubject(toPdfSafeAscii(doc.disclaimer))

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica)
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold)

  const pageWidth = 595.28 // A4 pt
  const pageHeight = 841.89
  const margin = 44
  const contentWidth = pageWidth - margin * 2

  const navy = rgb(0, 0.16, 0.44)
  const cyan = rgb(0, 0.73, 0.95)
  const ink = rgb(0.09, 0.12, 0.18)
  const muted = rgb(0.36, 0.41, 0.49)
  const lineGray = rgb(0.84, 0.87, 0.91)
  const rowTint = rgb(0.96, 0.97, 0.99)
  const highlightBg = rgb(0.91, 0.97, 1)
  const warnBg = rgb(1, 0.97, 0.9)
  const warnBorder = rgb(0.85, 0.62, 0.12)
  const white = rgb(1, 1, 1)

  let page = pdf.addPage([pageWidth, pageHeight])
  let y = pageHeight

  // Header band
  page.drawRectangle({ x: 0, y: pageHeight - 92, width: pageWidth, height: 92, color: navy })
  page.drawRectangle({ x: 0, y: pageHeight - 97, width: pageWidth, height: 5, color: cyan })

  page.drawText('PAYTM LIQUIDITY MESH', {
    x: margin,
    y: pageHeight - 36,
    size: 11,
    font: fontBold,
    color: cyan,
  })
  page.drawText(toPdfSafeAscii(doc.title), {
    x: margin,
    y: pageHeight - 62,
    size: 20,
    font: fontBold,
    color: white,
  })
  page.drawText(toPdfSafeAscii(doc.subtitle), {
    x: margin,
    y: pageHeight - 80,
    size: 9,
    font: fontRegular,
    color: rgb(0.84, 0.9, 0.98),
  })

  // Badge pill
  const badgeText = toPdfSafeAscii(doc.badge)
  const badgeW = fontBold.widthOfTextAtSize(badgeText, 8) + 18
  page.drawRectangle({
    x: pageWidth - margin - badgeW,
    y: pageHeight - 44,
    width: badgeW,
    height: 18,
    color: cyan,
  })
  page.drawText(badgeText, {
    x: pageWidth - margin - badgeW + 9,
    y: pageHeight - 38,
    size: 8,
    font: fontBold,
    color: navy,
  })

  y = pageHeight - 122

  // Metadata summary box
  const metaPairs: Array<[string, string]> = [
    ['Reference ID', doc.receiptRef],
    ['Issued (UTC)', doc.issuedAtUtc],
    ['Document Type', doc.kind.toUpperCase()],
    ['Corridor', doc.corridor ?? 'N/A'],
    ['Related Ref', doc.relatedRef],
  ]
  if (doc.invoiceRef) metaPairs.push(['Invoice Ref', doc.invoiceRef])
  if (doc.journalId) metaPairs.push(['Ledger Journal ID', doc.journalId])

  const metaBoxTop = y
  const colW = contentWidth / 2
  const metaWrapped = metaPairs.map(([k, v]) => ({
    key: k,
    lines: wrapText(v, fontRegular, 8.5, colW - 24),
  }))
  const rowCount = Math.ceil(metaWrapped.length / 2)
  const rowHeights: number[] = []
  for (let r = 0; r < rowCount; r++) {
    const leftLines = metaWrapped[r * 2]?.lines.length ?? 1
    const rightLines = metaWrapped[r * 2 + 1]?.lines.length ?? 0
    const maxLines = Math.max(1, leftLines, rightLines)
    rowHeights.push(14 + maxLines * 11 + 6)
  }
  const metaBoxHeight = rowHeights.reduce((acc, h) => acc + h, 0) + 14
  page.drawRectangle({
    x: margin,
    y: metaBoxTop - metaBoxHeight,
    width: contentWidth,
    height: metaBoxHeight,
    color: rowTint,
    borderColor: lineGray,
    borderWidth: 0.75,
  })

  let rowOffset = 16
  for (let r = 0; r < rowCount; r++) {
    for (let c = 0; c < 2; c++) {
      const entry = metaWrapped[r * 2 + c]
      if (!entry) continue
      const bx = margin + 12 + c * colW
      const by = metaBoxTop - rowOffset
      page.drawText(toPdfSafeAscii(entry.key.toUpperCase()), {
        x: bx,
        y: by,
        size: 7.5,
        font: fontBold,
        color: muted,
      })
      entry.lines.forEach((line, li) => {
        page.drawText(line, {
          x: bx,
          y: by - 11 - li * 11,
          size: 8.5,
          font: fontRegular,
          color: ink,
        })
      })
    }
    rowOffset += rowHeights[r]
  }

  y = metaBoxTop - metaBoxHeight - 24

  // Section header
  page.drawText('ITEMIZED BREAKDOWN', {
    x: margin,
    y,
    size: 10,
    font: fontBold,
    color: navy,
  })
  y -= 8
  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 1,
    color: navy,
  })
  y -= 6

  const labelMaxW = contentWidth * 0.56
  const valueMaxW = contentWidth * 0.40

  for (let i = 0; i < doc.rows.length; i++) {
    const item = doc.rows[i]
    const labelLines = wrapText(item.label, item.highlight ? fontBold : fontRegular, 9.5, labelMaxW)
    const valueLines = wrapText(item.value, item.highlight ? fontBold : fontRegular, 9.5, valueMaxW)
    const lineCount = Math.max(labelLines.length, valueLines.length)
    const rowHeight = lineCount * 13 + 12

    if (y - rowHeight < 120) {
      page = pdf.addPage([pageWidth, pageHeight])
      y = pageHeight - margin
    }

    if (item.highlight) {
      page.drawRectangle({
        x: margin,
        y: y - rowHeight,
        width: contentWidth,
        height: rowHeight,
        color: highlightBg,
        borderColor: cyan,
        borderWidth: 0.75,
      })
    } else if (i % 2 === 1) {
      page.drawRectangle({
        x: margin,
        y: y - rowHeight,
        width: contentWidth,
        height: rowHeight,
        color: rowTint,
      })
    }

    labelLines.forEach((line, li) => {
      page.drawText(line, {
        x: margin + 10,
        y: y - 16 - li * 13,
        size: 9.5,
        font: item.highlight ? fontBold : fontRegular,
        color: item.highlight ? navy : ink,
      })
    })
    valueLines.forEach((line, li) => {
      const f = item.highlight ? fontBold : fontRegular
      const w = f.widthOfTextAtSize(line, 9.5)
      page.drawText(line, {
        x: pageWidth - margin - 10 - w,
        y: y - 16 - li * 13,
        size: 9.5,
        font: f,
        color: item.highlight ? navy : ink,
      })
    })

    y -= rowHeight
    if (!item.highlight) {
      page.drawLine({
        start: { x: margin, y },
        end: { x: pageWidth - margin, y },
        thickness: 0.4,
        color: lineGray,
      })
    }
  }

  y -= 20

  // Simulation disclaimer box
  const discLines = wrapText(doc.disclaimer, fontBold, 9, contentWidth - 24)
  const fxNoteLines = doc.hasFxAttribution
    ? wrapText(`${doc.fxDisclaimer}. ${doc.attributionLabel}: ${doc.attributionUrl}`, fontRegular, 8, contentWidth - 24)
    : []
  const boxHeight = (discLines.length * 12) + (fxNoteLines.length * 11) + (fxNoteLines.length > 0 ? 24 : 18)

  if (y - boxHeight < 50) {
    page = pdf.addPage([pageWidth, pageHeight])
    y = pageHeight - margin
  }

  page.drawRectangle({
    x: margin,
    y: y - boxHeight,
    width: contentWidth,
    height: boxHeight,
    color: warnBg,
    borderColor: warnBorder,
    borderWidth: 0.75,
  })
  let boxY = y - 16
  for (const line of discLines) {
    page.drawText(line, {
      x: margin + 12,
      y: boxY,
      size: 9,
      font: fontBold,
      color: rgb(0.45, 0.28, 0.02),
    })
    boxY -= 12
  }
  if (fxNoteLines.length > 0) {
    boxY -= 4
    for (const line of fxNoteLines) {
      page.drawText(line, {
        x: margin + 12,
        y: boxY,
        size: 8,
        font: fontRegular,
        color: muted,
      })
      boxY -= 11
    }
  }

  // Footer
  page.drawText(
    toPdfSafeAscii(`Generated by Paytm Liquidity Mesh Prototype | Ref: ${doc.receiptRef}`),
    {
      x: margin,
      y: 28,
      size: 7.5,
      font: fontRegular,
      color: muted,
    },
  )

  return pdf.save()
}

export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Single-page `@media print` HTML view with strict HTML escaping (zero XSS)
 * and crisp UTF-8 `₹` / `—` typography. Works cleanly under `CSP: default-src 'none'; style-src 'unsafe-inline'`.
 */
export function renderReceiptHtml(doc: NormalizedReceiptDoc): string {
  const rowsHtml = doc.rows
    .map(
      (r) => `
      <tr class="${r.highlight ? 'highlight' : ''}">
        <th>${escapeHtml(r.label)}</th>
        <td>${escapeHtml(r.value)}</td>
      </tr>`,
    )
    .join('')

  const metaItems: Array<[string, string]> = [
    ['Reference ID', doc.receiptRef],
    ['Issued (UTC)', doc.issuedAtUtc],
    ['Document Type', doc.kind.toUpperCase()],
    ['Corridor', doc.corridor ?? 'N/A'],
    ['Related Ref', doc.relatedRef],
  ]
  if (doc.invoiceRef) metaItems.push(['Invoice Ref', doc.invoiceRef])
  if (doc.journalId) metaItems.push(['Ledger Journal ID', doc.journalId])

  const metaHtml = metaItems
    .map(
      ([k, v]) => `
      <div class="meta-item">
        <div class="meta-label">${escapeHtml(k)}</div>
        <div class="meta-val">${escapeHtml(v)}</div>
      </div>`,
    )
    .join('')

  const attributionHtml = doc.hasFxAttribution
    ? `<p class="fx-note">${escapeHtml(doc.fxDisclaimer)} &middot; <a href="${escapeHtml(doc.attributionUrl)}" rel="noopener noreferrer">${escapeHtml(doc.attributionLabel)}</a></p>`
    : ''

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(doc.title)} — ${escapeHtml(doc.receiptRef)}</title>
  <style>
    :root { --navy: #002970; --cyan: #00baf2; --ink: #172030; --muted: #5a677a; --line: #d6dde8; --tint: #f5f8fc; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #eef2f7; color: var(--ink); font-family: "Inter", system-ui, -apple-system, sans-serif; line-height: 1.45; }
    .sheet { max-width: 760px; margin: 0 auto; background: #fff; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; box-shadow: 0 10px 30px rgba(0, 41, 112, 0.08); }
    .header { background: var(--navy); color: #fff; padding: 24px 28px; border-bottom: 5px solid var(--cyan); display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .brand { font-size: 11px; letter-spacing: 0.1em; font-weight: 700; color: var(--cyan); text-transform: uppercase; margin-bottom: 6px; }
    h1 { margin: 0 0 6px; font-size: 24px; line-height: 1.2; }
    .subtitle { margin: 0; font-size: 13px; color: #d7e4f8; }
    .badge { background: var(--cyan); color: var(--navy); font-size: 11px; font-weight: 800; padding: 6px 10px; border-radius: 4px; white-space: nowrap; }
    .body { padding: 24px 28px; }
    .meta-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 20px; background: var(--tint); border: 1px solid var(--line); border-radius: 8px; padding: 14px 16px; margin-bottom: 22px; }
    .meta-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: var(--muted); letter-spacing: 0.06em; }
    .meta-val { font-size: 13px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; word-break: break-all; margin-top: 2px; }
    h2 { font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--navy); margin: 0 0 10px; padding-bottom: 6px; border-bottom: 2px solid var(--navy); }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    th, td { text-align: left; padding: 10px 12px; font-size: 14px; border-bottom: 1px solid var(--line); vertical-align: top; }
    th { font-weight: 500; color: var(--ink); width: 56%; }
    td { text-align: right; font-variant-numeric: tabular-nums; font-weight: 500; word-break: break-word; }
    tr:nth-child(even) th, tr:nth-child(even) td { background: var(--tint); }
    tr.highlight th, tr.highlight td { background: #e8f6ff; color: var(--navy); font-weight: 700; border-top: 1px solid var(--cyan); border-bottom: 1px solid var(--cyan); }
    .disclaimer { background: #fff7e6; border: 1px solid #d99f1e; border-radius: 8px; padding: 12px 16px; font-size: 13px; color: #6e4504; }
    .disclaimer strong { display: block; margin-bottom: 4px; }
    .fx-note { margin: 6px 0 0; font-size: 12px; color: var(--muted); }
    .fx-note a { color: #005b9f; }
    .footer { padding: 12px 28px 20px; font-size: 11px; color: var(--muted); display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .actions { max-width: 760px; margin: 14px auto 0; display: flex; justify-content: flex-end; gap: 10px; }
    .btn { display: inline-block; padding: 8px 14px; border-radius: 6px; font-size: 13px; font-weight: 600; text-decoration: none; border: 1px solid var(--navy); background: #fff; color: var(--navy); }
    @page { size: A4; margin: 12mm; }
    @media print {
      body { padding: 0; background: #fff; }
      .sheet { box-shadow: none; border: none; border-radius: 0; max-width: none; }
      .no-print { display: none !important; }
      .header, tr.highlight th, tr.highlight td, .disclaimer { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
    @media (max-width: 560px) {
      body { padding: 12px; }
      .header { flex-direction: column; }
      .meta-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <article class="sheet">
    <header class="header">
      <div>
        <div class="brand">Paytm Liquidity Mesh</div>
        <h1>${escapeHtml(doc.title)}</h1>
        <p class="subtitle">${escapeHtml(doc.subtitle)}</p>
      </div>
      <div class="badge">${escapeHtml(doc.badge)}</div>
    </header>
    <div class="body">
      <section class="meta-grid" aria-label="Document metadata">
        ${metaHtml}
      </section>
      <h2>Itemized Breakdown</h2>
      <table>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
      <aside class="disclaimer" role="note">
        <strong>${escapeHtml(doc.disclaimer)}</strong>
        ${attributionHtml}
      </aside>
    </div>
    <footer class="footer">
      <span>Generated by Paytm Liquidity Mesh Prototype</span>
      <span>Ref: ${escapeHtml(doc.receiptRef)}</span>
    </footer>
  </article>
  <div class="actions no-print">
    <a class="btn" href="/api/v1/receipts/${encodeURIComponent(doc.receiptRef)}/pdf">Download PDF</a>
  </div>
</body>
</html>`
}
