import { isValidName } from '../../lib/rules'

export default defineEventHandler(async (event) => {
  const name = (await readBody<{ name?: unknown }>(event))?.name
  if (!isValidName(name)) throw createError({ statusCode: 400, message: 'Use up to 24 lowercase letters, numbers and single dashes, starting with a letter' })
  if (useDb().select().from(tables.projects).where(eq(tables.projects.name, name)).get()) throw createError({ statusCode: 409, message: `Project ${name} already exists` })
  const id = newId()
  useDb().insert(tables.projects).values({ id, name, createdAt: Date.now() }).run()
  return { id }
})
