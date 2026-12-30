import { isValidPassword } from '../../../lib/rules'

/** Sets the password. Also the way to tell the portal about one that was changed with SQL. */
export default defineEventHandler(async (event) => {
  const password = (await readBody<{ password?: unknown } | undefined>(event))?.password
  if (!isValidPassword(password)) {
    throw createError({ statusCode: 400, message: 'Use 12 to 128 letters, numbers, dots, dashes and underscores' })
  }
  const row = readyDatabase(event)
  await withLock(row.id, 'password change', () => changePassword(row, password))
  return { ok: true }
})
