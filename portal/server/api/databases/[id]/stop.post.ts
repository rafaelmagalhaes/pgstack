export default defineEventHandler((event) => {
  const row = getDatabase(getRouterParam(event, 'id'))
  if (row.status !== 'ready') throw createError({ statusCode: 409, message: `Cannot stop: it is ${row.status}` })
  inBackground(row.id, 'stopping', 'stop', () => stopDatabase(row.id))
  setResponseStatus(event, 202)
  return { ok: true }
})
