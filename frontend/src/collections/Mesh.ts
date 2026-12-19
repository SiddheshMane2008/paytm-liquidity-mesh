import type { CollectionConfig, FieldAccess } from 'payload'
export const Corridors: CollectionConfig = {
  slug: 'corridors',
  admin: { useAsTitle: 'currency' },
  access: { read: () => true, create: () => false, update: () => false, delete: () => false },
  fields: [
    { name: 'currency', type: 'text', required: true, unique: true },
    ...['name', 'rail', 'flag', 'example', 'label'].map((name) => ({
      name,
      type: 'text' as const,
      required: true,
    })),
    { name: 'credit', type: 'text' },
    { name: 'phase', type: 'text' },
    ...['rate', 'feeBps', 'bufferPercent', 'foreignPool', 'indiaPool', 'treasury'].map((name) => ({
      name,
      type: 'number' as const,
      required: true,
      min: 0,
    })),
  ],
}
export const internal = Symbol.for('mesh')
const owned: FieldAccess = ({ req }) => req.context.mesh === internal
export const Ledgers: CollectionConfig = {
  slug: 'demo-ledgers',
  admin: { useAsTitle: 'revision' },
  access: {
    read: ({ req }) =>
      req.context.mesh === internal ? { workspace: { equals: req.context.workspace } } : false,
    create: ({ req }) => req.context.mesh === internal,
    update: () => false,
    delete: () => false,
  },
  fields: [
    {
      name: 'workspace',
      type: 'text',
      index: true,
      required: true,
      access: { create: owned, update: () => false },
    },
    {
      name: 'revision',
      type: 'text',
      unique: true,
      required: true,
      access: { create: owned, update: () => false },
    },
    {
      name: 'sequence',
      type: 'number',
      required: true,
      access: { create: owned, update: () => false },
    },
    ...[
      'orders',
      'matches',
      'transactions',
      'invoices',
      'receipts',
      'shields',
      'balances',
      'simulation',
    ].map((name) => ({
      name,
      type: 'json' as const,
      access: { create: owned, update: () => false },
    })),
  ],
}
