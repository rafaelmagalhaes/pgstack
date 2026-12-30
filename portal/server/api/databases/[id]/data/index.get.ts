/** Schemas with their tables and views, for the sidebar. */
export default defineEventHandler(event => withPg(event, async (client) => {
  const { rows } = await client.query<{ list: string }>(`
    SELECT coalesce(json_agg(json_build_object('name', n.nspname, 'tables', coalesce((
      SELECT json_agg(json_build_object('name', c.relname,
        'kind', CASE WHEN c.relkind IN ('v', 'm') THEN 'view' ELSE 'table' END,
        'rows', CASE WHEN c.relkind IN ('r', 'p', 'm') AND c.reltuples >= 0 THEN c.reltuples::float8 END) ORDER BY c.relname)
      FROM pg_class c WHERE c.relnamespace = n.oid AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition), '[]'))
      ORDER BY n.nspname <> 'public', n.nspname), '[]')::text AS list
    FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`)
  return JSON.parse(rows[0]!.list) as { name: string, tables: { name: string, kind: 'table' | 'view', rows: number | null }[] }[]
}))
