import type { Payload } from 'payload'
import { hashCanonicalPayload } from './canonical-json'
import { ApiError } from './errors'
import { INTERNAL_CONTEXT } from './internal-context'
import { runInTransaction, type TxReq } from './ledger-service'

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000
/** Short lease so a crashed worker cannot trap an Idempotency-Key in `in_progress` for 24h (`L-06`). */
const IN_PROGRESS_LEASE_MS = 30_000

export interface IdempotentResult<T> {
  status: number
  body: T
  replayed: boolean
}

type ClaimOutcome<T> =
  | { kind: 'replay'; status: number; body: T }
  | { kind: 'claimed'; recordId: string | number }

export function isUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const code = String((err as { code?: unknown }).code ?? '')
  const cause = (err as { cause?: { code?: unknown; message?: unknown } }).cause
  const causeCode = String(cause?.code ?? '')
  const causeMsg = String(cause?.message ?? '')
  const detail = JSON.stringify((err as { data?: unknown }).data ?? '')
  const text = `${err.name} ${err.message} ${code} ${causeCode} ${causeMsg} ${detail}`
  return /UNIQUE constraint|SQLITE_CONSTRAINT_UNIQUE|23505|must be unique|duplicate key|already registered|already exists/i.test(
    text,
  )
}

/**
 * Stripe-grade Idempotency-Key wrapper scoped strictly to `(userId, key)`.
 *
 * - Same user + same endpoint + same canonical payload + completed -> replay exact status & body (0 extra writes).
 * - Same user + different endpoint OR different canonical payload -> 400 `idempotency_error` (D-012).
 * - Same user + same key + fresh in_progress (< 30s lease) -> 409 `idempotency_conflict`.
 * - Same user + same key + stale in_progress (>= 30s lease) -> safely reclaimed.
 * - Different users sharing the same key -> completely isolated (`${userId}:${key}`).
 * - Unique constraint collisions (multi-worker / Postgres) -> 409 `idempotency_conflict` (never 500).
 * - Business execution + marking record `completed` commit inside the SAME DB transaction!
 */
export async function executeWithIdempotency<T>(options: {
  payload: Payload
  userId: string
  key?: string
  endpoint: string
  payloadBody: unknown
  handler: (req: TxReq) => Promise<{ status?: number; body: T }>
}): Promise<IdempotentResult<T>> {
  const { payload, userId, key, endpoint, payloadBody, handler } = options

  if (!key) {
    const out = await runInTransaction(payload, (req) => handler(req))
    return { status: out.status ?? 200, body: out.body, replayed: false }
  }

  const compositeKey = `${userId}:${key}`
  const requestHash = hashCanonicalPayload(payloadBody)

  // Step 1: Atomically check/claim the idempotency slot.
  const claim = await runInTransaction<ClaimOutcome<T>>(payload, async (req) => {
    const existingRes = await payload.find({
      collection: 'idempotency-records',
      where: { compositeKey: { equals: compositeKey } },
      limit: 1,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
      req,
    })

    const existing = existingRes.docs[0]
    const nowMs = Date.now()
    if (existing) {
      const expiresMs = Date.parse(existing.expiresAt)
      if (Number.isFinite(expiresMs) && expiresMs > nowMs) {
        if (existing.endpoint !== endpoint || existing.requestHash !== requestHash) {
          throw new ApiError({
            status: 400,
            type: 'idempotency_error',
            code: 'idempotency_error',
            message:
              'This Idempotency-Key was already used with a different endpoint or request payload.',
            param: 'Idempotency-Key',
          })
        }
        if (existing.status === 'in_progress') {
          const startedMs = Date.parse(existing.updatedAt || existing.createdAt)
          const leaseExpired =
            Number.isFinite(startedMs) && nowMs - startedMs > IN_PROGRESS_LEASE_MS
          if (!leaseExpired) {
            throw new ApiError({
              status: 409,
              type: 'conflict_error',
              code: 'idempotency_conflict',
              message:
                'A request with this Idempotency-Key is currently in progress. Please retry.',
              param: 'Idempotency-Key',
            })
          }
          // Reclaim stale in_progress lease cleanly after crash/timeout.
          await payload.update({
            collection: 'idempotency-records',
            id: existing.id,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
            data: {
              status: 'in_progress',
              httpStatus: null,
              responseBody: null,
              expiresAt: new Date(nowMs + IDEMPOTENCY_TTL_MS).toISOString(),
            },
          })
          return { kind: 'claimed', recordId: existing.id }
        }
        return {
          kind: 'replay',
          status: existing.httpStatus ?? 200,
          body: existing.responseBody as T,
        }
      }

      // Expired record: reclaim cleanly using `null` (not `undefined`) to clear stale columns.
      await payload.update({
        collection: 'idempotency-records',
        id: existing.id,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
        data: {
          endpoint,
          requestHash,
          status: 'in_progress',
          httpStatus: null,
          responseBody: null,
          expiresAt: new Date(nowMs + IDEMPOTENCY_TTL_MS).toISOString(),
        },
      })
      return { kind: 'claimed', recordId: existing.id }
    }

    try {
      const created = await payload.create({
        collection: 'idempotency-records',
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
        data: {
          compositeKey,
          userId,
          key,
          endpoint,
          requestHash,
          status: 'in_progress',
          expiresAt: new Date(nowMs + IDEMPOTENCY_TTL_MS).toISOString(),
        },
      })
      return { kind: 'claimed', recordId: created.id }
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError({
          status: 409,
          type: 'conflict_error',
          code: 'idempotency_conflict',
          message: 'A request with this Idempotency-Key is currently in progress. Please retry.',
          param: 'Idempotency-Key',
        })
      }
      throw err
    }
  })

  if (claim.kind === 'replay') {
    return { status: claim.status, body: claim.body, replayed: true }
  }

  // Step 2: Run business mutation AND mark idempotency record `completed` atomically in one transaction.
  try {
    const out = await runInTransaction(payload, async (req) => {
      const result = await handler(req)
      const status = result.status ?? 200
      await payload.update({
        collection: 'idempotency-records',
        id: claim.recordId,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
        data: {
          status: 'completed',
          httpStatus: status,
          responseBody: result.body as Record<string, unknown>,
        },
      })
      return { status, body: result.body }
    })
    return { status: out.status, body: out.body, replayed: false }
  } catch (err) {
    // Release or cache failure status outside rolled-back transaction so record never sticks in_progress.
    try {
      await runInTransaction(payload, async (req) => {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          await payload.update({
            collection: 'idempotency-records',
            id: claim.recordId,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
            data: {
              status: 'completed',
              httpStatus: err.status,
              responseBody: {
                error: {
                  type: err.type,
                  code: err.code,
                  message: err.message,
                  ...(err.param ? { param: err.param } : {}),
                },
              },
            },
          })
        } else {
          // Transient 5xx failure: expire immediately so client can safely retry with the same key.
          await payload.update({
            collection: 'idempotency-records',
            id: claim.recordId,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
            data: {
              status: 'completed',
              httpStatus: 500,
              responseBody: null,
              expiresAt: new Date(0).toISOString(),
            },
          })
        }
      })
    } catch {
      // swallow secondary update error so original domain error surfaces cleanly
    }
    throw err
  }
}
