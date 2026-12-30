import { S3 } from '../lib/s3'

let client: S3 | undefined
/** Null when off-site backups are not set up. */
export function offsite(): S3 | null {
  const settings = config().offsite
  return settings && (client ??= new S3(settings))
}

const RETRY = 3600_000

/** The next finished backup without an off-site copy, newest first. Failed ones wait an hour. */
function nextUpload() {
  const { backups } = tables
  return useDb().select().from(backups).where(and(
    eq(backups.status, 'ok'),
    or(isNull(backups.offsite), and(eq(backups.offsite, 'failed'), lt(backups.offsiteAt, Date.now() - RETRY))),
  )).orderBy(desc(backups.createdAt)).get()
}

let current: Promise<void> | undefined

/** Copies waiting backups to the bucket, one at a time. Never throws: the result is stored with each backup. */
export function uploadBackups(): Promise<void> {
  const storage = offsite()
  if (!storage) return Promise.resolve()
  return (current ??= uploadAll(storage).finally(() => { current = undefined }))
}

async function uploadAll(storage: S3) {
  try {
    for (let backup = nextUpload(); backup; backup = nextUpload()) {
      const { id, file } = backup
      const save = (values: Partial<BackupRow>) =>
        useDb().update(tables.backups).set({ ...values, offsiteAt: Date.now() }).where(eq(tables.backups.id, id)).run()
      save({ offsite: 'uploading', offsiteError: null })
      try {
        await storage.upload(file, backupPath(backup))
        save({ offsite: 'ok' })
      }
      catch (err) {
        const missing = (err as NodeJS.ErrnoException).code === 'ENOENT'
        const message = missing ? 'The backup file is missing on the server' : (err as Error).message
        save({ offsite: 'failed', offsiteError: message.slice(0, 2000) })
        console.error(`[offsite] ${file}:`, message)
        break // The next run, a minute later, continues with the others.
      }
    }
  }
  catch (err) { console.error('[offsite]', (err as Error).message) }
}
