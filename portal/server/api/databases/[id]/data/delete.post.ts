import { keySql, quoteIdent } from '../../../../lib/sql'

/** Deletes rows by key: all of them, or none if one fails. */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ schema?: unknown, table?: unknown, keys?: unknown }>(event)
  const keys = body?.keys
  if (!Array.isArray(keys) || !keys.length || keys.length > 100) throw createError({ statusCode: 400, message: 'Choose 1 to 100 rows' })
  return withPg(event, async (client) => {
    const table = await loadTable(client, body.schema, body.table)
    const checked = keys.map(key => readKey(key, table))
    const deleted = await inTransaction(client, async () => {
      let count = 0
      for (const key of checked) {
        const { rowCount } = await client.query(`DELETE FROM ${quoteIdent(table.schema)}.${quoteIdent(table.name)} WHERE ${keySql(table.key, 1)}`, key)
        count += rowCount ?? 0
      }
      return count
    })
    return { deleted }
  })
})
