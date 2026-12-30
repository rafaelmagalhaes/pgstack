// The portal's own data in one encrypted file. Used by the portal and by restore.ts, so only Node's own modules here.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

/** Everything a new server needs, as paths inside the data folder. */
export const SNAPSHOT_FILES = ['portal.db', 'ca/ca.pem', 'ca/ca.key'] as const
export type Snapshot = Record<typeof SNAPSHOT_FILES[number], Buffer>

const MAGIC = Buffer.from('pgstack1')
const key = (secret: string) => Buffer.from(hkdfSync('sha256', secret, '', 'pgstack-snapshot', 32))

/** Layout: magic (8), iv (12), tag (16), then gzipped JSON with base64 files, AES-256-GCM encrypted. */
export function packSnapshot(files: Snapshot, secret: string): Buffer {
  const json = JSON.stringify(Object.fromEntries(SNAPSHOT_FILES.map(name => [name, files[name].toString('base64')])))
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv)
  const body = Buffer.concat([cipher.update(gzipSync(json)), cipher.final()])
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body])
}

export function unpackSnapshot(data: Buffer, secret: string): Snapshot {
  if (data.length < 36 || !data.subarray(0, 8).equals(MAGIC)) throw new Error('This is not a portal backup')
  const decipher = createDecipheriv('aes-256-gcm', key(secret), data.subarray(8, 20), { authTagLength: 16 })
  decipher.setAuthTag(data.subarray(20, 36))
  let zipped: Buffer
  try { zipped = Buffer.concat([decipher.update(data.subarray(36)), decipher.final()]) }
  catch { throw new Error('Cannot decrypt this file. PORTAL_SECRET must be the same as on the old server, and the file complete') }
  const json = JSON.parse(gunzipSync(zipped).toString()) as Record<string, string>
  return Object.fromEntries(SNAPSHOT_FILES.map((name) => {
    if (typeof json[name] !== 'string') throw new Error(`${name} is missing from this backup`)
    return [name, Buffer.from(json[name], 'base64')]
  })) as Snapshot
}
