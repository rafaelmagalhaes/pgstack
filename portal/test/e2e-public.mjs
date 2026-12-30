// End-to-end check of TLS rules, public access and trusted certificates. Needs DB_HOST and PUBLIC_BIND_IP
// as given to the portal. START_CERTS is a command that makes a trusted certificate appear.
import assert from 'node:assert/strict'
import { execFileSync, execSync, spawnSync } from 'node:child_process'
import { api, network, ok, ready, signIn, until } from './client.mjs'

const { DB_HOST, PUBLIC_BIND_IP, START_CERTS } = process.env
const step = name => console.log(`ok  ${name}`)
await signIn()
const { id: projectId } = await ok('POST', '/api/projects', { name: `pub-${Date.now().toString(36)}` })
const { id } = await ok('POST', '/api/databases', { projectId, name: 'dev', size: 'small', allowOvercommit: true })
let db = await ready(id)
const listening = () => JSON.parse(execFileSync('docker', ['inspect', '-f', '{{json .HostConfig.PortBindings}}', db.container], { encoding: 'utf8' }))['5432/tcp'][0].HostIp
const psql = (options, sql = 'select 1') => spawnSync('docker', ['run', '--rm', '--network', network, '-e', `PGPASSWORD=${db.connection.password}`, '-e', `CA=${ca}`, 'postgres:18-alpine', 'sh', '-c',
  `echo "$CA" | base64 -d > /tmp/ca.pem; psql "user=${db.connection.user} dbname=${db.connection.database} hostaddr=${db.connection.ip} ${options}" -Atc "${sql}"`], { encoding: 'utf8' })
const ca = (await api('GET', '/api/ca')).raw.toString('base64')
const issuer = () => execFileSync('docker', ['exec', db.container, 'cat', '/pgstack/server.crt'], { encoding: 'utf8' })
const started = () => execFileSync('docker', ['exec', db.container, 'psql', '-U', db.connection.user, '-d', db.connection.database, '-Atc', 'select pg_postmaster_start_time()'], { encoding: 'utf8' })

try {
  assert.equal(listening(), '127.0.0.1')
  const plain = psql('sslmode=disable')
  assert.notEqual(plain.status, 0)
  assert.match(plain.stderr, /no encryption/)
  assert.equal(psql('sslmode=require').stdout.trim(), '1')
  assert.notEqual(psql(`host=${DB_HOST} sslmode=verify-full sslrootcert=/tmp/ca.pem`).status, 0, 'a private database is not certified for the public name')
  step('private by default, unencrypted connections refused')

  await ok('POST', `/api/databases/${id}/public`, { public: true })
  db = await ready(id)
  assert.equal(db.public, true)
  assert.equal(listening(), PUBLIC_BIND_IP)
  assert.ok(db.connection.external.includes(`@${DB_HOST}:${db.port}/`))
  assert.equal(db.trustedCertificate, false)
  assert.equal(psql(`host=${DB_HOST} sslmode=verify-full sslrootcert=/tmp/ca.pem`).stdout.trim(), '1')
  assert.match(psql('sslmode=disable').stderr, /no encryption/)
  assert.equal((await api('POST', `/api/databases/${id}/public`, { public: 'yes' })).status, 400)
  step('public: listens on the public address, certificate names DB_HOST')

  if (START_CERTS) {
    const before = issuer()
    const since = started()
    execSync(START_CERTS, { stdio: 'pipe' })
    await until('trusted certificate installed', () => issuer() !== before, 100)
    assert.equal((await ok('GET', `/api/databases/${id}`)).trustedCertificate, true)
    assert.equal(started(), since, 'must not restart')
    const wrong = psql(`host=${DB_HOST} sslmode=verify-full sslrootcert=/tmp/ca.pem`)
    assert.match(wrong.stderr, /certificate verify failed/, 'the new certificate is in use')
    assert.equal(psql('sslmode=require').stdout.trim(), '1')
    step('trusted certificate obtained and installed without a restart')
  }

  await ok('POST', `/api/databases/${id}/public`, { public: false })
  db = await ready(id)
  assert.equal(listening(), '127.0.0.1')
  assert.equal(psql(`host=${db.container} sslmode=verify-full sslrootcert=/tmp/ca.pem`).stdout.trim(), '1')
  step('private again, back on our own CA for Hyperdrive')
}
finally {
  await ready(id).catch(() => {})
  await ok('DELETE', `/api/databases/${id}`, { confirm: db.container, skipBackup: true })
  await ready(id, 'deleted')
  await ok('DELETE', `/api/trash/${id}`, { confirm: db.container })
  await ok('DELETE', `/api/projects/${projectId}`)
}
