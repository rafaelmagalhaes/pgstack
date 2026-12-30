/** Turns public access on or off. A running database restarts, because Docker fixes ports at creation. */
export default defineEventHandler(async (event) => {
  const row = getDatabase(getRouterParam(event, 'id'))
  const value = (await readBody<{ public?: unknown } | undefined>(event))?.public
  if (typeof value !== 'boolean') throw createError({ statusCode: 400, message: 'Choose public or private' })
  if (value && !config().publicHost) {
    throw createError({ statusCode: 409, message: 'Set DB_HOST in .env to the domain or IP address of this server, then restart the portal' })
  }
  const { status } = viewDatabase(row, await docker.containers())
  if (!['ready', 'stopped', 'down', 'error'].includes(status) || busyWith(row.id)) {
    throw createError({ statusCode: 409, message: 'Wait until the database has finished what it is doing' })
  }
  if (value === row.public) return { ok: true }
  updateDatabase(row.id, { public: value })
  if (status !== 'stopped') inBackground(row.id, row.initialized ? 'starting' : 'creating', 'access change', () => provision(row.id))
  setResponseStatus(event, 202)
  return { ok: true }
})
