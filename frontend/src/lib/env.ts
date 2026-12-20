import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const PLACEHOLDER_SECRET = 'replace-with-local-random-secret'
const MIN_SECRET_LENGTH = 16

let cachedLocalSecret: string | undefined

export function isPostgresConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const adapter = (env.DATABASE_ADAPTER ?? '').trim().toLowerCase()
  const url = (
    env.DATABASE_URL ??
    env.STORAGE_DATABASE_URL ??
    env.STORAGE_POSTGRES_URL ??
    env.POSTGRES_URL ??
    ''
  )
    .trim()
    .toLowerCase()
  return (
    adapter === 'postgres' ||
    adapter === 'postgresql' ||
    url.startsWith('postgres://') ||
    url.startsWith('postgresql://')
  )
}

export function getPayloadSecret(env: NodeJS.ProcessEnv = process.env): string {
  const provided = env.PAYLOAD_SECRET?.trim()
  if (provided && provided !== PLACEHOLDER_SECRET) {
    if (provided.length < MIN_SECRET_LENGTH) {
      throw new Error(`PAYLOAD_SECRET must be at least ${MIN_SECRET_LENGTH} characters long.`)
    }
    return provided
  }

  if (env.REQUIRE_EXPLICIT_SECRET === 'true' || isPostgresConfigured(env)) {
    throw new Error(
      'PAYLOAD_SECRET environment variable must be set (and not the placeholder) for production or Postgres deployments.',
    )
  }

  if (cachedLocalSecret) return cachedLocalSecret

  const dataDir = path.resolve(process.cwd(), 'data')
  const secretPath = path.join(dataDir, '.dev-secret')
  fs.mkdirSync(dataDir, { recursive: true })

  if (fs.existsSync(secretPath)) {
    const existing = fs.readFileSync(secretPath, 'utf8').trim()
    if (existing.length >= MIN_SECRET_LENGTH) {
      cachedLocalSecret = existing
      return existing
    }
  }

  const generated = crypto.randomBytes(32).toString('hex')
  fs.writeFileSync(secretPath, generated, { encoding: 'utf8', mode: 0o600 })
  cachedLocalSecret = generated
  return generated
}

export function getRateLimitConfig(env: NodeJS.ProcessEnv = process.env): {
  authMax: number
  moneyMax: number
  readMax: number
  windowMs: number
} {
  const parsePosInt = (raw: string | undefined, fallback: number): number => {
    const parsed = Number.parseInt(raw ?? '', 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  }
  return {
    authMax: parsePosInt(env.RATE_LIMIT_AUTH_MAX, 20),
    moneyMax: parsePosInt(env.RATE_LIMIT_MONEY_MAX, 60),
    readMax: parsePosInt(env.RATE_LIMIT_READ_MAX, 120),
    windowMs: 60_000,
  }
}

export function isTrustedProxy(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TRUST_PROXY === 'true'
}

export function isHttpsRequest(request: Request): boolean {
  if (isTrustedProxy()) {
    const forwardedProto = request.headers
      .get('x-forwarded-proto')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase()
    if (forwardedProto === 'https') return true
  }
  try {
    return new URL(request.url).protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Unified cookie `Secure` flag rule across Users, Admins, and custom auth routes:
 * - Explicit `COOKIE_SECURE=true` -> true.
 * - Explicit `COOKIE_SECURE=false` or `LOCAL_HTTP=true` -> false (local http://127.0.0.1 DX).
 * - HTTPS request -> true.
 * - Otherwise fail-closed in production (`NODE_ENV === 'production' && LOCAL_HTTP !== 'true'`).
 */
export function shouldUseSecureCookie(request?: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.COOKIE_SECURE === 'true') return true
  if (env.COOKIE_SECURE === 'false' || env.LOCAL_HTTP === 'true') return false
  if (request && isHttpsRequest(request)) return true
  return env.NODE_ENV === 'production'
}
