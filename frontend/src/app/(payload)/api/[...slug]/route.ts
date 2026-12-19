import config from '@payload-config'
import '@payloadcms/next/css'
import {
  REST_DELETE,
  REST_GET,
  REST_OPTIONS,
  REST_PATCH,
  REST_POST,
  REST_PUT,
} from '@payloadcms/next/routes'
import { getPayload } from 'payload'
import { ApiError, errorResponse, getRequestId } from '@/lib/errors'
import { isPayloadAdmin } from '@/lib/internal-context'
import { checkRateLimit } from '@/lib/rate-limit'

const rawGet = REST_GET(config)
const rawPost = REST_POST(config)
const rawDelete = REST_DELETE(config)
const rawPatch = REST_PATCH(config)
const rawPut = REST_PUT(config)

// Admin auth bootstrap routes needed by Payload Admin UI login panel.
// `/api/admins/first-register` is intentionally excluded by default (L-13 takeover protection).
const ADMIN_AUTH_ALLOWED = new Set([
  '/api/admins/login',
  '/api/admins/logout',
  '/api/admins/me',
  '/api/admins/refresh-token',
])

// Internal fintech/ledger collections must never leak Payload's non-uniform REST error envelope (L-12).
async function guardPayloadRest(
  request: Request,
  context: { params: Promise<{ slug: string[] }> },
): Promise<Response | null> {
  const { slug } = await context.params
  const pathname = `/api/${slug.join('/')}`
  const reqId = getRequestId(request)

  if (pathname === '/api/admins/first-register') {
    if (process.env.ALLOW_ADMIN_FIRST_REGISTER === 'true') {
      try {
        checkRateLimit(request, 'auth')
      } catch (err) {
        return errorResponse(err, reqId)
      }
      return null
    }
    return errorResponse(
      new ApiError({
        status: 403,
        type: 'permission_error',
        code: 'admin_only',
        message: 'Admin first-register is disabled unless ALLOW_ADMIN_FIRST_REGISTER=true.',
      }),
      reqId,
    )
  }

  if (ADMIN_AUTH_ALLOWED.has(pathname)) {
    if (pathname === '/api/admins/login' && request.method.toUpperCase() === 'POST') {
      try {
        checkRateLimit(request, 'auth')
      } catch (err) {
        return errorResponse(err, reqId)
      }
    }
    return null
  }

  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (isPayloadAdmin({ user })) return null

  return errorResponse(
    new ApiError({
      status: user ? 403 : 401,
      type: user ? 'permission_error' : 'authentication_error',
      code: 'admin_only',
      message: 'Admin session required for Payload CMS API.',
    }),
    reqId,
  )
}

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string[] }> },
) {
  const blocked = await guardPayloadRest(request, context)
  if (blocked) return blocked
  return rawGet(request, context)
}

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string[] }> },
) {
  const blocked = await guardPayloadRest(request, context)
  if (blocked) return blocked
  return rawPost(request, context)
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ slug: string[] }> },
) {
  const blocked = await guardPayloadRest(request, context)
  if (blocked) return blocked
  return rawDelete(request, context)
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ slug: string[] }> },
) {
  const blocked = await guardPayloadRest(request, context)
  if (blocked) return blocked
  return rawPatch(request, context)
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ slug: string[] }> },
) {
  const blocked = await guardPayloadRest(request, context)
  if (blocked) return blocked
  return rawPut(request, context)
}

export const OPTIONS = REST_OPTIONS(config)
