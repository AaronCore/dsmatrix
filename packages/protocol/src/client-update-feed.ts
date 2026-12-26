import { createPublicKey, sign, verify, createPrivateKey, type KeyObject } from 'node:crypto'
import { canonicalJson, keyIdFor, type PublicKeyRecord } from './signing.ts'
import { asResult, fail, httpUrl, isoTimestamp, onlyKeys, record, string, type Result } from './validation.ts'

export interface ClientUpdateFeedPlatformEntry {
  url: string
  sha256?: string
}

export interface ClientUpdateFeedPayload {
  version: string
  pubDate?: string
  notes?: string
  platforms: Record<string, ClientUpdateFeedPlatformEntry>
  server?: string
  organizationId?: string
  revision?: number
  issuedAt?: string
}

export interface ClientUpdateFeedSignature {
  alg: 'ed25519'
  keyId: string
  value: string
}

export interface SignedClientUpdateFeed extends ClientUpdateFeedPayload {
  signature: ClientUpdateFeedSignature
}

export function signClientUpdateFeed(
  payload: ClientUpdateFeedPayload,
  privateKeyInput: string | KeyObject,
  keyId?: string,
): SignedClientUpdateFeed {
  const privateKey = typeof privateKeyInput === 'string' ? createPrivateKey(privateKeyInput) : privateKeyInput
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('organisation keys must be Ed25519')
  const rest: Record<string, unknown> = { ...payload }
  delete rest['signature']
  const value = sign(null, Buffer.from(canonicalJson(rest), 'utf8'), privateKey).toString('base64')
  const resolvedKeyId = keyId ?? keyIdFor(createPublicKey(privateKey))
  return {
    ...(rest as unknown as ClientUpdateFeedPayload),
    signature: { alg: 'ed25519', keyId: resolvedKeyId, value },
  }
}

function parseSignature(raw: unknown): ClientUpdateFeedSignature {
  const sig = record(raw, '$.signature')
  onlyKeys(sig, '$.signature', ['alg', 'keyId', 'value'])
  if (sig['alg'] !== 'ed25519') fail('$.signature.alg', 'must be ed25519')
  return {
    alg: 'ed25519',
    keyId: string(sig['keyId'], '$.signature.keyId', { max: 128 }),
    value: string(sig['value'], '$.signature.value', { max: 512, pattern: /^[A-Za-z0-9+/]+={0,2}$/ }),
  }
}

function parseFeedPayload(raw: Record<string, unknown>): ClientUpdateFeedPayload {
  onlyKeys(raw, '$', ['version', 'pubDate', 'notes', 'platforms', 'server', 'organizationId', 'revision', 'issuedAt'])
  const version = string(raw['version'], '$.version', { max: 64 })
  const platformsRaw = record(raw['platforms'], '$.platforms')
  const platforms: Record<string, ClientUpdateFeedPlatformEntry> = {}
  for (const [key, entryRaw] of Object.entries(platformsRaw)) {
    const entry = record(entryRaw, '$.platforms.' + key)
    onlyKeys(entry, '$.platforms.' + key, ['url', 'sha256'])
    const entryUrl = httpUrl(entry['url'], '$.platforms.' + key + '.url')
    const entrySha = entry['sha256'] === undefined
      ? undefined
      : string(entry['sha256'], '$.platforms.' + key + '.sha256', { max: 64, pattern: /^[0-9a-f]{64}$/iu }).toLowerCase()
    platforms[key] = entrySha === undefined ? { url: entryUrl } : { url: entryUrl, sha256: entrySha }
  }
  const result: ClientUpdateFeedPayload = { version, platforms }
  if (raw['pubDate'] !== undefined) result.pubDate = string(raw['pubDate'], '$.pubDate', { max: 64 })
  if (raw['notes'] !== undefined) {
    result.notes = string(raw['notes'], '$.notes', { max: 65_536 })
  }
  if (raw['server'] !== undefined) {
    const serverUrl = httpUrl(raw['server'], '$.server')
    const parsedServer = new URL(serverUrl)
    if (parsedServer.pathname !== '/' || parsedServer.search !== '') {
      fail('$.server', 'must be an origin without a path')
    }
    result.server = parsedServer.origin
  }
  if (raw['organizationId'] !== undefined) {
    result.organizationId = string(raw['organizationId'], '$.organizationId', { max: 128 })
  }
  if (raw['revision'] !== undefined) {
    if (typeof raw['revision'] !== 'number' || !Number.isSafeInteger(raw['revision']) || raw['revision'] < 0) {
      fail('$.revision', 'must be a non-negative integer')
    }
    result.revision = raw['revision']
  }
  if (raw['issuedAt'] !== undefined) {
    result.issuedAt = isoTimestamp(raw['issuedAt'], '$.issuedAt')
  }
  return result
}

export function verifyClientUpdateFeed(
  value: unknown,
  trusted: readonly PublicKeyRecord[],
): Result<ClientUpdateFeedPayload> {
  const parsed = asResult(() => {
    const doc = record(value, '$')
    if (!Object.hasOwn(doc, 'signature')) fail('$.signature', 'is required')
    const signature = parseSignature(doc['signature'])
    const rest: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(doc)) {
      if (k !== 'signature') rest[k] = v
    }
    const payload = parseFeedPayload(rest)
    return { signature, rest, payload }
  })
  if (!parsed.ok) return parsed
  const { signature, rest, payload } = parsed.value
  const pinned = trusted.find(key => key.keyId === signature.keyId)
  if (pinned === undefined) return { ok: false, path: '$.signature.keyId', reason: 'is not a pinned organisation key' }
  let publicKey: KeyObject
  try {
    publicKey = createPublicKey({ key: Buffer.from(pinned.publicKey, 'base64'), format: 'der', type: 'spki' })
  } catch {
    return { ok: false, path: '$.signature.keyId', reason: 'the pinned key is not a valid public key' }
  }
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    return { ok: false, path: '$.signature.keyId', reason: 'the pinned key must be Ed25519' }
  }
  if (keyIdFor(publicKey) !== pinned.keyId) return { ok: false, path: '$.signature.keyId', reason: 'the pinned key does not match its id' }
  let valid = false
  try {
    valid = verify(null, Buffer.from(canonicalJson(rest), 'utf8'), publicKey, Buffer.from(signature.value, 'base64'))
  } catch {
    valid = false
  }
  return valid ? { ok: true, value: payload } : { ok: false, path: '$.signature.value', reason: 'does not verify' }
}
