import pg from 'pg'

const MAX_ROWS = 1000
/** Text kept in memory for one run, so a huge result cannot take the portal down. */
const MAX_TEXT = 8_000_000

/** Runs whatever the user typed, one or more statements. */
export default defineEventHandler(async (event) => {
  const sql = (await readBody<{ sql?: unknown }>(event))?.sql
  if (typeof sql !== 'string' || !sql.trim()) throw createError({ statusCode: 400, message: 'Type a query first' })
  const row = readyDatabase(event)

  return withFreshPg(row, async (client) => {
    const started = performance.now()
    let text = 0
    const results = await new Promise<pg.QueryArrayResult[]>((resolve, reject) => {
      // Reading row by row lets us drop what is over the limit instead of collecting it.
      const query = client.query(new pg.Query({ text: sql, rowMode: 'array' } as pg.QueryConfig))
      query.on('row', (cells: (string | null)[], result) => {
        if (!result || result.rows.length >= MAX_ROWS || text > MAX_TEXT) return
        for (const cell of cells) text += cell?.length ?? 0
        result.addRow(cells)
      })
      query.on('error', reject)
      query.on('end', result => resolve(([] as unknown[]).concat(result) as pg.QueryArrayResult[]))
    })
    return {
      ms: Math.round(performance.now() - started),
      results: results.map(r => ({
        command: r.command,
        rowCount: r.rowCount,
        columns: r.fields.map(f => f.name),
        rows: r.rows as (string | null)[][],
        truncated: r.fields.length > 0 && (r.rowCount ?? 0) > r.rows.length,
      })),
    }
  })
})
