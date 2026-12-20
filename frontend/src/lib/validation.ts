import { z } from 'zod'
import { ApiError } from './errors'
import {
  CORRIDOR_CURRENCIES,
  MAX_AMOUNT_MINOR_BY_CURRENCY,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from './money'

export const currencySchema = z.enum(SUPPORTED_CURRENCIES)
export const corridorSchema = z.enum(CORRIDOR_CURRENCIES)

/** Path-parameter validator for order/receipt/shield references (L-09). */
export const refParamSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{4,80}$/, 'Reference identifier has invalid format.')

/** Backend role enum (D-006: UI label 'Business' maps cleanly to 'SMB'). */
export const roleInputSchema = z
  .enum(['NRI', 'SMB', 'Business'])
  .transform((r): 'NRI' | 'SMB' => (r === 'Business' ? 'SMB' : r))

export const positiveSafeMinorSchema = z
  .number({ invalid_type_error: 'Amount must be an integer in minor units.' })
  .int('Amount must be an integer in minor units (no decimals/floats).')
  .positive('Amount must be greater than zero.')
  .refine((n) => Number.isSafeInteger(n), 'Amount exceeds safe integer range.')

function checkCurrencyCap(
  currency: CurrencyCode,
  amountMinor: number,
  ctx: z.RefinementCtx,
  path: string,
) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return
  const cap = MAX_AMOUNT_MINOR_BY_CURRENCY[currency]
  if (BigInt(amountMinor) > cap) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Amount exceeds maximum allowed limit for ${currency}.`,
      path: [path],
    })
  }
}

export const registerSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be at most 128 characters.')
    .regex(/[a-zA-Z]/, 'Password must include at least one letter.')
    .regex(/\d/, 'Password must include at least one digit.'),
  displayName: z
    .string()
    .trim()
    .min(2, 'Display name must be at least 2 characters.')
    .max(80, 'Display name must be at most 80 characters.'),
  role: roleInputSchema,
  homeCorridor: corridorSchema.default('AED'),
})

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z.string().min(1, 'Password is required.').max(128),
})

export const walletTopupSchema = z
  .object({
    currency: currencySchema,
    amountMinor: positiveSafeMinorSchema,
    memo: z.string().trim().max(160).optional(),
  })
  .superRefine((data, ctx) => {
    checkCurrencyCap(data.currency, data.amountMinor, ctx, 'amountMinor')
  })

export const walletWithdrawSchema = z
  .object({
    currency: currencySchema,
    amountMinor: positiveSafeMinorSchema,
    memo: z.string().trim().max(160).optional(),
  })
  .superRefine((data, ctx) => {
    checkCurrencyCap(data.currency, data.amountMinor, ctx, 'amountMinor')
  })

export const walletConvertSchema = z
  .object({
    fromCurrency: currencySchema,
    toCurrency: currencySchema,
    amountMinor: positiveSafeMinorSchema,
    quoteRef: refParamSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.fromCurrency === data.toCurrency) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Source and target currencies must differ.',
        path: ['toCurrency'],
      })
    }
    checkCurrencyCap(data.fromCurrency, data.amountMinor, ctx, 'amountMinor')
  })

export const createOrderSchema = z
  .object({
    corridor: corridorSchema,
    side: z.enum(['FOREIGN', 'INR']),
    amountMinor: positiveSafeMinorSchema,
  })
  .superRefine((data, ctx) => {
    const cur: CurrencyCode = data.side === 'INR' ? 'INR' : data.corridor
    checkCurrencyCap(cur, data.amountMinor, ctx, 'amountMinor')
  })

export const matchOrdersSchema = z.object({
  corridor: corridorSchema,
})

export const createInvoiceSchema = z
  .object({
    corridor: corridorSchema,
    grossInrMinor: positiveSafeMinorSchema,
    yieldBps: z.number().int().min(900).max(1100).default(1000),
    tenorDays: z.number().int().min(1).max(365).default(30),
    buyerLabel: z.string().trim().min(2).max(100).optional(),
  })
  .superRefine((data, ctx) => {
    checkCurrencyCap('INR', data.grossInrMinor, ctx, 'grossInrMinor')
  })

export const createEfiraSchema = z.object({
  invoiceRef: refParamSchema,
})

export const createShieldSchema = z
  .object({
    corridor: corridorSchema,
    direction: z.enum(['FOREIGN_TO_INR', 'INR_TO_FOREIGN']),
    amountMinor: positiveSafeMinorSchema,
  })
  .superRefine((data, ctx) => {
    const cur: CurrencyCode = data.direction === 'INR_TO_FOREIGN' ? 'INR' : data.corridor
    checkCurrencyCap(cur, data.amountMinor, ctx, 'amountMinor')
  })

export const demoResetSchema = z.object({
  corridor: corridorSchema.optional(),
})

export const confirmShieldSchema = z.object({}).strict()

export const fxQuoteQuerySchema = z
  .object({
    corridor: corridorSchema,
    direction: z.enum(['FOREIGN_TO_INR', 'INR_TO_FOREIGN']).default('FOREIGN_TO_INR'),
    amountMinor: z
      .string()
      .regex(/^\d+$/, 'amountMinor must be a positive integer in minor units.')
      .transform((v) => BigInt(v))
      .refine((v) => v > 0n, 'amountMinor must be greater than zero.'),
  })
  .superRefine((data, ctx) => {
    const cur: CurrencyCode = data.direction === 'INR_TO_FOREIGN' ? 'INR' : data.corridor
    if (data.amountMinor > MAX_AMOUNT_MINOR_BY_CURRENCY[cur]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Amount exceeds maximum allowed limit for ${cur}.`,
        path: ['amountMinor'],
      })
    }
  })

