import { getPayload } from 'payload'
import config from '@payload-config'
import { NextRequest, NextResponse } from 'next/server'
import { internal } from '@/collections/Mesh'
import { operations, resetDemoData, type Ledger } from '@/mesh/ledger'
import { format, parse } from '@/mesh/amounts'
const fail = (status: number) =>
  NextResponse.json(
    {
      error:
        status === 400
          ? 'Check the amounts and try again.'
          : 'Could not sync the demo. Please retry.',
    },
    { status },
  )
async function handle(request: NextRequest) {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: request.headers })
    const cookie = request.cookies.get('mesh-demo')?.value
    const workspace = cookie && /^[a-f0-9-]{36}$/.test(cookie) ? cookie : crypto.randomUUID()
    const access = {
      overrideAccess: false,
      user,
      context: { mesh: internal, workspace },
      depth: 0,
    } as const
    const [settings, history] = await Promise.all([
      payload.find({ ...access, collection: 'corridors' }),
      payload.find({
        ...access,
        collection: 'demo-ledgers',
        sort: '-sequence',
        limit: 1,
        where: { workspace: { equals: workspace } },
      }),
    ])
    const routes = ['AED', 'SGD', 'SAR', 'IDR'].map((code) => {
      const d = settings.docs.find((x) => x.currency === code)
      if (!d) throw Error('Missing corridor')
      const {
        currency,
        name,
        flag,
        rail,
        rate,
        feeBps,
        bufferPercent,
        foreignPool,
        indiaPool,
        treasury,
      } = d
      return {
        currency,
        name,
        flag,
        rail,
        rate,
        feeBps,
        bufferPercent,
        foreignPool,
        indiaPool,
        treasury,
        credit: d.credit || '',
        phase: d.phase || '',
        floating: bufferPercent > 0,
        amounts: [d.example, format((parse(d.example) * rate) / 100)],
      }
    })
    const previous = history.docs[0]
    const state = resetDemoData(routes)
    if (previous)
      for (const k of Object.keys(state) as (keyof Ledger)[])
        Object.assign(state, { [k]: previous[k] ?? state[k] })
    if (request.method === 'GET') {
      const response = NextResponse.json(
        { routes, simulation: state.simulation },
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
      if (cookie !== workspace)
        response.cookies.set('mesh-demo', workspace, {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          maxAge: 2592000,
        })
      return response
    }
    if (cookie !== workspace || request.headers.get('content-type') !== 'application/json')
      return fail(400)
    const input = await request.json()
    const c = routes.find((r) => r.currency === input.currency)
    if (!c) return fail(400)
    const op = operations(state, c)
    let result: unknown
    try {
      switch (input.action) {
        case 'resetDemoData':
          Object.assign(state, resetDemoData(routes))
          result = true
          break
        case 'simulate':
          result = op.simulate(input.foreign, input.invoice)
          break
        case 'createOrder':
          result = op.createOrder(input.side, input.amount)
          break
        case 'runFifoMatch':
          result = op.runFifoMatch()
          break
        case 'createInvoice':
          result = op.createInvoice(input.amount)
          break
        case 'generateEFIRA':
          result = op.generateEFIRA(input.id)
          break
        case 'startFxShield':
          result = op.startFxShield()
          break
        case 'getTransactions':
        case 'listOrders':
        case 'getPools':
        case 'getBuffer':
          return NextResponse.json(op[input.action as 'listOrders']())
        default:
          return fail(400)
      }
    } catch {
      return fail(400)
    }
    const sequence = (previous?.sequence ?? 0) + 1
    await payload.create({
      ...access,
      collection: 'demo-ledgers',
      data: { workspace, sequence, revision: `${workspace}:${sequence}`, ...state },
    })
    return NextResponse.json(result)
  } catch (e) {
    console.error('mesh sync:', e instanceof Error ? e.message : 'failure')
    return fail(503)
  }
}
export { handle as GET, handle as POST }
