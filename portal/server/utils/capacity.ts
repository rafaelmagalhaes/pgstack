import { RESERVED_MEMORY, SIZES, type Size } from '../lib/rules'

/** Refuses to promise more memory than the server has, unless the user insists. */
export async function checkCapacity(size: Size, allow: unknown, exceptId?: string) {
  if (allow === true) return
  const { MemTotal } = await docker.info()
  if (committedMemory(exceptId) + SIZES[size].memory + RESERVED_MEMORY > MemTotal) {
    throw createError({
      statusCode: 409,
      message: 'This would promise databases more memory than the server can spare. Stop another database or pick a smaller size.',
      data: { code: 'overcommit' },
    })
  }
}
