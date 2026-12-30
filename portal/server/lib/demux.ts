import { Transform, type TransformCallback } from 'node:stream'

/**
 * Splits Docker's multiplexed stream (8-byte header: type, 0, 0, 0, uint32 length).
 * stdout is passed through; the last part of stderr is kept in `stderr`.
 */
export class DockerDemux extends Transform {
  stderr = ''
  private pending: Buffer = Buffer.alloc(0)
  private type = 0
  private left = 0

  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
    let buf = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk
    while (buf.length) {
      if (this.left === 0) {
        if (buf.length < 8) break
        this.type = buf[0]!
        this.left = buf.readUInt32BE(4)
        buf = buf.subarray(8)
        continue
      }
      const part = buf.subarray(0, this.left)
      this.left -= part.length
      buf = buf.subarray(part.length)
      if (this.type === 2) this.stderr = (this.stderr + part.toString()).slice(-4000)
      else this.push(part)
    }
    this.pending = buf
    done()
  }

  override _flush(done: TransformCallback) {
    done(this.left || this.pending.length ? new Error('Docker stream ended early') : null)
  }
}
