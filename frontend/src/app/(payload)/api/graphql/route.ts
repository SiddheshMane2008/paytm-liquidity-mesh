import config from '@payload-config'
import { GRAPHQL_POST, REST_OPTIONS } from '@payloadcms/next/routes'
import { getPayload } from 'payload'
import { ApiError, errorResponse, getRequestId } from '@/lib/errors'
import { isPayloadAdmin } from '@/lib/internal-context'

const rawGraphqlPost = GRAPHQL_POST(config)

// Gate GraphQL API behind admin session and emit uniform error envelope (L-12).
export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers })
  if (!isPayloadAdmin({ user })) {
    return errorResponse(
      new ApiError({
        status: user ? 403 : 401,
        type: user ? 'permission_error' : 'authentication_error',
        code: 'admin_only',
        message: 'Admin session required for Payload GraphQL API.',
      }),
      getRequestId(request),
    )
  }
  return rawGraphqlPost(request)
}

export const OPTIONS = REST_OPTIONS(config)
