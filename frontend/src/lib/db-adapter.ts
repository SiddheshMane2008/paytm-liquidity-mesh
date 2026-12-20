/**
 * Database Adapter Factory (SQLite locally, Postgres-swappable via env/config).
 *
 * SQLite <-> Postgres Portability Rule (P2-1):
 * - ZERO SQLite-specific SQL (no PRAGMA, AUTOINCREMENT, json_extract, sqlite_master, etc.)
 *   may appear anywhere in domain services or API routes.
 * - All business queries go strictly through Payload ORM (`find`, `create`, `update`, `findByID`)
 *   and Payload transaction primitives (`db.beginTransaction` / `commitTransaction` / `rollbackTransaction`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { sqliteAdapter } from '@payloadcms/db-sqlite'

export type DbAdapterKind = 'sqlite' | 'postgres'

export interface ResolvedDbConfig {
  adapter: DbAdapterKind
  url: string
}

export function resolveDbUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.DATABASE_URL ??
    env.STORAGE_DATABASE_URL ??
    env.STORAGE_POSTGRES_URL ??
    env.POSTGRES_URL ??
    ''
  ).trim()
}

export function resolveDbAdapterConfig(
  options?: { adapter?: string; url?: string },
  env: NodeJS.ProcessEnv = process.env,
): ResolvedDbConfig {
  const rawAdapter = (options?.adapter ?? env.DATABASE_ADAPTER ?? '').trim().toLowerCase()
  const rawUrl = (options?.url ?? resolveDbUrlFromEnv(env)).trim()

  const wantsPostgres =
    rawAdapter === 'postgres' ||
    rawAdapter === 'postgresql' ||
    rawUrl.toLowerCase().startsWith('postgres://') ||
    rawUrl.toLowerCase().startsWith('postgresql://')

  const rawLower = rawUrl.toLowerCase()
  if (wantsPostgres) {
    if (!rawUrl || !(rawLower.startsWith('postgres://') || rawLower.startsWith('postgresql://'))) {
      throw new Error(
        'DATABASE_URL must be a valid postgres:// or postgresql:// connection string when using the postgres adapter.',
      )
    }
    return { adapter: 'postgres', url: rawUrl }
  }

  const sqliteUrl = rawUrl || 'file:./data/mesh.db'
  if (sqliteUrl.startsWith('file:')) {
    const filePart = sqliteUrl.slice('file:'.length)
    if (filePart && filePart !== ':memory:') {
      const resolvedPath = path.isAbsolute(filePart)
        ? filePart
        : path.resolve(/*turbopackIgnore: true*/ process.cwd(), filePart)
      return { adapter: 'sqlite', url: `file:${resolvedPath}` }
    }
  }
  return { adapter: 'sqlite', url: sqliteUrl }
}

export function buildDbAdapter(options?: { adapter?: string; url?: string }) {
  const resolved = resolveDbAdapterConfig(options)

  if (resolved.adapter === 'postgres') {
    return postgresAdapter({
      pool: { connectionString: resolved.url },
      push: true,
    })
  }

  // Ensure SQLite parent directory exists before libSQL opens the database file.
  if (resolved.url.startsWith('file:')) {
    const filePath = resolved.url.slice('file:'.length)
    if (filePath && filePath !== ':memory:') {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
    }
  }

  return sqliteAdapter({
    client: { url: resolved.url },
    wal: true,
    busyTimeout: 5000,
    // CRITICAL: Without `transactionOptions`, @payloadcms/db-sqlite@4.0.0-beta.12 falls back
    // to Payload's no-op defaultBeginTransaction(), breaking rollback & atomicity!
    transactionOptions: { behavior: 'immediate' },
    push: true,
  })
}
