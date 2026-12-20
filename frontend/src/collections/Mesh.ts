import type { Access, CollectionConfig } from 'payload'
import { isInternalRequest, isPayloadAdmin } from '../lib/internal-context'

const internalOnly: Access = ({ req }) => isInternalRequest(req)
const internalOrAdmin: Access = ({ req }) => isInternalRequest(req) || isPayloadAdmin(req)
const ownUserOrAdmin: Access = ({ req }) => {
  if (isInternalRequest(req) || isPayloadAdmin(req)) return true
  if (req.user?.collection === 'users') {
    return { userId: { equals: String(req.user.id) } }
  }
  return false
}

const ownActorOrAdmin: Access = ({ req }) => {
  if (isInternalRequest(req) || isPayloadAdmin(req)) return true
  if (req.user?.collection === 'users') {
    return { actorId: { equals: String(req.user.id) } }
  }
  return false
}

export const Corridors: CollectionConfig = {
  slug: 'corridors',
  admin: { useAsTitle: 'currency' },
  access: {
    read: () => true,
    create: internalOrAdmin,
    update: internalOrAdmin,
    delete: internalOrAdmin,
  },
  fields: [
    {
      name: 'currency',
      type: 'select',
      required: true,
      unique: true,
      options: ['AED', 'SGD', 'SAR', 'IDR'],
    },
    { name: 'name', type: 'text', required: true },
    { name: 'rail', type: 'text', required: true },
    { name: 'flag', type: 'text', required: true },
    { name: 'phase', type: 'text', required: true },
    { name: 'credit', type: 'text' },
    { name: 'partnerLabel', type: 'text' },
    {
      name: 'pegType',
      type: 'select',
      required: true,
      options: ['fixed', 'floating'],
    },
    { name: 'usdPegRate', type: 'number' },
    // Decimal strings storing BigInt scaled by 10^12 (zero float precision loss across SQLite/Postgres).
    { name: 'indicativeInrRateScaled', type: 'text', required: true },
    { name: 'indicativeUnitsPerUsdScaled', type: 'text', required: true },
    { name: 'feeBps', type: 'number', required: true, min: 0 },
    { name: 'bufferPercent', type: 'number', required: true, min: 0 },
    { name: 'foreignPoolMinor', type: 'number', required: true, min: 0 },
    { name: 'indiaPoolMinor', type: 'number', required: true, min: 0 },
    { name: 'treasuryMinor', type: 'number', required: true, min: 0 },
    { name: 'exampleForeign', type: 'text', required: true },
    { name: 'label', type: 'text', required: true },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}

export const LedgerJournals: CollectionConfig = {
  slug: 'ledger-journals',
  admin: { useAsTitle: 'journalId' },
  access: {
    read: ownUserOrAdmin,
    create: internalOnly,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'journalId', type: 'text', required: true, unique: true, index: true },
    { name: 'referenceId', type: 'text', required: true, unique: true, index: true },
    { name: 'userId', type: 'text', index: true },
    { name: 'corridor', type: 'select', options: ['AED', 'SGD', 'SAR', 'IDR'] },
    {
      name: 'type',
      type: 'select',
      required: true,
      options: [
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
      ],
    },
    { name: 'idempotencyKey', type: 'text', index: true },
    { name: 'memo', type: 'text' },
    { name: 'metadata', type: 'json' },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}

export const LedgerEntries: CollectionConfig = {
  slug: 'ledger-entries',
  admin: { useAsTitle: 'accountCode' },
  access: {
    read: ownUserOrAdmin,
    create: internalOnly,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'journalId', type: 'text', required: true, index: true },
    { name: 'accountCode', type: 'text', required: true, index: true },
    {
      name: 'accountType',
      type: 'select',
      required: true,
      options: ['customer', 'pool', 'buffer', 'revenue', 'clearing', 'escrow'],
    },
    { name: 'userId', type: 'text', index: true },
    {
      name: 'currency',
      type: 'select',
      required: true,
      index: true,
      options: ['INR', 'AED', 'SGD', 'SAR', 'IDR'],
    },
    // Signed safe integer in minor units (paise/fils/cents/halalas/sen).
    // Validated with Number.isSafeInteger inside ledger-service before insert.
    { name: 'amountMinor', type: 'number', required: true },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}

export const Orders: CollectionConfig = {
  slug: 'orders',
  admin: { useAsTitle: 'orderRef' },
  access: {
    read: ownUserOrAdmin,
    create: internalOnly,
    update: internalOnly,
    delete: () => false,
  },
  fields: [
    { name: 'orderRef', type: 'text', required: true, unique: true, index: true },
    { name: 'userId', type: 'text', required: true, index: true },
    { name: 'corridor', type: 'select', required: true, index: true, options: ['AED', 'SGD', 'SAR', 'IDR'] },
    { name: 'side', type: 'select', required: true, options: ['FOREIGN', 'INR'] },
    { name: 'originalAmountMinor', type: 'number', required: true, min: 1 },
    { name: 'originalInrMinor', type: 'number', required: true, min: 1 },
    { name: 'remainingInrMinor', type: 'number', required: true, min: 0 },
    { name: 'remainingForeignMinor', type: 'number', required: true, min: 0 },
    { name: 'rateScaled', type: 'text', required: true },
    { name: 'feeBps', type: 'number', required: true, min: 0 },
    { name: 'cumulativeFeeInrMinor', type: 'number', required: true, defaultValue: 0, min: 0 },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'open',
      index: true,
      options: ['open', 'partial', 'matched', 'cancelled'],
    },
    { name: 'fifoSeq', type: 'number', required: true, index: true },
    { name: 'journalId', type: 'text', required: true },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}

export const Matches: CollectionConfig = {
  slug: 'matches',
  admin: { useAsTitle: 'matchRef' },
  access: {
    read: internalOrAdmin,
    create: internalOnly,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'matchRef', type: 'text', required: true, unique: true, index: true },
    { name: 'corridor', type: 'select', required: true, index: true, options: ['AED', 'SGD', 'SAR', 'IDR'] },
    { name: 'foreignOrderRef', type: 'text', required: true, index: true },
    { name: 'inrOrderRef', type: 'text', required: true, index: true },
    { name: 'foreignUserId', type: 'text', index: true },
    { name: 'inrUserId', type: 'text', index: true },
    { name: 'matchedInrMinor', type: 'number', required: true, min: 1 },
    { name: 'foreignMinor', type: 'number', required: true, min: 0 },
    { name: 'feeInrMinor', type: 'number', required: true, min: 0 },
    { name: 'rateScaled', type: 'text', required: true },
    { name: 'timeMs', type: 'number', required: true, defaultValue: 1400 },
    { name: 'bufferUsedMinor', type: 'number', required: true, defaultValue: 0, min: 0 },
    { name: 'journalId', type: 'text', required: true },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}

export const Invoices: CollectionConfig = {
  slug: 'invoices',
  admin: { useAsTitle: 'invoiceRef' },
  access: {
    read: ownUserOrAdmin,
    create: internalOnly,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'invoiceRef', type: 'text', required: true, unique: true, index: true },
    { name: 'userId', type: 'text', required: true, index: true },
    { name: 'corridor', type: 'select', required: true, index: true, options: ['AED', 'SGD', 'SAR', 'IDR'] },
    { name: 'grossInrMinor', type: 'number', required: true, min: 1 },
    { name: 'feeBps', type: 'number', required: true, min: 0 },
    { name: 'feeInrMinor', type: 'number', required: true, min: 0 },
    { name: 'netInrMinor', type: 'number', required: true, min: 0 },
    { name: 'yieldBps', type: 'number', required: true, min: 900, max: 1100 },
    { name: 'tenorDays', type: 'number', required: true, defaultValue: 30, min: 1 },
    { name: 'projectedYieldInrMinor', type: 'number', required: true, min: 0 },
    { name: 'buyerLabel', type: 'text' },
    { name: 'status', type: 'select', required: true, defaultValue: 'funded', options: ['funded'] },
    { name: 'journalId', type: 'text', required: true },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}

export const Receipts: CollectionConfig = {
  slug: 'receipts',
  admin: { useAsTitle: 'receiptRef' },
  access: {
    read: ownUserOrAdmin,
    create: internalOnly,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'receiptRef', type: 'text', required: true, unique: true, index: true },
    { name: 'userId', type: 'text', required: true, index: true },
    // DB-enforced uniqueness prevents duplicate e-FIRA rows for the same invoice (NULL allowed for non-e-FIRA receipts).
    { name: 'invoiceRef', type: 'text', unique: true, index: true },
    { name: 'relatedRef', type: 'text', required: true, index: true },
    {
      name: 'kind',
      type: 'select',
      required: true,
      options: ['efira', 'transfer', 'invoice', 'convert', 'topup', 'withdraw', 'cancel'],
    },
    { name: 'corridor', type: 'select', options: ['AED', 'SGD', 'SAR', 'IDR'] },
    { name: 'label', type: 'text', required: true },
    { name: 'payload', type: 'json' },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}

export const FxShields: CollectionConfig = {
  slug: 'fx-shields',
  admin: { useAsTitle: 'quoteRef' },
  access: {
    read: ownUserOrAdmin,
    create: internalOnly,
    update: internalOnly,
    delete: () => false,
  },
  fields: [
    { name: 'quoteRef', type: 'text', required: true, unique: true, index: true },
    { name: 'userId', type: 'text', required: true, index: true },
    { name: 'corridor', type: 'select', required: true, options: ['AED', 'SGD', 'SAR', 'IDR'] },
    {
      name: 'direction',
      type: 'select',
      required: true,
      options: ['FOREIGN_TO_INR', 'INR_TO_FOREIGN'],
    },
    { name: 'inputAmountMinor', type: 'number', required: true, min: 1 },
    { name: 'outputAmountMinor', type: 'number', required: true, min: 0 },
    { name: 'midMarketRateScaled', type: 'text', required: true },
    { name: 'appliedRateScaled', type: 'text', required: true },
    { name: 'feeBps', type: 'number', required: true, min: 0 },
    { name: 'feeMinor', type: 'number', required: true, min: 0 },
    { name: 'netMinor', type: 'number', required: true, min: 0 },
    { name: 'source', type: 'text', required: true },
    { name: 'providerAsOf', type: 'text' },
    { name: 'fetchedAt', type: 'text' },
    { name: 'isStale', type: 'checkbox', defaultValue: false },
    { name: 'pegType', type: 'select', required: true, options: ['fixed', 'floating'] },
    { name: 'pegUsdRate', type: 'text' },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'active',
      options: ['active', 'confirmed', 'expired'],
    },
    { name: 'expiresAt', type: 'text', required: true },
    { name: 'confirmedRef', type: 'text' },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}

export const FxSnapshots: CollectionConfig = {
  slug: 'fx-snapshots',
  admin: { useAsTitle: 'fetchedAt' },
  access: {
    read: () => true,
    create: internalOrAdmin,
    update: internalOrAdmin,
    delete: internalOrAdmin,
  },
  fields: [
    { name: 'base', type: 'text', required: true, defaultValue: 'USD' },
    { name: 'rates', type: 'json', required: true },
    { name: 'providerAsOf', type: 'text', required: true },
    { name: 'fetchedAt', type: 'text', required: true, index: true },
    { name: 'source', type: 'text', required: true },
    { name: 'isStale', type: 'checkbox', defaultValue: false, required: true },
  ],
  versions: false,
}

export const IdempotencyRecords: CollectionConfig = {
  slug: 'idempotency-records',
  admin: { useAsTitle: 'compositeKey' },
  access: {
    read: internalOnly,
    create: internalOnly,
    update: internalOnly,
    delete: () => false,
  },
  fields: [
    { name: 'compositeKey', type: 'text', required: true, unique: true, index: true },
    { name: 'userId', type: 'text', required: true, index: true },
    { name: 'key', type: 'text', required: true },
    { name: 'endpoint', type: 'text', required: true },
    { name: 'requestHash', type: 'text', required: true },
    { name: 'status', type: 'select', required: true, options: ['in_progress', 'completed'] },
    { name: 'httpStatus', type: 'number' },
    { name: 'responseBody', type: 'json' },
    { name: 'expiresAt', type: 'text', required: true },
  ],
  versions: false,
}

export const AuditLogs: CollectionConfig = {
  slug: 'audit-logs',
  admin: { useAsTitle: 'eventRef' },
  access: {
    read: ownActorOrAdmin,
    create: internalOnly,
    update: () => false,
    delete: () => false,
  },
  fields: [
    { name: 'eventRef', type: 'text', required: true, unique: true, index: true },
    { name: 'actorId', type: 'text', required: true, index: true },
    {
      name: 'actorRole',
      type: 'select',
      required: true,
      options: ['NRI', 'SMB', 'guest', 'admin', 'system'],
    },
    { name: 'action', type: 'text', required: true, index: true },
    { name: 'outcome', type: 'select', required: true, options: ['ok', 'denied', 'error'] },
    { name: 'referenceId', type: 'text', index: true },
    { name: 'payloadHash', type: 'text', required: true },
    { name: 'summary', type: 'text', required: true },
    { name: 'isSimulated', type: 'checkbox', defaultValue: true, required: true },
  ],
  versions: false,
}
