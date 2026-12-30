import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'

export default defineEventHandler(async (event) => {
  const backup = useDb().select().from(tables.backups)
    .where(and(eq(tables.backups.id, getRouterParam(event, 'id') ?? ''), eq(tables.backups.status, 'ok'))).get()
  const info = backup && await stat(backupPath(backup)).catch(() => null)
  if (!backup || !info) throw createError({ statusCode: 404, message: 'Backup file not found' })
  setHeader(event, 'Content-Type', 'application/octet-stream')
  setHeader(event, 'Content-Length', info.size)
  setHeader(event, 'Content-Disposition', `attachment; filename="${basename(backup.file)}"`)
  return sendStream(event, createReadStream(backupPath(backup)))
})
