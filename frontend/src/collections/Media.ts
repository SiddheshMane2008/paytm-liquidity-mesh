import type { CollectionConfig } from 'payload'
import { createFolderField, createTagField } from 'payload'
import { isPayloadAdmin } from '../lib/internal-context'

export const Media: CollectionConfig = {
  slug: 'media',
  access: {
    read: () => true,
    create: ({ req }) => isPayloadAdmin(req),
    update: ({ req }) => isPayloadAdmin(req),
    delete: ({ req }) => isPayloadAdmin(req),
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      required: true,
    },
    createFolderField({ relationTo: 'folders' }),
    createTagField({ relationTo: 'tags' }),
  ],
  upload: true,
}
