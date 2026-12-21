import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Session } from 'electron'
import { dump, load } from 'js-yaml'

export type DesktopProxyMode = 'system' | 'direct' | 'custom'
export type DesktopPluginRegistryMode = 'auto' | 'npmmirror' | 'official' | 'custom'

export const NPMMIRROR_REGISTRY = 'https://registry.npmmirror.com/'
export const OFFICIAL_NPM_REGISTRY = 'https://registry.npmjs.org/'
export const DEFAULT_GITHUB_CONNECTION_TIMEOUT_MS = 15_000
export const DEFAULT_GIT_TRANSPORT_TIMEOUT_MS = 15_000
export const DEFAULT_PNPM_FETCH_TIMEOUT_MS = '30000'
export const DEFAULT_PNPM_FETCH_RETRIES = '1'

const LOOPBACK_NO_PROXY = ['localhost', '127.0.0.1', '::1', '[::1]'] as const
const PROXY_ENV_KEYS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'] as const
const PROXY_ENV_LOWER = new Set(['http_proxy', 'https_proxy', 'all_proxy'])
const NO_PROXY_LOWER = new Set(['no_proxy'])

export function normalizeDesktopProxyMode(value: unknown): DesktopProxyMode {
  if (value === 'direct' || value === 'custom') return value
  return 'system'
}

export function normalizePluginRegistryMode(value: unknown): DesktopPluginRegistryMode {
  if (value === 'npmmirror' || value === 'official' || value === 'custom') return value
  return 'auto'
}

function hasControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) return true
  }
  return false
}

export function normalizeDesktopProxyUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.length > 2048 || hasControlOrSpace(trimmed)) return undefined
  try {
    const parsed = new URL(trimmed)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.host === '') return undefined
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/u, '')
    if (parsed.username !== '' || parsed.password !== '') {
      const auth = parsed.password !== ''
        ? `${parsed.username}:${parsed.password}@`
        : `${parsed.username}@`
      return `${parsed.protocol}//${auth}${parsed.host}${path}`
    }
    return parsed.origin + path
  } catch {
    return undefined
  }
}

export function redactProxyUrlForDisplay(value: string | undefined): string | undefined {
  const normalized = normalizeDesktopProxyUrl(value)
  if (normalized === undefined) return undefined
  try {
    const parsed = new URL(normalized)
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/u, '')
    return parsed.origin + path
  } catch {
    return undefined
  }
}

export function normalizePluginRegistryUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.length > 2048 || hasControlOrSpace(trimmed)) return undefined
  try {
    const parsed = new URL(trimmed)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.host === '') return undefined
    if (!parsed.pathname.endsWith('/')) parsed.pathname += '/'
    return parsed.href
  } catch {
    return undefined
  }
}

export function redactPluginRegistryUrlForDisplay(value: string | undefined): string | undefined {
  const normalized = normalizePluginRegistryUrl(value)
  if (normalized === undefined) return undefined
  try {
    const parsed = new URL(normalized)
    return parsed.origin + parsed.pathname
  } catch {
    return undefined
  }
}

export function parseElectronProxyResult(raw: string): string | undefined {
  for (const part of raw.split(';')) {
    const trimmed = part.trim()
    if (trimmed === '' || /^DIRECT$/iu.test(trimmed)) continue
    const match = /^(PROXY|HTTP|HTTPS)\s+(\S+)$/iu.exec(trimmed)
    const kind = match?.[1]
    const hostPort = match?.[2]
    if (kind === undefined || hostPort === undefined) continue
    const scheme = kind.toUpperCase() === 'HTTPS' ? 'https://' : 'http://'
    const candidate = /^https?:\/\//iu.test(hostPort) ? hostPort : scheme + hostPort
    const normalized = normalizeDesktopProxyUrl(candidate)
    if (normalized !== undefined) return normalized
  }
  return undefined
}

function readEnvCaseInsensitive(env: NodeJS.ProcessEnv, targetKey: string): string | undefined {
  const lower = targetKey.toLowerCase()
  const upper = targetKey.toUpperCase()
  const direct = env[lower] ?? env[upper]
  if (direct !== undefined && direct.trim() !== '') return direct.trim()
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === lower && v !== undefined && v.trim() !== '') return v.trim()
  }
  return undefined
}

function mergeNoProxy(existing: string | undefined): string {
  const entries = (existing ?? '').split(/[,\s]+/u).map((entry) => entry.trim()).filter(Boolean)
  if (entries.includes('*')) return '*'
  const present = new Set(entries.map((entry) => entry.toLowerCase()))
  return [...entries, ...LOOPBACK_NO_PROXY.filter((entry) => !present.has(entry))].join(',')
}

function hasExplicitEnvProxy(env: NodeJS.ProcessEnv): boolean {
  return PROXY_ENV_KEYS.some((key) => readEnvCaseInsensitive(env, key) !== undefined)
}

