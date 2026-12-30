import { request, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { DockerDemux } from '../lib/demux'

export class DockerError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

/** Sends one request to the Docker Engine API and returns the raw response. */
function send(method: string, path: string, body?: unknown): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const isTar = Buffer.isBuffer(body)
    const payload = body === undefined ? undefined : isTar ? body : Buffer.from(JSON.stringify(body))
    const req = request({
      socketPath: config().dockerSocket,
      method,
      path,
      headers: payload && {
        'Content-Type': isTar ? 'application/x-tar' : 'application/json',
        'Content-Length': payload.length,
      },
    }, async (res) => {
      if (res.statusCode! < 400) return resolve(res)
      const text = await readAll(res).catch(() => '')
      let message = text
      try { message = JSON.parse(text).message }
      catch { /* not JSON */ }
      reject(new DockerError(res.statusCode!, message || `Docker returned ${res.statusCode}`))
    })
    req.on('error', err => reject(new DockerError(0, `Cannot reach Docker: ${err.message}`)))
    req.end(payload)
  })
}

async function readAll(stream: AsyncIterable<Buffer | string>): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as string))
  return Buffer.concat(chunks).toString('utf8')
}

async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const text = await readAll(await send(method, path, body))
  return (text ? JSON.parse(text) : undefined) as T
}

const ignore = (status: number) => (err: unknown) => {
  if (!(err instanceof DockerError) || err.status !== status) throw err
}

export interface ContainerSummary { Id: string, State: string, Status: string, Labels: Record<string, string> }

export const docker = {
  info: () => call<{ MemTotal: number, NCPU: number }>('GET', '/info'),

  containers: () => call<ContainerSummary[]>('GET',
    `/containers/json?all=1&filters=${encodeURIComponent(JSON.stringify({ label: ['pgstack.database'] }))}`),

  inspect: (name: string) => call<{ State: { Running: boolean, Status: string }, Config: { Labels: Record<string, string> } }>('GET', `/containers/${name}/json`),

  create: (name: string, spec: object) => call<{ Id: string }>('POST', `/containers/create?name=${name}`, spec),
  start: (name: string) => call('POST', `/containers/${name}/start`),
  stop: (name: string) => call('POST', `/containers/${name}/stop?t=60`).catch(ignore(404)),
  remove: (name: string) => call('DELETE', `/containers/${name}?force=1`).catch(ignore(404)),
  putArchive: (name: string, tar: Buffer) => call('PUT', `/containers/${name}/archive?path=/`, tar),

  createVolume: (name: string, labels: object) => call('POST', '/volumes/create', { Name: name, Labels: labels }),
  removeVolume: (name: string) => call('DELETE', `/volumes/${name}`).catch(ignore(404)),

  async ensureImage(image: string) {
    try {
      await call('GET', `/images/${image}/json`)
      return
    }
    catch (err) { ignore(404)(err) }
    const output = await readAll(await send('POST', `/images/create?fromImage=${encodeURIComponent(image)}`))
    const failure = output.split('\n').filter(Boolean).map(line => JSON.parse(line)).find(line => line.error)
    if (failure) throw new DockerError(500, `Could not pull ${image}: ${failure.error}`)
  },

  async logs(name: string, tail = 15): Promise<string> {
    const demux = new DockerDemux()
    const res = await send('GET', `/containers/${name}/logs?stdout=1&stderr=1&tail=${tail}`)
    const out = await readAll(res.pipe(demux))
    return (out + demux.stderr).trim()
  },

  /** Memory in use, without the page cache, the same way `docker stats` counts it. */
  async memory(name: string): Promise<number> {
    const { memory_stats: m } = await call<{ memory_stats: { usage?: number, stats?: { inactive_file?: number, total_inactive_file?: number } } }>(
      'GET', `/containers/${name}/stats?stream=false&one-shot=true`)
    return Math.max(0, (m.usage ?? 0) - (m.stats?.inactive_file ?? m.stats?.total_inactive_file ?? 0))
  },

  /** Runs a command in a container. `consume` receives stdout as a stream. */
  async exec<T>(name: string, cmd: string[], consume: (stdout: DockerDemux) => Promise<T>): Promise<{ exitCode: number | null, stderr: string, result: T }> {
    const { Id } = await call<{ Id: string }>('POST', `/containers/${name}/exec`, { Cmd: cmd, AttachStdout: true, AttachStderr: true })
    const res = await send('POST', `/exec/${Id}/start`, { Detach: false, Tty: false })
    const demux = new DockerDemux()
    // pipe() does not forward a broken connection, so pass it on by hand.
    res.on('error', err => demux.destroy(err))
    const result = await consume(res.pipe(demux))
    const { ExitCode } = await call<{ ExitCode: number | null }>('GET', `/exec/${Id}/json`)
    return { exitCode: ExitCode, stderr: demux.stderr.trim(), result }
  },

  /** Runs a command with its input and output attached. Output is multiplexed, see DockerDemux. */
  async attach(name: string, cmd: string[]): Promise<{ socket: Duplex, head: Buffer }> {
    const { Id } = await call<{ Id: string }>('POST', `/containers/${name}/exec`, { Cmd: cmd, AttachStdin: true, AttachStdout: true, AttachStderr: true })
    const payload = JSON.stringify({ Detach: false, Tty: false })
    return new Promise((resolve, reject) => {
      const req = request({
        socketPath: config().dockerSocket,
        method: 'POST',
        path: `/exec/${Id}/start`,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'Connection': 'Upgrade', 'Upgrade': 'tcp' },
      }, (res) => {
        res.resume()
        reject(new DockerError(res.statusCode!, `Docker did not open a connection (${res.statusCode})`))
      })
      req.on('upgrade', (_res, socket, head) => resolve({ socket, head }))
      req.on('error', err => reject(new DockerError(0, `Cannot reach Docker: ${err.message}`)))
      req.end(payload)
    })
  },

  async execOk(name: string, cmd: string[]): Promise<boolean> {
    const { exitCode } = await docker.exec(name, cmd, readAll)
    return exitCode === 0
  },
}
