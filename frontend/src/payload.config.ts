import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { en as adminLanguage } from '@payloadcms/translations/languages/en'
import { buildConfig } from 'payload'
import { Admins } from './collections/Admins'
import { Folders } from './collections/Folders'
import { Media } from './collections/Media'
import {
  AuditLogs,
  Corridors,
  FxShields,
  FxSnapshots,
  IdempotencyRecords,
  Invoices,
  LedgerEntries,
  LedgerJournals,
  Matches,
  Orders,
  Receipts,
} from './collections/Mesh'
import { Tags } from './collections/Tags'
import { Users } from './collections/Users'
import { buildDbAdapter } from './lib/db-adapter'
import { getPayloadSecret } from './lib/env'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export default buildConfig({
  secret: getPayloadSecret(),
  db: buildDbAdapter(),
  editor: lexicalEditor(),
  admin: {
    user: Admins.slug,
    constrainWidth: true,
    dashboard: {
      widgets: [],
      defaultLayout: [
        { widgetSlug: 'activity', width: 'full' },
        { widgetSlug: 'collections', width: 'full' },
      ],
    },
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  i18n: {
    fallbackLanguage: 'en',
    supportedLanguages: { en: adminLanguage },
  },
  collections: [
    Admins,
    Users,
    Media,
    Folders,
    Tags,
    Corridors,
    LedgerJournals,
    LedgerEntries,
    Orders,
    Matches,
    Invoices,
    Receipts,
    FxShields,
    FxSnapshots,
    IdempotencyRecords,
    AuditLogs,
  ],
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  localization: {
    locales: [{ code: 'en', label: 'English' }],
    fallback: true,
    defaultLocale: 'en',
  },
  // Fail-closed cookie/CSRF hygiene: disallow wildcard origins.
  cors: process.env.NEXT_PUBLIC_SITE_URL ? [process.env.NEXT_PUBLIC_SITE_URL] : [],
  csrf: process.env.NEXT_PUBLIC_SITE_URL ? [process.env.NEXT_PUBLIC_SITE_URL] : [],
  plugins: [],
})
