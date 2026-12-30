export default defineEventHandler(async (event) => {
  const row = getDatabase(getRouterParam(event, 'id'))
  const view = viewDatabase(row, await docker.containers())
  const password = decrypt(row.dbPassword)
  const url = (host: string, port: number) => `postgresql://${row.dbUser}:${password}@${host}:${port}/${row.dbName}?sslmode=require`
  return {
    ...view,
    project: useDb().select().from(tables.projects).where(eq(tables.projects.id, row.projectId)).get()!.name,
    memory: view.status === 'ready' ? await docker.memory(row.container).catch(() => null) : null,
    connection: {
      host: config().publicHost,
      port: row.port,
      ip: databaseIp(row),
      database: row.dbName,
      user: row.dbUser,
      password,
      external: url(config().publicHost, row.port),
      internal: url(row.container, 5432),
    },
    backups: useDb().select().from(tables.backups).where(eq(tables.backups.databaseId, row.id)).orderBy(desc(tables.backups.createdAt)).all().map(b => ({
      id: b.id, kind: b.kind, status: b.status, size: b.size, error: b.error, createdAt: b.createdAt,
    })),
  }
})
