// Shared by the end-to-end checks.
import assert from 'node:assert/strict'

export const base = process.env.PORTAL || 'http://localhost:3000'
export const network = process.env.DB_NETWORK || 'pgstack'
let cookie = ''
export const setCookie = (value) => { cookie = value }
export const api = async (method, path, body, headers = {}) => {
  // Lets fetch notice connections the portal closed while a spawnSync was blocking.
  await new Promise(r => setTimeout(r, 20))
  const res = await fetch(base + path, {
    method,
    headers: { cookie, origin: base, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body && JSON.stringify(body),
  })
  const raw = Buffer.from(await res.arrayBuffer())
  let json
  try { json = JSON.parse(raw) }
  catch { /* a file */ }
  return { status: res.status, json, raw, headers: res.headers }
}
export const ok = async (...args) => {
  const res = await api(...args)
  assert.ok(res.status < 300, `${args[0]} ${args[1]} -> ${res.status} ${res.json?.message}`)
  return res.json
}
export const until = async (what, check, seconds = 60) => {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`Timed out: ${what}`)
    await new Promise(r => setTimeout(r, 300))
  }
}
export const ready = (id, status = 'ready') => until(`${id} ${status}`, async () => {
  const db = await ok('GET', `/api/databases/${id}`)
  if (db.status === 'error' && status !== 'error') throw new Error(db.error)
  return db.status === status && !db.busy && db
})

export async function signIn() {
  const login = await api('POST', '/api/auth/sign-in/email', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })
  assert.equal(login.status, 200, JSON.stringify(login.json))
  cookie = login.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  return login
}
