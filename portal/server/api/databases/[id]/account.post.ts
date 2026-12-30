/** Replaces an older database's superuser account with an ordinary one. It restarts at the end, so apps sign in again. */
export default defineEventHandler(async (event) => {
  const row = getDatabase(getRouterParam(event, 'id'))
  if (!row.superuser) return { ok: true }
  const { status } = viewDatabase(row, await docker.containers())
  if (status !== 'ready') throw createError({ statusCode: 409, message: 'Start the database first' })

  inBackground(row.id, 'starting', 'account change', async () => {
    try {
      await backupDatabase(row, 'manual')
      await switchAccount(row)
    }
    catch (err) {
      // Nothing changed, and the database is still running.
      updateDatabase(row.id, { status: 'ready', error: (err as Error).message.slice(0, 2000) })
      return
    }
    updateDatabase(row.id, { superuser: false })
    await provision(row.id)
  })
  setResponseStatus(event, 202)
  return { ok: true }
})
