export const NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
export const NAME_MAX = 24

export function isValidName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= NAME_MAX && NAME_PATTERN.test(name)
}

/** Only characters that need no escaping in a connection string or a shell command. */
export function isValidPassword(password: unknown): password is string {
  return typeof password === 'string' && /^[A-Za-z0-9._-]{12,128}$/.test(password)
}

const MB = 1024 * 1024

export const SIZES = {
  small: { memory: 256 * MB, cpus: 0.5, sharedBuffers: '64MB', cache: '160MB', maintenance: '32MB', connections: 30 },
  medium: { memory: 768 * MB, cpus: 1, sharedBuffers: '192MB', cache: '512MB', maintenance: '64MB', connections: 50 },
  large: { memory: 1536 * MB, cpus: 2, sharedBuffers: '384MB', cache: '1GB', maintenance: '128MB', connections: 100 },
} as const
export type Size = keyof typeof SIZES

export function isSize(value: unknown): value is Size {
  return typeof value === 'string' && Object.hasOwn(SIZES, value)
}

/** Memory left for the OS, the portal and the tunnel. */
export const RESERVED_MEMORY = 1024 * MB

export function firstFree(from: number, to: number, used: Iterable<number>): number | null {
  const taken = new Set(used)
  for (let n = from; n <= to; n++) if (!taken.has(n)) return n
  return null
}

/** The most recent moment the daily backup should have run (server local time). */
export function lastBackupSlot(now: Date, hour: number): Date {
  const slot = new Date(now)
  slot.setHours(hour, 0, 0, 0)
  if (slot > now) slot.setDate(slot.getDate() - 1)
  return slot
}

/**
 * Which backups to keep: the newest one of each of the last `days` days,
 * `weeks` weeks and `months` months that have a backup.
 */
export function backupsToKeep<T extends { id: string, createdAt: number }>(
  backups: T[], keep = { days: 7, weeks: 4, months: 6 },
): Set<string> {
  const newestFirst = [...backups].sort((a, b) => b.createdAt - a.createdAt)
  const kept = new Set<string>()
  const pick = (count: number, bucket: (d: Date) => string) => {
    const seen = new Set<string>()
    for (const backup of newestFirst) {
      const key = bucket(new Date(backup.createdAt))
      if (seen.has(key)) continue
      if (seen.size === count) break
      seen.add(key)
      kept.add(backup.id)
    }
  }
  pick(keep.days, d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`)
  pick(keep.weeks, (d) => {
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7)
    return `${monday.getFullYear()}-${monday.getMonth()}-${monday.getDate()}`
  })
  pick(keep.months, d => `${d.getFullYear()}-${d.getMonth()}`)
  return kept
}
