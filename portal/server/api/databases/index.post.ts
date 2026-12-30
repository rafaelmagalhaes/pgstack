import { isSize, isValidName } from '../../lib/rules'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ projectId?: unknown, name?: unknown, size?: unknown, allowOvercommit?: unknown }>(event)
  const project = useDb().select().from(tables.projects).where(eq(tables.projects.id, String(body?.projectId ?? ''))).get()
  if (!project) throw createError({ statusCode: 404, message: 'Project not found' })
  if (!isValidName(body.name)) throw createError({ statusCode: 400, message: 'Use up to 24 lowercase letters, numbers and single dashes, starting with a letter' })
  if (!isSize(body.size)) throw createError({ statusCode: 400, message: 'Unknown size' })
  await checkCapacity(body.size, body.allowOvercommit)
  const row = insertDatabase(project, body.name, body.size)
  inBackground(row.id, 'creating', 'create', () => provision(row.id))
  setResponseStatus(event, 202)
  return { id: row.id }
})
