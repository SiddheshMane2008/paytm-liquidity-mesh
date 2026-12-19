import type { CollectionConfig } from 'payload'
import { isPayloadAdmin } from '../lib/internal-context'

export const Folders: CollectionConfig = {
  slug: 'folders',
  access: {
    read: ({ req }) => isPayloadAdmin(req),
    create: ({ req }) => isPayloadAdmin(req),
    update: ({ req }) => isPayloadAdmin(req),
    delete: ({ req }) => isPayloadAdmin(req),
  },
  admin: {
    useAsTitle: 'name',
  },
  folders: true,
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
    },
  ],
}
