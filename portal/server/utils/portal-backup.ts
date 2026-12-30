import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { backupsToKeep, lastBackupSlot } from '../lib/rules'
import { packSnapshot } from '../lib/snapshot'

type PortalBackup = typeof tables.portalBackups.$inferSelect

export const lastPortalBackup = () =>
  useDb().select().from(tables.portalBackups).orderBy(desc(tables.portalBackups.createdAt)).get()

let running = false

/** Once a day, saves the portal's own data next to the backups and in the bucket. Never throws. */
export async function backupPortal(now = new Date()) {
  // An empty portal has nothing to save. On a new server it would only hide the copy you want to restore.
  if (running || !useDb().select().from(tables.databases).get()) return
  const last = lastPortalBackup()
  if (last?.error ? now.getTime() - last.createdAt < 3600_000 : last && last.createdAt >= lastBackupSlot(now, config().backupHour).getTime()) return
  running = true
  try {
    await uploadBackups() // First, so the copy knows about today's backups.
    const error = await save(now).then(() => null, (err: Error) => err.message.slice(0, 2000))
    if (error) console.error('[portal backup]', error)
    await prune()
  }
  catch (err) { console.error('[portal backup]', (err as Error).message) }
  finally { running = false }
}

async function save(now: Date) {
  const id = newId()
  const file = `portal/${now.toISOString().slice(0, 19).replaceAll(':', '').replace('T', '-')}-${id}.backup`
  const path = join(config().backupDir, file)
  const { dataDir, caDir, secret } = config()
  const copy = join(dataDir, `portal-${id}.tmp`)
  const storage = offsite()
  const record = (error: string | null) =>
    useDb().insert(tables.portalBackups).values({ id, file, error, offsite: !error && !!storage, createdAt: now.getTime() }).run()
  try {
    await ensureCa()
    useDb().$client.prepare('VACUUM INTO ?').run(copy) // A consistent copy while in use
    await mkdir(join(config().backupDir, 'portal'), { recursive: true })
    await writeFile(path, packSnapshot({
      'portal.db': await readFile(copy),
      'ca/ca.pem': await readFile(join(caDir, 'ca.pem')),
      'ca/ca.key': await readFile(join(caDir, 'ca.key')),
    }, secret), { mode: 0o600 })
    await storage?.upload(file, path)
    record(null)
  }
  catch (err) {
    await rm(path, { force: true })
    record((err as Error).message.slice(0, 2000))
    throw err
  }
  finally { await rm(copy, { force: true }) }
}

/** Same schedule as daily backups. Of the failures, only the latest is worth keeping. */
async function prune() {
  const rows = useDb().select().from(tables.portalBackups).orderBy(desc(tables.portalBackups.createdAt)).all()
  const keep = backupsToKeep(rows.filter(row => !row.error))
  for (const [i, row] of rows.entries()) {
    if (row.error ? i === 0 : keep.has(row.id)) continue
    await remove(row).catch((err: Error) => console.error(`[portal backup] Could not delete ${row.file}:`, err.message))
  }
}

async function remove(row: PortalBackup) {
  if (row.offsite) await offsite()?.delete(row.file)
  await rm(join(config().backupDir, row.file), { force: true })
  useDb().delete(tables.portalBackups).where(eq(tables.portalBackups.id, row.id)).run()
}
