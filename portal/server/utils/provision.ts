import { createHash, randomBytes } from 'node:crypto'
import { makeTar } from '../lib/tar'
import { firstFree, SIZES, type Size } from '../lib/rules'

export const volumeName = (id: string) => `pgstack-db-${id}`
export const databaseIp = (row: DatabaseRow) => config().ipPrefix + row.ip

const POSTGRES_UID = 70 // the postgres user in the alpine image
const OWNER = { uid: POSTGRES_UID, gid: POSTGRES_UID }

/** Who may connect. Everything from outside the container needs TLS and the password. */
const pgHba = (row: DatabaseRow) => PG_HBA_LOCAL
  // The superuser is for the portal, which connects from inside the container.
  + (row.superuser ? '' : `host all ${SUPERUSER} all reject\n`)
  + 'hostssl all all all scram-sha-256\n'
const PG_HBA_LOCAL = `local all all trust
host all all 127.0.0.1/32 trust
host all all ::1/128 trust
`
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const PORT_TAKEN = /port is already allocated|address already in use|ports are not available|failed to bind/i

// ---- One operation per database at a time ----
const busy = new Map<string, string>()
export const busyWith = (id: string) => busy.get(id) ?? null

export async function withLock<T>(id: string, what: string, fn: () => Promise<T>): Promise<T> {
  const current = busy.get(id)
  if (current) throw createError({ statusCode: 409, message: `Busy: ${current} is in progress` })
  busy.set(id, what)
  try { return await fn() }
  finally { busy.delete(id) }
}

/** Starts a slow operation and returns at once. The UI follows it through the status. */
export function inBackground(id: string, status: Status, what: string, fn: () => Promise<void>) {
  const current = busy.get(id)
  if (current) throw createError({ statusCode: 409, message: `Busy: ${current} is in progress` })
  updateDatabase(id, { status, error: null })
  void withLock(id, what, fn).catch((err: Error) => {
    console.error(`[${what}] ${id}:`, err.message)
    updateDatabase(id, { status: 'error', error: err.message.slice(0, 2000) })
  })
}

// ---- Creating ----
export function insertDatabase(project: ProjectRow, name: string, size: Size): DatabaseRow {
  const container = `pg-${project.name}-${name}`
  const rows = useDb().select().from(tables.databases).all()
  if (rows.some(r => r.container === container && r.status !== 'deleted')) {
    throw createError({ statusCode: 409, message: `${container} already exists` })
  }
  const { portFrom, portTo, image } = config()
  const port = firstFree(portFrom, portTo, rows.map(r => r.port))
  // .10-.126 is for databases. Docker hands out .128 and up to everything else.
  const ip = firstFree(10, 126, rows.map(r => r.ip))
  if (!port || !ip) throw createError({ statusCode: 409, message: 'No free ports or addresses left' })

  const id = newId()
  const pgName = `${project.name}_${name}`.replaceAll('-', '_')
  return useDb().insert(tables.databases).values({
    id, projectId: project.id, name, container, image, size, port, ip,
    dbName: pgName, dbUser: pgName, dbPassword: encrypt(randomBytes(24).toString('hex')),
    superuser: false, status: 'creating', createdAt: Date.now(),
  }).returning().get()
}

/**
 * Brings a database up: (re)creates its container around its data volume and waits until
 * Postgres answers. Used for create, start, retry and restore, so each one heals the same way.
 */
export async function provision(id: string) {
  let row = getDatabase(id)
  await docker.ensureImage(row.image)
  await removeContainer(row)
  // A first start that failed can leave a half-initialised data folder behind.
  if (!row.initialized) await docker.removeVolume(volumeName(id))
  await docker.createVolume(volumeName(id), { 'pgstack.database': id })

  const { NCPU } = await docker.info()
  for (let attempt = 0; ; attempt++) {
    try {
      await createAndStart(row, NCPU)
      break
    }
    catch (err) {
      await removeContainer(row)
      // Another program may hold the port. Moving is only safe before anyone has the address.
      if (row.initialized || attempt >= 20 || !PORT_TAKEN.test((err as Error).message)) throw err
      const used = useDb().select({ port: tables.databases.port }).from(tables.databases).all().map(r => r.port)
      const next = firstFree(row.port + 1, config().portTo, used)
      if (!next) throw err
      updateDatabase(id, { port: next })
      row = getDatabase(id)
    }
  }
  await waitUntilReady(row)
  if (!row.superuser) await ensureAccount(row)
  updateDatabase(id, { initialized: true, status: 'ready', error: null, deletedAt: null })
}

