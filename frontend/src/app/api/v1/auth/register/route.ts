import { writeAudit } from '@/lib/audit'
import { sanitizeUser, setAuthCookie } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { isUniqueConstraintError } from '@/lib/idempotency'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import {
  runInTransaction,
} from '@/lib/ledger-service'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { parseJsonBody, registerSchema } from '@/lib/validation'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    checkRateLimit(request, 'auth')
    const input = await parseJsonBody(request, registerSchema)
    const email = input.email.toLowerCase()
    const payload = await getPayloadReady()

    // Check email uniqueness cleanly (return generic conflict without leaking DB internals).
    const existing = await payload.find({
      collection: 'users',
      where: { email: { equals: email } },
      limit: 1,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })
    if (existing.docs.length > 0) {
      await writeAudit(payload, {
        actorId: 'guest',
        actorRole: 'guest',
        action: 'auth.register',
        outcome: 'denied',
        summary: 'Registration rejected: email already registered.',
        payload: { email, role: input.role },
      })
      throw new ApiError({
        status: 409,
        type: 'conflict_error',
        code: 'email_already_exists',
        message: 'An account with this email address already exists.',
        param: 'email',
      })
    }

    let createdUser
    try {
      createdUser = await runInTransaction(payload, async (req) => {
        const userDoc = await payload.create({
          collection: 'users',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            email,
            password: input.password,
            role: input.role,
            displayName: input.displayName,
            homeCorridor: input.homeCorridor,
            isDemo: false,
            isSimulated: true,
            kycStatus: 'simulated_verified',
          },
        })

        const userId = String(userDoc.id)
        await writeAudit(
          payload,
          {
            actorId: userId,
            actorRole: input.role,
            action: 'auth.register',
            outcome: 'ok',
            referenceId: `reg:${userId}`,
            summary: `Registered new simulated ${input.role} account.`,
            payload: { userId, email, role: input.role, homeCorridor: input.homeCorridor },
          },
          req,
        )
        return sanitizeUser(userDoc)
      })
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError({
          status: 409,
          type: 'conflict_error',
          code: 'email_already_exists',
          message: 'An account with this email address already exists.',
          param: 'email',
        })
      }
      throw err
    }

    // Authenticate via Payload native auth to mint signed JWT cookie.
    const loginResult = await payload.login({
      collection: 'users',
      data: { email, password: input.password },
      depth: 0,
    })
    if (!loginResult.token) {
      throw new ApiError({
        status: 500,
        type: 'api_error',
        code: 'session_mint_failed',
        message: 'Account created but session could not be initialized.',
      })
    }

    const response = jsonOk(
      { user: createdUser, simulated: true },
      { status: 201, requestId: reqId },
    )
    setAuthCookie(response, loginResult.token, request)
    return response
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
