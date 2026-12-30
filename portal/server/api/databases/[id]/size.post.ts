import { isSize, SIZES } from '../../../lib/rules'

/** Changes the size. A running database restarts, because Postgres reads these settings only at its start. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  const { size, allowOvercommit } = await readBody<{ size?: unknown, allowOvercommit?: unknown } | undefined>(event) ?? {}
  if (!isSize(size)) throw createError({ statusCode: 400, message: 'Choose a size' })
  const before = getDatabase(id)
  // Going smaller always helps. A stopped database is checked when it starts.
  if (SIZES[size].memory > SIZES[before.size].memory && before.status !== 'stopped') await checkCapacity(size, allowOvercommit, before.id)

  const containers = await docker.containers()
  const row = getDatabase(id) // Read again: it may have changed during the checks.
  const { status } = viewDatabase(row, containers)
  if (!['ready', 'stopped', 'down', 'error'].includes(status) || busyWith(row.id)) {
    throw createError({ statusCode: 409, message: 'Wait until the database has finished what it is doing' })
  }
  if (size === row.size) return { ok: true }
  updateDatabase(row.id, { size })
  if (status !== 'stopped') inBackground(row.id, row.initialized ? 'starting' : 'creating', 'size change', () => provision(row.id))
  setResponseStatus(event, 202)
  return { ok: true }
})
