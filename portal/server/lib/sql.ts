export const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`

export const FILTERS = ['contains', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'null', 'notnull'] as const
export type FilterOp = typeof FILTERS[number]
export interface Filter { column: string, op: FilterOp, value: string }

const COMPARE = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' } as const

/** A WHERE condition using $1. The value is always a parameter, never part of the SQL. */
export function filterSql(filter: Filter, type: string): { sql: string, params: string[] } {
  const column = quoteIdent(filter.column)
  if (filter.op === 'null') return { sql: `${column} IS NULL`, params: [] }
  if (filter.op === 'notnull') return { sql: `${column} IS NOT NULL`, params: [] }
  if (filter.op === 'contains') {
    return { sql: `${column}::text ILIKE $1`, params: [`%${filter.value.replace(/[\\%_]/g, '\\$&')}%`] }
  }
  // json has no equality operator, so compare it as text.
  const left = type === 'json' ? `${column}::text` : column
  return { sql: `${left} ${COMPARE[filter.op]} $1`, params: [filter.value] }
}

/** `"id" = $2 AND "line" = $3` for a primary key, numbering parameters from `from`. */
export const keySql = (key: string[], from: number) => key.map((name, i) => `${quoteIdent(name)} = $${from + i}`).join(' AND ')
