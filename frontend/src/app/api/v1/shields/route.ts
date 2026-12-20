import crypto from 'node:crypto'
import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_DISCLAIMER,
  FX_LOCK_DURATION_MS,
  FX_LOCK_NOTE,
} from '@/lib/fx-constants'
import {
  computeFxQuote,
  formatRateSignificant,
  getFxRates,
} from '@/lib/fx-service'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { runInTransaction } from '@/lib/ledger-service'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { createShieldSchema, parseJsonBody } from '@/lib/validation'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'shield.create')
    checkRateLimit(request, 'money', user.id)
    const input = await parseJsonBody(request, createShieldSchema)

    // L-18: Resolve live FX snapshot strictly outside `runInTransaction`.
    // L-19: Use canonical `computeFxQuote` output directly with ZERO duplicate conversion math!
    const snapshot = await getFxRates(payload)
    const quote = computeFxQuote({
      snapshot,
      corridor: input.corridor,
      direction: input.direction,
      amountMinor: BigInt(input.amountMinor),
    })

    const nowMs = Date.now()
    const serverNow = new Date(nowMs).toISOString()
    const expiresAt = new Date(nowMs + FX_LOCK_DURATION_MS).toISOString()
    const quoteRef = `qte_${crypto.randomUUID()}`

    const created = await runInTransaction(payload, async (req) => {
      const doc = await payload.create({
        collection: 'fx-shields',
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
        data: {
          quoteRef,
          userId: user.id,
          corridor: input.corridor,
          direction: input.direction,
          inputAmountMinor: quote.inputAmountMinor,
          outputAmountMinor: quote.grossOutputMinor,
          midMarketRateScaled: quote.midMarketRateScaled,
          appliedRateScaled: quote.appliedRateScaled,
          feeBps: quote.nettingFeeBps,
          feeMinor: quote.feeMinor,
          netMinor: quote.netMinor,
          source: snapshot.source,
          providerAsOf: snapshot.providerAsOf,
          fetchedAt: snapshot.fetchedAt,
          isStale: snapshot.stale,
          pegType: quote.peg.type,
          pegUsdRate: quote.peg.usdRate,
          status: 'active',
          expiresAt,
          isSimulated: true,
        },
      })

      await writeAudit(
        payload,
        {
          actorId: user.id,
          actorRole: user.role,
          action: 'shield.create',
          outcome: 'ok',
          referenceId: quoteRef,
          summary: `Locked 60s FX shield quote ${quoteRef} for ${quote.inputCurrency} -> ${quote.outputCurrency}.`,
          payload: {
            quoteRef,
            corridor: input.corridor,
            direction: input.direction,
            inputAmountMinor: quote.inputAmountMinor,
            feeBps: quote.nettingFeeBps,
            source: snapshot.source,
            providerAsOf: snapshot.providerAsOf,
            stale: snapshot.stale,
            expiresAt,
          },
        },
        req,
      )
      return doc
    })

    const responseNowMs = Date.now()
    const rateDisplay = formatRateSignificant(BigInt(created.appliedRateScaled), 8)

    return jsonOk(
      {
        shield: {
          quoteRef: created.quoteRef,
          corridor: created.corridor,
          direction: created.direction,
          fromCurrency: quote.inputCurrency,
          toCurrency: quote.outputCurrency,
          inputAmountMinor: created.inputAmountMinor,
          grossOutputMinor: created.outputAmountMinor,
          netOutputMinor: created.netMinor,
          feeBps: created.feeBps,
          feeCurrency: quote.outputCurrency,
          settlementFeeCurrency: quote.outputCurrency,
          settlementFeeMinor: created.feeMinor,
          feeMinor: created.feeMinor,
          netMinor: created.netMinor,
          midMarketRate: rateDisplay,
          appliedRate: rateDisplay,
          midMarketRateScaled: created.midMarketRateScaled,
          appliedRateScaled: created.appliedRateScaled,
          hiddenFxMarkupBps: 0,
          source: created.source,
          providerAsOf: created.providerAsOf ?? snapshot.providerAsOf,
          fetchedAt: created.fetchedAt ?? snapshot.fetchedAt,
          stale: Boolean(created.isStale),
          peg: quote.peg,
          status: created.status,
          createdAt: created.createdAt,
          serverNow,
          expiresAt: created.expiresAt,
          secondsRemaining: Math.max(
            0,
            Math.ceil((Date.parse(created.expiresAt) - responseNowMs) / 1000),
          ),
          whyThisPrice: quote.whyThisPrice,
          lockNote: FX_LOCK_NOTE,
          attributionLabel: FX_ATTRIBUTION_LABEL,
          attributionUrl: FX_ATTRIBUTION_URL,
          disclaimer: FX_DISCLAIMER,
          label: FX_DISCLAIMER,
          simulated: true,
        },
      },
      { status: 201, requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
