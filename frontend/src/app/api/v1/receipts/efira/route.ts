import crypto from 'node:crypto'
import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import { getCorridorByCurrency, getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { runInTransaction } from '@/lib/ledger-service'
import { formatScaled, type CorridorCurrency } from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { createEfiraSchema, parseJsonBody } from '@/lib/validation'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'receipt.efira')
    checkRateLimit(request, 'money', user.id)
    const input = await parseJsonBody(request, createEfiraSchema)

    // Capture denied audit outside rolled-back tx so row actually persists (L-14).
    let deniedAuditToWrite: { referenceId: string; summary: string; payload: Record<string, unknown> } | undefined

    let out
    try {
      out = await runInTransaction(payload, async (req) => {
        const invRes = await payload.find({
          collection: 'invoices',
          where: { invoiceRef: { equals: input.invoiceRef } },
          limit: 1,
          depth: 0,
          overrideAccess: false,
          context: { ...INTERNAL_CONTEXT },
          req,
        })
        const invoice = invRes.docs[0]
        if (!invoice) {
          throw new ApiError({
            status: 404,
            type: 'not_found_error',
            code: 'invoice_not_found',
            message: 'Export invoice not found for e-FIRA generation.',
            param: 'invoiceRef',
          })
        }
        if (invoice.userId !== user.id) {
          deniedAuditToWrite = {
            referenceId: invoice.invoiceRef,
            summary: 'Denied cross-user e-FIRA generation attempt (403).',
            payload: { invoiceRef: invoice.invoiceRef },
          }
          throw new ApiError({
            status: 403,
            type: 'permission_error',
            code: 'forbidden',
            message: 'You do not have permission to generate e-FIRA for this invoice.',
          })
        }

      // Unique per invoice: return existing e-FIRA identically if already generated!
      const existingRes = await payload.find({
        collection: 'receipts',
        where: { invoiceRef: { equals: invoice.invoiceRef } },
        limit: 1,
        depth: 0,
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
      })
      if (existingRes.docs[0]) {
        const prior = existingRes.docs[0]
        return {
          status: 200,
          existing: true,
          receipt: {
            receiptRef: prior.receiptRef,
            invoiceRef: prior.invoiceRef ?? null,
            relatedRef: prior.relatedRef,
            kind: prior.kind,
            corridor: prior.corridor ?? null,
            label: prior.label,
            payload: prior.payload,
            createdAt: prior.createdAt,
            simulated: true,
          },
        }
      }

      const corridor = await getCorridorByCurrency(
        payload,
        invoice.corridor as CorridorCurrency,
      )
      const receiptRef = `efira_${crypto.randomUUID()}`
      const issuedAt = new Date().toISOString()

      const created = await payload.create({
        collection: 'receipts',
        overrideAccess: false,
        context: { ...INTERNAL_CONTEXT },
        req,
        data: {
          receiptRef,
          userId: user.id,
          invoiceRef: invoice.invoiceRef,
          relatedRef: invoice.invoiceRef,
          kind: 'efira',
          corridor: invoice.corridor,
          label: 'Simulated e-FIRA',
          payload: {
            disclaimer: 'Simulated e-FIRA — prototype document only, not a real bank/AD certificate.',
            invoiceRef: invoice.invoiceRef,
            journalId: invoice.journalId,
            corridor: invoice.corridor,
            buyerLabel: invoice.buyerLabel ?? 'Overseas Buyer (Simulated)',
            grossInrMinor: invoice.grossInrMinor,
            feeBps: invoice.feeBps,
            feeInrMinor: invoice.feeInrMinor,
            netInrMinor: invoice.netInrMinor,
            yieldBps: invoice.yieldBps,
            tenorDays: invoice.tenorDays,
            projectedYieldInrMinor: invoice.projectedYieldInrMinor,
            indicativeRate: formatScaled(BigInt(corridor.indicativeInrRateScaled), 12, 8),
            rateSource: corridor.source,
            issuedAtUtc: issuedAt,
            simulated: true,
          },
          isSimulated: true,
        },
      })

      await writeAudit(
        payload,
        {
          actorId: user.id,
          actorRole: user.role,
          action: 'receipt.efira',
          outcome: 'ok',
          referenceId: receiptRef,
          summary: `Issued Simulated e-FIRA ${receiptRef} for invoice ${invoice.invoiceRef}.`,
          payload: { receiptRef, invoiceRef: invoice.invoiceRef },
        },
        req,
      )

        return {
          status: 201,
          existing: false,
          receipt: {
            receiptRef: created.receiptRef,
            invoiceRef: created.invoiceRef ?? null,
            relatedRef: created.relatedRef,
            kind: created.kind,
            corridor: created.corridor ?? null,
            label: created.label,
            payload: created.payload,
            createdAt: created.createdAt,
            simulated: true,
          },
        }
      })
    } catch (err) {
      if (deniedAuditToWrite) {
        await writeAudit(payload, {
          actorId: user.id,
          actorRole: user.role,
          action: 'receipt.efira',
          outcome: 'denied',
          referenceId: deniedAuditToWrite.referenceId,
          summary: deniedAuditToWrite.summary,
          payload: deniedAuditToWrite.payload,
        }).catch(() => undefined)
      }
      throw err
    }

    return jsonOk(
      { receipt: out.receipt, reusedExisting: out.existing, simulated: true },
      { status: out.status, requestId: reqId },
    )
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
