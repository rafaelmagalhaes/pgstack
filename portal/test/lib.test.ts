import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { DockerDemux } from '../server/lib/demux.ts'
import { backupsToKeep, firstFree, isSize, isValidName, isValidPassword, lastBackupSlot } from '../server/lib/rules.ts'
import { filterSql, keySql, quoteIdent } from '../server/lib/sql.ts'
import { packSnapshot, unpackSnapshot } from '../server/lib/snapshot.ts'
import { makeTar } from '../server/lib/tar.ts'

test('names', () => {
  for (const ok of ['ocs', 'ocs-prod', 'a1', 'a'.repeat(24)]) assert.ok(isValidName(ok), ok)
  for (const bad of ['', '1a', 'A', 'a_b', 'a--b', 'a-', '-a', 'a/b', 'a b', 'a\n', 'a'.repeat(25), null, 5]) assert.ok(!isValidName(bad), String(bad))
})

test('passwords are long enough and safe in a connection string', () => {
  for (const good of ['a'.repeat(12), 'A1._-'.repeat(4), 'a'.repeat(128)]) assert.ok(isValidPassword(good), good)
  for (const bad of ['a'.repeat(11), 'a'.repeat(129), 'has a space 123', 'slash/in/password', 'at@sign-password', 'quote\'password', '$HOME-password', 'long-enough-123\n', undefined, ['a'.repeat(12)]]) {
    assert.ok(!isValidPassword(bad), String(bad))
  }
})

test('sizes ignore inherited properties', () => {
  assert.ok(isSize('small'))
  assert.ok(!isSize('constructor'))
})

test('firstFree', () => {
  assert.equal(firstFree(10, 12, []), 10)
  assert.equal(firstFree(10, 12, [10, 11]), 12)
  assert.equal(firstFree(10, 12, [10, 11, 12]), null)
})

test('backup slot is the latest one already passed', () => {
  assert.deepEqual(lastBackupSlot(new Date(2026, 0, 2, 4), 3), new Date(2026, 0, 2, 3))
  assert.deepEqual(lastBackupSlot(new Date(2026, 0, 2, 2), 3), new Date(2026, 0, 1, 3))
})

test('retention keeps recent days, then weeks, then months', () => {
  const backups = Array.from({ length: 365 }, (_, i) => ({ id: String(i), createdAt: new Date(2026, 11, 30 - i, 3).getTime() }))
  const keep = backupsToKeep(backups)
  for (let i = 0; i < 7; i++) assert.ok(keep.has(String(i)))
  assert.ok(keep.size >= 12 && keep.size <= 17, `kept ${keep.size}`)
  const oldest = Math.max(...[...keep].map(Number))
  assert.equal(new Date(backups[oldest]!.createdAt).getMonth(), 6)
  assert.deepEqual(backupsToKeep([]), new Set())
})

test('demux handles frames split at any byte', async () => {
  const frame = (type: number, text: string) => {
    const head = Buffer.alloc(8)
    head[0] = type
    head.writeUInt32BE(Buffer.byteLength(text), 4)
    return Buffer.concat([head, Buffer.from(text)])
  }
  const all = Buffer.concat([frame(1, 'hello '), frame(2, 'oops'), frame(1, ''), frame(1, 'world')])
  for (const step of [1, 3, 9, all.length]) {
    const demux = new DockerDemux()
    for (let i = 0; i < all.length; i += step) demux.write(all.subarray(i, i + step))
    demux.end()
    let out = ''
    for await (const chunk of demux) out += chunk
    assert.equal(out, 'hello world')
    assert.equal(demux.stderr, 'oops')
  }
})

test('demux rejects a truncated stream', async () => {
  const demux = new DockerDemux()
  demux.end(Buffer.from([1, 0, 0, 0, 0, 0, 0, 9, 65]))
  await assert.rejects(async () => { for await (const _ of demux); })
})

test('tar is readable by a real tar', () => {
  const owner = { uid: 70, gid: 70 }
  const tar = makeTar({ name: 'd', mode: 0o700, ...owner }, [{ name: 'a', content: 'x'.repeat(600), mode: 0o600, ...owner }])
  assert.equal(execFileSync('tar', ['-xOf', '-', 'd/a'], { input: tar }).toString(), 'x'.repeat(600))
})

test('sql quoting and filters', () => {
  assert.equal(quoteIdent('a"; drop table x; --'), '"a""; drop table x; --"')
  assert.equal(keySql(['a', 'b'], 2), '"a" = $2 AND "b" = $3')
  assert.deepEqual(filterSql({ column: 'n', op: 'contains', value: '50%_\\' }, 'text'), { sql: '"n"::text ILIKE $1', params: ['%50\\%\\_\\\\%'] })
  assert.deepEqual(filterSql({ column: 'n', op: 'gte', value: '5' }, 'integer'), { sql: '"n" >= $1', params: ['5'] })
  assert.deepEqual(filterSql({ column: 'n', op: 'null', value: 'x' }, 'text').params, [])
  assert.equal(filterSql({ column: 'j', op: 'eq', value: '{}' }, 'json').sql, '"j"::text = $1')
})

test('portal backups open only with the right secret, and only when intact', () => {
  const files = { 'portal.db': Buffer.from([0, 255, 1]), 'ca/ca.pem': Buffer.from('cert'), 'ca/ca.key': Buffer.from('private') }
  const packed = packSnapshot(files, 'secret')
  assert.deepEqual(unpackSnapshot(packed, 'secret'), files)
  assert.throws(() => unpackSnapshot(packed, 'other'), /PORTAL_SECRET/)
  assert.throws(() => unpackSnapshot(packed.subarray(0, -1), 'secret'), /complete/)
  const damaged = Buffer.from(packed)
  damaged[damaged.length - 1]! ^= 1
  assert.throws(() => unpackSnapshot(damaged, 'secret'), /complete/)
  assert.throws(() => unpackSnapshot(Buffer.from('PGDMP'), 'secret'), /not a portal backup/)
})
