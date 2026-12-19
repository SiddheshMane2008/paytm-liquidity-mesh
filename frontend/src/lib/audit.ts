import crypto from 'node:crypto'
import type { Payload, PayloadRequest } from 'payload'
import { hashCanonicalPayload } from './canonical-json'
import { INTERNAL_CONTEXT } from './internal-context'

export type AuditActorRole = 'NRI' | 'SMB' | 'guest' | 'admin' | 'system'
export type AuditOutcome = 'ok' | 'denied' | 'error'

const SENSITIVE_KEY_PATTERN = /password|secret|token|cookie|hash|salt|authorization|api.?key|set-cookie/i

/** Recursively strip secret/credential keys before hashing or summarizing in audit logs. */
export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return null
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'string') return value.slice(0, 240)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeForAudit(item, depth + 1))
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) continue
      out[k] = sanitizeForAudit(v, depth + 1)
    }
    return out
  }
  return null
}

export interface WriteAuditInput {
  actorId: string
  actorRole: AuditActorRole
  action: string
  outcome: AuditOutcome
  referenceId?: string
  payload?: unknown
  summary: string
}

export function makeAuditEventRef(): string {
  return `evt_${crypto.randomUUID()}`
}

export async function writeAudit(
  payload: Payload,
  input: WriteAuditInput,
  req?: Partial<PayloadRequest> & { payload: Payload },
): Promise<string> {
  const eventRef = makeAuditEventRef()
  const sanitizedPayload = sanitizeForAudit(input.payload ?? {})
  const payloadHash = hashCanonicalPayload(sanitizedPayload)
  const safeSummary = input.summary
    .replace(/\bBearer\s+[a-zA-Z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/(password|token|cookie|secret|api_?key|authorization)([=:\s]+)[^\s&;,]+/gi, '$1$2[redacted]')
    .slice(0, 240)

  await payload.create({
    collection: 'audit-logs',
    overrideAccess: false,
    context: { ...INTERNAL_CONTEXT },
    ...(req ? { req } : {}),
    data: {
      eventRef,
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      outcome: input.outcome,
      referenceId: input.referenceId,
      payloadHash,
      summary: safeSummary,
      isSimulated: true,
    },
  })

  return eventRef
}
