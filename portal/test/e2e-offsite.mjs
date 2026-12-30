// Checks off-site backups against a running portal and its bucket, including an outage.
// Needs the same BACKUP_S3_* settings as the portal, and STORAGE: the storage's container, which is stopped for a moment.
// S3_FROM_HERE is the storage's address as seen by this script, if it differs from BACKUP_S3_ENDPOINT.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AwsClient } from 'aws4fetch'
import { S3, s3Settings } from '../server/lib/s3.ts'
import { api, ok, ready, signIn, until } from './client.mjs'

const step = name => console.log(`ok  ${name}`)
const sha = data => createHash('sha256').update(data).digest('hex')
const settings = s3Settings({ ...process.env, BACKUP_S3_ENDPOINT: process.env.S3_FROM_HERE || process.env.BACKUP_S3_ENDPOINT })
const aws = new AwsClient({ ...settings, service: 's3', retries: 0 })
const url = `${settings.endpoint}/${settings.bucket}`
const list = async () => [...(await (await aws.fetch(`${url}?list-type=2`)).text()).matchAll(/<Key>([^<]*)</g)].map(m => m[1])
const get = async key => Buffer.from(await (await aws.fetch(`${url}/${key}`)).arrayBuffer())

// ---- The client on its own ----
const s3 = new S3(settings)
const dir = await mkdtemp(join(tmpdir(), 'offsite-'))
try {
  for (const size of [0, 5, 16 * 2 ** 20, 40 * 2 ** 20 + 7]) {
    const data = randomBytes(size)
    await writeFile(join(dir, 'f'), data)
    await s3.upload('e2e/file.dump', join(dir, 'f'))
    assert.equal(sha(await get('e2e/file.dump')), sha(data), `${size} bytes`)
  }
  await s3.delete('e2e/file.dump')
  await s3.delete('e2e/file.dump')
  assert.ok(!(await list()).includes('e2e/file.dump'))
  await assert.rejects(new S3({ ...settings, secretAccessKey: 'wrong' }).upload('e2e/x', join(dir, 'f')), /SignatureDoesNotMatch/)
}
finally { await rm(dir, { recursive: true }) }
step('upload in one piece and in parts, delete, wrong key refused')

// ---- Through the portal ----
await signIn()
const { id: projectId } = await ok('POST', '/api/projects', { name: `off-${Date.now().toString(36)}` })
const { id } = await ok('POST', '/api/databases', { projectId, name: 'db', size: 'small', allowOvercommit: true })
const db = await ready(id)
const mine = async () => (await list()).filter(key => key.startsWith(`${db.container}-${id}/`))
const backup = async (state) => {
  await ok('POST', `/api/databases/${id}/backup`)
  return until(`backup ${state}`, async () => {
    const now = await ok('GET', `/api/databases/${id}`)
    return !now.busy && now.backups[0]?.offsite === state && now.backups[0]
  })
}
try {
  const first = await backup('ok')
  const [key] = await mine()
  assert.equal(sha(await get(key)), sha((await api('GET', `/api/backups/${first.id}`)).raw))
  step('a backup is copied to the bucket, identical')

  execFileSync('docker', ['stop', '-t', '1', process.env.STORAGE])
  try {
    const second = await backup('failed')
    assert.match(second.offsiteError, /Cannot reach the storage/)
    assert.equal(second.status, 'ok', 'the backup itself is fine')
    const { offsiteFailed } = await ok('GET', '/api/overview')
    assert.ok(offsiteFailed.count >= 1 && offsiteFailed.error)
    assert.equal((await api('DELETE', `/api/backups/${first.id}`)).status, 502)
    assert.equal((await api('GET', `/api/backups/${first.id}`)).status, 200, 'still here')
    await ok('DELETE', `/api/backups/${second.id}`)
  }
  finally { execFileSync('docker', ['start', process.env.STORAGE]) }
  await until('storage is back', () => list().catch(() => null))
  step('an outage is reported, and nothing is half deleted')

  await ok('DELETE', `/api/backups/${first.id}`)
  assert.deepEqual(await mine(), [])
  step('deleting a backup deletes its copy')
}
finally {
  await ok('DELETE', `/api/databases/${id}`, { confirm: db.container })
  await ready(id, 'deleted')
  const kept = await until('final copy', async () => (await mine())[0])
  await until('final copy recorded', async () => (await ok('GET', `/api/databases/${id}`)).backups[0].offsite === 'ok')
  await ok('DELETE', `/api/trash/${id}`, { confirm: db.container })
  assert.deepEqual(await mine(), [kept])
  await s3.delete(kept)
  await ok('DELETE', `/api/projects/${projectId}`)
}
step('the final backup is copied, and stays after the database is erased')
