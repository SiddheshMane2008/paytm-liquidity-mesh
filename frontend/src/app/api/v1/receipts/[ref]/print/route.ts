import { NextResponse } from 'next/server'
import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId } from '@/lib/errors'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { checkRateLimit } from '@/lib/rate-limit'
import { normalizeReceiptDoc, renderReceiptHtml } from '@/lib/receipt-renderer'
import { parseRefParam } from '@/lib/validation'

export async function GET(
  request: Request,
  context: { params: Promise<{ ref: string }> },
) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'receipt.print')
    checkRateLimit(request, 'read', user.id)
    const { ref: rawRef } = await context.params
    const ref = parseRefParam(rawRef, 'ref')

    const res = await payload.find({
      collection: 'receipts',
      where: { receiptRef: { equals: ref } },
      limit: 1,
      depth: 0,
      overrideAccess: false,
      context: { ...INTERNAL_CONTEXT },
    })

    const receipt = res.docs[0]
    if (!receipt) {
      throw new ApiError({
        status: 404,
        type: 'not_found_error',
        code: 'receipt_not_found',
        message: 'Receipt not found.',
      })
    }
    if (receipt.userId !== user.id) {
      await writeAudit(payload, {
        actorId: user.id,
        actorRole: user.role,
        action: 'receipt.print',
        outcome: 'denied',
        referenceId: receipt.receiptRef,
        summary: 'Denied cross-user printable receipt access attempt (403).',
        payload: { receiptRef: receipt.receiptRef },
      }).catch(() => undefined)
      throw new ApiError({
        status: 403,
        type: 'permission_error',
        code: 'forbidden',
        message: 'You do not have access to this receipt.',
      })
    }

    const doc = normalizeReceiptDoc({
      receiptRef: receipt.receiptRef,
      invoiceRef: receipt.invoiceRef ?? null,
      relatedRef: receipt.relatedRef,
      kind: receipt.kind,
      corridor: receipt.corridor ?? null,
      label: receipt.label,
      payload: receipt.payload,
      createdAt: receipt.createdAt,
    })
    const html = renderReceiptHtml(doc)

    return new NextResponse(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Request-Id': reqId,
      },
    })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
