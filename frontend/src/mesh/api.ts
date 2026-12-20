/**
 * Typed client-side API wrapper for Paytm Liquidity Mesh (`/api/v1/*`).
 * Strictly client-safe: zero server-only imports, zero external FX host references.
 */

export type CurrencyCode = 'INR' | 'AED' | 'SGD' | 'SAR' | 'IDR'
export type CorridorCurrency = 'AED' | 'SGD' | 'SAR' | 'IDR'
export type UserRole = 'NRI' | 'SMB'

export interface PegMetadata {
  type: 'fixed' | 'floating'
  usdRate: string
  authority?: string
}

export interface FxMeta {
  source: string
  providerAsOf: string | null
  fetchedAt: string | null
  stale: boolean
  cacheTtlSeconds?: number
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
}

export interface CorridorDTO {
  currency: CorridorCurrency
  name: string
  rail: string
  flag: string
  phase: string
  credit: string
  partnerLabel: string
  peg: PegMetadata
  indicativeInrRateScaled: string
  indicativeUnitsPerUsdScaled: string
  indicativeInrRate: string
  inrToForeignRate: string
  inrToForeignRateScaled: string
  feeBps: number
  bufferPercent: number
  foreignPoolMinor: number
  indiaPoolMinor: number
  treasuryMinor: number
  exampleForeign: string
  label: string
  source: string
  providerAsOf: string
  fetchedAt: string
  stale: boolean
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
  isSimulated: true
}

export interface AuthUser {
  id: string
  email: string
  role: UserRole
  displayName: string
  homeCorridor: CorridorCurrency
  isDemo: boolean
  isSimulated: boolean
  kycStatus: string
}

export interface WhyThisPriceBreakdown {
  midMarketRate: string
  appliedRate: string
  hiddenMarkupBps: number
  comparisonCurrency: 'INR'
  feeCurrency: 'INR'
  basisAmountMinor: number
  feeBps: number
  feeMinor: number
  netMinor: number
  swiftFeeBps: number
  swiftFeeMinor: number
  legacyFeeBps: number
  legacyFeeMinor: number
  savingsVsSwiftMinor: number
  savingsVsLegacyMinor: number
  etaSimulated: string
  swiftEta: string
  legacyEta: string
  lockNote: string
  peg: PegMetadata
}

export interface FxQuoteResponse extends FxMeta {
  corridor: CorridorCurrency
  direction: 'FOREIGN_TO_INR' | 'INR_TO_FOREIGN'
  inputCurrency: CurrencyCode
  outputCurrency: CurrencyCode
  inputAmountMinor: number
  midMarketRate: string
  appliedRate: string
  midMarketRateScaled: string
  appliedRateScaled: string
  hiddenMarkupBps: number
  grossOutputMinor: number
  netOutputMinor: number
  nettingFeeBps: number
  feeCurrency: CurrencyCode
  settlementFeeCurrency: CurrencyCode
  settlementFeeMinor: number
  feeMinor: number
  netMinor: number
  whyThisPrice: WhyThisPriceBreakdown
  peg: PegMetadata
  simulated: true
}

export interface FxRatesResponse extends FxMeta {
  base: 'USD'
  inrPerUsd: string
  corridors: Array<{
    corridor: CorridorCurrency
    currency: CorridorCurrency
    foreignToInr: string
    inrToForeign: string
    foreignToInrScaled: string
    inrToForeignScaled: string
    usdRate: string
    peg: PegMetadata
  }>
  simulated: true
}

export interface FxHistoryPoint {
  providerAsOf: string
  fetchedAt: string
  stale: boolean
  source: string
  foreignToInr: string
  inrToForeign: string
  foreignPerUsd: string
  inrPerUsd: string
}

export interface FxHistoryResponse {
  corridor: CorridorCurrency
  count: number
  insufficientData: boolean
  message: string
  points: FxHistoryPoint[]
  peg: PegMetadata
  source: string
  attributionLabel: string
  attributionUrl: string
  disclaimer: string
  simulated: true
}

