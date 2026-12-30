import { RESERVED_MEMORY } from '../lib/rules'

export default defineEventHandler(async () => {
  const [info, containers] = await Promise.all([docker.info(), docker.containers()])
  const rows = useDb().select().from(tables.databases).orderBy(tables.databases.createdAt).all()
  const databases = await Promise.all(rows.map(async (row) => {
    const view = viewDatabase(row, containers)
    const memory = view.status === 'ready' ? await docker.memory(row.container).catch(() => null) : null
    return { ...view, memory }
  }))
  const { backups } = tables
  const failed = offsite() ? useDb().select().from(backups).where(eq(backups.offsite, 'failed')).orderBy(desc(backups.offsiteAt)).all() : []
  const portalBackup = lastPortalBackup()
  return {
    portalBackup: portalBackup ? { createdAt: portalBackup.createdAt, error: portalBackup.error, offsite: portalBackup.offsite } : null,
    offsiteFailed: { count: failed.length, error: failed[0]?.offsiteError ?? null },
    server: { memory: info.MemTotal, cpus: info.NCPU, committed: committedMemory(), reserved: RESERVED_MEMORY },
    trashDays: config().trashDays,
    projects: useDb().select().from(tables.projects).orderBy(tables.projects.name).all().map(p => ({
      id: p.id, name: p.name, databases: databases.filter(d => d.projectId === p.id && d.status !== 'deleted'),
    })),
    trash: databases.filter(d => d.status === 'deleted'),
  }
})
