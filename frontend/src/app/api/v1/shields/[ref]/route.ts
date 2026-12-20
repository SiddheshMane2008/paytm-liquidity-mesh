import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import {
  FX_ATTRIBUTION_LABEL,
  FX_ATTRIBUTION_URL,
  FX_DISCLAIMER,
  FX_LOCK_NOTE,
} from '@/lib/fx-constants'
import {
  computeWhyThisPrice,
  formatRateSignificant,
  getPegMetadata,
} from '@/lib/fx-service'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { withWriteLock } from '@/lib/ledger-service'
import { checkRateLimit } from '@/lib/rate-limit'
import { type CorridorCurrency, type CurrencyCode } from '@/lib/money'
import { parseRefParam } from '@/lib/validation'

export async function GET(
  request: Request,
  context: { params: Promise<{ ref: string }> },
) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'shield.read')
    checkRateLimit(request, 'read', user.id)
    const { ref: rawRef } = await context.params
    const ref = parseRefParam(rawRef, 'ref')

    const res = await payload.find({
      collection: 'fx-shields',
      where: { quoteRef: { equals: ref } },
      limit: 1,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })

    const shield = res.docs[0]
    if (!shield) {
      throw new ApiError({
        status: 404,
        type: 'not_found_error',
        code: 'quote_not_found',
        message: 'FX shield quote not found.',
      })
    }
    if (shield.userId !== user.id) {
      await withWriteLock(() =>
        writeAudit(payload, {
          actorId: user.id,
          actorRole: user.role,
          action: 'shield.read',
          outcome: 'denied',
          referenceId: shield.quoteRef,
          summary: 'Denied cross-user FX shield read attempt (403).',
          payload: { quoteRef: shield.quoteRef },
        }),
      ).catch(() => undefined)
      throw new ApiError({
        status: 403,
        type: 'permission_error',
        code: 'forbidden',
        message: 'You do not have access to this FX shield quote.',
      })
    }

    const nowMs = Date.now()
    const expiresMs = Date.parse(shield.expiresAt)
    const expiredByClock = !Number.isFinite(expiresMs) || expiresMs <= nowMs
    const remainingMs = Number.isFinite(expiresMs) ? Math.max(0, expiresMs - nowMs) : 0
    const effectiveStatus =
      shield.status === 'active' && expiredByClock ? 'expired' : shield.status

    const fromCurrency: CurrencyCode =
      shield.direction === 'FOREIGN_TO_INR' ? (shield.corridor as CorridorCurrency) : 'INR'
    const toCurrency: CurrencyCode =
      shield.direction === 'FOREIGN_TO_INR' ? 'INR' : (shield.corridor as CorridorCurrency)

    const rateDisplay = formatRateSignificant(BigInt(shield.appliedRateScaled), 8)
    const peg = getPegMetadata(
      shield.corridor as CorridorCurrency,
      undefined,
      shield.pegUsdRate ?? null,
    )
    const basisInrMinor =
      shield.direction === 'FOREIGN_TO_INR'
        ? BigInt(shield.outputAmountMinor)
        : BigInt(shield.inputAmountMinor)
    const whyThisPrice = computeWhyThisPrice({
      basisInrMinor,
      midMarketRate: rateDisplay,
      appliedRate: rateDisplay,
      peg,
      feeBps: BigInt(shield.feeBps),
    })

    return jsonOk(
      {
        shield: {
          quoteRef: shield.quoteRef,
          corridor: shield.corridor,
          direction: shield.direction,
          fromCurrency,
          toCurrency,
          inputAmountMinor: shield.inputAmountMinor,
          grossOutputMinor: shield.outputAmountMinor,
          netOutputMinor: shield.netMinor,
          feeBps: shield.feeBps,
          feeCurrency: toCurrency,
          settlementFeeCurrency: toCurrency,
          settlementFeeMinor: shield.feeMinor,
          feeMinor: shield.feeMinor,
          netMinor: shield.netMinor,
          midMarketRate: rateDisplay,
          appliedRate: rateDisplay,
          midMarketRateScaled: shield.midMarketRateScaled,
          appliedRateScaled: shield.appliedRateScaled,
          hiddenFxMarkupBps: 0,
          source: shield.source,
          providerAsOf: shield.providerAsOf ?? null,
          fetchedAt: shield.fetchedAt ?? null,
          stale: Boolean(shield.isStale),
          pegType: shield.pegType,
          peg,
          status: effectiveStatus,
          confirmedRef: shield.confirmedRef ?? null,
          createdAt: shield.createdAt,
          serverNow: new Date(nowMs).toISOString(),
          expiresAt: shield.expiresAt,
          secondsRemaining: Math.ceil(remainingMs / 1000),
          whyThisPrice,
          lockNote: FX_LOCK_NOTE,
          attributionLabel: FX_ATTRIBUTION_LABEL,
          attributionUrl: FX_ATTRIBUTION_URL,
          disclaimer: FX_DISCLAIMER,
          simulated: true,
        },
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
