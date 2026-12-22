/**
 * Pure-Node helpers for enterprise custom root CA distribution, verification,
 * and Node.js subprocess TLS trust environment injection.
 * @module dsmatrix/enterprise/tls-ca
 */

import { X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { join } from 'node:path'
import * as tls from 'node:tls'
import { API, parseAndValidateCaPem } from '@dsmatrix/protocol'

export const ENTERPRISE_CA_FILE = 'ca.pem'
export const MERGED_EXTRA_CA_FILE = 'merged-extra-ca.pem'
const MAX_TLS_CA_RESPONSE_BYTES = 512 * 1024
const MAX_EXISTING_CA_BUNDLE_BYTES = 8 * 1024 * 1024
const MAX_CHAIN_DEPTH = 8

const TLS_CERT_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_CERT_AUTHORITY_INVALID',
  'ERR_CERT_COMMON_NAME_INVALID',
  'ERR_CERT_DATE_INVALID',
  'ERR_CERT_INVALID',
])

const TLS_CERT_MESSAGE_RE = /self[- ]signed certificate|unable to verify the first certificate|unable to get local issuer certificate|certificate authority invalid|ERR_CERT_|CERT_HAS_EXPIRED|UNABLE_TO_GET_ISSUER_CERT/iu

export interface ActiveEnterpriseCa {
  serverOrigin: string
  path: string
  pem: string
  certs: X509Certificate[]
  source: 'managed' | 'user'
}

export interface EnterpriseCaChange {
  serverOrigin: string
  path: string
  pem: string
  certs: X509Certificate[]
  source: 'managed' | 'user'
}

export function normalizeTlsHost(host: string): string {
  const cleaned = host.trim().toLowerCase()
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
    return cleaned.slice(1, -1)
  }
  return cleaned
}

export function readEnterpriseCaPemFile(
  filePath: string,
): { ok: true; pem: string; certs: X509Certificate[] } | { ok: false; reason: string } | undefined {
  if (!existsSync(filePath)) return undefined
  let info
  try {
    info = statSync(filePath)
  } catch (err) {
    return {
      ok: false,
      reason: (err as NodeJS.ErrnoException).code === 'EACCES'
        ? 'cannot be read (permission denied)'
        : 'cannot be read',
    }
  }
  if (!info.isFile()) {
    return { ok: false, reason: 'CA PEM path is not a regular file' }
  }
  if (info.size > MAX_TLS_CA_RESPONSE_BYTES) {
    return { ok: false, reason: 'CA PEM file exceeds size limit' }
  }
  let raw: string
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch (err) {
    return {
      ok: false,
      reason: (err as NodeJS.ErrnoException).code === 'EACCES'
        ? 'cannot be read (permission denied)'
        : 'cannot be read',
    }
  }
  try {
    const parsed = parseAndValidateCaPem(raw)
    return { ok: true, pem: parsed.pem, certs: parsed.certs }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'invalid CA PEM' }
  }
}

export function resolveActiveEnterpriseCa(
  managedDir: string,
  enterpriseRoot: string,
): { path: string; pem: string; certs: X509Certificate[]; source: 'managed' | 'user' } | { invalid: string } | undefined {
  const managedPath = join(managedDir, ENTERPRISE_CA_FILE)
  const managed = readEnterpriseCaPemFile(managedPath)
  if (managed !== undefined) {
    if (!managed.ok) return { invalid: managed.reason }
    return { path: managedPath, pem: managed.pem, certs: managed.certs, source: 'managed' }
  }
  const userPath = join(enterpriseRoot, ENTERPRISE_CA_FILE)
  const user = readEnterpriseCaPemFile(userPath)
  if (user !== undefined && user.ok) {
    return { path: userPath, pem: user.pem, certs: user.certs, source: 'user' }
  }
  return undefined
}

export function writeUserEnterpriseCa(enterpriseRoot: string, pem: string): string {
  const validated = parseAndValidateCaPem(pem).pem
  mkdirSync(enterpriseRoot, { recursive: true, mode: 0o700 })
  const target = join(enterpriseRoot, ENTERPRISE_CA_FILE)
  const temporary = `${target}.${String(process.pid)}.tmp`
  writeFileSync(temporary, validated, { mode: 0o600 })
  renameSync(temporary, target)
  return target
}

