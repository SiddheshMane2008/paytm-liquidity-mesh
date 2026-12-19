import crypto from 'node:crypto'
import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import {
  getCorridorByCurrency,
  getPairCrossRateScaled,
  getPayloadReady,
  getUnitsPerUsdScaledMap,
} from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { NETTING_FEE_BPS, computeFeeMinor } from '@/lib/fees'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { runInTransaction } from '@/lib/ledger-service'
import {
  convertMinor,
  formatScaled,
  toSafeNumber,
  type CurrencyCode,
} from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { createShieldSchema, parseJsonBody } from '@/lib/validation'

const SHIELD_LOCK_DURATION_MS = 60_000

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'shield.create')
    checkRateLimit(request, 'money', user.id)
    const input = await parseJsonBody(request, createShieldSchema)

    const [corridor, unitsPerUsd] = await Promise.all([
      getCorridorByCurrency(payload, input.corridor),
      getUnitsPerUsdScaledMap(payload),
    ])

    const fromCurrency: CurrencyCode =
      input.direction === 'FOREIGN_TO_INR' ? input.corridor : 'INR'
    const toCurrency: CurrencyCode =
      input.direction === 'FOREIGN_TO_INR' ? 'INR' : input.corridor

    const rateScaled = getPairCrossRateScaled(unitsPerUsd, fromCurrency, toCurrency)
    const inputMinor = BigInt(input.amountMinor)
    const grossOutputMinor = convertMinor(
      inputMinor,
      unitsPerUsd[fromCurrency],
      unitsPerUsd[toCurrency],
    )
    if (grossOutputMinor <= 0n) {
      throw new ApiError({
        status: 400,
        type: 'invalid_request_error',
        code: 'amount_too_small',
        message: 'Quoted output amount rounds to zero minor units.',
        param: 'amountMinor',
      })
    }
    const fee = computeFeeMinor(grossOutputMinor, NETTING_FEE_BPS)

    const nowMs = Date.now()
    const expiresAt = new Date(nowMs + SHIELD_LOCK_DURATION_MS).toISOString()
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
          inputAmountMinor: toSafeNumber(inputMinor),
          outputAmountMinor: toSafeNumber(grossOutputMinor),
          midMarketRateScaled: rateScaled.toString(),
          appliedRateScaled: rateScaled.toString(),
          feeBps: Number(NETTING_FEE_BPS),
          feeMinor: toSafeNumber(fee.feeMinor),
          netMinor: toSafeNumber(fee.netMinor),
          source: corridor.source,
          pegType: corridor.peg.type,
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
          summary: `Created 60s FX shield quote ${quoteRef} for ${fromCurrency} -> ${toCurrency}.`,
          payload: {
            quoteRef,
            corridor: input.corridor,
            direction: input.direction,
            inputAmountMinor: input.amountMinor,
            feeBps: Number(NETTING_FEE_BPS),
            expiresAt,
          },
        },
        req,
      )
      return doc
    })

    return jsonOk(
      {
        shield: {
          quoteRef: created.quoteRef,
          corridor: created.corridor,
          direction: created.direction,
          fromCurrency,
          toCurrency,
          inputAmountMinor: created.inputAmountMinor,
          grossOutputMinor: created.outputAmountMinor,
          feeBps: created.feeBps,
          feeMinor: created.feeMinor,
          netMinor: created.netMinor,
          midMarketRate: formatScaled(rateScaled, 12, 8),
          appliedRate: formatScaled(rateScaled, 12, 8),
          midMarketRateScaled: created.midMarketRateScaled,
          appliedRateScaled: created.appliedRateScaled,
          hiddenFxMarkupBps: 0,
          source: created.source,
          peg: corridor.peg,
          status: created.status,
          createdAt: created.createdAt,
          expiresAt: created.expiresAt,
          secondsRemaining: Math.max(0, Math.ceil((Date.parse(created.expiresAt) - Date.now()) / 1000)),
          label: 'Indicative seeded rate (P2); live FX lock activates in P3',
          simulated: true,
        },
      },
      { status: 201, requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
