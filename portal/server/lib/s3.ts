import { createHash } from 'node:crypto'
import { open, type FileHandle } from 'node:fs/promises'
import { AwsClient } from 'aws4fetch'

export interface S3Settings { endpoint: string, bucket: string, region: string, accessKeyId: string, secretAccessKey: string }

const KEYS = ['BACKUP_S3_ENDPOINT', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY'] as const

/** Reads the bucket settings. All blank means no off-site copies; only some filled in is a mistake. */
export function s3Settings(env: Record<string, string | undefined>): S3Settings | null {
  const [endpoint, bucket, accessKeyId, secretAccessKey] = KEYS.map(key => env[key]?.trim() ?? '') as [string, string, string, string]
  const missing = KEYS.filter(key => !env[key]?.trim())
  if (missing.length === KEYS.length) return null
  if (missing.length) throw new Error(`For off-site backups, also set ${missing.join(', ')}`)
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('BACKUP_S3_BUCKET must be only the name of the bucket')
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null
  if (!url || !/^https?:$/.test(url.protocol)) throw new Error('BACKUP_S3_ENDPOINT must be an address that starts with https://')
  // Cloudflare also shows the endpoint with the bucket's name at the end.
  if (!['', bucket].includes(url.pathname.replace(/^\/|\/$/g, ''))) throw new Error('BACKUP_S3_ENDPOINT must not contain a path')
  return { endpoint: url.origin, bucket, region: env.BACKUP_S3_REGION?.trim() || 'auto', accessKeyId, secretAccessKey }
}

const MB = 1024 * 1024
const MAX_PARTS = 10_000

/** One part is held in memory at a time. All parts but the last must have the same size. */
export const partSize = (fileSize: number) => Math.max(16 * MB, Math.ceil(fileSize / MAX_PARTS / MB) * MB)

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

/** The few S3 calls that backups need. Works with Cloudflare R2 and other S3-compatible storage. */
export class S3 {
  private client: AwsClient
  private settings: S3Settings

  constructor(settings: S3Settings) {
    const { accessKeyId, secretAccessKey, region } = settings
    this.settings = settings
    this.client = new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3', retries: 3 })
  }

  private async request(method: string, key: string, query = '', body?: Uint8Array<ArrayBuffer>) {
    const { endpoint, bucket } = this.settings
    // Both hashes let the server refuse data that was damaged on the way.
    const headers: Record<string, string> = { 'x-amz-content-sha256': createHash('sha256').update(body ?? '').digest('hex') }
    if (body) headers['content-md5'] = createHash('md5').update(body).digest('base64')
    let res: Response
    try {
      // Long enough for one part on a slow home connection
      res = await this.client.fetch(`${endpoint}/${bucket}/${key}${query}`, { method, headers, body, signal: AbortSignal.timeout(600_000) })
    }
    catch (err) {
      const { message, cause } = err as Error
      throw new Error(`Cannot reach the storage: ${(cause as Error)?.message || message}`)
    }
    const text = await res.text()
    // Finishing a multipart upload can fail with status 200 and an error in the body.
    if (!res.ok || text.includes('<Error>')) {
      throw new Error(`The storage refused ${method}: ${[tag(text, 'Code'), tag(text, 'Message')].filter(Boolean).join(', ') || `status ${res.status}`}`)
    }
    return { headers: res.headers, text }
  }

  async upload(key: string, path: string) {
    const file = await open(path)
    try {
      const { size } = await file.stat()
      if (size <= partSize(size)) await this.request('PUT', key, '', await read(file, 0, size))
      else await this.multipart(key, file, size)
      const stored = Number((await this.request('HEAD', key)).headers.get('content-length'))
      if (stored !== size) throw new Error(`The stored copy has ${stored} bytes instead of ${size}`)
    }
    finally { await file.close() }
  }

  private async multipart(key: string, file: FileHandle, size: number) {
    const id = tag((await this.request('POST', key, '?uploads=')).text, 'UploadId')
    if (!id) throw new Error('The storage did not start the upload')
    const uploadId = encodeURIComponent(id)
    try {
      const step = partSize(size)
      let parts = ''
      for (let start = 0, number = 1; start < size; start += step, number++) {
        const body = await read(file, start, Math.min(step, size - start))
        const etag = (await this.request('PUT', key, `?partNumber=${number}&uploadId=${uploadId}`, body)).headers.get('etag')
        if (!etag) throw new Error(`The storage did not confirm part ${number}`)
        parts += `<Part><PartNumber>${number}</PartNumber><ETag>${etag}</ETag></Part>`
      }
      await this.request('POST', key, `?uploadId=${uploadId}`, new TextEncoder().encode(`<CompleteMultipartUpload>${parts}</CompleteMultipartUpload>`))
    }
    catch (err) {
      await this.request('DELETE', key, `?uploadId=${uploadId}`).catch(() => {})
      throw err
    }
  }

  /** Succeeds when the file is already gone. */
  async delete(key: string) {
    await this.request('DELETE', key)
  }
}

async function read(file: FileHandle, start: number, length: number) {
  const buffer = new Uint8Array(length)
  for (let done = 0; done < length;) {
    const { bytesRead } = await file.read(buffer, done, length - done, start + done)
    if (!bytesRead) throw new Error('The backup file changed during the upload')
    done += bytesRead
  }
  return buffer
}