export function removeUserEnterpriseCa(enterpriseRoot: string): void {
  rmSync(join(enterpriseRoot, ENTERPRISE_CA_FILE), { force: true })
  rmSync(join(enterpriseRoot, MERGED_EXTRA_CA_FILE), { force: true })
}

function readEnvCaseInsensitive(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const direct = env[name]
  if (direct !== undefined && direct.trim() !== '') return direct.trim()
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === lower && v !== undefined && v.trim() !== '') return v.trim()
  }
  return undefined
}

function isWithinNoProxy(hostname: string, rawNoProxy: string | undefined): boolean {
  if (rawNoProxy === undefined || rawNoProxy.trim() === '') return false
  const target = normalizeTlsHost(hostname)
  for (const token of rawNoProxy.split(/[,\s]+/u)) {
    const entry = normalizeTlsHost(token)
    if (entry === '') continue
    if (entry === '*') return true
    if (entry.startsWith('.') && (target === entry.slice(1) || target.endsWith(entry))) return true
    if (target === entry || target.endsWith('.' + entry)) return true
  }
  return false
}

function readLooseCaBundlePem(filePath: string): string {
  const info = statSync(filePath)
  if (!info.isFile() || info.size > MAX_EXISTING_CA_BUNDLE_BYTES) {
    throw new Error(`existing NODE_EXTRA_CA_CERTS exceeds ${String(MAX_EXISTING_CA_BUNDLE_BYTES)} bytes`)
  }
  const raw = readFileSync(filePath, 'utf8')
  if (Buffer.byteLength(raw, 'utf8') > MAX_EXISTING_CA_BUNDLE_BYTES) {
    throw new Error(`existing NODE_EXTRA_CA_CERTS exceeds ${String(MAX_EXISTING_CA_BUNDLE_BYTES)} bytes`)
  }
  if (!raw.includes('-----BEGIN CERTIFICATE-----') || !raw.includes('-----END CERTIFICATE-----')) {
    throw new Error('existing NODE_EXTRA_CA_CERTS contains no PEM certificate block')
  }
  return raw
}

export function buildNodeCaEnv(
  baseEnv: NodeJS.ProcessEnv,
  enterpriseCaPath: string | undefined,
  enterpriseRoot: string,
  options?: { onWarn?: (message: string) => void },
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {}
  if (readEnvCaseInsensitive(baseEnv, 'NODE_USE_SYSTEM_CA') === undefined) {
    out['NODE_USE_SYSTEM_CA'] = '1'
  }
  if (enterpriseCaPath === undefined || enterpriseCaPath.trim() === '') {
    return out
  }
  for (const key of Object.keys(baseEnv)) {
    if (key.toLowerCase() === 'node_extra_ca_certs' && key !== 'NODE_EXTRA_CA_CERTS') {
      out[key] = undefined
    }
  }
  const existing = readEnvCaseInsensitive(baseEnv, 'NODE_EXTRA_CA_CERTS')
  if (existing === undefined || existing === enterpriseCaPath) {
    out['NODE_EXTRA_CA_CERTS'] = enterpriseCaPath
    return out
  }
  try {
    const existingRaw = readLooseCaBundlePem(existing)
    const enterpriseParsed = readEnterpriseCaPemFile(enterpriseCaPath)
    if (enterpriseParsed === undefined || !enterpriseParsed.ok) {
      throw new Error(enterpriseParsed?.reason ?? 'enterprise CA file not found')
    }
    const enterprisePem = enterpriseParsed.pem
    const merged = existingRaw.trimEnd() + '\n\n' + enterprisePem.trimEnd() + '\n'
    mkdirSync(enterpriseRoot, { recursive: true, mode: 0o700 })
    const mergedPath = join(enterpriseRoot, MERGED_EXTRA_CA_FILE)
    const temporary = `${mergedPath}.${String(process.pid)}.tmp`
    writeFileSync(temporary, merged, { mode: 0o600 })
    renameSync(temporary, mergedPath)
    out['NODE_EXTRA_CA_CERTS'] = mergedPath
  } catch (err) {
    const warn = options?.onWarn ?? ((msg: string) => { console.warn(msg) })
    warn(`failed to merge existing NODE_EXTRA_CA_CERTS (${existing}), using enterprise CA only: ${err instanceof Error ? err.message : String(err)}`)
    out['NODE_EXTRA_CA_CERTS'] = enterpriseCaPath
  }
  return out
}

