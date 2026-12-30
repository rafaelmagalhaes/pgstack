export interface TarFile { name: string, content: string | Buffer, mode: number, uid: number, gid: number }

/** Builds a minimal ustar archive, the format Docker's "copy into container" API takes. */
export function makeTar(dir: { name: string, mode: number, uid: number, gid: number }, files: TarFile[]): Buffer {
  const blocks: Buffer[] = [header(dir.name + '/', 0, dir.mode, dir.uid, dir.gid, '5')]
  for (const file of files) {
    const body = Buffer.from(file.content as string)
    blocks.push(header(`${dir.name}/${file.name}`, body.length, file.mode, file.uid, file.gid, '0'), body)
    const rest = body.length % 512
    if (rest) blocks.push(Buffer.alloc(512 - rest))
  }
  blocks.push(Buffer.alloc(1024))
  return Buffer.concat(blocks)
}

function header(name: string, size: number, mode: number, uid: number, gid: number, type: string): Buffer {
  if (Buffer.byteLength(name) > 100) throw new Error(`tar: name too long: ${name}`)
  const b = Buffer.alloc(512)
  const octal = (value: number, offset: number, length: number) =>
    b.write(value.toString(8).padStart(length - 1, '0') + '\0', offset, 'ascii')
  b.write(name, 0)
  octal(mode, 100, 8)
  octal(uid, 108, 8)
  octal(gid, 116, 8)
  octal(size, 124, 12)
  octal(Math.floor(Date.now() / 1000), 136, 12)
  b.write('        ', 148)
  b.write(type, 156)
  b.write('ustar\0' + '00', 257, 'ascii')
  const sum = b.reduce((a, c) => a + c, 0)
  b.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
  return b
}
