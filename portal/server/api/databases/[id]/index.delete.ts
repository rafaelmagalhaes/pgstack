export default defineEventHandler(async (event) => {
  const row = getDatabase(getRouterParam(event, 'id'))
  const body = await readBody<{ confirm?: unknown, skipBackup?: unknown } | undefined>(event)
  if (body?.confirm !== row.container) throw createError({ statusCode: 400, message: `Type ${row.container} to confirm` })
  if (row.status === 'deleted') throw createError({ statusCode: 409, message: 'Already in the trash' })
  inBackground(row.id, 'deleting', 'delete', () => trashDatabase(row.id, body.skipBackup === true))
  setResponseStatus(event, 202)
  return { ok: true }
})
