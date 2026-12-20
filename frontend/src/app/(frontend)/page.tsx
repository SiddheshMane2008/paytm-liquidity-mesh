import { headers } from 'next/headers'
import { getPayload } from 'payload'
import config from '@payload-config'
import { authenticateRequest } from '@/lib/auth'
import type { AuthUser } from '@/mesh/api'
import HomeClient from './HomeClient'

export const dynamic = 'force-dynamic'

export default async function Page() {
  let initialUser: AuthUser | null = null
  try {
    const hdrs = await headers()
    const authHeaders = new Headers()
    const cookie = hdrs.get('cookie')
    const authorization = hdrs.get('authorization')
    if (cookie) authHeaders.set('cookie', cookie)
    if (authorization) authHeaders.set('authorization', authorization)
    if (cookie || authorization) {
      const payload = await getPayload({ config })
      const req = new Request('http://127.0.0.1/', { headers: authHeaders })
      initialUser = await authenticateRequest(req, payload)
    }
  } catch (err) {
    console.warn('[ssr] Could not resolve initial session:', err instanceof Error ? err.message : 'unknown')
    initialUser = null
  }
  return <HomeClient initialUser={initialUser} />
}
