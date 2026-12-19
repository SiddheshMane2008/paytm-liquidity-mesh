import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { formatScaled } from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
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
      await writeAudit(payload, {
        actorId: user.id,
        actorRole: user.role,
        action: 'shield.read',
        outcome: 'denied',
        referenceId: shield.quoteRef,
        summary: 'Denied cross-user FX shield read attempt (403).',
        payload: { quoteRef: shield.quoteRef },
      }).catch(() => undefined)
      throw new ApiError({
        status: 403,
        type: 'permission_error',
        code: 'forbidden',
        message: 'You do not have access to this FX shield quote.',
      })
    }

    const expiresMs = Date.parse(shield.expiresAt)
    const remainingMs = Math.max(0, expiresMs - Date.now())
    const effectiveStatus =
      shield.status === 'active' && remainingMs === 0 ? 'expired' : shield.status

    return jsonOk(
      {
        shield: {
          quoteRef: shield.quoteRef,
          corridor: shield.corridor,
          direction: shield.direction,
          inputAmountMinor: shield.inputAmountMinor,
          grossOutputMinor: shield.outputAmountMinor,
          feeBps: shield.feeBps,
          feeMinor: shield.feeMinor,
          netMinor: shield.netMinor,
          midMarketRate: formatScaled(BigInt(shield.midMarketRateScaled), 12, 8),
          appliedRate: formatScaled(BigInt(shield.appliedRateScaled), 12, 8),
          midMarketRateScaled: shield.midMarketRateScaled,
          appliedRateScaled: shield.appliedRateScaled,
          source: shield.source,
          pegType: shield.pegType,
          status: effectiveStatus,
          confirmedRef: shield.confirmedRef ?? null,
          createdAt: shield.createdAt,
          expiresAt: shield.expiresAt,
          secondsRemaining: Math.ceil(remainingMs / 1000),
          simulated: true,
        },
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
