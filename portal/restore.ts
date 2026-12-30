// Puts a portal backup back. Run it on a stopped portal, before the first start on a new server:
//   docker compose run --rm portal node restore.ts FILE        (FILE is in ./backups/portal/)
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { SNAPSHOT_FILES, unpackSnapshot } from './server/lib/snapshot.ts'

const { DATA_DIR = './.data', BACKUP_DIR = './.data/backups', PORTAL_SECRET = '' } = process.env
const args = process.argv.slice(2)
const replace = args.includes('--replace')
const [name] = args.filter(arg => arg !== '--replace')

try {
  if (!name) throw new Error('Usage: node restore.ts FILE [--replace]')
  // Changing the files under a running portal would damage them.
  const running = await fetch('http://portal:3000/api/health', { signal: AbortSignal.timeout(3000) }).then(() => true, () => false)
  if (running) throw new Error('The portal is running. Stop it first with: docker compose stop portal')

  const files = unpackSnapshot(await readFile(join(BACKUP_DIR, 'portal', basename(name))), PORTAL_SECRET)
  const path = (file: string) => join(DATA_DIR, file)
  if (existsSync(path('portal.db')) && !replace) {
    throw new Error('This server already has portal data. Add --replace to use the backup instead; the current files are kept next to it')
  }
  const suffix = `.before-restore-${Date.now()}`
  for (const file of [...SNAPSHOT_FILES, 'portal.db-wal', 'portal.db-shm']) {
    if (existsSync(path(file))) await rename(path(file), path(file + suffix))
  }
  // The database goes last: without it, a restore that was cut off can simply run again.
  for (const file of [...SNAPSHOT_FILES].reverse()) {
    await mkdir(dirname(path(file)), { recursive: true, mode: 0o700 })
    await writeFile(path(file), files[file], { mode: 0o600 })
  }
  console.log('Restored projects, databases, ports, passwords and the certificate authority. Now start the portal.')
}
catch (err) {
  console.error((err as Error).message)
  process.exitCode = 1
}