function isWithinValidity(cert: X509Certificate, nowMs: number): boolean {
  const from = cert.validFromDate.getTime()
  const to = cert.validToDate.getTime()
  return Number.isFinite(from) && Number.isFinite(to) && nowMs >= from && nowMs <= to
}

function matchesHost(cert: X509Certificate, rawHost: string): boolean {
  const cleanHost = normalizeTlsHost(rawHost)
  if (cleanHost === '') return false
  if (isIP(cleanHost) !== 0) {
    return cert.checkIP(cleanHost) !== undefined
  }
  return cert.checkHost(cleanHost) !== undefined
}

export function verifyPeerCertificateAgainstCa(input: {
  hostname: string
  peerCertPem: string
  issuerChainPems?: readonly string[]
  trustedCaCerts: readonly X509Certificate[]
  now?: Date
}): boolean {
  if (input.trustedCaCerts.length === 0) return false
  const nowMs = (input.now ?? new Date()).getTime()
  let leaf: X509Certificate
  try {
    leaf = new X509Certificate(input.peerCertPem)
  } catch {
    return false
  }
  if (!isWithinValidity(leaf, nowMs)) return false
  if (!matchesHost(leaf, input.hostname)) return false

  const trustedFingerprints = new Set(input.trustedCaCerts.map(cert => cert.fingerprint256))
  if (trustedFingerprints.has(leaf.fingerprint256)) return true

  const intermediates: X509Certificate[] = []
  for (const pem of input.issuerChainPems ?? []) {
    try {
      const cert = new X509Certificate(pem)
      if (cert.ca && isWithinValidity(cert, nowMs)) intermediates.push(cert)
    } catch {
      // Skip malformed intermediate entries; chain verification still fails closed below.
    }
  }
  const validRoots = input.trustedCaCerts.filter(cert => cert.ca && isWithinValidity(cert, nowMs))

  const visited = new Set<string>([leaf.fingerprint256])
  const walk = (current: X509Certificate, depth: number): boolean => {
    if (depth >= MAX_CHAIN_DEPTH) return false
    for (const root of validRoots) {
      if (current.checkIssued(root) && current.verify(root.publicKey)) return true
    }
    for (const parent of intermediates) {
      if (visited.has(parent.fingerprint256)) continue
      if (current.checkIssued(parent) && current.verify(parent.publicKey)) {
        visited.add(parent.fingerprint256)
        if (walk(parent, depth + 1)) return true
      }
    }
    return false
  }
  return walk(leaf, 0)
}

export function isTlsCertificateError(error: unknown): boolean {
  const seen = new Set<unknown>()
  let current: unknown = error
  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current)
    if (typeof current === 'object') {
      const obj = current as { code?: unknown; message?: unknown; cause?: unknown }
      if (typeof obj.code === 'string' && TLS_CERT_ERROR_CODES.has(obj.code)) return true
      if (typeof obj.message === 'string' && TLS_CERT_MESSAGE_RE.test(obj.message)) return true
      current = obj.cause
      continue
    }
    if (typeof current === 'string' && TLS_CERT_MESSAGE_RE.test(current)) return true
    break
  }
  return false
}

