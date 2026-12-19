import { ApiError, errorResponse, getRequestId } from '@/lib/errors'

// MCP plugin removed to eliminate unused Figma/OAuth exposure (F-40).
export function GET(request: Request) {
  return errorResponse(
    new ApiError({
      status: 404,
      type: 'not_found_error',
      code: 'not_found',
      message: 'Resource not found.',
    }),
    getRequestId(request),
  )
}
