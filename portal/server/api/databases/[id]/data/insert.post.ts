import { quoteIdent } from '../../../../lib/sql'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ schema?: unknown, table?: unknown, values?: unknown }>(event)
  return withPg(event, async (client) => {
    const table = await loadTable(client, body?.schema, body?.table)
    const values = readValues(body.values, table.columns.map(c => c.name))
    const names = Object.keys(values)
    const target = `${quoteIdent(table.schema)}.${quoteIdent(table.name)}`
    await client.query(names.length
      ? `INSERT INTO ${target} (${names.map(quoteIdent).join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`
      : `INSERT INTO ${target} DEFAULT VALUES`, Object.values(values))
    return { ok: true }
  })
})
