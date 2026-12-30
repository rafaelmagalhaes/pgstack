import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { backupsToKeep, lastBackupSlot } from '../lib/rules'

const update = (id: string, values: Partial<BackupRow>) =>
  useDb().update(tables.backups).set(values).where(eq(tables.backups.id, id)).run()

export const backupPath = (backup: BackupRow) => join(config().backupDir, backup.file)

// One pg_dump at a time, so backups never compete for a small server's CPU.
let queue: Promise<unknown> = Promise.resolve()

/** Dumps a running database to a file. The caller holds the database's lock. */
export function backupDatabase(row: DatabaseRow, kind: BackupRow['kind']): Promise<void> {
  const job = queue.then(() => dump(row, kind))
  queue = job.catch(() => {})
  job.then(uploadBackups, () => {})
  return job
}

async function dump(row: DatabaseRow, kind: BackupRow['kind']) {
  const id = newId()
  const now = new Date()
  const stamp = now.toISOString().slice(0, 19).replaceAll(':', '').replace('T', '-')
  const file = `${row.container}-${row.id}/${stamp}-${kind}-${id}.dump`
  const path = join(config().backupDir, file)
  useDb().insert(tables.backups).values({ id, databaseId: row.id, kind, status: 'running', file, createdAt: now.getTime() }).run()
  try {
    await mkdir(dirname(path), { recursive: true })
    const { exitCode, stderr } = await docker.exec(row.container,
      ['pg_dump', '-U', adminUser(row), '-d', row.dbName, '-Fc'],
      stdout => pipeline(stdout, createWriteStream(path + '.partial', { mode: 0o600 })))
    if (exitCode !== 0) throw new Error(`pg_dump failed: ${stderr || `exit code ${exitCode}`}`)
    await rename(path + '.partial', path)
    update(id, { status: 'ok', size: (await stat(path)).size })
  }
  catch (err) {
    await rm(path + '.partial', { force: true })
    update(id, { status: 'failed', error: (err as Error).message.slice(0, 2000) })
    throw err
  }
}

/** Deletes a backup and its off-site copy. Keeps both if the off-site copy cannot be deleted. */
export async function deleteBackup(backup: BackupRow) {
  if (backup.offsite === 'ok') await offsite()?.delete(backup.file)
  // A failed upload may still have left a file.
  if (backup.offsite === 'failed') await offsite()?.delete(backup.file).catch(() => {})
  await rm(backupPath(backup), { force: true })
  useDb().delete(tables.backups).where(eq(tables.backups.id, backup.id)).run()
}

/** Runs every minute: renewed certificates, daily backups that are due, old backups, expired trash. */
export async function maintain(now = new Date()) {
  await refreshCertificates()

  const slot = lastBackupSlot(now, config().backupHour).getTime()
  const { databases, backups } = tables
  const due = useDb().select().from(databases).where(and(eq(databases.status, 'ready'), lt(databases.createdAt, slot))).all()
  for (const row of due) {
    const last = useDb().select().from(backups)
      .where(and(eq(backups.databaseId, row.id), eq(backups.kind, 'daily'))).orderBy(desc(backups.createdAt)).get()
    if (last?.status === 'ok' && last.createdAt >= slot) continue
    if (last?.status === 'failed' && now.getTime() - last.createdAt < 3600_000) continue // retry hourly
    if (busyWith(row.id)) continue
    try {
      await withLock(row.id, 'backup', () => backupDatabase(row, 'daily'))
      await prune(row.id)
    }
    catch (err) { console.error(`[backup] ${row.container}:`, (err as Error).message) }
  }

  void backupPortal(now) // On its own, because it waits for uploads.

  const expired = now.getTime() - config().trashDays * 86400_000
  const trash = useDb().select().from(databases).where(and(eq(databases.status, 'deleted'), lt(databases.deletedAt, expired))).all()
  for (const row of trash) {
    await withLock(row.id, 'purge', () => purgeDatabase(row.id))
      .catch((err: Error) => console.error(`[purge] ${row.container}:`, err.message))
  }
}

/** Only daily backups expire. Manual and final ones stay until someone deletes them. */
async function prune(databaseId: string) {
  const { backups } = tables
  const daily = useDb().select().from(backups)
    .where(and(eq(backups.databaseId, databaseId), eq(backups.kind, 'daily'), ne(backups.status, 'running'))).all()
  const good = daily.filter(b => b.status === 'ok')
  const keep = backupsToKeep(good.map(b => ({ id: b.id, createdAt: b.createdAt })))
  const oldFailure = Date.now() - 7 * 86400_000
  for (const backup of daily) {
    if (backup.offsite === 'uploading') continue // The next daily run gets it.
    if (backup.status === 'ok' ? keep.has(backup.id) : backup.createdAt >= oldFailure) continue
    await deleteBackup(backup).catch((err: Error) => console.error(`[backup] Could not delete ${backup.file}:`, err.message))
  }
}
