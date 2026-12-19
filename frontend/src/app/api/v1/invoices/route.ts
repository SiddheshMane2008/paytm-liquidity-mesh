import crypto from 'node:crypto'
import type { Where } from 'payload'
import { requireRole } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { computeInvoiceBreakdown } from '@/lib/fees'
import { executeWithIdempotency } from '@/lib/idempotency'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import {
  clearingAccountCode,
  customerAccountCode,
  deriveAllUserBalances,
  formatUserBalancesResponse,
  invoiceFeeAccountCode,
  postJournal,
} from '@/lib/ledger-service'
import { toSafeNumber } from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import {
  createInvoiceSchema,
  getIdempotencyKey,
  paginationQuerySchema,
  parseJsonBody,
  parseWithSchema,
} from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    // SMB-scoped invoices list (NRI cannot browse SMB credit origination ledger).
    const user = await requireRole(request, payload, ['SMB'], 'invoice.list')
    const url = new URL(request.url)
    const query = parseWithSchema(
      {
        corridor: url.searchParams.get('corridor') ?? undefined,
        page: url.searchParams.get('page') ?? undefined,
        limit: url.searchParams.get('limit') ?? undefined,
      },
      paginationQuerySchema,
    )

    const where: Where = query.corridor
      ? {
          and: [
            { userId: { equals: user.id } },
            { corridor: { equals: query.corridor } },
          ],
        }
      : { userId: { equals: user.id } }

    const res = await payload.find({
      collection: 'invoices',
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
        invoices: res.docs.map((inv) => ({
          invoiceRef: inv.invoiceRef,
          corridor: inv.corridor,
          grossInrMinor: inv.grossInrMinor,
          feeBps: inv.feeBps,
          feeInrMinor: inv.feeInrMinor,
          netInrMinor: inv.netInrMinor,
          yieldBps: inv.yieldBps,
          tenorDays: inv.tenorDays,
          projectedYieldInrMinor: inv.projectedYieldInrMinor,
          buyerLabel: inv.buyerLabel ?? null,
          status: inv.status,
          journalId: inv.journalId,
          createdAt: inv.createdAt,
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

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireRole(request, payload, ['SMB'], 'invoice.create')
    checkRateLimit(request, 'money', user.id)

    const idempotencyKey = getIdempotencyKey(request)
    const input = await parseJsonBody(request, createInvoiceSchema)

    const result = await executeWithIdempotency({
      payload,
      userId: user.id,
      key: idempotencyKey,
      endpoint: 'POST /api/v1/invoices',
      payloadBody: input,
      handler: async (req) => {
        const breakdown = computeInvoiceBreakdown(
          BigInt(input.grossInrMinor),
          BigInt(input.yieldBps),
          BigInt(input.tenorDays),
        )
        const invoiceRef = `inv_${crypto.randomUUID()}`
        const receiptRef = `rcp_inv_${crypto.randomUUID()}`

        // Atomic journal: lender funding clearing -> SMB wallet net + 1.5% invoice origination revenue.
        const posted = await postJournal(
          payload,
          {
            userId: user.id,
            corridor: input.corridor,
            type: 'invoice',
            idempotencyKey,
            memo: `Export invoice ${invoiceRef} funded (${breakdown.feeBps} bps origination fee).`,
            metadata: {
              invoiceRef,
              corridor: input.corridor,
              yieldBps: breakdown.yieldBps,
              tenorDays: breakdown.tenorDays,
              projectedYieldInrMinor: breakdown.projectedYieldInrMinor.toString(),
              receiptRef,
              simulated: true,
            },
            lines: [
              {
                accountCode: clearingAccountCode('external', 'INR'),
                accountType: 'clearing',
                currency: 'INR',
                amountMinor: -breakdown.grossInrMinor,
              },
              {
                accountCode: customerAccountCode(user.id, 'INR'),
                accountType: 'customer',
                userId: user.id,
                currency: 'INR',
                amountMinor: breakdown.netInrMinor,
              },
              {
                accountCode: invoiceFeeAccountCode(),
                accountType: 'revenue',
                currency: 'INR',
                amountMinor: breakdown.feeInrMinor,
              },
            ],
            audit: {
              actorId: user.id,
              actorRole: user.role,
              action: 'invoice.create',
              summary: `Funded invoice ${invoiceRef} gross ${input.grossInrMinor} paise (fee ${breakdown.feeInrMinor.toString()}, net ${breakdown.netInrMinor.toString()}).`,
              payload: {
                invoiceRef,
                corridor: input.corridor,
                grossInrMinor: input.grossInrMinor,
                feeBps: breakdown.feeBps,
                yieldBps: breakdown.yieldBps,
                tenorDays: breakdown.tenorDays,
              },
            },
          },
          req,
        )

        const inv = await payload.create({
          collection: 'invoices',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            invoiceRef,
            userId: user.id,
            corridor: input.corridor,
            grossInrMinor: toSafeNumber(breakdown.grossInrMinor),
            feeBps: breakdown.feeBps,
            feeInrMinor: toSafeNumber(breakdown.feeInrMinor),
            netInrMinor: toSafeNumber(breakdown.netInrMinor),
            yieldBps: breakdown.yieldBps,
            tenorDays: breakdown.tenorDays,
            projectedYieldInrMinor: toSafeNumber(breakdown.projectedYieldInrMinor),
            buyerLabel: input.buyerLabel ?? 'Overseas Buyer (Simulated)',
            status: 'funded',
            journalId: posted.journalId,
            isSimulated: true,
          },
        })

        await payload.create({
          collection: 'receipts',
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
          data: {
            receiptRef,
            userId: user.id,
            relatedRef: invoiceRef,
            kind: 'invoice',
            corridor: input.corridor,
            label: 'Simulated Export Invoice Funding Receipt',
            payload: {
              invoiceRef,
              corridor: input.corridor,
              grossInrMinor: toSafeNumber(breakdown.grossInrMinor),
              feeBps: breakdown.feeBps,
              feeInrMinor: toSafeNumber(breakdown.feeInrMinor),
              netInrMinor: toSafeNumber(breakdown.netInrMinor),
              yieldBps: breakdown.yieldBps,
              tenorDays: breakdown.tenorDays,
              projectedYieldInrMinor: toSafeNumber(breakdown.projectedYieldInrMinor),
              yieldNote: `Simple interest ${breakdown.tenorDays}/365 NRI export-invoice yield, separate from 1.50% SMB origination fee.`,
              journalId: posted.journalId,
              referenceId: posted.referenceId,
              timestamp: new Date().toISOString(),
              simulated: true,
            },
            isSimulated: true,
          },
        })

        const balances = await deriveAllUserBalances(payload, user.id, req)
        return {
          status: 201,
          body: {
            invoice: {
              invoiceRef: inv.invoiceRef,
              corridor: inv.corridor,
              grossInrMinor: inv.grossInrMinor,
              feeBps: inv.feeBps,
              feeInrMinor: inv.feeInrMinor,
              netInrMinor: inv.netInrMinor,
              yieldBps: inv.yieldBps,
              tenorDays: inv.tenorDays,
              projectedYieldInrMinor: inv.projectedYieldInrMinor,
              buyerLabel: inv.buyerLabel ?? null,
              status: inv.status,
              journalId: inv.journalId,
              referenceId: posted.referenceId,
              receiptRef,
              createdAt: inv.createdAt,
              simulated: true,
            },
            balances: formatUserBalancesResponse(balances),
          },
        }
      },
    })

    return jsonOk(result.body, {
      status: result.status,
      requestId: reqId,
      headers: result.replayed ? { 'X-Idempotent-Replayed': 'true' } : undefined,
    })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
