/** Starts a stopped, crashed or failed database, or takes one back out of the trash. */
export default defineEventHandler(async (event) => {
  const row = getDatabase(getRouterParam(event, 'id'))
  const body = await readBody<{ allowOvercommit?: unknown } | undefined>(event)
  const { status } = viewDatabase(row, await docker.containers())
  if (!['stopped', 'down', 'error', 'deleted'].includes(status)) throw createError({ statusCode: 409, message: `Cannot start: it is ${status}` })
  if (row.status === 'deleted' && useDb().select().from(tables.databases)
    .where(and(eq(tables.databases.container, row.container), ne(tables.databases.status, 'deleted'))).get()) {
    throw createError({ statusCode: 409, message: `A newer database is already called ${row.container}` })
  }
  await checkCapacity(row.size, body?.allowOvercommit, row.id)
  inBackground(row.id, row.initialized ? 'starting' : 'creating', 'start', () => provision(row.id))
  setResponseStatus(event, 202)
  return { ok: true }
})
