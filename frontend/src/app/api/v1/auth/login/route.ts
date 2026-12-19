import { writeAudit } from '@/lib/audit'
import { sanitizeUser, setAuthCookie } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { loginSchema, parseJsonBody } from '@/lib/validation'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    checkRateLimit(request, 'auth')
    const input = await parseJsonBody(request, loginSchema)
    const email = input.email.toLowerCase()
    const payload = await getPayloadReady()

    let loginResult
    try {
      loginResult = await payload.login({
        collection: 'users',
        data: { email, password: input.password },
        depth: 0,
      })
    } catch {
      // Capture failed login safely (zero password echo, zero user enumeration).
      await writeAudit(payload, {
        actorId: 'guest',
        actorRole: 'guest',
        action: 'auth.login',
        outcome: 'denied',
        summary: 'Failed login attempt rejected (invalid credentials).',
        payload: { email },
      })
      throw new ApiError({
        status: 401,
        type: 'authentication_error',
        code: 'invalid_credentials',
        message: 'Invalid email or password.',
      })
    }

    if (!loginResult.token || !loginResult.user) {
      await writeAudit(payload, {
        actorId: 'guest',
        actorRole: 'guest',
        action: 'auth.login',
        outcome: 'denied',
        summary: 'Failed login attempt rejected (no session issued).',
        payload: { email },
      })
      throw new ApiError({
        status: 401,
        type: 'authentication_error',
        code: 'invalid_credentials',
        message: 'Invalid email or password.',
      })
    }

    const user = sanitizeUser(loginResult.user)
    await writeAudit(payload, {
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.login',
      outcome: 'ok',
      referenceId: reqId,
      summary: `User logged in (${user.role}).`,
      payload: { userId: user.id, email: user.email, role: user.role },
    })

    const response = jsonOk({ user, simulated: true }, { requestId: reqId })
    setAuthCookie(response, loginResult.token, request)
    return response
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
