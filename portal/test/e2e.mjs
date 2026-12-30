// End-to-end check against a running portal. It creates its own project and removes it again.
// Usage: PORTAL=http://localhost:3000 ADMIN_EMAIL=.. ADMIN_PASSWORD=.. node test/e2e.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { api, network, ok, ready, signIn, until } from './client.mjs'

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const sql = (db, query) => docker('exec', db.container, 'psql', '-U', db.connection.user, '-d', db.connection.database, '-Atc', query)
const step = name => console.log(`ok  ${name}`)

// ---- Access ----
for (const [method, path] of [['GET', '/api/overview'], ['POST', '/api/projects'], ['GET', '/api/ca'], ['GET', '/api/backups/x']]) {
  assert.equal((await api(method, path)).status, 401, path)
}
assert.notEqual((await api('POST', '/api/auth/sign-up/email', { email: 'x@example.com', password: 'long-password-1', name: 'x' })).status, 200)
assert.equal((await api('POST', '/api/auth/sign-in/email', { email: process.env.ADMIN_EMAIL, password: 'wrong-password' })).status, 401)
const login = await signIn()
assert.match(login.headers.get('set-cookie'), /HttpOnly/i)
assert.match(login.headers.get('set-cookie'), /SameSite=Strict/i)
assert.equal((await api('POST', '/api/projects', { name: 'evil' }, { origin: 'https://evil.example' })).status, 403)
step('login, sign-up blocked, cross-site blocked')

// ---- Create ----
const name = `e2e-${Date.now().toString(36)}`
const { id: projectId } = await ok('POST', '/api/projects', { name })
assert.equal((await api('POST', '/api/projects', { name })).status, 409)
assert.equal((await api('POST', '/api/projects', { name: '../x' })).status, 400)
assert.equal((await api('POST', '/api/databases', { projectId, name: 'a', size: 'constructor' })).status, 400)
const make = async n => (await ok('POST', '/api/databases', { projectId, name: n, size: 'small', allowOvercommit: true })).id
const [idA, idB] = [await make('prod'), await make('dev')]
assert.equal((await api('POST', '/api/databases', { projectId, name: 'dev', size: 'small', allowOvercommit: true })).status, 409)
assert.equal((await api('POST', `/api/databases/${idA}/stop`)).status, 409)
let [a, b] = await Promise.all([ready(idA), ready(idB)])
assert.notEqual(a.port, b.port)
step(`two databases created at once (ports ${a.port}, ${b.port})`)

// ---- Connect ----
const image = 'postgres:18-alpine'
const viaNetwork = (url, ...extra) => spawnSync('docker', ['run', '--rm', '--network', network, ...extra, image, 'psql', url, '-Atc', 'select ssl from pg_stat_ssl where pid = pg_backend_pid()'], { encoding: 'utf8' })
assert.equal(viaNetwork(a.connection.internal).stdout.trim(), 't')
assert.notEqual(viaNetwork(a.connection.internal.replace(a.connection.password, 'wrong')).status, 0)
const hostUrl = a.connection.external.replace(`@${a.connection.host}:`, '@host.docker.internal:')
assert.equal(viaNetwork(hostUrl).stdout.trim(), 't')
assert.equal(docker('inspect', '-f', `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`, a.container), a.connection.ip)
assert.ok(!docker('inspect', a.container).includes(a.connection.password), 'password visible in docker inspect')
const ca = (await api('GET', '/api/ca')).raw.toString('base64')
const verify = spawnSync('docker', ['run', '--rm', '--network', network, image, 'sh', '-c',
  `echo ${ca} | base64 -d > /tmp/ca.pem && psql "${a.connection.internal.replace('sslmode=require', 'sslmode=verify-full&sslrootcert=/tmp/ca.pem')}" -Atc 'select 1'`], { encoding: 'utf8' })
assert.equal(verify.stdout.trim(), '1', verify.stderr)
step('password login over TLS, certificate verified, fixed address')

