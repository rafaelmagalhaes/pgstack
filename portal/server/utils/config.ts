import { join } from 'node:path'
import { s3Settings } from '../lib/s3'

function load() {
  const env = process.env
  const need = (key: string, min: number) => {
    const value = env[key] ?? ''
    if (value.length < min) throw new Error(`${key} must be set to at least ${min} characters`)
    return value
  }
  const int = (key: string, fallback: number, min: number, max: number) => {
    const value = env[key] ? Number(env[key]) : fallback
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${key} must be a whole number from ${min} to ${max}`)
    return value
  }
  const dataDir = env.DATA_DIR || './.data'
  return {
    adminEmail: need('ADMIN_EMAIL', 3).toLowerCase(),
    adminPassword: need('ADMIN_PASSWORD', 12),
    secret: need('PORTAL_SECRET', 32),
    portalUrl: env.PORTAL_URL || 'http://localhost:3000',
    dataDir,
    migrationsDir: env.MIGRATIONS_DIR || './server/db/migrations',
    caDir: join(dataDir, 'ca'),
    backupDir: env.BACKUP_DIR || join(dataDir, 'backups'),
    dockerSocket: env.DOCKER_SOCKET || (process.platform === 'win32' ? '//./pipe/docker_engine' : '/var/run/docker.sock'),
    network: env.DB_NETWORK || 'pgstack',
    ipPrefix: env.DB_IP_PREFIX || '172.30.0.',
    bindIp: env.BIND_IP || '127.0.0.1',
    /** Used by databases with public access: the address they listen on, and the name in their connection strings. */
    publicBindIp: env.PUBLIC_BIND_IP || '0.0.0.0',
    publicHost: env.DB_HOST || '',
    tlsDir: env.TLS_DIR || join(dataDir, 'tls'),
    portFrom: int('DB_PORT_FROM', 5432, 1024, 65000),
    portTo: int('DB_PORT_TO', 5531, 1024, 65535),
    backupHour: int('BACKUP_HOUR', 3, 0, 23),
    /** Bucket for off-site copies of backups, or null */
    offsite: s3Settings(env),
    trashDays: int('TRASH_DAYS', 7, 1, 365),
    image: env.POSTGRES_IMAGE || 'postgres:18-alpine',
  }
}

let cached: ReturnType<typeof load> | undefined
export const config = () => (cached ??= load())
