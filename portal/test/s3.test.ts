import assert from 'node:assert/strict'
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { partSize, S3, s3Settings } from '../server/lib/s3.ts'

const MB = 1024 * 1024
const env = {
  BACKUP_S3_ENDPOINT: 'https://abc.r2.cloudflarestorage.com', BACKUP_S3_BUCKET: 'my-backups',
  BACKUP_S3_ACCESS_KEY_ID: 'id', BACKUP_S3_SECRET_ACCESS_KEY: 'secret',
}

test('bucket settings', () => {
  assert.equal(s3Settings({}), null)
  assert.equal(s3Settings({ BACKUP_S3_ENDPOINT: ' ', BACKUP_S3_REGION: 'auto' }), null)
  assert.equal(s3Settings(env)?.region, 'auto')
  for (const end of ['/', '/my-backups', '/my-backups/']) {
    assert.equal(s3Settings({ ...env, BACKUP_S3_ENDPOINT: env.BACKUP_S3_ENDPOINT + end })?.endpoint, env.BACKUP_S3_ENDPOINT)
  }
  assert.throws(() => s3Settings({ ...env, BACKUP_S3_BUCKET: '' }), /BACKUP_S3_BUCKET/)
  assert.throws(() => s3Settings({ ...env, BACKUP_S3_BUCKET: 'a/b' }), /only the name/)
  assert.throws(() => s3Settings({ ...env, BACKUP_S3_ENDPOINT: 'abc.r2.cloudflarestorage.com' }), /https/)
  assert.throws(() => s3Settings({ ...env, BACKUP_S3_ENDPOINT: 'https://abc.example/other' }), /path/)
})

test('parts stay within the limits of S3', () => {
  assert.equal(partSize(0), 16 * MB)
  assert.ok(Math.ceil(1e12 / partSize(1e12)) <= 10_000)
})

/** A server that answers as told, and the requests it got. */
async function withServer(answer: RequestListener, run: (s3: S3, path: string, seen: string[]) => Promise<void>, size = 5) {
  const seen: string[] = []
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`)
    req.resume().on('end', () => answer(req, res))
  }).listen(0, '127.0.0.1')
  await new Promise(done => server.once('listening', done))
  const dir = await mkdtemp(join(tmpdir(), 's3-test-'))
  try {
    const path = join(dir, 'file')
    await writeFile(path, '')
    const file = await open(path, 'r+')
    await file.truncate(size)
    await file.close()
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    await run(new S3(s3Settings({ ...env, BACKUP_S3_ENDPOINT: endpoint })!), path, seen)
  }
  finally {
    server.closeAllConnections()
    server.close()
    await rm(dir, { recursive: true })
  }
}

test('a stored copy of the wrong size is an error', () => withServer(
  (req, res) => { res.setHeader('content-length', req.method === 'HEAD' ? 3 : 0).end() },
  async (s3, path) => { await assert.rejects(s3.upload('k', path), /3 bytes instead of 5/) },
))

test('a refusal shows the reason', () => withServer(
  (_, res) => { res.writeHead(403).end('<Error><Code>AccessDenied</Code><Message>No</Message></Error>') },
  async (s3, path) => { await assert.rejects(s3.upload('k', path), /refused PUT: AccessDenied, No/) },
))

test('an error with status 200 fails the upload and cancels it', () => withServer(
  (req, res) => {
    if (req.url!.endsWith('?uploads=')) return res.end('<R><UploadId>a/b</UploadId></R>')
    if (req.method === 'PUT') return res.setHeader('etag', '"x"').end()
    res.end(req.method === 'POST' ? '<Error><Code>InternalError</Code></Error>' : '')
  },
  async (s3, path, seen) => {
    await assert.rejects(s3.upload('k', path), /InternalError/)
    assert.equal(seen.filter(line => line.startsWith('PUT')).length, 2)
    assert.equal(seen.at(-1), 'DELETE /my-backups/k?uploadId=a%2Fb')
  },
  17 * MB,
))

test('unreachable storage', async () => {
  const s3 = new S3(s3Settings({ ...env, BACKUP_S3_ENDPOINT: 'http://127.0.0.1:1' })!)
  await assert.rejects(s3.delete('k'), /Cannot reach the storage/)
})
