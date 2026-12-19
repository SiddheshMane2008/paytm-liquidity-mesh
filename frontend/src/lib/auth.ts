import type { NextResponse } from 'next/server'
import { createPayloadRequest, logoutOperation, type Payload } from 'payload'
import { writeAudit } from './audit'
import { shouldUseSecureCookie } from './env'
import { ApiError } from './errors'
import { INTERNAL_CONTEXT, isPayloadAdmin } from './internal-context'
import type { CorridorCurrency } from './money'

export type UserRole = 'NRI' | 'SMB'

export interface AuthenticatedUser {
  id: string
  email: string
  role: UserRole
  displayName: string
  homeCorridor: CorridorCurrency
  isDemo: boolean
  isSimulated: boolean
  kycStatus: string
}

export const AUTH_COOKIE_NAME = 'payload-token'
export const SESSION_MAX_AGE_SECONDS = 7200

export function sanitizeUser(doc: {
  id: string | number
  email: string
  role: string
  displayName: string
  homeCorridor: string
  isDemo?: boolean | null
  isSimulated?: boolean | null
  kycStatus?: string | null
}): AuthenticatedUser {
  return {
    id: String(doc.id),
    email: doc.email,
    role: doc.role === 'SMB' ? 'SMB' : 'NRI',
    displayName: doc.displayName,
    homeCorridor: (['AED', 'SGD', 'SAR', 'IDR'].includes(doc.homeCorridor)
      ? doc.homeCorridor
      : 'AED') as CorridorCurrency,
    isDemo: Boolean(doc.isDemo),
    isSimulated: doc.isSimulated !== false,
    kycStatus: doc.kycStatus ?? 'simulated_verified',
  }
}

/**
 * Single `payload.auth()` call returning both admin status and sanitized user (`L-09` dedup).
 */
export async function authenticateActor(
  request: Request,
  payload: Payload,
): Promise<{
  isAdmin: boolean
  user: AuthenticatedUser | null
  rawUser: Awaited<ReturnType<Payload['auth']>>['user']
}> {
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) {
    return { isAdmin: false, user: null, rawUser: null }
  }
  if (isPayloadAdmin({ user })) {
    return { isAdmin: true, user: null, rawUser: user }
  }
  if (user.collection === 'users') {
    return {
      isAdmin: false,
      rawUser: user,
      user: sanitizeUser({
        id: user.id,
        email: user.email,
        role: user.role,
        displayName: user.displayName,
        homeCorridor: user.homeCorridor,
        isDemo: user.isDemo,
        isSimulated: user.isSimulated,
        kycStatus: user.kycStatus,
      }),
    }
  }
  return { isAdmin: false, user: null, rawUser: user }
}

/**
 * Authenticate solely via Payload's signed JWT cookie/Authorization header.
 * NEVER trusts client-supplied x-user-id, x-role, body.userId, body.role, or body.balance.
 */
export async function authenticateRequest(
  request: Request,
  payload: Payload,
): Promise<AuthenticatedUser | null> {
  const actor = await authenticateActor(request, payload)
  return actor.user
}

/**
 * Revoke the caller's server-side DB session (`users_sessions` / `admins_sessions`) via Payload's
 * native `logoutOperation`, ensuring replayed pre-logout JWT cookies fail with `401` (`L-01`).
 */
export async function revokeCurrentSession(
  request: Request,
  payload: Payload,
): Promise<{ user: AuthenticatedUser | null; isAdmin: boolean; revoked: boolean }> {
  const actor = await authenticateActor(request, payload)
  if (!actor.rawUser) {
    return { user: null, isAdmin: false, revoked: false }
  }
  const slug = actor.rawUser.collection
  const collection = payload.collections[slug]
  if (!collection) {
    return { user: actor.user, isAdmin: actor.isAdmin, revoked: false }
  }
  const req = await createPayloadRequest({
    payload,
    user: actor.rawUser,
    context: { ...INTERNAL_CONTEXT },
  })
  await logoutOperation({
    collection,
    req,
  })
  return { user: actor.user, isAdmin: actor.isAdmin, revoked: true }
}

export async function requireUser(
  request: Request,
  payload: Payload,
  actionForAudit?: string,
): Promise<AuthenticatedUser> {
  const user = await authenticateRequest(request, payload)
  if (!user) {
    if (actionForAudit) {
      await writeAudit(payload, {
        actorId: 'guest',
        actorRole: 'guest',
        action: actionForAudit,
        outcome: 'denied',
        summary: 'Unauthenticated request blocked (401).',
      }).catch(() => undefined)
    }
    throw new ApiError({
      status: 401,
      type: 'authentication_error',
      code: 'authentication_required',
      message: 'Authentication required. Please log in to continue.',
    })
  }
  return user
}

export async function requireRole(
  request: Request,
  payload: Payload,
  allowedRoles: readonly UserRole[],
  actionForAudit: string,
): Promise<AuthenticatedUser> {
  const user = await requireUser(request, payload, actionForAudit)
  if (!allowedRoles.includes(user.role)) {
    await writeAudit(payload, {
      actorId: user.id,
      actorRole: user.role,
      action: actionForAudit,
      outcome: 'denied',
      summary: `Role ${user.role} denied; requires ${allowedRoles.join(' or ')}.`,
    }).catch(() => undefined)
    throw new ApiError({
      status: 403,
      type: 'permission_error',
      code: 'insufficient_role',
      message: `This action requires role ${allowedRoles.join(' or ')}.`,
    })
  }
  return user
}

export function setAuthCookie<T>(
  response: NextResponse<T>,
  token: string,
  request: Request,
): void {
  response.cookies.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(request),
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  })
}

export function clearAuthCookie<T>(response: NextResponse<T>, request: Request): void {
  response.cookies.set(AUTH_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(request),
    path: '/',
    maxAge: 0,
  })
}
