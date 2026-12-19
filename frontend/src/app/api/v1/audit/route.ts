import type { Where } from 'payload'
import { writeAudit } from '@/lib/audit'
import { authenticateActor } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk, methodNotAllowed } from '@/lib/errors'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { checkRateLimit } from '@/lib/rate-limit'
import { auditQuerySchema, parseWithSchema } from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const { isAdmin, user } = await authenticateActor(request, payload)

    if (!isAdmin && !user) {
      await writeAudit(payload, {
        actorId: 'guest',
        actorRole: 'guest',
        action: 'audit.read',
        outcome: 'denied',
        summary: 'Unauthenticated audit log read blocked (401).',
      }).catch(() => undefined)
      throw new ApiError({
        status: 401,
        type: 'authentication_error',
        code: 'authentication_required',
        message: 'Authentication required to inspect audit logs.',
      })
    }

    checkRateLimit(request, 'read', isAdmin ? 'admin' : user?.id)

    const url = new URL(request.url)
    const query = parseWithSchema(
      {
        page: url.searchParams.get('page') ?? undefined,
        limit: url.searchParams.get('limit') ?? undefined,
        action: url.searchParams.get('action') ?? undefined,
      },
      auditQuerySchema,
    )

    // Strict scoping: regular users see ONLY their own audit rows; admins see full trail.
    const clauses: Where[] = []
    if (!isAdmin && user) {
      clauses.push({ actorId: { equals: user.id } })
    }
    if (query.action) {
      clauses.push({ action: { equals: query.action } })
    }

    const where: Where | undefined =
      clauses.length === 0 ? undefined : clauses.length === 1 ? clauses[0] : { and: clauses }

    const res = await payload.find({
      collection: 'audit-logs',
      where,
      sort: '-createdAt',
      page: query.page ?? 1,
      limit: query.limit ?? 50,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })

    return jsonOk(
      {
        scope: isAdmin ? 'admin_all' : 'self',
        events: res.docs.map((e) => ({
          eventRef: e.eventRef,
          actor: e.actorId,
          role: e.actorRole,
          action: e.action,
          outcome: e.outcome,
          reference_id: e.referenceId ?? null,
          payload_hash: e.payloadHash,
          summary: e.summary,
          timestamp: e.createdAt,
          simulated: true,
        })),
        pagination: {
          page: res.page ?? 1,
          limit: res.limit,
          totalDocs: res.totalDocs,
          totalPages: res.totalPages,
          hasNextPage: res.hasNextPage,
        },
      },
      { requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}

export function POST(request: Request) {
  return methodNotAllowed(['GET'], request)
}

export function PUT(request: Request) {
  return methodNotAllowed(['GET'], request)
}

export function PATCH(request: Request) {
  return methodNotAllowed(['GET'], request)
}

export function DELETE(request: Request) {
  return methodNotAllowed(['GET'], request)
}
