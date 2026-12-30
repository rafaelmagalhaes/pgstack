export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id') ?? ''
  if (useDb().select().from(tables.databases).where(eq(tables.databases.projectId, id)).get()) {
    throw createError({ statusCode: 409, message: 'Delete its databases first, and empty them from the trash' })
  }
  if (!useDb().delete(tables.projects).where(eq(tables.projects.id, id)).run().changes) throw createError({ statusCode: 404, message: 'Project not found' })
  return { ok: true }
})
