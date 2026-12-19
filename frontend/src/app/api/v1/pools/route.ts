import { getPayloadReady, listCorridors } from '@/lib/domain-service'
import { errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import { derivePoolBalances } from '@/lib/ledger-service'
import { roundHalfUpDiv, toSafeNumber } from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
import { parseWithSchema, poolsQuerySchema } from '@/lib/validation'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    checkRateLimit(request, 'read')
    const url = new URL(request.url)
    const query = parseWithSchema(
      {
        corridor: url.searchParams.get('corridor') ?? undefined,
        spikeMultiplier: url.searchParams.get('spikeMultiplier') ?? undefined,
        spikeInrMinor: url.searchParams.get('spikeInrMinor') ?? undefined,
      },
      poolsQuerySchema,
    )

    const payload = await getPayloadReady()
    const allCorridors = await listCorridors(payload)
    const selected = query.corridor
      ? allCorridors.filter((c) => c.currency === query.corridor)
      : allCorridors

    const multiplier = BigInt(query.spikeMultiplier ?? 2)

    const pools = await Promise.all(
      selected.map(async (c) => {
        const [balances, openOrders] = await Promise.all([
          derivePoolBalances(payload, c.currency),
          payload.find({
            collection: 'orders',
            where: {
              and: [
                { corridor: { equals: c.currency } },
                { status: { in: ['open', 'partial'] } },
              ],
            },
            sort: 'fifoSeq',
            limit: 200,
            depth: 0,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
          }),
        ])

        let queuedForeignInr = 0n
        let queuedInr = 0n
        for (const o of openOrders.docs) {
          if (o.side === 'FOREIGN') queuedForeignInr += BigInt(o.remainingInrMinor)
          else queuedInr += BigInt(o.remainingInrMinor)
        }
        const netGap =
          queuedForeignInr >= queuedInr ? queuedForeignInr - queuedInr : queuedInr - queuedForeignInr

        // Read-only deterministic payday-spike stress preview (addresses F-35).
        const spikeSurge =
          query.spikeInrMinor !== undefined
            ? query.spikeInrMinor
            : roundHalfUpDiv(
                (netGap > 0n ? netGap : BigInt(c.treasuryMinor) / 4n) * multiplier,
                1n,
              )
        const projectedDemand = netGap + spikeSurge
        const reserveRequirement = roundHalfUpDiv(
          projectedDemand * BigInt(c.bufferPercent),
          100n,
        )
        const totalBufferNeeded = projectedDemand + reserveRequirement
        const bufferShortfall =
          totalBufferNeeded > balances.treasuryBufferMinor
            ? totalBufferNeeded - balances.treasuryBufferMinor
            : 0n
        const coveragePercent =
          totalBufferNeeded === 0n
            ? 100
            : Number(
                roundHalfUpDiv(
                  (balances.treasuryBufferMinor > totalBufferNeeded
                    ? totalBufferNeeded
                    : balances.treasuryBufferMinor) * 100n,
                  totalBufferNeeded,
                ),
              )

        return {
          corridor: c.currency,
          name: c.name,
          rail: c.rail,
          phase: c.phase,
          peg: c.peg,
          feeBps: c.feeBps,
          bufferPercent: c.bufferPercent,
          foreignPoolMinor: toSafeNumber(balances.foreignPoolMinor),
          indiaPoolMinor: toSafeNumber(balances.indiaPoolMinor),
          treasuryBufferMinor: toSafeNumber(balances.treasuryBufferMinor),
          escrowForeignMinor: toSafeNumber(balances.escrowForeignMinor),
          escrowIndiaMinor: toSafeNumber(balances.escrowIndiaMinor),
          openOrderCount: openOrders.totalDocs,
          queuedForeignInrMinor: toSafeNumber(queuedForeignInr),
          queuedInrMinor: toSafeNumber(queuedInr),
          directionalGapInrMinor: toSafeNumber(netGap),
          paydaySpikePreview: {
            mode: 'read_only_stress_preview',
            spikeMultiplier: Number(multiplier),
            spikeAddedInrMinor: toSafeNumber(spikeSurge),
            projectedDemandInrMinor: toSafeNumber(totalBufferNeeded),
            bufferAvailableInrMinor: toSafeNumber(balances.treasuryBufferMinor),
            bufferShortfallInrMinor: toSafeNumber(bufferShortfall),
            coveragePercent,
            covered: bufferShortfall === 0n,
          },
          simulated: true,
        }
      }),
    )

    return jsonOk({ pools, simulated: true }, { requestId: reqId })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
