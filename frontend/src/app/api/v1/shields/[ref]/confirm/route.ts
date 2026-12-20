import { requireUser } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { executeConversionSettlement } from '@/lib/shield-confirm'
import {
  confirmShieldSchema,
  getIdempotencyKey,
  parseOptionalJsonBody,
  parseRefParam,
} from '@/lib/validation'

export async function POST(
  request: Request,
  context: { params: Promise<{ ref: string }> },
) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'shield.confirm')
    checkRateLimit(request, 'money', user.id)

    const { ref: rawRef } = await context.params
    const quoteRef = parseRefParam(rawRef, 'ref')
    const idempotencyKey = getIdempotencyKey(request)
    await parseOptionalJsonBody(request, confirmShieldSchema)

    const result = await executeConversionSettlement({
      payload,
      user,
      endpoint: `POST /api/v1/shields/${quoteRef}/confirm`,
      idempotencyKey,
      auditAction: 'shield.confirm',
      input: { quoteRef },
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