export const fxHistoryQuerySchema = z.object({
  corridor: corridorSchema,
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer.')
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= 1 && n <= 200, 'limit must be between 1 and 200.')
    .optional(),
})

export const benchmarkQuerySchema = z.object({
  amountMinor: z
    .string()
    .regex(/^\d+$/, 'amountMinor must be a positive integer in paise.')
    .transform((v) => BigInt(v))
    .refine((v) => v > 0n && v <= MAX_AMOUNT_MINOR_BY_CURRENCY.INR, {
      message: 'amountMinor out of allowed INR range.',
    })
    .optional(),
})

export const poolsQuerySchema = z.object({
  corridor: corridorSchema.optional(),
  spikeMultiplier: z
    .string()
    .regex(/^\d+$/, 'spikeMultiplier must be an integer between 1 and 5.')
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= 1 && n <= 5, 'spikeMultiplier must be between 1 and 5.')
    .optional(),
  spikeInrMinor: z
    .string()
    .regex(/^\d+$/, 'spikeInrMinor must be a non-negative integer in paise.')
    .transform((v) => BigInt(v))
    .refine((v) => v >= 0n && v <= MAX_AMOUNT_MINOR_BY_CURRENCY.INR, {
      message: 'spikeInrMinor out of allowed INR range.',
    })
    .optional(),
})

export const journalTypeFilterSchema = z.enum([
  'seed',
  'reset',
  'topup',
  'withdraw',
  'convert',
  'order',
  'cancel',
  'match',
  'invoice',
  'fee',
  'buffer',
])

export const receiptKindFilterSchema = z.enum([
  'efira',
  'transfer',
  'invoice',
  'convert',
  'topup',
  'withdraw',
  'cancel',
])

export const paginationQuerySchema = z.object({
  page: z
    .string()
    .regex(/^\d+$/)
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= 1 && n <= 10_000, 'page must be >= 1')
    .optional(),
  limit: z
    .string()
    .regex(/^\d+$/)
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= 1 && n <= 100, 'limit must be between 1 and 100')
    .optional(),
  corridor: corridorSchema.optional(),
})

export const transactionsQuerySchema = paginationQuerySchema.extend({
  type: journalTypeFilterSchema.optional(),
})

export const receiptsQuerySchema = paginationQuerySchema.extend({
  type: receiptKindFilterSchema.optional(),
})

export const auditQuerySchema = paginationQuerySchema.extend({
  action: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]{2,64}$/, 'Invalid audit action filter.')
    .optional(),
})

export function parseRefParam(raw: string, paramName = 'ref'): string {
  const result = refParamSchema.safeParse(raw)
  if (!result.success) {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'invalid_reference',
      message: result.error.issues[0]?.message ?? 'Invalid reference identifier.',
      param: paramName,
    })
  }
  return result.data
}

/**
 * Parse and validate JSON request body.
 * Accepts `application/json` and `application/json; charset=utf-8` (fixes F-08 / F-16).
 */
export async function parseJsonBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<z.infer<T>> {
  const contentType = request.headers.get('content-type') ?? ''
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (mediaType !== 'application/json') {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'unsupported_content_type',
      message: 'Expected Content-Type: application/json.',
    })
  }

  let rawText: string
  try {
    rawText = await request.text()
  } catch {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'invalid_body',
      message: 'Could not read request body.',
    })
  }

const MAX_BODY_BYTES = 64 * 1024

  if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'payload_too_large',
      message: 'Request body exceeds maximum allowed size.',
    })
  }

  let parsed: unknown
  try {
    parsed = rawText.length === 0 ? {} : JSON.parse(rawText)
  } catch {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'invalid_json',
      message: 'Request body must be valid JSON.',
    })
  }

  return parseWithSchema(parsed, schema)
}

/**
 * Parse optional JSON body (e.g. `POST /api/v1/demo/reset`): allows empty body with or without
 * `Content-Type`, while still strictly validating non-empty JSON bodies via `zod` (L-02).
 */
export async function parseOptionalJsonBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<z.infer<T>> {
  let rawText: string
  try {
    rawText = await request.text()
  } catch {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'invalid_body',
      message: 'Could not read request body.',
    })
  }
  if (rawText.trim().length === 0) {
    return parseWithSchema({}, schema)
  }
  const contentType = request.headers.get('content-type') ?? ''
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (mediaType !== 'application/json') {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'unsupported_content_type',
      message: 'Expected Content-Type: application/json.',
    })
  }
const MAX_BODY_BYTES = 64 * 1024

  if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'payload_too_large',
      message: 'Request body exceeds maximum allowed size.',
    })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'invalid_json',
      message: 'Request body must be valid JSON.',
    })
  }
  return parseWithSchema(parsed, schema)
}

export function parseWithSchema<T extends z.ZodTypeAny>(
  input: unknown,
  schema: T,
): z.infer<T> {
  const result = schema.safeParse(input)
  if (!result.success) {
    const first = result.error.issues[0]
    const param = first && first.path.length > 0 ? first.path.join('.') : undefined
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'validation_error',
      message: first?.message ?? 'Invalid request parameters.',
      param,
    })
  }
  return result.data
}

export function getIdempotencyKey(request: Request): string | undefined {
  if (!request.headers.has('idempotency-key')) return undefined
  const raw = (request.headers.get('idempotency-key') ?? '').trim()
  if (raw.length === 0 || raw.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(raw)) {
    throw new ApiError({
      status: 400,
      type: 'invalid_request_error',
      code: 'invalid_idempotency_key',
      message:
        'Idempotency-Key must be 1–128 alphanumeric, dot, underscore, colon, or hyphen characters.',
      param: 'Idempotency-Key',
    })
  }
  return raw
}
