import { writeAudit } from '@/lib/audit'
import { clearAuthCookie, revokeCurrentSession } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    checkRateLimit(request, 'auth')
    const payload = await getPayloadReady()
    const { user, isAdmin, revoked } = await revokeCurrentSession(request, payload)

    await writeAudit(payload, {
      actorId: user?.id ?? (isAdmin ? 'admin' : 'guest'),
      actorRole: user?.role ?? (isAdmin ? 'admin' : 'guest'),
      action: 'auth.logout',
      outcome: 'ok',
      referenceId: reqId,
      summary: user
        ? `User logged out and DB session revoked (${user.role}).`
        : isAdmin
          ? 'Admin logged out and DB session revoked.'
          : 'Guest logout cleared cookie.',
      payload: { userId: user?.id ?? null, sessionRevoked: revoked },
    })

    const response = jsonOk({ ok: true, sessionRevoked: revoked }, { requestId: reqId })
    clearAuthCookie(response, request)
    return response
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
