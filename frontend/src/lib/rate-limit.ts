/**
 * In-memory sliding-window rate limiter.
 * Deployment note: Suitable for single-instance local demo/server.
 * For multi-instance production deployments, replace the Map store with Redis/Upstash.
 * Proxy headers (`X-Forwarded-For`, `X-Real-IP`) are ignored unless `TRUST_PROXY=true` (L-05).
 */
import { getRateLimitConfig, isTrustedProxy } from './env'
import { ApiError } from './errors'

type BucketKey = string
type LimitCategory = 'auth' | 'money' | 'read'

const buckets = new Map<BucketKey, number[]>()
let lastCleanupAt = Date.now()

function extractClientKey(request: Request): string {
  if (!isTrustedProxy()) {
    // Do not trust spoofable forwarding headers when not behind a verified reverse proxy.
    return 'local'
  }
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (forwarded) return forwarded.slice(0, 64)
  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp.slice(0, 64)
  return 'local'
}

function pruneOldBuckets(now: number, windowMs: number) {
  if (now - lastCleanupAt < windowMs) return
  lastCleanupAt = now
  const cutoff = now - windowMs
  for (const [key, timestamps] of buckets.entries()) {
    const active = timestamps.filter((ts) => ts > cutoff)
    if (active.length === 0) buckets.delete(key)
    else buckets.set(key, active)
  }
}

export function checkRateLimit(
  request: Request,
  category: LimitCategory,
  scopeKey?: string,
): void {
  const config = getRateLimitConfig()
  const maxRequests =
    category === 'auth'
      ? config.authMax
      : category === 'money'
        ? config.moneyMax
        : config.readMax
  const windowMs = config.windowMs
  const now = Date.now()
  pruneOldBuckets(now, windowMs)

  const clientKey = extractClientKey(request)
  const key = `${category}:${scopeKey ?? clientKey}`
  const cutoff = now - windowMs
  const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff)

  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000))
    throw new ApiError({
      status: 429,
      type: 'rate_limit_error',
      code: 'rate_limit_exceeded',
      message: `Too many ${category} requests. Retry after ${retryAfterSeconds}s.`,
      retryAfterSeconds,
    })
  }

  recent.push(now)
  buckets.set(key, recent)
}

export function resetRateLimitsForTest(): void {
  buckets.clear()
}
