import { rm } from 'node:fs/promises'

export default defineNitroPlugin(async (nitro) => {
  try {
    config()
    useDb()
    await syncAdmin()
  }
  catch (err) {
    console.error(`Cannot start: ${(err as Error).message}`)
    process.exit(1)
  }

  // Anything still in progress was cut off when the portal last stopped.
  const { databases, backups } = tables
  const db = useDb()
  for (const row of db.select().from(databases).where(inArray(databases.status, ['creating', 'starting', 'stopping', 'deleting'])).all()) {
    updateDatabase(row.id, { status: 'error', error: `The portal restarted while this was ${row.status}. Try again.` })
  }
  for (const backup of db.select().from(backups).where(eq(backups.status, 'running')).all()) {
    await rm(backupPath(backup) + '.partial', { force: true })
    db.update(backups).set({ status: 'failed', error: 'The portal restarted during this backup' }).where(eq(backups.id, backup.id)).run()
  }
  db.update(backups).set({ offsite: null }).where(eq(backups.offsite, 'uploading')).run()
  ensureCa().catch(err => console.error('Could not create the certificate authority:', err.message))

  void uploadBackups()
  let running = false
  const timer = setInterval(async () => {
    void uploadBackups() // On its own, so a slow upload does not hold up the rest.
    if (running) return
    running = true
    try { await maintain() }
    catch (err) { console.error('[maintenance]', (err as Error).message) }
    finally { running = false }
  }, 60_000)
  nitro.hooks.hook('close', () => clearInterval(timer))
})
