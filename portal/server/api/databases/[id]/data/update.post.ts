import { keySql, quoteIdent } from '../../../../lib/sql'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ schema?: unknown, table?: unknown, key?: unknown, values?: unknown }>(event)
  return withPg(event, async (client) => {
    const table = await loadTable(client, body?.schema, body?.table)
    const key = readKey(body.key, table)
    const values = readValues(body.values, table.columns.map(c => c.name))
    const names = Object.keys(values)
    if (!names.length) throw createError({ statusCode: 400, message: 'Nothing to change' })
    const { rowCount } = await client.query(
      `UPDATE ${quoteIdent(table.schema)}.${quoteIdent(table.name)}
       SET ${names.map((name, i) => `${quoteIdent(name)} = $${i + 1}`).join(', ')} WHERE ${keySql(table.key, names.length + 1)}`,
      [...Object.values(values), ...key])
    if (!rowCount) throw createError({ statusCode: 404, message: 'This row no longer exists' })
    return { ok: true }
  })
})
