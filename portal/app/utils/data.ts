export interface DataColumn {
  name: string, type: string, nullable: boolean, default: string | null
  pk: boolean, readonly: boolean, auto: boolean, options: string[] | null
}
export interface DataTable {
  schema: string, name: string, kind: 'table' | 'view', key: string[], columns: DataColumn[]
  indexes: { name: string, definition: string, primary: boolean, unique: boolean }[]
  foreignKeys: { name: string, definition: string }[]
}
export type RowValues = Record<string, string | null>

const SHORT: Record<string, string> = {
  'timestamp with time zone': 'timestamptz', 'timestamp without time zone': 'timestamp',
  'time with time zone': 'timetz', 'time without time zone': 'time',
  'character varying': 'varchar', 'double precision': 'float8',
  'bigint': 'int8', 'integer': 'int4', 'smallint': 'int2', 'real': 'float4', 'boolean': 'bool',
}
export const shortType = (type: string) => type.replace(/^[a-z ]+?(?=\(|\[|$)/, name => SHORT[name] ?? name)

export function typeColor(type: string) {
  if (/^(json|xml|bytea)/.test(type)) return 'error' as const
  if (type === 'boolean') return 'warning' as const
  if (/^(text|char|varchar|uuid|name|citext)/.test(type)) return 'success' as const
  if (/^(big|small|int|numeric|real|double|date|time)/.test(type)) return 'info' as const
  return 'neutral' as const
}

export const isTextType = (type: string) => /^(text|char|citext|name)/.test(type) && !type.endsWith('[]')
