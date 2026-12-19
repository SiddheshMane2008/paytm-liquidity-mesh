import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { clearAuthCookie, revokeCurrentSession } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { resolveSafeLogoutRedirect } from '@/lib/security'

/**
 * Safe admin logout endpoint (fixes F-17 Host-header injection & L-01 DB session revocation).
 * Revokes the admin session row server-side, clears the cookie with matching Secure flag,
 * and redirects strictly to the allowlisted local/configured origin.
 */
export async function GET(request: NextRequest) {
  try {
    const payload = await getPayloadReady()
    await revokeCurrentSession(request, payload)
  } catch {
    // Still clear cookie and redirect safely even if session was already expired/invalid.
  }
  const destination = resolveSafeLogoutRedirect(request)
  const response = NextResponse.redirect(destination, { status: 302 })
  clearAuthCookie(response, request)
  return response
}
