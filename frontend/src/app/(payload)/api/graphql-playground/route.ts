import config from '@payload-config'
import '@payloadcms/next/css'
import { GRAPHQL_PLAYGROUND_GET } from '@payloadcms/next/routes'
import { getPayload } from 'payload'
import { ApiError, errorResponse, getRequestId } from '@/lib/errors'
import { isPayloadAdmin } from '@/lib/internal-context'

const playgroundHandler = GRAPHQL_PLAYGROUND_GET(config)

// Gate GraphQL Playground off in production (F-40) and require admin in dev with uniform envelope (L-12).
export async function GET(request: Request) {
  const reqId = getRequestId(request)
  if (process.env.NODE_ENV === 'production') {
    return errorResponse(
      new ApiError({
        status: 404,
        type: 'not_found_error',
        code: 'not_found',
        message: 'GraphQL Playground is disabled in production.',
      }),
      reqId,
    )
  }
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!isPayloadAdmin({ user })) {
    return errorResponse(
      new ApiError({
        status: user ? 403 : 401,
        type: user ? 'permission_error' : 'authentication_error',
        code: 'admin_only',
        message: 'Admin session required for GraphQL Playground.',
      }),
      reqId,
    )
  }
  return playgroundHandler(request)
}