function clearMatchingEnvKeys(
  out: Record<string, string | undefined>,
  baseEnv: NodeJS.ProcessEnv,
  lowerNames: ReadonlySet<string>,
): void {
  for (const key of Object.keys(baseEnv)) {
    if (lowerNames.has(key.toLowerCase())) out[key] = undefined
  }
}

export function runtimeNetworkEnv(options: {
  proxyMode: DesktopProxyMode
  proxyUrl?: string
  systemProxy?: string
  baseEnv: NodeJS.ProcessEnv
}): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {}
  if (readEnvCaseInsensitive(options.baseEnv, 'npm_config_fetch_timeout') === undefined) {
    out.npm_config_fetch_timeout = DEFAULT_PNPM_FETCH_TIMEOUT_MS
  }
  if (readEnvCaseInsensitive(options.baseEnv, 'npm_config_fetch_retries') === undefined) {
    out.npm_config_fetch_retries = DEFAULT_PNPM_FETCH_RETRIES
  }

  if (options.proxyMode === 'direct') {
    for (const key of PROXY_ENV_KEYS) out[key] = undefined
    clearMatchingEnvKeys(out, options.baseEnv, PROXY_ENV_LOWER)
    return out
  }

  const targetProxy = options.proxyMode === 'custom'
    ? normalizeDesktopProxyUrl(options.proxyUrl)
    : (hasExplicitEnvProxy(options.baseEnv) ? undefined : normalizeDesktopProxyUrl(options.systemProxy))
  if (targetProxy === undefined) return out

  const noProxy = mergeNoProxy(readEnvCaseInsensitive(options.baseEnv, 'no_proxy'))
  if (options.proxyMode === 'custom') {
    clearMatchingEnvKeys(out, options.baseEnv, PROXY_ENV_LOWER)
    out.ALL_PROXY = undefined
    out.all_proxy = undefined
  }
  clearMatchingEnvKeys(out, options.baseEnv, NO_PROXY_LOWER)
  out.HTTP_PROXY = targetProxy
  out.HTTPS_PROXY = targetProxy
  out.http_proxy = targetProxy
  out.https_proxy = targetProxy
  out.NO_PROXY = noProxy
  out.no_proxy = noProxy
  return out
}

export async function applySessionProxy(
  targetSession: Session,
  proxyMode: DesktopProxyMode,
  proxyUrl?: string,
): Promise<void> {
  if (proxyMode === 'direct') {
    await targetSession.setProxy({ mode: 'direct' })
    return
  }
  if (proxyMode === 'custom') {
    const normalized = normalizeDesktopProxyUrl(proxyUrl)
    if (normalized !== undefined) {
      const parsed = new URL(normalized)
      await targetSession.setProxy({
        mode: 'fixed_servers',
        proxyRules: `${parsed.protocol}//${parsed.host}`,
        proxyBypassRules: LOOPBACK_NO_PROXY.join(','),
      })
      return
    }
  }
  await targetSession.setProxy({ mode: 'system' })
}

