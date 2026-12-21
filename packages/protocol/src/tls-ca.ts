import { X509Certificate } from 'node:crypto'
import { isSignedDocument, keyFingerprint, verifyDocument, type PublicKeyRecord } from './signing.ts'
import { array, asResult, fail, httpUrl, isLoopbackHost, onlyKeys, record, string, type Result } from './validation.ts'

export const TLS_CA_SCHEMA = 'dsmatrix/tls-ca'
const MAX_CA_PEM_BYTES = 256 * 1024
const MAX_CA_CERTS = 16
const CERT_BLOCK_RE = /-----BEGIN CERTIFICATE-----[\r\n]+[\s\S]*?[\r\n]+-----END CERTIFICATE-----/g

export interface EnterpriseTlsCaDocument {
  schema: typeof TLS_CA_SCHEMA
  version: 1
  server: string
  organization: { id: string; name: string }
  keys: PublicKeyRecord[]
  caPem: string
}

export function parseAndValidateCaPem(
  raw: string,
  options: { checkValidity?: boolean; now?: Date } = {},
): { pem: string; certs: X509Certificate[] } {
  if (typeof raw !== 'string') throw new Error('CA PEM must be a string')
  if (Buffer.byteLength(raw, 'utf8') > MAX_CA_PEM_BYTES) {
    throw new Error('CA PEM exceeds maximum size of 256 KiB')
  }
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (normalized === '') throw new Error('CA PEM is empty')
  const blocks = normalized.match(CERT_BLOCK_RE)
  if (blocks === null || blocks.length === 0) {
    throw new Error('CA PEM contains no certificate blocks')
  }
  if (blocks.length > MAX_CA_CERTS) {
    throw new Error(`CA PEM contains too many certificates (max ${String(MAX_CA_CERTS)})`)
  }
  const leftover = normalized.replace(CERT_BLOCK_RE, '').trim()
  if (leftover !== '') {
    throw new Error('CA PEM must contain only X.509 certificate blocks')
  }
  const certs: X509Certificate[] = []
  const cleanedBlocks: string[] = []
  for (const block of blocks) {
    let cert: X509Certificate
    try {
      cert = new X509Certificate(block)
    } catch {
      throw new Error('CA PEM contains an invalid X.509 certificate')
    }
    if (options.checkValidity === true) {
      const nowMs = (options.now ?? new Date()).getTime()
      const fromMs = cert.validFromDate.getTime()
      const toMs = cert.validToDate.getTime()
      if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || nowMs < fromMs || nowMs > toMs) {
        throw new Error(`CA certificate is not currently valid (${cert.subject}: ${cert.validFrom} - ${cert.validTo})`)
      }
      if (!cert.ca && !cert.checkIssued(cert)) {
        throw new Error(`certificate is neither a CA certificate nor self-signed (${cert.subject})`)
      }
    }
    certs.push(cert)
    cleanedBlocks.push(block.trim())
  }
  return { pem: cleanedBlocks.join('\n') + '\n', certs }
}

function parseKeys(value: unknown, path: string): PublicKeyRecord[] {
  const keys = array(value, path, 8).map((item, index) => {
    const at = path + '[' + String(index) + ']'
    const key = record(item, at)
    onlyKeys(key, at, ['keyId', 'publicKey'])
    return {
      keyId: string(key['keyId'], at + '.keyId', { max: 128 }),
      publicKey: string(key['publicKey'], at + '.publicKey', { max: 1024, pattern: /^[A-Za-z0-9+/]+={0,2}$/ }),
    }
  })
  if (keys.length === 0) fail(path, 'must pin at least one organisation key')
  return keys
}

function parseTlsCaDoc(value: unknown): EnterpriseTlsCaDocument {
  const doc = record(value, '$')
  onlyKeys(doc, '$', ['schema', 'version', 'server', 'organization', 'keys', 'caPem'])
  if (doc['schema'] !== TLS_CA_SCHEMA) fail('$.schema', 'must be ' + TLS_CA_SCHEMA)
  if (doc['version'] !== 1) fail('$.version', 'unsupported version; update DSMatrix')
  const serverRaw = httpUrl(doc['server'], '$.server')
  const parsedServer = new URL(serverRaw)
  if (parsedServer.pathname !== '/' || parsedServer.search !== '') {
    fail('$.server', 'must be an origin without a path')
  }
  if (parsedServer.protocol !== 'https:' && !(parsedServer.protocol === 'http:' && isLoopbackHost(parsedServer.hostname))) {
    fail('$.server', 'must use HTTPS (or loopback HTTP)')
  }
  const organization = record(doc['organization'], '$.organization')
  onlyKeys(organization, '$.organization', ['id', 'name'])
  const keys = parseKeys(doc['keys'], '$.keys')
  if (typeof doc['caPem'] !== 'string') fail('$.caPem', 'must be a string')
  let validatedPem: string
  try {
    validatedPem = parseAndValidateCaPem(doc['caPem']).pem
  } catch (err) {
    fail('$.caPem', err instanceof Error ? err.message : 'invalid CA PEM')
  }
  return {
    schema: TLS_CA_SCHEMA,
    version: 1,
    server: parsedServer.origin,
    organization: {
      id: string(organization['id'], '$.organization.id', { pattern: /^[\w.-]{1,128}$/ }),
      name: string(organization['name'], '$.organization.name', { max: 200 }),
    },
    keys,
    caPem: validatedPem,
  }
}

export function validateEnterpriseTlsCaDocument(value: unknown): Result<EnterpriseTlsCaDocument> {
  return asResult(() => parseTlsCaDoc(value))
}

export function verifyEnterpriseTlsCaBundle(
  signedDoc: unknown,
  options: {
    expectedServerOrigin: string
    pinnedKeys?: readonly PublicKeyRecord[]
    expectedFingerprint?: string
  },
): Result<EnterpriseTlsCaDocument> {
  let trustKeys: readonly PublicKeyRecord[]
  if (options.pinnedKeys !== undefined && options.pinnedKeys.length > 0) {
    trustKeys = options.pinnedKeys
  } else if (options.expectedFingerprint !== undefined) {
    if (!isSignedDocument(signedDoc)) {
      return { ok: false, path: '$', reason: 'must be a signed document' }
    }
    const payloadKeysResult = asResult(() => {
      const payload = record(signedDoc.payload, '$.payload')
      return parseKeys(payload['keys'], '$.payload.keys')
    })
    if (!payloadKeysResult.ok) return payloadKeysResult
    if (keyFingerprint(payloadKeysResult.value) !== options.expectedFingerprint) {
      return { ok: false, path: '$.payload.keys', reason: 'does not match expected check code' }
    }
    trustKeys = payloadKeysResult.value
  } else {
    return { ok: false, path: '$', reason: 'missing pinned keys or expected check code' }
  }

  const verified = verifyDocument(signedDoc, trustKeys)
  if (!verified.ok) return verified
  const validated = validateEnterpriseTlsCaDocument(verified.value)
  if (!validated.ok) return validated

  let expectedOrigin: string
  try {
    expectedOrigin = new URL(options.expectedServerOrigin).origin
  } catch {
    return { ok: false, path: '$.server', reason: 'invalid expected server origin' }
  }
  if (new URL(validated.value.server).origin !== expectedOrigin) {
    return { ok: false, path: '$.server', reason: 'does not match expected server origin' }
  }
  return validated
}
