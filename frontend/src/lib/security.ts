import { isTrustedProxy } from './env'
import { ApiError } from './errors'

/**
 * Defense-in-depth CSRF Origin verification for state-changing HTTP routes.
 * - If no `Origin` header is present (same-process tests, CLI clients), allow (auth cookies remain SameSite=Lax).
 * - If an `Origin` header is present, its host must match the request Host, configured site origin,
 *   or (only when `TRUST_PROXY=true`) `X-Forwarded-Host` (L-05).
 */
export function assertSameOrigin(request: Request): void {
  const method = request.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return

  const originHeader = request.headers.get('origin')
  if (!originHeader) return

  let originHost: string
  try {
    originHost = new URL(originHeader).host.toLowerCase()
  } catch {
    throw new ApiError({
      status: 403,
      type: 'permission_error',
      code: 'invalid_origin',
      message: 'Malformed Origin header.',
    })
  }

  const allowedHosts = new Set<string>()
  const hostHeader = request.headers.get('host')?.trim().toLowerCase()
  if (hostHeader) allowedHosts.add(hostHeader)

  if (isTrustedProxy()) {
    const forwardedHost = request.headers
      .get('x-forwarded-host')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase()
    if (forwardedHost) allowedHosts.add(forwardedHost)
  }

  try {
    allowedHosts.add(new URL(request.url).host.toLowerCase())
  } catch {
    // ignore invalid request.url
  }

  if (process.env.NEXT_PUBLIC_SITE_URL) {
    try {
      allowedHosts.add(new URL(process.env.NEXT_PUBLIC_SITE_URL).host.toLowerCase())
    } catch {
      // ignore invalid NEXT_PUBLIC_SITE_URL
    }
  }

  if (!allowedHosts.has(originHost)) {
    throw new ApiError({
      status: 403,
      type: 'permission_error',
      code: 'csrf_origin_mismatch',
      message: 'Cross-origin state-changing request rejected.',
    })
  }
}

/**
 * Resolve a safe redirect target (prevents Host-header injection & open redirects).
 */
export function resolveSafeLogoutRedirect(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (configured) {
    try {
      const parsed = new URL(configured)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return `${parsed.origin}/`
      }
    } catch {
      // fallback below
    }
  }
  const url = new URL(request.url)
  // Always use the local listener origin (never the untrusted Host header).
  return `${url.origin}/`
}