function openConnectTunnel(
  proxyUrl: URL,
  targetHost: string,
  targetPort: number,
  deadlineMs: number,
): Promise<import('node:net').Socket> {
  return new Promise((resolve, reject) => {
    const remaining = Math.max(1, deadlineMs - Date.now())
    const proxyHeaders: Record<string, string> = { host: `${targetHost}:${String(targetPort)}` }
    if (proxyUrl.username !== '' || proxyUrl.password !== '') {
      const creds = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`
      proxyHeaders['proxy-authorization'] = 'Basic ' + Buffer.from(creds, 'utf8').toString('base64')
    }
    const reqFn = proxyUrl.protocol === 'https:' ? httpsRequest : httpRequest
    const req = reqFn({
      hostname: proxyUrl.hostname,
      port: proxyUrl.port || (proxyUrl.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: `${targetHost}:${String(targetPort)}`,
      headers: proxyHeaders,
    })
    const timer = setTimeout(() => {
      req.destroy(new Error('TLS CA bootstrap proxy tunnel timed out'))
    }, remaining)
    timer.unref?.()
    const clear = () => { clearTimeout(timer) }
    req.once('connect', (res, socket) => {
      clear()
      if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
        socket.destroy()
        reject(new Error(`proxy CONNECT failed with HTTP ${String(res.statusCode ?? 0)}`))
        return
      }
      resolve(socket)
    })
    req.once('error', (err) => {
      clear()
      reject(err)
    })
    req.end()
  })
}

export function fetchSignedTlsCaUntrusted(
  serverOrigin: string,
  timeoutMs = 15_000,
): Promise<{ status: number; body?: unknown }> {
  const target = new URL(API.tlsCa, serverOrigin)
  if (target.protocol !== 'https:') {
    return Promise.reject(new Error('TLS CA bootstrap requires HTTPS origin'))
  }
  const deadlineMs = Date.now() + timeoutMs
  const envProxy = readEnvCaseInsensitive(process.env, 'HTTPS_PROXY') ?? readEnvCaseInsensitive(process.env, 'ALL_PROXY')
  const noProxy = readEnvCaseInsensitive(process.env, 'NO_PROXY')
  let proxyUrl: URL | undefined
  if (envProxy !== undefined && !isWithinNoProxy(target.hostname, noProxy)) {
    try {
      const parsed = new URL(envProxy)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') proxyUrl = parsed
    } catch {
      proxyUrl = undefined
    }
  }
  const runRequest = async (): Promise<{ status: number; body?: unknown }> => {
    const port = Number(target.port || '443')
    const tunnelSocket = proxyUrl !== undefined
      ? await openConnectTunnel(proxyUrl, normalizeTlsHost(target.hostname), port, deadlineMs)
      : undefined
    return await new Promise((resolve, reject) => {
      const remaining = Math.max(1, deadlineMs - Date.now())
      let settled = false
      const normalizedHost = normalizeTlsHost(target.hostname)
      const req = httpsRequest({
        protocol: 'https:',
        hostname: normalizedHost,
        port,
        path: target.pathname + target.search,
        method: 'GET',
        rejectUnauthorized: false,
        headers: { accept: 'application/json', host: target.host },
        ...(tunnelSocket !== undefined ? { socket: tunnelSocket, ...(isIP(normalizedHost) === 0 ? { servername: normalizedHost } : {}), agent: false } : {}),
      }, (res) => {
        const status = res.statusCode ?? 0
        const chunks: Buffer[] = []
        let total = 0
        res.on('data', (chunk: Buffer) => {
          total += chunk.length
          if (total > MAX_TLS_CA_RESPONSE_BYTES) {
            req.destroy(new Error('TLS CA response exceeds size limit'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          const text = Buffer.concat(chunks).toString('utf8')
          let body: unknown
          try {
            body = text === '' ? undefined : JSON.parse(text)
          } catch {
            body = undefined
          }
          resolve({ status, body })
        })
        res.on('error', (err) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(err)
        })
      })
      const timer = setTimeout(() => {
        req.destroy(new Error('TLS CA bootstrap request timed out'))
      }, remaining)
      timer.unref?.()
      req.on('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        tunnelSocket?.destroy()
        reject(err)
      })
      req.end()
    })
  }
  return runRequest()
}

function defaultAndExtraCas(caPem: string): string[] {
  const getCas = (tls as unknown as { getCACertificates?: (type?: string) => string[] }).getCACertificates
  const base = typeof getCas === 'function' ? getCas('default') : [...tls.rootCertificates]
  return [...base, caPem]
}

const MAX_NODE_CA_CACHE = 8
const MAX_CA_FETCH_BODY_BYTES = 32 * 1024 * 1024
const secureContextCache = new Map<string, tls.SecureContext>()

function getOrCreateSecureContext(caPem: string): tls.SecureContext {
  const cached = secureContextCache.get(caPem)
  if (cached !== undefined) {
    secureContextCache.delete(caPem)
    secureContextCache.set(caPem, cached)
    return cached
  }
  const ctx = tls.createSecureContext({ ca: defaultAndExtraCas(caPem) })
  if (secureContextCache.size >= MAX_NODE_CA_CACHE) {
    const oldest = secureContextCache.keys().next().value
    if (oldest !== undefined) secureContextCache.delete(oldest)
  }
  secureContextCache.set(caPem, ctx)
  return ctx
}

export function createNodeCaFetch(caPem: string, maxBodyBytes = MAX_CA_FETCH_BODY_BYTES): typeof fetch {
  const secureContext = getOrCreateSecureContext(caPem)
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const isReqObj = typeof input === 'object' && !(input instanceof URL)
    const rawUrl = input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url
    const target = new URL(rawUrl)
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      throw new Error(`unsupported protocol for enterprise CA fetch: ${target.protocol}`)
    }
    const method = (init?.method ?? (isReqObj ? input.method : undefined) ?? 'GET').toUpperCase()
    const headersObj = new Headers(isReqObj ? input.headers : undefined)
    if (init?.headers !== undefined) {
      new Headers(init.headers).forEach((value, key) => { headersObj.set(key, value) })
    }
    const headers: Record<string, string> = {}
    headersObj.forEach((value, key) => { headers[key] = value })

    let bodyBuf: Buffer | undefined
    const rawBody = init?.body
    if (typeof rawBody === 'string') bodyBuf = Buffer.from(rawBody, 'utf8')
    else if (rawBody instanceof URLSearchParams) {
      bodyBuf = Buffer.from(rawBody.toString(), 'utf8')
      if (!headersObj.has('content-type')) headers['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8'
    } else if (rawBody instanceof Uint8Array) {
      bodyBuf = Buffer.from(rawBody)
    } else if (rawBody instanceof ArrayBuffer) {
      bodyBuf = Buffer.from(rawBody)
    } else if (rawBody !== undefined && rawBody !== null) {
      bodyBuf = Buffer.from(String(rawBody), 'utf8')
    } else if (isReqObj && input.body !== null) {
      bodyBuf = Buffer.from(await input.arrayBuffer())
    }
    if (bodyBuf !== undefined && !headersObj.has('content-length')) {
      headers['content-length'] = String(bodyBuf.byteLength)
    }

    return await new Promise<Response>((resolve, reject) => {
      let settled = false
      const settleError = (error: unknown): void => {
        if (settled) return
        settled = true
        reject(error)
      }
      const requestFn = target.protocol === 'https:' ? httpsRequest : httpRequest
      const req = requestFn(target, {
        method,
        headers,
        agent: false,
        ...(target.protocol === 'https:' ? { secureContext, rejectUnauthorized: true } : {}),
        ...(init?.signal ? { signal: init.signal } : {}),
      }, (res) => {
        const chunks: Buffer[] = []
        let totalBytes = 0
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.byteLength
          if (totalBytes > maxBodyBytes) {
            const err = new Error(`enterprise CA fetch response exceeded ${String(maxBodyBytes)} bytes`)
            res.destroy(err)
            req.destroy(err)
            settleError(err)
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          if (settled) return
          settled = true
          const responseHeaders = new Headers()
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) responseHeaders.append(k, item)
            } else if (v !== undefined) {
              responseHeaders.set(k, v)
            }
          }
          const status = res.statusCode ?? 200
          const payload = status === 204 || status === 304 || method === 'HEAD' ? null : Buffer.concat(chunks, totalBytes)
          resolve(new Response(payload, { status, statusText: res.statusMessage ?? '', headers: responseHeaders }))
        })
        res.on('error', settleError)
      })
      req.on('error', settleError)
      if (bodyBuf !== undefined) req.write(bodyBuf)
      req.end()
    })
  }
  return impl as typeof fetch
}
