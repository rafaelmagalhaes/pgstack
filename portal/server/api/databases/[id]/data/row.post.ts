import { keySql, quoteIdent } from '../../../../lib/sql'

const MAX_LENGTH = 100_000

/** One row with complete values. Very large ones are left out and cannot be edited here. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ schema?: unknown, table?: unknown, key?: unknown }>(event)
  return withPg(event, async (client) => {
    const table = await loadTable(client, body?.schema, body?.table)
    const key = readKey(body.key, table)
    const cells = table.columns.flatMap(({ name }) => {
      const text = `${quoteIdent(name)}::text`
      return [`CASE WHEN length(${text}) <= ${MAX_LENGTH} THEN ${text} END`, `coalesce(length(${text}) > ${MAX_LENGTH}, false)::text`]
    })
    const { rows } = await client.query<(string | null)[]>({
      text: `SELECT ${cells.join(', ')} FROM ${quoteIdent(table.schema)}.${quoteIdent(table.name)} WHERE ${keySql(table.key, 1)}`,
      values: key,
      rowMode: 'array',
    })
    if (!rows[0]) throw createError({ statusCode: 404, message: 'This row no longer exists' })
    const row = rows[0]
    return {
      values: Object.fromEntries(table.columns.map((c, i) => [c.name, row[i * 2]!])) as Values,
      tooLarge: table.columns.filter((_, i) => row[i * 2 + 1] === 'true').map(c => c.name),
    }
  })
})
