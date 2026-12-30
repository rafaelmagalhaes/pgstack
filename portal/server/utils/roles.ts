import pg from 'pg'

/** Only the portal uses it, from inside the container. pg_hba.conf turns it away everywhere else. */
export const SUPERUSER = 'postgres'
const TEMPORARY = 'pgstack_switch'

export const adminUser = (row: DatabaseRow) => row.superuser ? row.dbUser : SUPERUSER

const name = pg.escapeIdentifier

/** Gives the app its own account, which owns the database. Safe to run again. */
export async function ensureAccount(row: DatabaseRow) {
  await withFreshPg(row, client => inTransaction(client, async () => {
    const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [row.dbUser])
    if (!rowCount) await client.query(`CREATE ROLE ${name(row.dbUser)} LOGIN PASSWORD ${pg.escapeLiteral(decrypt(row.dbPassword))}`)
    await client.query(`ALTER DATABASE ${name(row.dbName)} OWNER TO ${name(row.dbUser)}`)
  }), SUPERUSER)
}

/** Changes the password in Postgres and in the portal's own copy. */
export async function changePassword(row: DatabaseRow, password: string) {
  await withFreshPg(row, client => client.query(`ALTER ROLE ${name(row.dbUser)} PASSWORD ${pg.escapeLiteral(password)}`), adminUser(row))
  updateDatabase(row.id, { dbPassword: encrypt(password) })
}

/**
 * Turns the superuser account of an older database into an ordinary one with the same password.
 * Postgres never lets its first user stop being a superuser, so that one is renamed and a new
 * one takes over its name and everything it made. All of it happens, or none of it.
 */
export async function switchAccount(row: DatabaseRow) {
  const isSuperuser = await withFreshPg(row, async (client) => {
    const { rows } = await client.query<{ super: string }>('SELECT rolsuper::text AS super FROM pg_roles WHERE rolname = current_user')
    if (rows[0]?.super !== 'true') return false
    await refuseUnsupported(client, row)
    await client.query(`DROP ROLE IF EXISTS ${TEMPORARY}`)
    // A user cannot rename itself.
    await client.query(`CREATE ROLE ${TEMPORARY} SUPERUSER LOGIN`)
    return true
  })
  if (!isSuperuser) return // An earlier switch was cut off after it had worked.

  try {
    await withFreshPg(row, client => inTransaction(client, async () => {
      await client.query('SET LOCAL lock_timeout = \'10s\'')
      const { rows: [old] } = await client.query<{ password: string }>('SELECT rolpassword AS password FROM pg_authid WHERE rolname = $1', [row.dbUser])
      const { rows: objects } = await client.query<{ kind: string, identity: string }>(OWNED_OBJECTS, [row.dbUser])
      await client.query(`ALTER ROLE ${name(row.dbUser)} RENAME TO ${SUPERUSER}`)
      await client.query(`CREATE ROLE ${name(row.dbUser)} LOGIN PASSWORD ${pg.escapeLiteral(old!.password)}`)
      await client.query(`ALTER DATABASE ${name(row.dbName)} OWNER TO ${name(row.dbUser)}`)
      for (const { kind, identity } of objects) await client.query(`ALTER ${kind} ${identity} OWNER TO ${name(row.dbUser)}`)
    }), TEMPORARY)
  }
  finally {
    // The first user goes by one name or the other, depending on whether it worked.
    for (const user of [SUPERUSER, row.dbUser]) {
      const dropped = await withFreshPg(row, client => client.query(`DROP ROLE IF EXISTS ${TEMPORARY}`), user).then(() => true, () => false)
      if (dropped) break
    }
  }
}

/** Things a switch would quietly lose. Better to stop and say so. */
async function refuseUnsupported(client: pg.Client, row: DatabaseRow) {
  const { rows } = await client.query<{ problem: string }>(`
    SELECT 'another database, ' || datname AS problem FROM pg_database WHERE datname NOT IN ('postgres', 'template0', 'template1', $1)
    UNION ALL SELECT 'a user named ' || rolname FROM pg_roles WHERE rolname = $2
    UNION ALL SELECT 'default privileges' WHERE EXISTS (SELECT 1 FROM pg_default_acl)
    UNION ALL SELECT 'a publication' WHERE EXISTS (SELECT 1 FROM pg_publication)
    UNION ALL SELECT 'a subscription' WHERE EXISTS (SELECT 1 FROM pg_stat_subscription)
    UNION ALL SELECT 'an event trigger' WHERE EXISTS (SELECT 1 FROM pg_event_trigger)
    UNION ALL SELECT 'a foreign data wrapper' WHERE EXISTS (SELECT 1 FROM pg_foreign_data_wrapper)
    UNION ALL SELECT 'settings saved for its user' WHERE EXISTS (SELECT 1 FROM pg_db_role_setting WHERE setrole = 10)`, [row.dbName, SUPERUSER])
  if (rows.length) {
    throw createError({ statusCode: 409, message: `Cannot switch, because this database has ${rows.map(r => r.problem).join(' and ')}. Nothing was changed.` })
  }
}

/**
 * Everything the user made. REASSIGN OWNED refuses to work for the first user, because it owns
 * Postgres' own objects too. Those have numbers below 16384. What belongs to an extension stays.
 */
const OWNED_OBJECTS = `
  WITH made AS (
    SELECT 'pg_namespace'::regclass AS class, oid, nspowner AS owner FROM pg_namespace WHERE nspname !~ '^pg_'
    UNION ALL SELECT 'pg_class'::regclass, c.oid, relowner FROM pg_class c WHERE relkind IN ('r', 'p', 'v', 'm', 'f', 'S') AND relpersistence <> 't'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND c.relkind = 'S' AND d.deptype IN ('a', 'i'))
    UNION ALL SELECT 'pg_type'::regclass, t.oid, typowner FROM pg_type t WHERE typtype <> 'm'
      AND NOT EXISTS (SELECT 1 FROM pg_type e WHERE e.typarray = t.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = t.typrelid AND c.relkind <> 'c')
    UNION ALL SELECT 'pg_proc'::regclass, oid, proowner FROM pg_proc
    UNION ALL SELECT 'pg_operator'::regclass, oid, oprowner FROM pg_operator
    UNION ALL SELECT 'pg_opclass'::regclass, oid, opcowner FROM pg_opclass
    UNION ALL SELECT 'pg_opfamily'::regclass, oid, opfowner FROM pg_opfamily
    UNION ALL SELECT 'pg_collation'::regclass, oid, collowner FROM pg_collation
    UNION ALL SELECT 'pg_conversion'::regclass, oid, conowner FROM pg_conversion
    UNION ALL SELECT 'pg_statistic_ext'::regclass, oid, stxowner FROM pg_statistic_ext
    UNION ALL SELECT 'pg_ts_dict'::regclass, oid, dictowner FROM pg_ts_dict
    UNION ALL SELECT 'pg_ts_config'::regclass, oid, cfgowner FROM pg_ts_config
    UNION ALL SELECT 'pg_largeobject'::regclass, oid, lomowner FROM pg_largeobject_metadata
  )
  SELECT CASE i.type WHEN 'statistics object' THEN 'STATISTICS' WHEN 'composite type' THEN 'TYPE' ELSE upper(i.type) END AS kind, i.identity
  FROM made, pg_identify_object(made.class, made.oid, 0) i
  WHERE made.owner = (SELECT oid FROM pg_roles WHERE rolname = $1)
    AND (made.oid >= 16384 OR made.class = 'pg_largeobject'::regclass)
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = made.class AND d.objid = made.oid AND d.deptype = 'e')`
