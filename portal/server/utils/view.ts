import { SIZES } from '../lib/rules'

/** What the browser may see. The password is only added by the detail endpoint. */
export function viewDatabase(row: DatabaseRow, containers: ContainerSummary[]) {
  const container = containers.find(c => c.Labels['pgstack.database'] === row.id)
  // The stored status is what the portal did last; Docker knows if it has gone down since.
  const down = row.status === 'ready' && container?.State !== 'running'
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    container: row.container,
    size: row.size,
    memoryLimit: SIZES[row.size].memory,
    port: row.port,
    public: row.public,
    superuser: row.superuser,
    status: down ? 'down' as const : row.status,
    error: down ? `The container is not running (${container?.Status ?? 'missing'})` : row.error,
    busy: busyWith(row.id),
    createdAt: row.createdAt,
    deletedAt: row.deletedAt,
  }
}

/** Memory promised to databases that are running or about to be. */
export function committedMemory(exceptId?: string): number {
  return useDb().select().from(tables.databases).where(notInArray(tables.databases.status, ['stopped', 'deleted'])).all()
    .filter(row => row.id !== exceptId)
    .reduce((sum, row) => sum + SIZES[row.size].memory, 0)
}
