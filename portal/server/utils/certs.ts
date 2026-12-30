import { execFile } from 'node:child_process'
import { createPrivateKey, randomBytes, X509Certificate } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const openssl = (...args: string[]) => promisify(execFile)('openssl', args)

let creating: Promise<void> | undefined

/** Creates the private certificate authority once. */
export function ensureCa(): Promise<void> {
  return (creating ??= createCa().catch((err) => {
    creating = undefined
    throw err
  }))
}

async function createCa() {
  const dir = config().caDir
  if (existsSync(join(dir, 'ca.pem'))) return
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-subj', '/CN=pgstack-ca',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    '-keyout', join(dir, 'ca.key'), '-out', join(dir, 'ca.pem.tmp'))
  await rename(join(dir, 'ca.pem.tmp'), join(dir, 'ca.pem'))
}

export interface Cert { cert: Buffer, key: Buffer }

/** A certificate from our own CA, valid for these host names and addresses. The first is a name. */
export async function issueCert(hosts: string[]): Promise<Cert> {
  await ensureCa()
  const ca = config().caDir
  const dir = await mkdtemp(join(tmpdir(), 'pgcert-'))
  try {
    const file = (name: string) => join(dir, name)
    await writeFile(file('ext'), `subjectAltName=${hosts.map(h => `${isIP(h) ? 'IP' : 'DNS'}:${h}`).join(',')}\nextendedKeyUsage=serverAuth\n`)
    await openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${hosts[0]}`, '-keyout', file('key'), '-out', file('csr'))
    await openssl('x509', '-req', '-in', file('csr'), '-CA', join(ca, 'ca.pem'), '-CAkey', join(ca, 'ca.key'),
      '-set_serial', `0x01${randomBytes(15).toString('hex')}`, '-days', '3650', '-extfile', file('ext'), '-out', file('crt'))
    return { cert: await readFile(file('crt')), key: await readFile(file('key')) }
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The trusted certificate for DB_HOST, which the `certs` service gets and renews.
 * Null when there is none, or when it is unusable, so the caller can fall back to our own CA.
 */
export async function trustedCert(): Promise<Cert | null> {
  const { publicHost, tlsDir } = config()
  try {
    const cert = await readFile(join(tlsDir, 'certificates', 'db.crt'))
    const key = await readFile(join(tlsDir, 'certificates', 'db.key'))
    const parsed = new X509Certificate(cert)
    const usable = parsed.checkHost(publicHost) && parsed.checkPrivateKey(createPrivateKey(key)) && new Date(parsed.validTo) > new Date()
    return usable ? { cert, key } : null
  }
  catch { return null }
}
