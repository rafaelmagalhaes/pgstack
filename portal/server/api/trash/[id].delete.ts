export default defineEventHandler(async (event) => {
  const row = getDatabase(getRouterParam(event, 'id'))
  const body = await readBody<{ confirm?: unknown } | undefined>(event)
  if (body?.confirm !== row.container) throw createError({ statusCode: 400, message: `Type ${row.container} to confirm` })
  await withLock(row.id, 'purge', () => purgeDatabase(row.id))
  return { ok: true }
})
