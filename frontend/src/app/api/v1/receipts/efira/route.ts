import crypto from 'node:crypto'
import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import { getCorridorByCurrency, getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { SIMULATED_EFIRA_DISCLAIMER } from '@/lib/fx-constants'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { runInTransaction, withWriteLock } from '@/lib/ledger-service'
import { type CorridorCurrency } from '@/lib/money'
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

    // L-18: Resolve invoice, existing e-FIRA, and live FX corridor rates STRICTLY OUTSIDE
    // `runInTransaction` so `getFxRates()` -> `persistSnapshotToDb()` -> `withWriteLock()`
    // can never self-deadlock on the non-reentrant write lock!
    const preInvRes = await payload.find({
      collection: 'invoices',
      where: { invoiceRef: { equals: input.invoiceRef } },
      limit: 1,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })
    const preInvoice = preInvRes.docs[0]
    if (!preInvoice) {
      throw new ApiError({
        status: 404,
        type: 'not_found_error',
        code: 'invoice_not_found',
        message: 'Export invoice not found for e-FIRA generation.',
        param: 'invoiceRef',
      })
    }
    if (preInvoice.userId !== user.id) {
      await withWriteLock(() =>
        writeAudit(payload, {
          actorId: user.id,
          actorRole: user.role,
          action: 'receipt.efira',
          outcome: 'denied',
          referenceId: preInvoice.invoiceRef,
          summary: 'Denied cross-user e-FIRA generation attempt (403).',
          payload: { invoiceRef: preInvoice.invoiceRef },
        }),
      ).catch(() => undefined)
      throw new ApiError({
        status: 403,
        type: 'permission_error',
        code: 'forbidden',
        message: 'You do not have permission to generate e-FIRA for this invoice.',
      })
    }

    // Fast path: if an e-FIRA already exists for this invoice, return it without hitting FX upstream.
    const preExistingRes = await payload.find({
      collection: 'receipts',
      where: { invoiceRef: { equals: preInvoice.invoiceRef } },
      limit: 1,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })
    if (preExistingRes.docs[0]) {
      const prior = preExistingRes.docs[0]
      return jsonOk(
        {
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
          reusedExisting: true,
          simulated: true,
        },
        { status: 200, requestId: reqId },
      )
    }

    // Fetch live FX corridor metadata strictly outside the DB write lock / transaction (L-18).
    const corridor = await getCorridorByCurrency(
      payload,
      preInvoice.corridor as CorridorCurrency,
    )

    // Capture denied audit outside rolled-back tx so row actually persists (L-14).
    let deniedAuditToWrite:
      | { referenceId: string; summary: string; payload: Record<string, unknown> }
      | undefined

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

        // Re-check inside transaction for race safety (unique per invoice).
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
              disclaimer: SIMULATED_EFIRA_DISCLAIMER,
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
              indicativeRate: corridor.indicativeInrRate,
              rateSource: corridor.source,
              source: corridor.source,
              providerAsOf: corridor.providerAsOf,
              fetchedAt: corridor.fetchedAt,
              stale: corridor.stale,
              attributionLabel: corridor.attributionLabel,
              attributionUrl: corridor.attributionUrl,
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
        const denied = deniedAuditToWrite
        await withWriteLock(() =>
          writeAudit(payload, {
            actorId: user.id,
            actorRole: user.role,
            action: 'receipt.efira',
            outcome: 'denied',
            referenceId: denied.referenceId,
            summary: denied.summary,
            payload: denied.payload,
          }),
        ).catch(() => undefined)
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
