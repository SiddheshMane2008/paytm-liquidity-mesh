import crypto from 'node:crypto'
import { writeAudit } from '@/lib/audit'
import { requireUser } from '@/lib/auth'
import {
  getPairCrossRateScaled,
  getPayloadReady,
  getUnitsPerUsdScaledMap,
} from '@/lib/domain-service'
import { ApiError, errorResponse, getRequestId, jsonOk } from '@/lib/errors'
import { NETTING_FEE_BPS, computeFeeMinor } from '@/lib/fees'
import { executeWithIdempotency } from '@/lib/idempotency'
import { INTERNAL_CONTEXT } from '@/lib/internal-context'
import {
  clearingAccountCode,
  customerAccountCode,
  deriveAllUserBalances,
  formatUserBalancesResponse,
  poolAccountCode,
  postJournal,
  withWriteLock,
} from '@/lib/ledger-service'
import {
  convertMinor,
  formatScaled,
  toSafeNumber,
  type CorridorCurrency,
} from '@/lib/money'
import { checkRateLimit } from '@/lib/rate-limit'
import { assertSameOrigin } from '@/lib/security'
import { getIdempotencyKey, parseJsonBody, walletConvertSchema } from '@/lib/validation'

export async function POST(request: Request) {
  const reqId = getRequestId(request)
  try {
    assertSameOrigin(request)
    const payload = await getPayloadReady()
    const user = await requireUser(request, payload, 'wallet.convert')
    checkRateLimit(request, 'money', user.id)

    const idempotencyKey = getIdempotencyKey(request)
    const input = await parseJsonBody(request, walletConvertSchema)
    const unitsPerUsd = await getUnitsPerUsdScaledMap(payload)

    // Track post-rollback side effects so they actually persist outside the rolled-back tx (L-07, L-14).
    let expiredShieldIdToPersist: string | number | undefined
    let deniedAuditToWrite: { referenceId: string; summary: string; payload: Record<string, unknown> } | undefined

    let result
    try {
      result = await executeWithIdempotency({
        payload,
        userId: user.id,
        key: idempotencyKey,
        endpoint: 'POST /api/v1/wallet/convert',
        payloadBody: input,
        handler: async (req) => {
          const fromAmountMinor = BigInt(input.amountMinor)
          let appliedRateScaled = getPairCrossRateScaled(
            unitsPerUsd,
            input.fromCurrency,
            input.toCurrency,
          )
          let grossToMinor = convertMinor(
            fromAmountMinor,
            unitsPerUsd[input.fromCurrency],
            unitsPerUsd[input.toCurrency],
          )
          let feeBps = NETTING_FEE_BPS
          let feeMinorOverride: bigint | undefined
          let netMinorOverride: bigint | undefined
          let shieldId: string | number | undefined

          // If caller confirms a persisted 60s FX shield quote, validate ownership/expiry
          // and settle using exact persisted quote minor units (zero recompute drift — L-10).
          if (input.quoteRef) {
            const shieldRes = await payload.find({
              collection: 'fx-shields',
              where: { quoteRef: { equals: input.quoteRef } },
              limit: 1,
              depth: 0,
              overrideAccess: false,
              context: { ...INTERNAL_CONTEXT },
              req,
            })
            const shield = shieldRes.docs[0]
            if (!shield) {
              throw new ApiError({
                status: 404,
                type: 'not_found_error',
                code: 'quote_not_found',
                message: 'FX shield quote not found.',
                param: 'quoteRef',
              })
            }
            if (shield.userId !== user.id) {
              deniedAuditToWrite = {
                referenceId: shield.quoteRef,
                summary: 'Denied cross-user FX shield quote confirm attempt (403).',
                payload: { quoteRef: shield.quoteRef },
              }
              throw new ApiError({
                status: 403,
                type: 'permission_error',
                code: 'forbidden',
                message: 'You do not have access to this FX shield quote.',
              })
            }
            if (shield.status === 'confirmed') {
              throw new ApiError({
                status: 409,
                type: 'conflict_error',
                code: 'quote_already_confirmed',
                message: 'This FX shield quote was already confirmed. Please request a new quote.',
                param: 'quoteRef',
              })
            }
            // Use `<=` consistently with GET /api/v1/shields/[ref] (L-07).
            if (shield.status === 'expired' || Date.parse(shield.expiresAt) <= Date.now()) {
              if (shield.status !== 'expired') {
                expiredShieldIdToPersist = shield.id
              }
              throw new ApiError({
                status: 410,
                type: 'invalid_request_error',
                code: 'quote_expired',
                message: 'FX shield quote has expired. Please request a fresh quote.',
                param: 'quoteRef',
              })
            }

            const expectedFrom =
              shield.direction === 'FOREIGN_TO_INR' ? shield.corridor : 'INR'
            const expectedTo =
              shield.direction === 'FOREIGN_TO_INR' ? 'INR' : shield.corridor
            if (
              input.fromCurrency !== expectedFrom ||
              input.toCurrency !== expectedTo ||
              input.amountMinor !== shield.inputAmountMinor
            ) {
              throw new ApiError({
                status: 400,
                type: 'invalid_request_error',
                code: 'quote_mismatch',
                message: 'Conversion parameters do not match the locked FX shield quote.',
                param: 'quoteRef',
              })
            }

            appliedRateScaled = BigInt(shield.appliedRateScaled)
            grossToMinor = BigInt(shield.outputAmountMinor)
            feeMinorOverride = BigInt(shield.feeMinor)
            netMinorOverride = BigInt(shield.netMinor)
            feeBps = BigInt(shield.feeBps)
            shieldId = shield.id
          }

          if (grossToMinor <= 0n) {
            throw new ApiError({
              status: 400,
              type: 'invalid_request_error',
              code: 'amount_too_small',
              message: 'Converted amount rounds to zero minor units.',
              param: 'amountMinor',
            })
          }

          const feeBreakdown =
            feeMinorOverride !== undefined && netMinorOverride !== undefined
              ? {
                  grossMinor: grossToMinor,
                  feeMinor: feeMinorOverride,
                  netMinor: netMinorOverride,
                  bps: feeBps,
                }
              : computeFeeMinor(grossToMinor, feeBps)

          // Symmetric pool routing (L-11): INR-paired legs hit the corridor pool;
          // foreign-to-foreign hits each respective corridor's own foreign pool cleanly!
          const fromCorridor: CorridorCurrency | undefined =
            input.fromCurrency === 'INR' ? undefined : input.fromCurrency
          const toCorridor: CorridorCurrency | undefined =
            input.toCurrency === 'INR' ? undefined : input.toCurrency
          const primaryCorridor: CorridorCurrency | undefined = fromCorridor ?? toCorridor

          const fromPoolCode = fromCorridor
            ? poolAccountCode(fromCorridor, fromCorridor)
            : primaryCorridor
              ? poolAccountCode(primaryCorridor, 'INR')
              : clearingAccountCode('external', input.fromCurrency)
          const toPoolCode = toCorridor
            ? poolAccountCode(toCorridor, toCorridor)
            : primaryCorridor
              ? poolAccountCode(primaryCorridor, 'INR')
              : clearingAccountCode('external', input.toCurrency)

          const receiptRef = `rcp_cnv_${crypto.randomUUID()}`
          const posted = await postJournal(
            payload,
            {
              userId: user.id,
              corridor: primaryCorridor,
              type: 'convert',
              idempotencyKey,
              memo: `Simulated conversion ${input.fromCurrency} -> ${input.toCurrency}.`,
              metadata: {
                fromCurrency: input.fromCurrency,
                toCurrency: input.toCurrency,
                appliedRateScaled: appliedRateScaled.toString(),
                feeBps: Number(feeBps),
                quoteRef: input.quoteRef ?? null,
                receiptRef,
                simulated: true,
              },
              lines: [
                // From leg (strictly sums to 0 in fromCurrency)
                {
                  accountCode: customerAccountCode(user.id, input.fromCurrency),
                  accountType: 'customer',
                  userId: user.id,
                  currency: input.fromCurrency,
                  amountMinor: -fromAmountMinor,
                },
                {
                  accountCode: fromPoolCode,
                  accountType: fromPoolCode.startsWith('pool:') ? 'pool' : 'clearing',
                  currency: input.fromCurrency,
                  amountMinor: fromAmountMinor,
                },
                // To leg (strictly sums to 0 in toCurrency)
                {
                  accountCode: toPoolCode,
                  accountType: toPoolCode.startsWith('pool:') ? 'pool' : 'clearing',
                  currency: input.toCurrency,
                  amountMinor: -grossToMinor,
                },
                {
                  accountCode: customerAccountCode(user.id, input.toCurrency),
                  accountType: 'customer',
                  userId: user.id,
                  currency: input.toCurrency,
                  amountMinor: feeBreakdown.netMinor,
                },
                {
                  accountCode: `fee:mesh:${input.toCurrency}`,
                  accountType: 'revenue',
                  currency: input.toCurrency,
                  amountMinor: feeBreakdown.feeMinor,
                },
              ],
              audit: {
                actorId: user.id,
                actorRole: user.role,
                action: 'wallet.convert',
                summary: `Converted ${input.fromCurrency} ${input.amountMinor} to ${input.toCurrency} net ${feeBreakdown.netMinor.toString()} (fee ${feeBreakdown.feeMinor.toString()}).`,
                payload: {
                  fromCurrency: input.fromCurrency,
                  toCurrency: input.toCurrency,
                  amountMinor: input.amountMinor,
                  feeBps: Number(feeBps),
                  quoteRef: input.quoteRef ?? null,
                },
              },
            },
            req,
          )

          if (shieldId !== undefined) {
            await payload.update({
              collection: 'fx-shields',
              id: shieldId,
              overrideAccess: false,
              context: { ...INTERNAL_CONTEXT },
              req,
              data: { status: 'confirmed', confirmedRef: posted.referenceId },
            })
          }

          await payload.create({
            collection: 'receipts',
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            req,
            data: {
              receiptRef,
              userId: user.id,
              relatedRef: posted.referenceId,
              kind: 'convert',
              corridor: primaryCorridor,
              label: 'Simulated Conversion Receipt',
              payload: {
                fromCurrency: input.fromCurrency,
                toCurrency: input.toCurrency,
                inputAmountMinor: input.amountMinor,
                grossOutputMinor: toSafeNumber(grossToMinor),
                feeBps: Number(feeBps),
                feeMinor: toSafeNumber(feeBreakdown.feeMinor),
                netOutputMinor: toSafeNumber(feeBreakdown.netMinor),
                appliedRate: formatScaled(appliedRateScaled, 12, 8),
                appliedRateScaled: appliedRateScaled.toString(),
                quoteRef: input.quoteRef ?? null,
                journalId: posted.journalId,
                referenceId: posted.referenceId,
                timestamp: new Date().toISOString(),
                simulated: true,
              },
              isSimulated: true,
            },
          })

          const balances = await deriveAllUserBalances(payload, user.id, req)
          return {
            status: 200,
            body: {
              referenceId: posted.referenceId,
              journalId: posted.journalId,
              receiptRef,
              fromCurrency: input.fromCurrency,
              toCurrency: input.toCurrency,
              inputAmountMinor: input.amountMinor,
              grossOutputMinor: toSafeNumber(grossToMinor),
              feeBps: Number(feeBps),
              feeMinor: toSafeNumber(feeBreakdown.feeMinor),
              netOutputMinor: toSafeNumber(feeBreakdown.netMinor),
              appliedRate: formatScaled(appliedRateScaled, 12, 8),
              appliedRateScaled: appliedRateScaled.toString(),
              quoteRef: input.quoteRef ?? null,
              balances: formatUserBalancesResponse(balances),
              simulated: true,
            },
          }
        },
      })
    } catch (err) {
      // Persist expired shield transition & denied audit AFTER the business tx rolls back (L-07, L-14).
      if (expiredShieldIdToPersist !== undefined) {
        const shieldId = expiredShieldIdToPersist
        await withWriteLock(async () => {
          await payload.update({
            collection: 'fx-shields',
            id: shieldId,
            overrideAccess: false,
            context: { ...INTERNAL_CONTEXT },
            data: { status: 'expired' },
          })
        }).catch(() => undefined)
      }
      if (deniedAuditToWrite) {
        const denied = deniedAuditToWrite
        await withWriteLock(async () => {
          await writeAudit(payload, {
            actorId: user.id,
            actorRole: user.role,
            action: 'wallet.convert',
            outcome: 'denied',
            referenceId: denied.referenceId,
            summary: denied.summary,
            payload: denied.payload,
          })
        }).catch(() => undefined)
      }
      throw err
    }

    return jsonOk(result.body, {
      status: result.status,
      requestId: reqId,
      headers: result.replayed ? { 'X-Idempotent-Replayed': 'true' } : undefined,
    })
  } catch (err) {
    return errorResponse(err, reqId)
  }
}