export interface ShieldDTO extends FxMeta {
  quoteRef: string
  corridor: CorridorCurrency
  direction: 'FOREIGN_TO_INR' | 'INR_TO_FOREIGN'
  fromCurrency: CurrencyCode
  toCurrency: CurrencyCode
  inputAmountMinor: number
  grossOutputMinor: number
  netOutputMinor: number
  feeBps: number
  feeCurrency: CurrencyCode
  settlementFeeCurrency: CurrencyCode
  settlementFeeMinor: number
  feeMinor: number
  netMinor: number
  midMarketRate: string
  appliedRate: string
  midMarketRateScaled: string
  appliedRateScaled: string
  hiddenFxMarkupBps: number
  peg: PegMetadata
  status: 'active' | 'confirmed' | 'expired'
  confirmedRef?: string | null
  createdAt: string
  serverNow: string
  expiresAt: string
  secondsRemaining: number
  whyThisPrice: WhyThisPriceBreakdown
  lockNote: string
  simulated: true
}

export interface ConvertSettlementResponse extends FxMeta {
  referenceId: string
  journalId: string
  receiptRef: string
  fromCurrency: CurrencyCode
  toCurrency: CurrencyCode
  inputAmountMinor: number
  grossOutputMinor: number
  feeBps: number
  feeCurrency: CurrencyCode
  settlementFeeCurrency: CurrencyCode
  settlementFeeMinor: number
  feeMinor: number
  netOutputMinor: number
  appliedRate: string
  appliedRateScaled: string
  quoteRef: string | null
  lockNote?: string
  balances: Record<CurrencyCode, number>
  simulated: true
}

export interface BenchmarkResponse {
  currency: 'INR'
  amountMinor: number
  roundingMode: 'HALF_UP'
  meshFeeBps: number
  swiftFeeBps: number
  legacyFeeBps: number
  meshFeeMinor: number
  swiftFeeMinor: number
  legacyFeeMinor: number
  meshNetMinor: number
  swiftNetMinor: number
  legacyNetMinor: number
  savedVsSwiftMinor: number
  savedVsLegacyMinor: number
  hiddenFxMarkupBps: number
  estimatedMeshSeconds: string
  estimatedSwiftDays: string
  estimatedLegacyDays: string
  simulated: true
}

export interface WalletResponse {
  userId: string
  role: UserRole
  balances: Record<CurrencyCode, number>
  derivedFrom: string
  simulated: true
}

export interface WalletMutationResponse {
  referenceId: string
  journalId: string
  receiptRef: string
  currency: CurrencyCode
  amountMinor: number
  balances: Record<CurrencyCode, number>
  simulated: true
}

export interface OrderDTO {
  orderRef: string
  corridor: CorridorCurrency
  side: 'FOREIGN' | 'INR'
  originalAmountMinor: number
  originalInrMinor: number
  remainingInrMinor: number
  remainingForeignMinor: number
  rateScaled: string
  rate: string
  feeBps: number
  cumulativeFeeInrMinor: number
  status: 'open' | 'partial' | 'matched' | 'cancelled'
  fifoSeq: number
  journalId: string
  createdAt: string
  simulated: true
}

export interface MatchResultDTO {
  corridor: CorridorCurrency
  matchCount: number
  matches: Array<{
    matchRef: string
    corridor: string
    foreignOrderRef?: string
    inrOrderRef?: string
    matchedInrMinor: number
    foreignMinor: number
    feeInrMinor: number
    rate: string
    bufferUsedMinor: number
    timeMs: number
    journalId: string
    referenceId: string
  }>
  pools: {
    foreignPoolMinor: number
    indiaPoolMinor: number
    treasuryBufferMinor: number
    escrowForeignMinor: number
    escrowIndiaMinor: number
  }
  directionalGapInrMinor: number
  unmatchedForeignInrMinor: number
  unmatchedInrMinor: number
  simulated: true
}