// ---- Backup ----
sql(a, 'create table t as select g as id, md5(g::text) as v from generate_series(1, 200000) g')
await ok('POST', `/api/databases/${idA}/backup`)
a = await until('backup', async () => {
  const db = await ok('GET', `/api/databases/${idA}`)
  return !db.busy && db.backups[0] && db
})
assert.equal(a.backups[0].status, 'ok', a.backups[0].error)
const dump = await api('GET', `/api/backups/${a.backups[0].id}`)
assert.equal(dump.raw.length, a.backups[0].size)
execFileSync('docker', ['exec', '-i', b.container, 'pg_restore', '-U', b.connection.user, '-d', b.connection.database, '--no-owner'], { input: dump.raw })
const checksum = 'select count(*), md5(string_agg(v, \'\' order by id)) from t'
assert.equal(sql(b, checksum), sql(a, checksum))
step('backup downloaded and restored into another database, data identical')

// ---- Stop, start, crash ----
await ok('POST', `/api/databases/${idA}/stop`)
await ready(idA, 'stopped')
assert.equal((await api('POST', `/api/databases/${idA}/backup`)).status, 409)
await ok('POST', `/api/databases/${idA}/start`, { allowOvercommit: true })
const again = await ready(idA)
assert.equal(again.port, a.port)
assert.equal(sql(a, 'select count(*) from t'), '200000')
docker('stop', b.container)
await ready(idB, 'down')
await ok('POST', `/api/databases/${idB}/start`, { allowOvercommit: true })
await ready(idB)
step('stop, start and recovery keep data and port')

// ---- Change size ----
const resize = (id, size) => api('POST', `/api/databases/${id}/size`, { size, allowOvercommit: true })
const limits = db => [docker('inspect', '-f', '{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}', db.container), sql(db, 'show max_connections'), sql(db, 'show shared_buffers')]
assert.equal((await resize(idA, 'constructor')).status, 400)
assert.equal((await resize(idA, 'medium')).status, 202)
const medium = await ready(idA)
assert.deepEqual([medium.size, medium.connection], ['medium', again.connection])
assert.deepEqual(limits(a), ['805306368 1000000000', '50', '192MB'])
assert.equal(sql(a, checksum), sql(b, checksum))
await ok('POST', `/api/databases/${idA}/stop`)
await ready(idA, 'stopped')
assert.equal((await resize(idA, 'small')).status, 202)
assert.equal((await ok('GET', `/api/databases/${idA}`)).status, 'stopped', 'must not start it')
await ok('POST', `/api/databases/${idA}/start`, { allowOvercommit: true })
await ready(idA)
assert.deepEqual(limits(a), ['268435456 500000000', '30', '64MB'])
step('size change applies new limits, and keeps data, address and password')

// ---- Trash ----
assert.equal((await api('DELETE', `/api/databases/${idA}`, { confirm: 'nope' })).status, 400)
await ok('DELETE', `/api/databases/${idA}`, { confirm: a.container })
const trashed = await ready(idA, 'deleted')
assert.equal(trashed.backups[0].kind, 'final')
assert.notEqual(spawnSync('docker', ['inspect', a.container]).status, 0)
assert.equal((await api('DELETE', `/api/projects/${projectId}`)).status, 409)
await ok('POST', `/api/databases/${idA}/start`, { allowOvercommit: true })
await ready(idA)
assert.equal(sql(a, 'select count(*) from t'), '200000')
step('delete takes a final backup, and restore from trash brings the data back')

// ---- Clean up ----
await Promise.all([[idA, a], [idB, b]].map(async ([id, db]) => {
  await ok('DELETE', `/api/databases/${id}`, { confirm: db.container, skipBackup: true })
  await ready(id, 'deleted')
  await ok('DELETE', `/api/trash/${id}`, { confirm: db.container })
  assert.equal(docker('volume', 'ls', '-q', '-f', `name=pgstack-db-${id}`), '')
}))
await ok('DELETE', `/api/projects/${projectId}`)
step('purge removes volumes and project')

await ok('POST', '/api/auth/sign-out', {})
assert.equal((await api('GET', '/api/overview')).status, 401)
const codes = []
for (let i = 0; i < 7; i++) codes.push((await api('POST', '/api/auth/sign-in/email', { email: 'x@example.com', password: 'wrong-password' }, { 'x-forwarded-for': `10.0.0.${i}`, 'x-pgstack-client-ip': `10.0.0.${i}` })).status)
assert.ok(codes.includes(429), `no rate limit: ${codes}`)
step('sign-out works, repeated logins are limited')
