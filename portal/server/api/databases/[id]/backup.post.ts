export default defineEventHandler(async (event) => {
  const row = getDatabase(getRouterParam(event, 'id'))
  const { status } = viewDatabase(row, await docker.containers())
  if (status !== 'ready') throw createError({ statusCode: 409, message: 'Start the database first' })
  const current = busyWith(row.id)
  if (current) throw createError({ statusCode: 409, message: `Busy: ${current} is in progress` })
  // The result, good or bad, is recorded in the backups list.
  void withLock(row.id, 'backup', () => backupDatabase(row, 'manual'))
    .catch((err: Error) => console.error(`[backup] ${row.container}:`, err.message))
  setResponseStatus(event, 202)
  return { ok: true }
})
