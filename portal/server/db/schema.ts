import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

// ---- Portal ----
export const projects = sqliteTable('projects', {
  id: text().primaryKey(),
  name: text().notNull().unique(),
  createdAt: integer('created_at').notNull(),
})

export const databases = sqliteTable('databases', {
  id: text().primaryKey(),
  projectId: text('project_id').notNull().references(() => projects.id),
  name: text().notNull(),
  container: text().notNull(),
  image: text().notNull(),
  size: text({ enum: ['small', 'medium', 'large'] }).notNull(),
  dbName: text('db_name').notNull(),
  dbUser: text('db_user').notNull(),
  /** Encrypted, see utils/db.ts */
  dbPassword: text('db_password').notNull(),
  port: integer().notNull().unique(),
  /** Last number of the fixed address on the database network */
  ip: integer().notNull().unique(),
  status: text({ enum: ['creating', 'starting', 'ready', 'stopping', 'stopped', 'deleting', 'deleted', 'error'] }).notNull(),
  error: text(),
  /** True once Postgres has been up: from then on the volume holds real data. */
  initialized: integer({ mode: 'boolean' }).notNull().default(false),
  /** Reachable from the internet, on PUBLIC_BIND_IP. Private ones listen on BIND_IP only. */
  public: integer({ mode: 'boolean' }).notNull().default(false),
  /** Older databases: the app's account is the superuser. See utils/roles.ts */
  superuser: integer({ mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at').notNull(),
  deletedAt: integer('deleted_at'),
}, t => [
  // A name can be used again while the old database is still in the trash.
  uniqueIndex('databases_container').on(t.container).where(sql`status <> 'deleted'`),
])

export const backups = sqliteTable('backups', {
  id: text().primaryKey(),
  databaseId: text('database_id').notNull().references(() => databases.id, { onDelete: 'cascade' }),
  kind: text({ enum: ['daily', 'manual', 'final'] }).notNull(),
  status: text({ enum: ['running', 'ok', 'failed'] }).notNull(),
  file: text().notNull(),
  size: integer().notNull().default(0),
  error: text(),
  /** The copy in the off-site bucket. Null: not copied yet. */
  offsite: text({ enum: ['uploading', 'ok', 'failed'] }),
  offsiteError: text('offsite_error'),
  /** Last change of the off-site copy */
  offsiteAt: integer('offsite_at'),
  createdAt: integer('created_at').notNull(),
}, t => [index('backups_database').on(t.databaseId, t.createdAt)])

/** Daily copies of this database itself, with the certificate authority. See utils/portal-backup.ts */
export const portalBackups = sqliteTable('portal_backups', {
  id: text().primaryKey(),
  file: text().notNull(),
  /** Null when it worked, off-site copy included */
  error: text(),
  offsite: integer({ mode: 'boolean' }).notNull(),
  createdAt: integer('created_at').notNull(),
})

// ---- Better Auth ----
const date = (name: string) => integer(name, { mode: 'timestamp_ms' })

export const user = sqliteTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text(),
  createdAt: date('created_at').notNull(),
  updatedAt: date('updated_at').notNull(),
})

export const session = sqliteTable('session', {
  id: text().primaryKey(),
  token: text().notNull().unique(),
  expiresAt: date('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  createdAt: date('created_at').notNull(),
  updatedAt: date('updated_at').notNull(),
}, t => [index('session_user').on(t.userId)])

export const account = sqliteTable('account', {
  id: text().primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: date('access_token_expires_at'),
  refreshTokenExpiresAt: date('refresh_token_expires_at'),
  scope: text(),
  password: text(),
  createdAt: date('created_at').notNull(),
  updatedAt: date('updated_at').notNull(),
}, t => [index('account_user').on(t.userId)])

export const verification = sqliteTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: date('expires_at').notNull(),
  createdAt: date('created_at').notNull(),
  updatedAt: date('updated_at').notNull(),
}, t => [index('verification_identifier').on(t.identifier)])