export interface PoolDTO {
  corridor: CorridorCurrency
  name: string
  rail: string
  phase: string
  peg: PegMetadata
  feeBps: number
  bufferPercent: number
  foreignPoolMinor: number
  indiaPoolMinor: number
  treasuryBufferMinor: number
  escrowForeignMinor: number
  escrowIndiaMinor: number
  openOrderCount: number
  queuedForeignInrMinor: number
  queuedInrMinor: number
  directionalGapInrMinor: number
  paydaySpikePreview: {
    mode: string
    spikeMultiplier: number
    spikeAddedInrMinor: number
    projectedDemandInrMinor: number
    bufferAvailableInrMinor: number
    bufferShortfallInrMinor: number
    coveragePercent: number
    covered: boolean
  }
  simulated: true
}

export interface InvoiceDTO {
  invoiceRef: string
  corridor: CorridorCurrency
  grossInrMinor: number
  feeBps: number
  feeInrMinor: number
  netInrMinor: number
  yieldBps: number
  tenorDays: number
  projectedYieldInrMinor: number
  buyerLabel: string | null
  status: string
  journalId: string
  referenceId?: string
  receiptRef?: string
  createdAt: string
  simulated: true
}

export interface ReceiptDTO {
  receiptRef: string
  invoiceRef: string | null
  relatedRef: string
  kind: string
  corridor: CorridorCurrency | null
  label: string
  payload: Record<string, unknown> | null
  createdAt: string
  simulated: boolean
}

export interface TransactionDTO {
  referenceId: string
  journalId: string
  type: string
  corridor: CorridorCurrency | null
  memo: string
  metadata: Record<string, unknown> | null
  createdAt: string
  entries: Array<{
    accountCode: string
    accountType: string
    currency: CurrencyCode
    amountMinor: number
  }>
  simulated: true
}

export interface OwnMatchDTO {
  matchRef: string
  corridor: CorridorCurrency
  roleInMatch: 'foreign' | 'inr'
  ownOrderRef: string
  matchedInrMinor: number
  foreignMinor: number
  feeInrMinor: number
  bufferUsedMinor: number
  createdAt: string
  simulated: true
}

export interface TransactionsResponse {
  transactions: TransactionDTO[]
  matches: OwnMatchDTO[]
  pagination: {
    page: number
    limit: number
    totalDocs: number
    totalPages: number
    hasNextPage: boolean
  }
}

export interface DemoResetResponse {
  ok: true
  resetRef: string
  corridor: string | null
  cancelledOrders: number
  restoredOrders: number
  balances: Record<CurrencyCode, number>
  note: string
  simulated: true
}

export interface CorridorsResponse extends FxMeta {
  corridors: CorridorDTO[]
  fxSource: string
  simulated: true
}

export interface AuditEventDTO {
  eventRef: string
  actor: string
  role: string
  action: string
  outcome: string
  reference_id: string | null
  payload_hash: string
  summary: string
  timestamp: string
  simulated: true
}

export class MeshApiError extends Error {
  readonly status: number
  readonly type: string
  readonly code: string
  readonly param?: string
  readonly requestId?: string
  readonly retryable: boolean

  constructor(options: {
    status: number
    type: string
    code: string
    message: string
    param?: string
    requestId?: string
  }) {
    super(options.message)
    this.name = 'MeshApiError'
    this.status = options.status
    this.type = options.type
    this.code = options.code
    this.param = options.param
    this.requestId = options.requestId
    this.retryable = options.status === 0 || options.status === 429 || options.status >= 500
  }
}

