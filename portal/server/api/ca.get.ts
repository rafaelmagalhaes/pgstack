import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The public CA certificate, for clients that verify TLS (Hyperdrive, sslmode=verify-ca). */
export default defineEventHandler(async (event) => {
  await ensureCa()
  setHeader(event, 'Content-Type', 'application/x-pem-file')
  setHeader(event, 'Content-Disposition', 'attachment; filename="ca.pem"')
  return readFile(join(config().caDir, 'ca.pem'))
})
