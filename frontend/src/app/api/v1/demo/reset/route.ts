import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { resetUserDemoData } from '@/lib/seed-service'
import { demoResetSchema, parseOptionalJsonBody } from '@/lib/validation'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'demo.reset')
    checkRateLimit(request, 'money', user.id)

    if (!user.isDemo) {
      await writeAudit(payload, {
        actorId: user.id,
        actorRole: user.role,
        action: 'demo.reset',
        outcome: 'denied',
        summary: 'Denied demo reset attempt on non-demo account (403).',
        payload: { userId: user.id },
      })
      throw new ApiError({
        status: 403,
        type: 'permission_error',
        code: 'forbidden',
        message: 'Demo reset is restricted to demo sandbox accounts.',
      })
    }

    const input = await parseOptionalJsonBody(request, demoResetSchema)
    const result = await resetUserDemoData(
      payload,
      {
        id: user.id,
        email: user.email,
        role: user.role,
        isDemo: user.isDemo,
      },
      input.corridor,
    )

    return jsonOk(
      {
        ok: true,
        resetRef: result.resetRef,
        corridor: result.corridor,
        cancelledOrders: result.cancelledOrders,
        restoredOrders: result.restoredOrders,
        balances: result.balances,
        note: 'Restored baseline using compensating zero-sum journals and reopened demo orders; ledger & audit history remain immutable.',
        simulated: true,
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