export function createIdempotencyKey(prefix = 'mesh'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`
}

export function flagClassForCorridor(corridor: string): string {
  switch (corridor) {
    case 'AED':
      return 'uae'
    case 'SGD':
      return 'sg'
    case 'SAR':
      return 'sa'
    case 'IDR':
      return 'id'
    default:
      return 'india'
  }
}

export function toFriendlyError(err: unknown, fallback = 'Something went wrong. Please retry.'): string {
  if (err instanceof MeshApiError) {
    if (err.code === 'fx_unavailable') {
      return 'Live exchange rates are temporarily unavailable. Please retry in a moment.'
    }
    if (err.status === 429) {
      return 'Too many requests right now. Please wait a few seconds and try again.'
    }
    return err.message || fallback
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return 'Request timed out. Please retry.'
  }
  return fallback
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

interface RequestOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
  idempotencyKey?: string
}

async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, timeoutMs = 15_000, idempotencyKey } = options
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const onExternalAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer)
      throw new DOMException('Aborted', 'AbortError')
    }
    signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey
  }

  try {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })

    const requestId = res.headers.get('x-request-id') ?? undefined
    const rawText = await res.text()
    let parsed: Record<string, unknown> = {}
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>
      } catch {
        parsed = {}
      }
    }

    if (!res.ok) {
      const errObj =
        parsed.error && typeof parsed.error === 'object'
          ? (parsed.error as Record<string, unknown>)
          : null
      const code = typeof errObj?.code === 'string' ? errObj.code : `http_${res.status}`
      const type = typeof errObj?.type === 'string' ? errObj.type : 'api_error'
      const param = typeof errObj?.param === 'string' ? errObj.param : undefined
      const message =
        typeof errObj?.message === 'string' && errObj.message.trim().length > 0
          ? errObj.message
          : res.status === 401
            ? 'Please sign in to continue.'
            : res.status === 403
              ? 'You do not have permission for this action.'
              : res.status === 404
                ? 'The requested record could not be found.'
                : res.status >= 500
                  ? 'The server ran into a temporary issue. Please try again.'
                  : 'Request could not be completed.'
      throw new MeshApiError({ status: res.status, type, code, message, param, requestId })
    }

    return parsed as T
  } catch (err) {
    if (err instanceof MeshApiError) throw err
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (timedOut) {
        throw new MeshApiError({
          status: 0,
          type: 'network_error',
          code: 'timeout',
          message: 'The request timed out. Please check your connection and retry.',
        })
      }
      throw err
    }
    throw new MeshApiError({
      status: 0,
      type: 'network_error',
      code: 'network_error',
      message: 'Could not reach the server. Please check your connection and retry.',
    })
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onExternalAbort)
  }
}

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v))
    }
  }
  const str = sp.toString()
  return str ? `?${str}` : ''
}

export const meshApi = {
  health(signal?: AbortSignal) {
    return apiFetch<{ status: string; dbAdapter: string; simulated: true }>('/api/v1/health', {
      signal,
    })
  },

  auth: {
    async me(signal?: AbortSignal): Promise<AuthUser | null> {
      try {
        const res = await apiFetch<{ user: AuthUser }>('/api/v1/auth/me', { signal })
        return res.user
      } catch (err) {
        if (err instanceof MeshApiError && err.status === 401) return null
        throw err
      }
    },
    login(input: { email: string; password: string }, signal?: AbortSignal) {
      return apiFetch<{ user: AuthUser; simulated: true }>('/api/v1/auth/login', {
        method: 'POST',
        body: input,
        signal,
      })
    },
    register(
      input: {
        email: string
        password: string
        displayName: string
        role: UserRole
        homeCorridor: CorridorCurrency
      },
      signal?: AbortSignal,
    ) {
      return apiFetch<{ user: AuthUser; simulated: true }>('/api/v1/auth/register', {
        method: 'POST',
        body: input,
        signal,
      })
    },
    logout(signal?: AbortSignal) {
      return apiFetch<{ ok: true; sessionRevoked: boolean }>('/api/v1/auth/logout', {
        method: 'POST',
        signal,
      })
    },
  },

  corridors(signal?: AbortSignal) {
    return apiFetch<CorridorsResponse>('/api/v1/corridors', { signal })
  },

  benchmark(amountMinor?: number | bigint, signal?: AbortSignal) {
    return apiFetch<BenchmarkResponse>(
      `/api/v1/benchmark${buildQuery({ amountMinor: amountMinor?.toString() })}`,
      { signal },
    )
  },

  fx: {
    rates(signal?: AbortSignal) {
      return apiFetch<FxRatesResponse>('/api/v1/fx/rates', { signal })
    },
    quote(
      params: {
        corridor: CorridorCurrency
        direction: 'FOREIGN_TO_INR' | 'INR_TO_FOREIGN'
        amountMinor: number | bigint
      },
      signal?: AbortSignal,
    ) {
      return apiFetch<FxQuoteResponse>(
        `/api/v1/fx/quote${buildQuery({
          corridor: params.corridor,
          direction: params.direction,
          amountMinor: params.amountMinor.toString(),
        })}`,
        { signal },
      )
    },
    history(corridor: CorridorCurrency, limit = 30, signal?: AbortSignal) {
      return apiFetch<FxHistoryResponse>(
        `/api/v1/fx/history${buildQuery({ corridor, limit })}`,
        { signal },
      )
    },
  },

  wallet: {
    get(signal?: AbortSignal) {
      return apiFetch<WalletResponse>('/api/v1/wallet', { signal })
    },
    topup(
      input: { currency: CurrencyCode; amountMinor: number; memo?: string },
      idempotencyKey = createIdempotencyKey('topup'),
      signal?: AbortSignal,
    ) {
      return apiFetch<WalletMutationResponse>('/api/v1/wallet/topup', {
        method: 'POST',
        body: input,
        idempotencyKey,
        signal,
      })
    },
    withdraw(
      input: { currency: CurrencyCode; amountMinor: number; memo?: string },
      idempotencyKey = createIdempotencyKey('wdr'),
      signal?: AbortSignal,
    ) {
      return apiFetch<WalletMutationResponse>('/api/v1/wallet/withdraw', {
        method: 'POST',
        body: input,
        idempotencyKey,
        signal,
      })
    },
    convert(
      input: {
        fromCurrency: CurrencyCode
        toCurrency: CurrencyCode
        amountMinor: number
        quoteRef?: string
      },
      idempotencyKey = createIdempotencyKey('cnv'),
      signal?: AbortSignal,
    ) {
      return apiFetch<ConvertSettlementResponse>('/api/v1/wallet/convert', {
        method: 'POST',
        body: input,
        idempotencyKey,
        signal,
      })
    },
  },

  orders: {
    list(params?: { corridor?: CorridorCurrency; page?: number; limit?: number }, signal?: AbortSignal) {
      return apiFetch<{ orders: OrderDTO[]; pagination: { totalDocs: number; totalPages: number } }>(
        `/api/v1/orders${buildQuery(params ?? {})}`,
        { signal },
      )
    },
    create(
      input: { corridor: CorridorCurrency; side: 'FOREIGN' | 'INR'; amountMinor: number },
      idempotencyKey = createIdempotencyKey('ord'),
      signal?: AbortSignal,
    ) {
      return apiFetch<{ order: OrderDTO & { referenceId: string } }>('/api/v1/orders', {
        method: 'POST',
        body: input,
        idempotencyKey,
        signal,
      })
    },
    cancel(orderRef: string, idempotencyKey = createIdempotencyKey('cxl'), signal?: AbortSignal) {
      return apiFetch<{
        orderRef: string
        status: string
        refundCurrency: CurrencyCode
        refundMinor: number
        receiptRef: string
      }>(`/api/v1/orders/${encodeURIComponent(orderRef)}/cancel`, {
        method: 'POST',
        idempotencyKey,
        signal,
      })
    },
    match(
      corridor: CorridorCurrency,
      idempotencyKey = createIdempotencyKey('mch'),
      signal?: AbortSignal,
    ) {
      return apiFetch<MatchResultDTO>('/api/v1/orders/match', {
        method: 'POST',
        body: { corridor },
        idempotencyKey,
        signal,
      })
    },
  },

  pools(
    params?: { corridor?: CorridorCurrency; spikeMultiplier?: number; spikeInrMinor?: number },
    signal?: AbortSignal,
  ) {
    return apiFetch<{ pools: PoolDTO[]; simulated: true }>(
      `/api/v1/pools${buildQuery(params ?? {})}`,
      { signal },
    )
  },

  invoices: {
    list(params?: { corridor?: CorridorCurrency; page?: number; limit?: number }, signal?: AbortSignal) {
      return apiFetch<{ invoices: InvoiceDTO[]; pagination: { totalDocs: number } }>(
        `/api/v1/invoices${buildQuery(params ?? {})}`,
        { signal },
      )
    },
    create(
      input: {
        corridor: CorridorCurrency
        grossInrMinor: number
        yieldBps?: number
        tenorDays?: number
        buyerLabel?: string
      },
      idempotencyKey = createIdempotencyKey('inv'),
      signal?: AbortSignal,
    ) {
      return apiFetch<{ invoice: InvoiceDTO; balances: Record<CurrencyCode, number> }>(
        '/api/v1/invoices',
        { method: 'POST', body: input, idempotencyKey, signal },
      )
    },
  },

  receipts: {
    list(
      params?: { corridor?: CorridorCurrency; type?: string; page?: number; limit?: number },
      signal?: AbortSignal,
    ) {
      return apiFetch<{ receipts: ReceiptDTO[]; pagination: { totalDocs: number } }>(
        `/api/v1/receipts${buildQuery(params ?? {})}`,
        { signal },
      )
    },
    get(ref: string, signal?: AbortSignal) {
      return apiFetch<{ receipt: ReceiptDTO }>(`/api/v1/receipts/${encodeURIComponent(ref)}`, {
        signal,
      })
    },
    issueEfira(invoiceRef: string, signal?: AbortSignal) {
      return apiFetch<{ receipt: ReceiptDTO; reusedExisting: boolean; simulated: true }>(
        '/api/v1/receipts/efira',
        { method: 'POST', body: { invoiceRef }, signal },
      )
    },
    pdfUrl: (ref: string) => `/api/v1/receipts/${encodeURIComponent(ref)}/pdf`,
    printUrl: (ref: string) => `/api/v1/receipts/${encodeURIComponent(ref)}/print`,
    pageUrl: (ref: string) => `/receipt/${encodeURIComponent(ref)}`,
  },

  shields: {
    create(
      input: {
        corridor: CorridorCurrency
        direction: 'FOREIGN_TO_INR' | 'INR_TO_FOREIGN'
        amountMinor: number
      },
      signal?: AbortSignal,
    ) {
      return apiFetch<{ shield: ShieldDTO }>('/api/v1/shields', {
        method: 'POST',
        body: input,
        signal,
      })
    },
    get(ref: string, signal?: AbortSignal) {
      return apiFetch<{ shield: ShieldDTO }>(`/api/v1/shields/${encodeURIComponent(ref)}`, {
        signal,
      })
    },
    confirm(ref: string, idempotencyKey = createIdempotencyKey('shc'), signal?: AbortSignal) {
      return apiFetch<ConvertSettlementResponse>(
        `/api/v1/shields/${encodeURIComponent(ref)}/confirm`,
        {
          method: 'POST',
          body: {},
          idempotencyKey,
          signal,
        },
      )
    },
  },

  transactions(
    params?: { corridor?: CorridorCurrency; type?: string; page?: number; limit?: number },
    signal?: AbortSignal,
  ) {
    return apiFetch<TransactionsResponse>(
      `/api/v1/transactions${buildQuery(params ?? {})}`,
      { signal },
    )
  },

  audit(params?: { page?: number; limit?: number; action?: string }, signal?: AbortSignal) {
    return apiFetch<{ scope: string; events: AuditEventDTO[] }>(
      `/api/v1/audit${buildQuery(params ?? {})}`,
      { signal },
    )
  },

  demoReset(corridor?: CorridorCurrency, signal?: AbortSignal) {
    return apiFetch<DemoResetResponse>('/api/v1/demo/reset', {
      method: 'POST',
      body: corridor ? { corridor } : {},
      signal,
    })
  },

  reconcile(signal?: AbortSignal) {
    return apiFetch<{ ok: boolean; journalCount: number; entryCount: number }>('/api/v1/reconcile', {
      signal,
    })
  },
}