async function createAndStart(row: DatabaseRow, hostCpus: number) {
  const size = SIZES[row.size]
  const cert = await certFor(row)
  await docker.create(row.container, {
    Image: row.image,
    Labels: { 'pgstack.database': row.id },
    Env: [`POSTGRES_DB=${row.dbName}`, `POSTGRES_USER=${adminUser(row)}`, 'POSTGRES_PASSWORD_FILE=/pgstack/password'],
    Cmd: ['postgres',
      ...Object.entries({
        hba_file: '/pgstack/pg_hba.conf',
        ssl: 'on',
        ssl_cert_file: '/pgstack/server.crt',
        ssl_key_file: '/pgstack/server.key',
        shared_buffers: size.sharedBuffers,
        effective_cache_size: size.cache,
        maintenance_work_mem: size.maintenance,
        max_connections: size.connections,
        // Notice a client that vanished after 2 minutes. The default of 2 hours can use up every connection.
        tcp_keepalives_idle: 60,
        tcp_keepalives_interval: 10,
        tcp_keepalives_count: 6,
      }).flatMap(([name, value]) => ['-c', `${name}=${value}`]),
    ],
    StopTimeout: 60,
    ExposedPorts: { '5432/tcp': {} },
    HostConfig: {
      Mounts: [{ Type: 'volume', Source: volumeName(row.id), Target: '/var/lib/postgresql' }],
      PortBindings: { '5432/tcp': [{ HostIp: row.public ? config().publicBindIp : config().bindIp, HostPort: String(row.port) }] },
      RestartPolicy: { Name: 'unless-stopped' },
      Memory: size.memory,
      NanoCpus: Math.min(size.cpus, hostCpus) * 1e9,
      ShmSize: 128 * 1024 * 1024,
      SecurityOpt: ['no-new-privileges'],
      LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } },
      NetworkMode: config().network,
    },
    NetworkingConfig: { EndpointsConfig: { [config().network]: { IPAMConfig: { IPv4Address: databaseIp(row) } } } },
  })
  // Copied in rather than passed as settings, so `docker inspect` does not show the password.
  await docker.putArchive(row.container, makeTar({ name: 'pgstack', mode: 0o700, ...OWNER }, [
    ...certFiles(cert),
    { name: 'pg_hba.conf', content: pgHba(row), mode: 0o600, ...OWNER },
    { name: 'password', content: decrypt(row.dbPassword), mode: 0o600, ...OWNER },
  ]))
  await docker.start(row.container)
  installed.set(row.id, fingerprint(cert))
}

// ---- Certificates ----
const fingerprint = (cert: Cert) => createHash('sha256').update(cert.cert).digest('hex')
/** The certificate each running database was last given. */
const installed = new Map<string, string>()

const certFiles = ({ cert, key }: Cert) => [
  { name: 'server.crt', content: cert, mode: 0o644, ...OWNER },
  { name: 'server.key', content: key, mode: 0o600, ...OWNER },
]

/**
 * Public databases use the trusted certificate when there is one. Private ones always use our
 * own CA, because Hyperdrive reaches them by address, which no public CA would certify.
 */
async function certFor(row: DatabaseRow): Promise<Cert> {
  const { publicHost } = config()
  return (row.public && await trustedCert())
    || issueCert([row.container, databaseIp(row), ...(row.public && publicHost ? [publicHost] : [])])
}

/** Hands a new or renewed trusted certificate to public databases, without a restart. */
export async function refreshCertificates() {
  const cert = await trustedCert()
  if (!cert) return
  const { databases } = tables
  for (const row of useDb().select().from(databases).where(and(eq(databases.status, 'ready'), eq(databases.public, true))).all()) {
    if (installed.get(row.id) === fingerprint(cert) || busyWith(row.id)) continue
    await withLock(row.id, 'certificate update', async () => {
      await docker.putArchive(row.container, makeTar({ name: 'pgstack', mode: 0o700, ...OWNER }, certFiles(cert)))
      if (!await docker.execOk(row.container, ['psql', '-U', adminUser(row), '-d', row.dbName, '-c', 'SELECT pg_reload_conf()'])) throw new Error('reload failed')
      installed.set(row.id, fingerprint(cert))
      console.log(`[certificate] ${row.container}: updated`)
    }).catch((err: Error) => console.error(`[certificate] ${row.container}:`, err.message))
  }
}

async function waitUntilReady(row: DatabaseRow) {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const { State } = await docker.inspect(row.container)
    if (State.Status === 'exited' || State.Status === 'restarting' || State.Status === 'dead') {
      const logs = await docker.logs(row.container)
      await docker.stop(row.container)
      throw new Error(`Postgres did not start:\n${logs}`)
    }
    // Over TCP on purpose: during first setup Postgres only listens on its local socket.
    if (await docker.execOk(row.container, ['pg_isready', '-q', '-h', '127.0.0.1', '-U', row.dbUser, '-d', row.dbName]).catch(() => false)) return
    await sleep(500)
  }
  throw new Error('Postgres did not become ready within 2 minutes')
}

/** Removes a database's container, but never one the portal did not create for it. */
async function removeContainer(row: DatabaseRow) {
  closePool(row.id)
  let labels: Record<string, string>
  try { labels = (await docker.inspect(row.container)).Config.Labels ?? {} }
  catch (err) {
    if (err instanceof DockerError && err.status === 404) return
    throw err
  }
  if (labels['pgstack.database'] !== row.id) {
    throw new Error(`A container named ${row.container} exists that does not belong to this database`)
  }
  await docker.stop(row.container)
  await docker.remove(row.container)
}

// ---- Stopping and deleting ----
export async function stopDatabase(id: string) {
  await docker.stop(getDatabase(id).container)
  updateDatabase(id, { status: 'stopped' })
}

/** Moves a database to the trash: final backup, container removed, data volume kept. */
export async function trashDatabase(id: string, skipBackup: boolean) {
  const row = getDatabase(id)
  if (!row.initialized) {
    await removeContainer(row)
    await docker.removeVolume(volumeName(id))
    useDb().delete(tables.databases).where(eq(tables.databases.id, id)).run()
    return
  }
  if (!skipBackup) {
    const running = await docker.inspect(row.container).then(c => c.State.Running, () => false)
    if (!running) {
      await provision(id)
      updateDatabase(id, { status: 'deleting' })
    }
    await backupDatabase(getDatabase(id), 'final')
  }
  await removeContainer(row)
  updateDatabase(id, { status: 'deleted', error: null, deletedAt: Date.now() })
}

/** Deletes the data for good. Backup files stay on disk. */
export async function purgeDatabase(id: string) {
  const row = getDatabase(id)
  if (row.status !== 'deleted') throw createError({ statusCode: 409, message: 'Only databases in the trash can be purged' })
  await docker.removeVolume(volumeName(id))
  useDb().delete(tables.databases).where(eq(tables.databases.id, id)).run()
}
