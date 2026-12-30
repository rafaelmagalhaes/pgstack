// End-to-end check of the data browser and SQL editor. Cleans up after itself.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { api, ok, ready, signIn } from './client.mjs'

const step = name => console.log(`ok  ${name}`)
assert.equal((await api('POST', '/api/databases/x/data/query', { sql: 'select 1' })).status, 401)
await signIn()
const { id: projectId } = await ok('POST', '/api/projects', { name: `data-${Date.now().toString(36)}` })
const { id } = await ok('POST', '/api/databases', { projectId, name: 'dev', size: 'small', allowOvercommit: true })
const db = await ready(id)
const base = `/api/databases/${id}/data`
const post = (path, body) => ok('POST', `${base}/${path}`, body)
const run = async sql => (await post('query', { sql })).results
const fails = async (path, body, status, pattern) => {
  const res = await api('POST', `${base}/${path}`, body)
  assert.equal(res.status, status, JSON.stringify(res.json))
  if (pattern) assert.match(res.json.message, pattern)
  return res.json
}

try {
  await run(`
    create type mood as enum ('sad', 'ok');
    create table "We""ird; T" ("a b" bigint primary key, "q""x" text, m mood, j json, n numeric, ts timestamptz default now(), g int generated always as (1) stored);
    insert into "We""ird; T" ("a b", "q""x", m, j, n) values (9007199254740993, '50%', 'ok', '{"a": 1}', 0.10000000000000000001), (2, '50x', null, null, null);
    create table pair (a int, b text, v text, primary key (b, a));
    insert into pair values (1, 'x', 'one'), (2, 'x', 'two');
    create table child (id int primary key, a int, b text, foreign key (b, a) references pair (b, a));
    insert into child values (1, 1, 'x');
    create table nokey (v text); insert into nokey values ('a'), ('a');
    create table big (id int primary key, v text); insert into big select g, 'v' || g from generate_series(1, 120) g;
    create table wide (id int primary key, v text); insert into wide values (1, repeat('x', 5000)), (2, repeat('y', 200000));
    create view v as select * from pair;`)
  const weird = { schema: 'public', table: 'We"ird; T' }

  const schemas = await ok('GET', base)
  assert.deepEqual(schemas[0].tables.map(t => `${t.name}:${t.kind}`).sort(), ['We"ird; T:table', 'big:table', 'child:table', 'nokey:table', 'pair:table', 'v:view', 'wide:table'].sort())
  const info = await ok('GET', `${base}/table?${new URLSearchParams(weird)}`)
  assert.deepEqual(info.columns.find(c => c.name === 'm').options, ['sad', 'ok'])
  assert.equal(info.columns.find(c => c.name === 'g').readonly, true)
  assert.deepEqual((await ok('GET', `${base}/table?schema=public&table=pair`)).key, ['b', 'a'])
  assert.equal((await ok('GET', `${base}/table?schema=public&table=child`)).foreignKeys.length, 1)
  step('tables, structure, enums, composite keys')

  let list = await post('rows', weird)
  assert.equal(list.total, 2)
  assert.ok(list.rows.some(r => r.key[0] === '9007199254740993' && r.cells[4] === '0.10000000000000000001'), 'numbers must be exact')
  const rows = async filter => (await post('rows', { ...weird, filter })).rows.length
  assert.equal(await rows({ column: 'q"x', op: 'contains', value: '0%' }), 1)
  assert.equal(await rows({ column: 'q"x', op: 'eq', value: '\'; drop table pair; --' }), 0)
  assert.equal(await rows({ column: 'j', op: 'null', value: '' }), 1)
  assert.equal(await rows({ column: 'a b', op: 'gt', value: '2' }), 1)
  await fails('rows', { ...weird, filter: { column: 'a b', op: 'eq', value: 'abc' } }, 400, /invalid input syntax/)
  await fails('rows', { ...weird, filter: { column: '1=1 --', op: 'eq', value: '' } }, 400, /Unknown column/)
  await fails('rows', { ...weird, filter: { column: 'a b', op: 'or', value: '' } }, 400)
  await fails('rows', { ...weird, sort: { column: 'x; select 1' } }, 400)
  await fails('rows', { schema: 'public', table: 'pair; drop table pair' }, 404)
  const big = { schema: 'public', table: 'big' }
  const seen = new Set()
  for (const page of [1, 2, 3]) {
    list = await post('rows', { ...big, page, sort: { column: 'v', desc: true } })
    list.rows.forEach(r => seen.add(r.key[0]))
  }
  assert.equal(seen.size, 120)
  const ids = async sort => (await post('rows', { ...big, sort })).rows.slice(0, 3).map(r => r.key[0])
  assert.deepEqual(await ids(null), ['1', '2', '3'], 'numbers must sort as numbers')
  assert.deepEqual(await ids({ column: 'id', desc: true }), ['120', '119', '118'])
  assert.equal(list.more, false)
  step('rows: exact values, filters, sorting, paging, injection rejected')

  const key = ['9007199254740993']
  await post('update', { ...weird, key, values: { 'q"x': null, 'm': 'sad' } })
  let row = await post('row', { ...weird, key })
  assert.equal(row.values['q"x'], null)
  assert.equal(row.values.m, 'sad')
  assert.equal(row.values.j, '{"a": 1}')
  await fails('update', { ...weird, key, values: { m: 'angry' } }, 400, /invalid input value for enum/)
  await fails('update', { ...weird, key: ['77'], values: { m: 'ok' } }, 404)
  await post('update', { schema: 'public', table: 'pair', key: ['x', '2'], values: { v: 'changed' } })
  assert.deepEqual((await run('select v from pair order by a'))[0].rows, [['one'], ['changed']])
  await post('insert', { ...weird, values: { 'a b': '5', 'q"x': '' } })
  row = await post('row', { ...weird, key: ['5'] })
  assert.equal(row.values['q"x'], '')
  assert.ok(row.values.ts, 'default applied')
  await fails('insert', { ...weird, values: { 'a b': '5' } }, 400, /duplicate key/)
  const wide = { schema: 'public', table: 'wide' }
  assert.ok((await post('rows', wide)).rows[0].cells[1].length < 310)
  assert.equal((await post('row', { ...wide, key: ['1'] })).values.v.length, 5000)
  assert.deepEqual((await post('row', { ...wide, key: ['2'] })).tooLarge, ['v'])
  step('insert and update')

  await fails('delete', { schema: 'public', table: 'pair', keys: [['x', '2'], ['x', '1']] }, 400, /foreign key/)
  assert.equal((await run('select count(*) from pair'))[0].rows[0][0], '2', 'a failed delete must change nothing')
  assert.equal((await post('delete', { schema: 'public', table: 'big', keys: [['1'], ['2']] })).deleted, 2)
  assert.equal((await post('rows', { schema: 'public', table: 'nokey' })).rows[0].key, null)
  await fails('delete', { schema: 'public', table: 'nokey', keys: [[]] }, 409, /no primary key/)
  await fails('update', { schema: 'public', table: 'v', key: ['x'], values: { v: 'y' } }, 409)
  step('delete is all or nothing, tables without a key are read-only')

  const results = await run('select 1 as a, 2 as a; update pair set v = v; select null::text')
  assert.deepEqual(results.map(r => [r.command, r.rowCount]), [['SELECT', 1], ['UPDATE', 2], ['SELECT', 1]])
  assert.deepEqual(results[0].rows, [['1', '2']])
  assert.equal(results[2].rows[0][0], null)
  const error = await fails('query', { sql: 'select 1;\nselect nope' }, 400, /column "nope" does not exist/)
  assert.equal(error.data.position, 18)
  const huge = (await run('select g, repeat(\'z\', 1000) from generate_series(1, 200000) g'))[0]
  assert.equal(huge.rowCount, 200000)
  assert.equal(huge.rows.length, 1000)
  assert.equal(huge.truncated, true)
  assert.ok((await run('select repeat(\'z\', 1000000) from generate_series(1, 60)'))[0].rows.length < 12)
  await run('begin; delete from child; set search_path = nowhere')
  assert.equal((await run('select count(*) from child'))[0].rows[0][0], '1', 'an unfinished transaction must be rolled back')
  await fails('query', { sql: 'copy pair from stdin' }, 400)
  await fails('query', { sql: 'select pg_terminate_backend(pg_backend_pid())' }, 400)
  assert.equal((await run('select 1'))[0].rowCount, 1)
  step('SQL: several statements, errors, large results capped, no leaked state')

  const parallel = await Promise.all(Array.from({ length: 12 }, () => post('rows', big)))
  assert.ok(parallel.every(r => r.total === 118))
  await ok('POST', `/api/databases/${id}/stop`)
  await ready(id, 'stopped')
  await fails('query', { sql: 'select 1' }, 409, /not running/)
  await ok('POST', `/api/databases/${id}/start`, { allowOvercommit: true })
  await ready(id)
  assert.equal((await post('rows', big)).total, 118)
  await run('select 1')
  await new Promise(resolve => setTimeout(resolve, 1000))
  const tunnels = execFileSync('docker', ['exec', db.container, 'sh', '-c', 'ps | grep -c "[n]c 127.0.0.1" || true'], { encoding: 'utf8' }).trim()
  assert.ok(Number(tunnels) <= 3, `${tunnels} connections left open`)
  step('parallel use, stop and start, connections are closed')
}
finally {
  await ok('DELETE', `/api/databases/${id}`, { confirm: db.container, skipBackup: true })
  await ready(id, 'deleted')
  await ok('DELETE', `/api/trash/${id}`, { confirm: db.container })
  await ok('DELETE', `/api/projects/${projectId}`)
}
