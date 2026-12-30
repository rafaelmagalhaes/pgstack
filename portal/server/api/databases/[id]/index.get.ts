export default defineEventHandler(async (event) => {
  const { publicHost, bindIp } = config()
  const row = getDatabase(getRouterParam(event, 'id'))
  const view = viewDatabase(row, await docker.containers())
  const password = decrypt(row.dbPassword)
  const url = (host: string, port: number) => `postgresql://${row.dbUser}:${password}@${host}:${port}/${row.dbName}?sslmode=require`
  return {
    ...view,
    project: useDb().select().from(tables.projects).where(eq(tables.projects.id, row.projectId)).get()!.name,
    memory: view.status === 'ready' ? await docker.memory(row.container).catch(() => null) : null,
    /** Public access needs DB_HOST, so connection strings have an address to show. */
    publicHost,
    trustedCertificate: row.public && await trustedCert() !== null,
    connection: {
      host: row.public ? publicHost : bindIp,
      port: row.port,
      ip: databaseIp(row),
      database: row.dbName,
      user: row.dbUser,
      password,
      external: url(row.public ? publicHost : bindIp, row.port),
      internal: url(row.container, 5432),
    },
    offsite: offsite() !== null,
    backups: useDb().select().from(tables.backups).where(eq(tables.backups.databaseId, row.id)).orderBy(desc(tables.backups.createdAt)).all().map(b => ({
      id: b.id, kind: b.kind, status: b.status, size: b.size, error: b.error, createdAt: b.createdAt,
      offsite: b.offsite, offsiteError: b.offsiteError,
    })),
  }
})
