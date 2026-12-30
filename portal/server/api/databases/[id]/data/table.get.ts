export default defineEventHandler((event) => {
  const { schema, table } = getQuery(event)
  return withPg(event, client => loadTable(client, schema, table))
})
