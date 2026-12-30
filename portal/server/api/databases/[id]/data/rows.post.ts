import { FILTERS, filterSql, quoteIdent, type Filter } from '../../../../lib/sql'

const PAGE_SIZE = 50
/** Longer cells are cut in the list. Opening the row loads them in full. */
const CELL_LENGTH = 300

interface Body { schema?: unknown, table?: unknown, page?: unknown, filter?: Partial<Filter> | null, sort?: { column?: unknown, desc?: unknown } | null }

export default defineEventHandler(async (event) => {
  const body = await readBody<Body>(event)
  const page = Number(body?.page ?? 1)
  if (!Number.isSafeInteger(page) || page < 1 || page > 1e9) throw createError({ statusCode: 400, message: 'Invalid page' })

  return withPg(event, async (client) => {
    const table = await loadTable(client, body.schema, body.table)
    const column = (name: unknown) => {
      const found = table.columns.find(c => c.name === name)
      if (!found) throw createError({ statusCode: 400, message: `Unknown column ${String(name)}` })
      return found
    }

    const from = `FROM ${quoteIdent(table.schema)}.${quoteIdent(table.name)} AS t`
    let where = ''
    let params: string[] = []
    if (body.filter) {
      const { op, value } = body.filter
      if (!op || !FILTERS.includes(op) || typeof value !== 'string') throw createError({ statusCode: 400, message: 'Invalid filter' })
      const { name, type } = column(body.filter.column)
      const condition = filterSql({ column: name, op, value }, type)
      where = ` WHERE ${condition.sql}`
      params = condition.params
    }

    // "t." matters: a bare name would sort by the ::text output column, putting 10 before 2.
    // The key comes last in the order, so pages do not overlap when sorted values are equal.
    const order = table.key.map(name => `t.${quoteIdent(name)}`)
    if (body.sort) order.unshift(`t.${quoteIdent(column(body.sort.column).name)} ${body.sort.desc === true ? 'DESC NULLS LAST' : 'ASC'}`)

    const cells = [
      ...table.key.map(name => `${quoteIdent(name)}::text`),
      ...table.columns.map(c => `left(${quoteIdent(c.name)}::text, ${CELL_LENGTH + 1})`),
    ]
    const { rows } = await client.query<(string | null)[]>({
      text: `SELECT ${cells.join(', ')} ${from}${where}${order.length ? ` ORDER BY ${order.join(', ')}` : ''} LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`,
      values: params,
      rowMode: 'array',
    })

    return {
      rows: rows.slice(0, PAGE_SIZE).map(row => ({
        key: table.key.length ? row.slice(0, table.key.length) as string[] : null,
        cells: row.slice(table.key.length).map(v => v !== null && v.length > CELL_LENGTH ? v.slice(0, CELL_LENGTH) + '…' : v),
      })),
      more: rows.length > PAGE_SIZE,
      pageSize: PAGE_SIZE,
      ...await countRows(),
    }

    async function countRows(): Promise<{ total: number | null, approximate: boolean }> {
      if (!where && table.estimate > 100_000) return { total: Math.round(table.estimate), approximate: true }
      try {
        return await inTransaction(client, async () => {
          await client.query('SET LOCAL statement_timeout = 3000')
          const { rows } = await client.query<{ n: string }>(`SELECT count(*) AS n ${from}${where}`, params)
          return { total: Number(rows[0]!.n), approximate: false }
        })
      }
      catch { return { total: null, approximate: false } } // too slow to count: page without a total
    }
  })
})
