import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as tables from '../db/schema'

export { and, desc, eq, inArray, isNull, lt, ne, notInArray, or } from 'drizzle-orm'
export { tables }

export type ProjectRow = typeof tables.projects.$inferSelect
export type DatabaseRow = typeof tables.databases.$inferSelect
export type BackupRow = typeof tables.backups.$inferSelect
export type Status = DatabaseRow['status']

function open() {
  mkdirSync(config().dataDir, { recursive: true })
  const client = new Database(join(config().dataDir, 'portal.db'))
  client.pragma('journal_mode = WAL')
  client.pragma('foreign_keys = ON')
  const db = drizzle(client, { schema: tables })
  migrate(db, { migrationsFolder: config().migrationsDir })
  return db
}

let handle: ReturnType<typeof open> | undefined
export const useDb = () => (handle ??= open())

export const newId = () => randomBytes(6).toString('hex')

export function getDatabase(id: string | undefined): DatabaseRow {
  const row = useDb().select().from(tables.databases).where(eq(tables.databases.id, id ?? '')).get()
  if (!row) throw createError({ statusCode: 404, message: 'Database not found' })
  return row
}

export function updateDatabase(id: string, values: Partial<DatabaseRow>) {
  useDb().update(tables.databases).set(values).where(eq(tables.databases.id, id)).run()
}

// Database passwords are encrypted, so a copy of portal.db alone does not expose them.
const key = () => Buffer.from(hkdfSync('sha256', config().secret, '', 'pgstack-db-passwords', 32))

export function encrypt(text: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}

export function decrypt(value: string): string {
  const raw = Buffer.from(value, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12), { authTagLength: 16 })
  decipher.setAuthTag(raw.subarray(12, 28))
  try {
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  }
  catch {
    throw createError({ statusCode: 500, message: 'Cannot decrypt the password. Was PORTAL_SECRET changed?' })
  }
}
