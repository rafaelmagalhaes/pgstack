// End-to-end check of database accounts. Cleans up after itself.
// OLD_DATABASE is the id of a database made by a portal from before ordinary accounts. It is switched, and kept.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { api, network, ok, ready, signIn, until } from './client.mjs'

const step = name => console.log(`ok  ${name}`)
const inside = (db, user, query) => execFileSync('docker', ['exec', db.container, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', db.connection.database, '-Atc', query], { encoding: 'utf8' }).trim()
const app = (db, query, user = db.connection.user) => spawnSync('docker', ['run', '--rm', '--network', network, 'postgres:18-alpine', 'psql',
  db.connection.internal.replace(`//${db.connection.user}:`, `//${user}:`), '-v', 'ON_ERROR_STOP=1', '-Atc', query], { encoding: 'utf8' })
const refused = (db, query, pattern, user) => {
  const res = app(db, query, user)
  assert.notEqual(res.status, 0, query)
  assert.match(res.stderr, pattern)
}
const works = (db, query) => {
  const res = app(db, query)
  assert.equal(res.status, 0, res.stderr)
  return res.stdout.trim()
}

function checkOrdinary(db) {
  assert.equal(db.superuser, false)
  assert.equal(works(db, 'select rolsuper or rolcreaterole or rolcreatedb or rolbypassrls from pg_roles where rolname = current_user'), 'f')
  assert.equal(works(db, 'select pg_get_userbyid(datdba) from pg_database where datname = current_database()'), db.connection.user)
  refused(db, 'copy (select 1) to program \'cat\'', /permission denied/)
  refused(db, 'select 1', /pg_hba.conf rejects/, 'postgres')
  works(db, `create schema if not exists s; create table s.log (v text); insert into s.log values ('a');
    revoke update, delete, truncate on s.log from current_user; create extension if not exists pg_trgm`)
  refused(db, 'delete from s.log', /permission denied/)
  assert.equal(works(db, 'show tcp_keepalives_idle; show tcp_keepalives_interval; show tcp_keepalives_count').replace(/\s+/g, ' '), '60 10 6')
}

await signIn()
const { id: projectId } = await ok('POST', '/api/projects', { name: `acc-${Date.now().toString(36)}` })
const { id } = await ok('POST', '/api/databases', { projectId, name: 'dev', size: 'small', allowOvercommit: true })
let db = await ready(id)
try {
  checkOrdinary(db)
  step('new database: ordinary owner, superuser refused from outside, REVOKE and keepalives work')
  await ok('POST', `/api/databases/${id}/stop`)
  await ready(id, 'stopped')
  await ok('POST', `/api/databases/${id}/start`, { allowOvercommit: true })
  db = await ready(id)
  assert.equal(works(db, 'select count(*) from s.log'), '1')
  assert.equal((await ok('POST', `/api/databases/${id}/account`)).ok, true)
  step('restart keeps the account')

  const before = db
  const path = `/api/databases/${id}/password`
  for (const password of [undefined, 'short', 'not/safe/in/a/url']) assert.equal((await api('POST', path, { password })).status, 400)
  assert.equal((await ok('GET', `/api/databases/${id}`)).connection.password, before.connection.password)
  const password = 'New-password_123.x'
  await ok('POST', path, { password })
  db = await ready(id)
  assert.equal(db.connection.password, password)
  assert.ok(db.connection.internal.includes(`:${password}@`) && db.connection.external.includes(`:${password}@`))
  assert.equal(works(db, 'select 1'), '1')
  refused(before, 'select 1', /password authentication failed/)
  works(db, 'alter role current_user password \'Set-by-hand-456\'')
  refused(db, 'select 1', /password authentication failed/)
  await ok('POST', path, { password: 'Set-by-hand-456' })
  await ok('POST', `/api/databases/${id}/stop`)
  await ready(id, 'stopped')
  assert.equal((await api('POST', path, { password })).status, 409)
  await ok('POST', `/api/databases/${id}/start`, { allowOvercommit: true })
  db = await ready(id)
  assert.equal(db.connection.password, 'Set-by-hand-456')
  assert.equal(works(db, 'select count(*) from s.log'), '1')
  step('password changes in Postgres and the portal together, also after one set by hand')
}
finally {
  await ok('DELETE', `/api/databases/${id}`, { confirm: db.container, skipBackup: true })
  await ready(id, 'deleted')
  await ok('DELETE', `/api/trash/${id}`, { confirm: db.container })
  await ok('DELETE', `/api/projects/${projectId}`)
}

if (process.env.OLD_DATABASE) {
  const old = process.env.OLD_DATABASE
  const before = await ready(old)
  const { connection: { user } } = before
  assert.equal(before.superuser, true)
  works(before, `
    create schema app; create extension pg_trgm; create extension hstore schema app;
    create type app.mood as enum ('sad', 'ok'); create type app.pair as (a int, b text); create domain app.pence as int check (value >= 0);
    create type app.span as range (subtype = float8);
    create table app.t (id bigint generated always as identity primary key, n serial, m app.mood, price app.pence, "we""ird" text);
    insert into app.t (m, price) select 'ok', g from generate_series(1, 1000) g;
    create table parent (id int) partition by range (id); create table child partition of parent for values from (0) to (10);
    create sequence loose; create view v as select * from app.t; create materialized view mv as select 1 as x;
    create function app.f(a int, b text default 'x') returns int language sql security definer as 'select 1';
    create procedure p() language sql as 'select 1'; create aggregate total(int) (sfunc = int4pl, stype = int, initcond = '0');
    create statistics st on id, n from app.t; create collation c (locale = 'C'); create text search configuration cfg (copy = simple);
    create operator === (leftarg = int, rightarg = int, function = int4eq);
    create role reader; grant usage on schema app to reader; grant select on app.t to reader;
    select lo_create(424242)`)
  const sum = 'select count(*) || md5(string_agg(t::text, \',\' order by id)) from app.t t'
  const data = works(before, sum)

  await ok('POST', `/api/databases/${old}/password`, { password: 'Older-password-789' })
  before.connection = (await ready(old)).connection
  assert.equal(before.connection.password, 'Older-password-789')
  assert.equal(works(before, 'select 1'), '1')
  step('password of an older database changes too')

  works(before, 'alter default privileges in schema app grant select on tables to reader')
  const change = async () => {
    assert.equal((await api('POST', `/api/databases/${old}/account`)).status, 202)
    return until('switch', async () => {
      const row = await ok('GET', `/api/databases/${old}`)
      return !row.busy && row.status !== 'starting' && row
    })
  }
  let after = await change()
  assert.match(after.error, /default privileges.*Nothing was changed/)
  assert.deepEqual([after.status, after.superuser], ['ready', true])
  assert.equal(works(before, 'select count(*) from pg_roles where rolname in (\'postgres\', \'pgstack_switch\')'), '0')
  works(before, 'alter default privileges in schema app revoke select on tables from reader')
  step('refused switch changes nothing')

  const holder = spawnSync('docker', ['exec', '-d', before.container, 'psql', '-U', user, '-d', before.connection.database, '-c', 'begin; lock table app.t in access share mode; select pg_sleep(14)'])
  assert.equal(holder.status, 0)
  after = await change()
  assert.match(after.error, /lock timeout/)
  assert.deepEqual([after.status, after.superuser], ['ready', true])
  assert.equal(works(before, 'select rolsuper from pg_roles where rolname = current_user'), 't')
  assert.equal(inside(before, user, 'select count(*) from pg_roles where rolname in (\'postgres\', \'pgstack_switch\')'), '0')
  await new Promise(r => setTimeout(r, 6000))
  step('switch that fails halfway is undone')

  after = await change()
  assert.equal(after.error, null)
  assert.deepEqual(after.connection, before.connection)
  assert.ok(after.backups.length >= 1)
  assert.equal(works(after, sum), data)
  assert.equal(inside(after, 'postgres', `
    select count(*) from pg_shdepend d join pg_roles r on r.oid = d.refobjid where r.rolname in ('pgstack_switch')`), '0')
  assert.equal(inside(after, 'postgres', `
    select string_agg(c.oid::regclass::text, ',') from pg_class c where c.oid >= 16384 and relowner = 10 and relkind in ('r','p','v','m','S')
    and not exists (select 1 from pg_depend where classid = 'pg_class'::regclass and objid = c.oid and deptype = 'e')`), '')
  checkOrdinary(after)
  works(after, `alter table app.t add column extra int; insert into app.t (m, price) values ('ok', 5); alter type app.mood add value 'great';
    alter domain app.pence set default 1; alter function app.f(int, text) stable; drop procedure p(); drop aggregate total(int); drop operator === (int, int);
    drop materialized view mv; drop table parent; drop sequence loose; drop statistics st; drop collation c; drop text search configuration cfg; drop type app.span; select lo_unlink(424242)`)
  assert.equal(works(after, 'select has_table_privilege(\'reader\', \'app.t\', \'select\')'), 't')
  await ok('POST', `/api/databases/${old}/backup`)
  const saved = await until('backup', async () => {
    const row = await ok('GET', `/api/databases/${old}`)
    return !row.busy && row.backups.length > after.backups.length && row.backups[0]
  })
  assert.equal(saved.status, 'ok', saved.error)
  step('older database switched: same address, password and data, and the app still owns everything it made')
}