function parseNpmrcRegistry(content: string): string | undefined {
  let found: string | undefined
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue
    const match = /^registry\s*=\s*(.+)$/iu.exec(line)
    const rawValue = match?.[1]
    if (rawValue === undefined) continue
    const unquoted = rawValue.trim().replace(/^["']|["']$/gu, '').trim()
    const normalized = normalizePluginRegistryUrl(unquoted)
    if (normalized !== undefined) found = normalized
  }
  return found
}

export function readUserNpmRegistry(userHome: string, profileDir?: string, env?: NodeJS.ProcessEnv): string | undefined {
  if (env !== undefined) {
    const envRegistry = normalizePluginRegistryUrl(readEnvCaseInsensitive(env, 'npm_config_registry'))
    if (envRegistry !== undefined) return envRegistry
  }
  const candidates = [
    ...(profileDir !== undefined ? [join(profileDir, '.npmrc')] : []),
    join(userHome, '.npmrc'),
  ]
  for (const file of candidates) {
    if (!existsSync(file)) continue
    try {
      const registry = parseNpmrcRegistry(readFileSync(file, 'utf8'))
      if (registry !== undefined) return registry
    } catch {
      // ignore unreadable .npmrc
    }
  }
  return undefined
}

export function isDeprecatedTaobaoRegistry(url: string | undefined): boolean {
  if (url === undefined) return false
  try {
    return new URL(url).hostname.toLowerCase() === 'registry.npm.taobao.org'
  } catch {
    return false
  }
}

export function isPublicNpmRegistry(url: string | undefined): boolean {
  if (url === undefined) return true
  const normalized = normalizePluginRegistryUrl(url)
  if (normalized === undefined) return false
  return normalized === OFFICIAL_NPM_REGISTRY || normalized === NPMMIRROR_REGISTRY || isDeprecatedTaobaoRegistry(normalized)
}

export function readExistingPluginManagerPatchConfig(profileDir: string, dshHome?: string): Record<string, unknown> {
  const patchFiles = [join(profileDir, 'cordis.patch.yml')]
  if (dshHome !== undefined && dshHome !== profileDir) {
    patchFiles.push(join(dshHome, 'cordis.patch.yml'))
  }
  let current: Record<string, unknown> = {}
  for (const patchFile of patchFiles) {
    if (!existsSync(patchFile)) continue
    try {
      const parsed = load(readFileSync(patchFile, 'utf8'))
      if (!Array.isArray(parsed)) continue
      const walk = (entries: unknown[]): void => {
        for (const entry of entries) {
          if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
          const row = entry as { id?: unknown; insert?: unknown; config?: unknown }
          if (Array.isArray(row.insert)) walk(row.insert)
          if (row.id === 'plugin-manager' && row.config !== null && typeof row.config === 'object' && !Array.isArray(row.config)) {
            current = { ...(row.config as Record<string, unknown>) }
          }
          if (Array.isArray(row.config)) walk(row.config)
        }
      }
      walk(parsed)
    } catch {
      // ignore malformed patch file
    }
  }
  return current
}

export function buildPluginManagerOverlayConfig(options: {
  enterpriseActive: boolean
  chinese: boolean
  registryMode: DesktopPluginRegistryMode
  registryUrl?: string
  userNpmRegistry?: string
  existingConfig?: Record<string, unknown>
}): Record<string, unknown> | undefined {
  if (options.enterpriseActive) return undefined
  const existing = options.existingConfig ?? {}
  const next: Record<string, unknown> = { ...existing }
  if (typeof next.githubConnectionTimeoutMs !== 'number') {
    next.githubConnectionTimeoutMs = DEFAULT_GITHUB_CONNECTION_TIMEOUT_MS
  }
  if (typeof next.gitTransportTimeoutMs !== 'number') {
    next.gitTransportTimeoutMs = DEFAULT_GIT_TRANSPORT_TIMEOUT_MS
  }

  if (options.registryMode === 'npmmirror') {
    next.registry = NPMMIRROR_REGISTRY
    next.fallbackRegistries = [OFFICIAL_NPM_REGISTRY]
  } else if (options.registryMode === 'official') {
    next.registry = OFFICIAL_NPM_REGISTRY
    next.fallbackRegistries = [NPMMIRROR_REGISTRY]
  } else if (options.registryMode === 'custom') {
    const normalized = normalizePluginRegistryUrl(options.registryUrl)
    if (normalized !== undefined) {
      next.registry = normalized
      next.fallbackRegistries = []
    }
  } else {
    const hasExistingRegistry = typeof next.registry === 'string' && next.registry.trim() !== ''
    const deprecatedTaobao = isDeprecatedTaobaoRegistry(options.userNpmRegistry)
    const shouldPreferMirror = deprecatedTaobao
      || (options.chinese && !hasExistingRegistry && isPublicNpmRegistry(options.userNpmRegistry))
    if (shouldPreferMirror) {
      next.registry = NPMMIRROR_REGISTRY
      next.fallbackRegistries = [OFFICIAL_NPM_REGISTRY]
    }
  }
  return next
}

export function renderRuntimeNetworkPatchYaml(config: Record<string, unknown>): string {
  return '# Generated by DSMatrix on launch; do not edit.\n' + dump([{ id: 'plugin-manager', config }], { lineWidth: -1 })
}

export function networkProxySignature(
  mode: DesktopProxyMode,
  proxyUrl?: string,
  systemProxy?: string,
): string {
  if (mode === 'direct') return 'direct'
  if (mode === 'custom') return 'custom:' + (normalizeDesktopProxyUrl(proxyUrl) ?? '')
  return 'system:' + (normalizeDesktopProxyUrl(systemProxy) ?? '')
}

export function pluginRegistrySignature(
  mode: DesktopPluginRegistryMode,
  registryUrl?: string,
): string {
  if (mode === 'custom') return 'custom:' + (normalizePluginRegistryUrl(registryUrl) ?? '')
  return mode
}

export function writeRuntimeNetworkOverlayPatch(clientHome: string, config: Record<string, unknown>): string {
  const file = join(clientHome, 'desktop-runtime-network.patch.yml')
  const content = renderRuntimeNetworkPatchYaml(config)
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${String(process.pid)}.tmp`
  writeFileSync(temporary, content, { mode: 0o600 })
  try {
    renameSync(temporary, file)
  } catch {
    try {
      rmSync(file, { force: true })
      renameSync(temporary, file)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
  }
  return file
}

export function removeRuntimeNetworkOverlayPatch(clientHome: string): void {
  rmSync(join(clientHome, 'desktop-runtime-network.patch.yml'), { force: true })
}
