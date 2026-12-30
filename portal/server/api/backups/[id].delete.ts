export default defineEventHandler(async (event) => {
  const backup = useDb().select().from(tables.backups).where(eq(tables.backups.id, getRouterParam(event, 'id') ?? '')).get()
  if (!backup) throw createError({ statusCode: 404, message: 'Backup not found' })
  if (backup.status === 'running') throw createError({ statusCode: 409, message: 'This backup is still running' })
  await deleteBackup(backup)
  return { ok: true }
})
