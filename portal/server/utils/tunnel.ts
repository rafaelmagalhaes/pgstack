import { Duplex } from 'node:stream'
import { DockerDemux } from '../lib/demux'

/**
 * A connection to Postgres that runs through `docker exec` instead of the network.
 * The portal is kept off the database network on purpose (a database must not be able to
 * reach it), so this gives it a private way in. It looks like a net.Socket to the pg driver.
 */
export class PostgresTunnel extends Duplex {
  private socket?: Duplex
  private readonly demux = new DockerDemux()

  constructor(private container: string) {
    super()
    this.demux.on('data', (chunk) => { if (!this.push(chunk)) this.demux.pause() })
    this.demux.on('end', () => this.push(null))
    this.demux.on('error', err => this.destroy(err))
  }

  /** Called by the pg driver. The address is fixed, so its arguments are ignored. */
  connect() {
    docker.attach(this.container, ['nc', '127.0.0.1', '5432']).then(({ socket, head }) => {
      if (this.destroyed) return void socket.destroy()
      this.socket = socket
      socket.on('error', err => this.destroy(err))
      socket.on('close', () => this.demux.end())
      if (head.length) this.demux.write(head)
      socket.pipe(this.demux)
      this.emit('connect')
    }, err => this.destroy(err))
    return this
  }

  override _read() { this.demux.resume() }
  override _write(chunk: Buffer, _enc: BufferEncoding, done: (err?: Error | null) => void) { this.socket!.write(chunk, done) }
  override _final(done: () => void) {
    this.socket?.end()
    done()
  }

  override _destroy(err: Error | null, done: (err?: Error | null) => void) {
    this.socket?.destroy()
    done(err)
  }

  // Socket options the driver sets, which have no meaning here.
  setNoDelay() { return this }
  setKeepAlive() { return this }
  ref() { return this }
  unref() { return this }
}
