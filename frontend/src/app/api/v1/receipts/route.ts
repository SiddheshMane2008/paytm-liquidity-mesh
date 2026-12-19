import type { Where } from 'payload'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { checkRateLimit } from '@/lib/rate-limit'
import { parseWithSchema, receiptsQuerySchema } from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'receipt.list')
    checkRateLimit(request, 'read', user.id)
    const url = new URL(request.url)
    const query = parseWithSchema(
      {
        corridor: url.searchParams.get('corridor') ?? undefined,
        type: url.searchParams.get('type') ?? undefined,
        page: url.searchParams.get('page') ?? undefined,
        limit: url.searchParams.get('limit') ?? undefined,
      },
      receiptsQuerySchema,
    )

    const clauses: Where[] = [{ userId: { equals: user.id } }]
    if (query.corridor) clauses.push({ corridor: { equals: query.corridor } })
    if (query.type) clauses.push({ kind: { equals: query.type } })

    const res = await payload.find({
      collection: 'receipts',
      where: clauses.length === 1 ? clauses[0] : { and: clauses },
      sort: '-createdAt',
      page: query.page ?? 1,
      limit: query.limit ?? 50,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })

    return jsonOk(
      {
        receipts: res.docs.map((r) => ({
          receiptRef: r.receiptRef,
          invoiceRef: r.invoiceRef ?? null,
          relatedRef: r.relatedRef,
          kind: r.kind,
          corridor: r.corridor ?? null,
          label: r.label,
          payload: r.payload,
          createdAt: r.createdAt,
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
