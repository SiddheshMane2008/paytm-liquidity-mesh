import { writeAudit } from '@/lib/audit'
import { authenticateActor } from '@/lib/auth'
import { getPayloadReady } from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { reconcileAll } from '@/lib/ledger-service'
import { checkRateLimit } from '@/lib/rate-limit'

export async function GET(request: Request) {
  const reqId = getRequestId(request)
  try {
    const payload = await getPayloadReady()
    const { isAdmin, user } = await authenticateActor(request, payload)

    if (!isAdmin && !user) {
      await writeAudit(payload, {
        actorId: 'guest',
        actorRole: 'guest',
        action: 'ledger.reconcile',
        outcome: 'denied',
        summary: 'Unauthenticated reconcile request blocked (401).',
      }).catch(() => undefined)
      throw new ApiError({
        status: 401,
        type: 'authentication_error',
        code: 'authentication_required',
        message: 'Authentication required to run reconciliation.',
      })
    }

    checkRateLimit(request, 'read', isAdmin ? 'admin' : user?.id)

    const report = await reconcileAll(payload)
    // Non-admins receive aggregate invariant pass/fail status without exposing other users' account codes.
    const body = isAdmin
      ? report
      : {
          ok: report.ok,
          checkedAt: report.checkedAt,
          journalCount: report.journalCount,
          entryCount: report.entryCount,
          unbalancedJournalCount: report.unbalancedJournals.length,
          negativeCustomerAccountCount: report.negativeCustomerAccounts.length,
          nonIntegerEntryCount: report.nonIntegerEntries.length,
          orphanedEntryCount: report.orphanedEntries.length,
          feeRevenueInrMinor: report.feeRevenueInrMinor,
          feeRevenueByCurrency: report.feeRevenueByCurrency,
          invoiceFeeRevenueInrMinor: report.invoiceFeeRevenueInrMinor,
        }

    return jsonOk(body, { status: report.ok ? 200 : 500, requestId: reqId })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
