import crypto from 'node:crypto'
import { NextResponse } from 'next/server'

export type ApiErrorType =
  | 'invalid_request_error'
  | 'authentication_error'
  | 'permission_error'
  | 'not_found_error'
  | 'idempotency_error'
  | 'conflict_error'
  | 'rate_limit_error'
  | 'api_error'

export interface ApiErrorBody {
  error: {
    type: ApiErrorType
    code: string
    message: string
    param?: string
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly type: ApiErrorType
  readonly code: string
  readonly param?: string
  readonly retryAfterSeconds?: number

  constructor(options: {
    status: number
    type: ApiErrorType
    code: string
    message: string
    param?: string
    retryAfterSeconds?: number
  }) {
    super(options.message)
    this.name = 'ApiError'
    this.status = options.status
    this.type = options.type
    this.code = options.code
    this.param = options.param
    this.retryAfterSeconds = options.retryAfterSeconds
  }
}

export function getRequestId(request?: Request): string {
  const existing = request?.headers.get('x-request-id')?.trim()
  if (existing && /^[a-zA-Z0-9._-]{1,64}$/.test(existing)) {
    return existing
  }
  return `req_${crypto.randomUUID()}`
}

export function jsonOk<T>(
  data: T,
  options?: {
    status?: number
    requestId?: string
    headers?: Record<string, string>
  },
): NextResponse<T> {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Request-Id': options?.requestId ?? getRequestId(),
    ...options?.headers,
  })
  return NextResponse.json(data, {
    status: options?.status ?? 200,
    headers,
  })
}

export function errorResponse(
  err: unknown,
  requestId: string = getRequestId(),
): NextResponse<ApiErrorBody> {
  let apiErr: ApiError
  if (err instanceof ApiError) {
    apiErr = err
  } else {
    // Log minimal sanitized diagnostic server-side; never leak stack traces to clients.
    const summary = err instanceof Error ? err.name : 'UnknownError'
    const msg = err instanceof Error ? err.message.slice(0, 160) : 'Unexpected failure'
    console.error(`[api:${requestId}] ${summary}: ${msg}`)
    apiErr = new ApiError({
      status: 500,
      type: 'api_error',
      code: 'internal_error',
      message: 'An unexpected server error occurred. Please retry.',
    })
  }

  const body: ApiErrorBody = {
    error: {
      type: apiErr.type,
      code: apiErr.code,
      message: apiErr.message,
      ...(apiErr.param ? { param: apiErr.param } : {}),
    },
  }

  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Request-Id': requestId,
  })
  if (apiErr.retryAfterSeconds !== undefined) {
    headers.set('Retry-After', String(Math.max(1, Math.ceil(apiErr.retryAfterSeconds))))
  }
  return NextResponse.json(body, { status: apiErr.status, headers })
}

export function methodNotAllowed(allowed: string[], request?: Request): NextResponse<ApiErrorBody> {
  const reqId = getRequestId(request)
  const resp = errorResponse(
    new ApiError({
      status: 405,
      type: 'invalid_request_error',
      code: 'method_not_allowed',
      message: `Method not allowed. Supported methods: ${allowed.join(', ')}.`,
    }),
    reqId,
  )
  resp.headers.set('Allow', allowed.join(', '))
  return resp
}
