export default defineEventHandler(async (event) => {
  const backup = useDb().select().from(tables.backups).where(eq(tables.backups.id, getRouterParam(event, 'id') ?? '')).get()
  if (!backup) throw createError({ statusCode: 404, message: 'Backup not found' })
  if (backup.status === 'running') throw createError({ statusCode: 409, message: 'This backup is still running' })
  if (backup.offsite === 'uploading') throw createError({ statusCode: 409, message: 'This backup is being copied off-site. Try again when that is done' })
  await deleteBackup(backup).catch((err: Error) => {
    throw createError({ statusCode: 502, message: `The off-site copy could not be deleted, so nothing was. ${err.message}` })
  })
  return { ok: true }
})
