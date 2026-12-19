import type { Where } from 'payload'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { checkRateLimit } from '@/lib/rate-limit'
import { parseWithSchema, transactionsQuerySchema } from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'transaction.list')
    checkRateLimit(request, 'read', user.id)

    const url = new URL(request.url)
    const query = parseWithSchema(
      {
        corridor: url.searchParams.get('corridor') ?? undefined,
        type: url.searchParams.get('type') ?? undefined,
        page: url.searchParams.get('page') ?? undefined,
        limit: url.searchParams.get('limit') ?? undefined,
      },
      transactionsQuerySchema,
    )

    const clauses: Where[] = [{ userId: { equals: user.id } }]
    if (query.corridor) clauses.push({ corridor: { equals: query.corridor } })
    if (query.type) clauses.push({ type: { equals: query.type } })

    const res = await payload.find({
      collection: 'ledger-journals',
      where: clauses.length === 1 ? clauses[0] : { and: clauses },
      sort: '-createdAt',
      page: query.page ?? 1,
      limit: query.limit ?? 25,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })

    const journalIds = res.docs.map((j) => j.journalId)
    const entriesByJournal = new Map<
      string,
      Array<{ accountCode: string; accountType: string; currency: string; amountMinor: number }>
    >()

    if (journalIds.length > 0) {
      const entriesRes = await payload.find({
        collection: 'ledger-entries',
        where: { journalId: { in: journalIds } },
        limit: 500,
        depth: 0,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
      })
      for (const e of entriesRes.docs) {
        const list = entriesByJournal.get(e.journalId) ?? []
        list.push({
          accountCode: e.accountCode,
          accountType: e.accountType,
          currency: e.currency,
          amountMinor: e.amountMinor,
        })
        entriesByJournal.set(e.journalId, list)
      }
    }

    // Also include own match events (redacting counterparty orderRef & userId — L-03).
    const includeMatches = !query.type || query.type === 'match'
    const ownMatches: Array<{
      matchRef: string
      corridor: string
      roleInMatch: 'foreign' | 'inr'
      ownOrderRef: string
      matchedInrMinor: number
      foreignMinor: number
      feeInrMinor: number
      bufferUsedMinor: number
      createdAt: string
      simulated: true
    }> = []

    if (includeMatches) {
      const matchClauses: Where[] = [
        {
          or: [
            { foreignUserId: { equals: user.id } },
            { inrUserId: { equals: user.id } },
          ],
        },
      ]
      if (query.corridor) matchClauses.push({ corridor: { equals: query.corridor } })

      const matchRes = await payload.find({
        collection: 'matches',
        where: matchClauses.length === 1 ? matchClauses[0] : { and: matchClauses },
        sort: '-createdAt',
        limit: query.limit ?? 25,
        depth: 0,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
      })
      for (const m of matchRes.docs) {
        const isForeign = m.foreignUserId === user.id
        ownMatches.push({
          matchRef: m.matchRef,
          corridor: m.corridor,
          roleInMatch: isForeign ? 'foreign' : 'inr',
          ownOrderRef: isForeign ? m.foreignOrderRef : m.inrOrderRef,
          matchedInrMinor: m.matchedInrMinor,
          foreignMinor: m.foreignMinor,
          feeInrMinor: m.feeInrMinor,
          bufferUsedMinor: m.bufferUsedMinor,
          createdAt: m.createdAt,
          simulated: true,
        })
      }
    }

    return jsonOk(
      {
        transactions: res.docs.map((j) => ({
          referenceId: j.referenceId,
          journalId: j.journalId,
          type: j.type,
          corridor: j.corridor ?? null,
          memo: j.memo ?? '',
          metadata: j.metadata ?? null,
          createdAt: j.createdAt,
          entries: entriesByJournal.get(j.journalId) ?? [],
          simulated: true,
        })),
        matches: ownMatches,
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
