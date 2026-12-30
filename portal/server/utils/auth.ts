import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'

const CLIENT_IP = 'x-pgstack-client-ip'

function create() {
  const { secret, portalUrl } = config()
  const local = new URL(portalUrl)
  return betterAuth({
    secret,
    baseURL: portalUrl,
    trustedOrigins: ['localhost', '127.0.0.1'].map(host => `http://${host}:${local.port || 3000}`),
    database: drizzleAdapter(useDb(), { provider: 'sqlite', schema: tables }),
    emailAndPassword: { enabled: true, disableSignUp: true },
    // The one account comes from .env, so nothing about it can be changed over HTTP.
    disabledPaths: ['/sign-up/email', '/change-password', '/change-email', '/update-user', '/delete-user', '/request-password-reset', '/reset-password'],
    session: { expiresIn: 7 * 86400, updateAge: 86400 },
    rateLimit: { enabled: true, customRules: { '/sign-in/email': { window: 60, max: 5 } } },
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP] },
      defaultCookieAttributes: { sameSite: 'strict' },
    },
    telemetry: { enabled: false },
  })
}

let instance: ReturnType<typeof create> | undefined
export const useAuth = () => (instance ??= create())
export const CLIENT_IP_HEADER = CLIENT_IP

/** Makes the login match ADMIN_EMAIL and ADMIN_PASSWORD. Runs at every start. */
export async function syncAdmin() {
  const { adminEmail: email, adminPassword } = config()
  const { password } = await useAuth().$context
  const db = useDb()
  const existing = db.select().from(tables.user).where(eq(tables.user.email, email)).get()
  const login = existing && db.select().from(tables.account)
    .where(and(eq(tables.account.userId, existing.id), eq(tables.account.providerId, 'credential'))).get()
  if (login?.password && await password.verify({ hash: login.password, password: adminPassword })) return

  // New or changed login: replace the account, which also signs out every session.
  const hash = await password.hash(adminPassword)
  const id = newId()
  const now = new Date()
  db.transaction((tx) => {
    tx.delete(tables.user).run()
    tx.insert(tables.user).values({ id, name: 'Admin', email, emailVerified: true, createdAt: now, updatedAt: now }).run()
    tx.insert(tables.account).values({ id: newId(), accountId: id, providerId: 'credential', userId: id, password: hash, createdAt: now, updatedAt: now }).run()
  })
}
