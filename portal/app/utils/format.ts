export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

export const formatDate = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export const SIZE_OPTIONS = [
  { value: 'small', label: 'Small', description: '256 MB, up to half a CPU core, 30 connections' },
  { value: 'medium', label: 'Medium', description: '768 MB, 1 CPU core, 50 connections' },
  { value: 'large', label: 'Large', description: '1.5 GB, 2 CPU cores, 100 connections' },
]

const TRANSITIONS = ['creating', 'starting', 'stopping', 'deleting']
export const isChanging = (db: { status: string, busy: string | null }) => TRANSITIONS.includes(db.status) || db.busy !== null

/** The message and code of a failed API call. */
export function apiError(err: unknown): { message: string, code?: string } {
  const data = (err as { data?: { message?: string, data?: { code?: string } } })?.data
  return { message: data?.message || (err as Error)?.message || 'Something went wrong', code: data?.data?.code }
}
