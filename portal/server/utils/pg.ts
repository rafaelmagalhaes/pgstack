import pg from 'pg'
import type { H3Event } from 'h3'

/** Every value stays the exact text Postgres sent: no rounding of big numbers or dates. */
const types = { getTypeParser: () => (value: string) => value } as unknown as pg.CustomTypesConfig

const settings = (row: DatabaseRow, timeout: number, user = row.dbUser): pg.ClientConfig => ({
  user,
  database: row.dbName,
  password: decrypt(row.dbPassword),
  application_name: 'pgstack',
  statement_timeout: timeout,
  connectionTimeoutMillis: 10_000,
  stream: () => new PostgresTunnel(row.container),
  types,
})

const pools = new Map<string, pg.Pool>()

export function closePool(id: string) {
  const pool = pools.get(id)
  pools.delete(id)
  pool?.end().catch(() => {})
}

/** The running database named in the URL. */
export function readyDatabase(event: H3Event): DatabaseRow {
  const row = getDatabase(getRouterParam(event, 'id'))
  if (row.status !== 'ready') throw createError({ statusCode: 409, message: 'The database is not running' })
  return row
}

/** Runs `fn` with a pooled connection, for the table browser. */
export async function withPg<T>(event: H3Event, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const row = readyDatabase(event)
  let pool = pools.get(row.id)
  if (!pool) {
    pool = new pg.Pool({ ...settings(row, 30_000), max: 3, idleTimeoutMillis: 30_000 })
    // Idle connections drop when the database stops. The next query opens a new one.
    pool.on('error', () => {})
    pools.set(row.id, pool)
  }
  let client: pg.PoolClient | undefined
  try {
    client = await pool.connect()
    return await fn(client)
  }
  catch (err) { throw toHttpError(err) }
  finally { client?.release() }
}

/** Runs `fn` with its own connection, so SET or an unfinished BEGIN cannot leak into other work. */
export async function withFreshPg<T>(row: DatabaseRow, fn: (client: pg.Client) => Promise<T>, user?: string): Promise<T> {
  const client = new pg.Client(settings(row, 60_000, user))
  client.on('error', () => {})
  try {
    await client.connect()
    return await fn(client)
  }
  catch (err) { throw toHttpError(err) }
  finally { void client.end().catch(() => {}) }
}

export async function inTransaction<T>(client: pg.ClientBase, fn: () => Promise<T>): Promise<T> {
  await client.query('BEGIN')
  try {
    const result = await fn()
    await client.query('COMMIT')
    return result
  }
  catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  }
}

/** Shows Postgres' own message: whoever is here may read everything in this database anyway. */
function toHttpError(err: unknown) {
  if (isError(err)) return err
  if (err instanceof pg.DatabaseError) {
    return createError({
      statusCode: 400,
      message: err.message,
      data: { code: err.code, detail: err.detail, hint: err.hint, position: err.position ? Number(err.position) : undefined },
    })
  }
  return createError({ statusCode: 502, message: `Cannot reach the database: ${(err as Error).message}` })
}

// ---- Reading the catalog ----
export interface Column {
  name: string, type: string, nullable: boolean, default: string | null, pk: boolean
  /** Filled in by Postgres, so it cannot be written */
  readonly: boolean
  /** Has an automatic value when left out */
  auto: boolean
  options: string[] | null
}
export interface TableInfo {
  schema: string, name: string, kind: 'table' | 'view', estimate: number
  /** Primary key columns in key order. Without them rows cannot be told apart, so they are read-only. */
  key: string[]
  columns: Column[]
  indexes: { name: string, definition: string, primary: boolean, unique: boolean }[]
  foreignKeys: { name: string, definition: string }[]
}

export async function loadTable(client: pg.ClientBase, schema: unknown, name: unknown): Promise<TableInfo> {
  if (typeof schema !== 'string' || typeof name !== 'string') throw createError({ statusCode: 400, message: 'Choose a table' })
  const { rows } = await client.query<{ info: string }>(`
    SELECT json_build_object(
      'schema', n.nspname, 'name', c.relname, 'estimate', c.reltuples::float8,
      'kind', CASE WHEN c.relkind IN ('v', 'm') THEN 'view' ELSE 'table' END,
      'key', coalesce((SELECT json_agg(a.attname ORDER BY k.position)
        FROM pg_index i, unnest(i.indkey::int2[]) WITH ORDINALITY k(attnum, position), pg_attribute a
        WHERE i.indrelid = c.oid AND i.indisprimary AND a.attrelid = c.oid AND a.attnum = k.attnum), '[]'),
      'columns', coalesce((SELECT json_agg(json_build_object(
          'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'nullable', NOT a.attnotnull,
          'default', pg_get_expr(d.adbin, d.adrelid),
          'pk', EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey::int2[])),
          'readonly', a.attidentity = 'a' OR a.attgenerated <> '',
          'auto', a.attidentity <> '' OR d.oid IS NOT NULL,
          'options', (SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = a.atttypid)
        ) ORDER BY a.attnum)
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped), '[]'),
      'indexes', coalesce((SELECT json_agg(json_build_object('name', ic.relname, 'definition', pg_get_indexdef(ic.oid),
          'primary', i.indisprimary, 'unique', i.indisunique) ORDER BY ic.relname)
        FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid WHERE i.indrelid = c.oid), '[]'),
      'foreignKeys', coalesce((SELECT json_agg(json_build_object('name', conname, 'definition', pg_get_constraintdef(oid)) ORDER BY conname)
        FROM pg_constraint WHERE conrelid = c.oid AND contype = 'f'), '[]')
    )::text AS info
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`, [schema, name])
  if (!rows[0]) throw createError({ statusCode: 404, message: 'Table not found' })
  return JSON.parse(rows[0].info)
}

// ---- Checking what the browser sends ----
export type Values = Record<string, string | null>

/** Accepts only known columns with text or null, in a plain object. */
export function readValues(input: unknown, columns: string[]): Values {
  const entries = Object.entries((input ?? {}) as object)
  for (const [name, value] of entries) {
    if (!columns.includes(name)) throw createError({ statusCode: 400, message: `Unknown column ${name}` })
    if (value !== null && typeof value !== 'string') throw createError({ statusCode: 400, message: `Invalid value for ${name}` })
  }
  return Object.fromEntries(entries)
}

export function readKey(input: unknown, table: TableInfo): string[] {
  if (!table.key.length) throw createError({ statusCode: 409, message: 'This table has no primary key, so its rows are read-only here' })
  if (!Array.isArray(input) || input.length !== table.key.length || input.some(v => typeof v !== 'string')) {
    throw createError({ statusCode: 400, message: 'Invalid row key' })
  }
  return input as string[]
}
