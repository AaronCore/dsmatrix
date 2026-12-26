import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isValidPluginPackageName } from '@dsmatrix/protocol'
import yaml from 'js-yaml'
import type { LegacyImportDetection, LegacyImportScope, LegacySourceCandidate, LegacySourceKind, RemovedLegacyPluginEntry } from '../../shared/legacy-import.ts'
import { removeSymlinkOnly, writeAtomicFile } from '../atomic-file.ts'
import { migrateWebProfileToDesktop } from './web-to-desktop.ts'
import { LOCKED_PATCH_IDS, POLICY_PLUGIN_ID, WORKBENCH_PLUGIN_ID } from '../enterprise/reconcile.ts'
import { createClientSettingsStore, type ClientSettings } from '../client-settings.ts'

class YamlTaggedJs {
  readonly tag: '!js' | 'tag:yaml.org,2002:js'
  readonly kind: 'scalar' | 'mapping' | 'sequence'
  readonly value: unknown

  constructor(tag: '!js' | 'tag:yaml.org,2002:js', kind: 'scalar' | 'mapping' | 'sequence', value: unknown) {
    this.tag = tag
    this.kind = kind
    this.value = value
  }
}

const MIGRATION_PATCH_SCHEMA = yaml.DEFAULT_SCHEMA.extend(
  (['!js', 'tag:yaml.org,2002:js'] as const).flatMap((tag) =>
    (['scalar', 'mapping', 'sequence'] as const).map(
      (kind) =>
        new yaml.Type(tag, {
          kind,
          construct: (data: unknown) => new YamlTaggedJs(tag, kind, kind === 'scalar' ? String(data ?? '') : data),
          instanceOf: YamlTaggedJs,
          predicate: (obj: unknown) => obj instanceof YamlTaggedJs && obj.tag === tag && obj.kind === kind,
          represent: (obj: unknown) => (obj as YamlTaggedJs).value,
        }),
    ),
  ),
)

export const PENDING_LEGACY_IMPORT_FILE = '.pending-legacy-import.json'
export const PENDING_PLUGIN_REINSTALL_FILE = '.pending-legacy-plugin-reinstall.json'
export const REMOVED_PLUGINS_FILE = '.legacy-import-removed-plugins.json'

const LEGACY_CLIENT_DIR_NAME = '.bruc3van-dsh-desktop'
const LEGACY_SHARED_DSH_NAME = '.dsh'
const LEGACY_PRESET_URL = 'https://bruc3van.com/dsh-plugins/index.json'
const NEW_PRESET_URL = 'https://dsh-market-pro.com/index.json'
const LEGACY_MARKET_MARKER = '.dsh-desktop-market.json'
const NEW_MARKET_MARKER = '.dsmatrix-market.json'
const LEGACY_MARKET_OWNER = 'dsh-desktop'
const NEW_MARKET_OWNER = 'dsmatrix'
const LEGACY_WEB_MARKER = '.dsh-desktop-migrated-from-web.json'
const NEW_WEB_MARKER = '.dsmatrix-migrated-from-web.json'
const LEGACY_LEDGER_FILE = '.dsh-desktop-pro-managed.json'
const LEGACY_SKILL_MARKER = '.dsh-desktop-pro-managed'
const LEGACY_GATEWAY_CREDENTIAL = 'DSH_ORG_GATEWAY_KEY'
const BUNDLED_MARKET_NAME = 'dsh-market-pro'
const ENTERPRISE_BUILTINS = new Set([
  'dsh-desktop-pro-policy', 'dsh-desktop-workbench', POLICY_PLUGIN_ID, WORKBENCH_PLUGIN_ID, BUNDLED_MARKET_NAME,
])
const ENTERPRISE_PATCH_IDS = new Set([...LOCKED_PATCH_IDS, ...ENTERPRISE_BUILTINS, 'mcp-manager'])
const LEGACY_MANAGED_BLOCK_RE = /(?:^|\n)# --- dsh-desktop-pro managed [\s\S]*?# --- end dsh-desktop-pro managed ---\n?/g

const TOP_LEVEL_SKIPS = new Set([
  'dsh-runtimes',
  'node_modules',
  '.pnpm-store',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'enrollment.json',
  'state.json',
  'session',
  'enterprise-locked.patch.yml',
  'cache',
  'tmp',
  'logs',
  'lock',
  '.DS_Store',
  '.dsh-desktop-preset.json',
])

const PROFILES_SKIPS = new Set([
  'node_modules',
  '.pnpm-store',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  '.plugin-manager',
  'lock',
  '.DS_Store',
])

const SETTINGS_WHITELIST = [
  'networkProxyMode',
  'networkProxyUrl',
  'pluginRegistryMode',
  'pluginRegistryUrl',
  'trayIconEnabled',
  'agentPythonSource',
  'agentRuntimeAutoImportDisabled',
  'bundledMarketDisabled',
  'macFolderAccessHintDismissed',
] as const satisfies readonly (keyof ClientSettings)[]

export type { LegacyImportDetection, LegacyImportScope, LegacySourceCandidate, LegacySourceKind, RemovedLegacyPluginEntry }

export interface PendingLegacyImport {
  readonly scope: LegacyImportScope
  readonly sourceDataDir?: string
  readonly requestedAt: string
  readonly settingsOnly?: boolean
}

export function legacyTargetHome(clientHome: string, scope: LegacyImportScope): string {
  return scope === 'enterprise' ? join(clientHome, 'enterprise') : clientHome
}

export interface LegacyImportResult {
  readonly importedData: boolean
  readonly sourceDataDir: string | null
  readonly targetDshHome: string
  readonly backupDir: string | null
  readonly pendingPluginReinstalls: readonly string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isRuntimeLockDir(relParts: readonly string[]): boolean {
  if (relParts.length === 0) return true
  if (relParts[0] === 'profiles' && relParts.length <= 2) return true
  if (relParts[0] === 'sessions' && relParts.length <= 2) return true
  return false
}

function shouldSkipRelative(relParts: readonly string[], name: string): boolean {
  if ((name === 'lock' || name.endsWith('.lock')) && isRuntimeLockDir(relParts)) return true
  if (relParts.length === 0) return TOP_LEVEL_SKIPS.has(name)
  if (relParts[0] === 'profiles' && (relParts.length === 1 || relParts.length === 2)) {
    return PROFILES_SKIPS.has(name)
  }
  return false
}

async function estimateFilteredBytes(dir: string, relParts: readonly string[]): Promise<number> {
  let total = 0
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    if (shouldSkipRelative(relParts, entry.name)) continue
    const full = join(dir, entry.name)
    try {
      const info = await lstat(full)
      if (info.isSymbolicLink()) continue
      if (info.isDirectory()) {
        total += await estimateFilteredBytes(full, [...relParts, entry.name])
      } else if (info.isFile()) {
        total += info.size
      }
    } catch {
      // Skip transient entries while estimating footprint.
    }
  }
  return total
}

async function isDirectory(path: string): Promise<boolean> {
  return (await lstat(path).catch(() => null))?.isDirectory() === true
}

export function legacyClientHome(userHome: string): string {
  return resolve(userHome, LEGACY_CLIENT_DIR_NAME)
}

export async function detectLegacyInstall(userHome: string, scope: LegacyImportScope = 'personal'): Promise<LegacyImportDetection | null> {
  const client = legacyClientHome(userHome)
  if (!await isDirectory(client)) return null
  const file = join(client, 'settings.json')
  const settingsPath = (await lstat(file).catch(() => null))?.isFile() ? file : null
  if (scope === 'personal' && !settingsPath) return null

  const sources: [LegacySourceKind, string][] = [['legacy-isolated', join(client, 'dsh')]]
  if (settingsPath) sources.push(['legacy-shared', resolve(userHome, LEGACY_SHARED_DSH_NAME)])
  if (scope === 'enterprise' && await isDirectory(join(client, 'enterprise'))) {
    sources.unshift(['legacy-enterprise', join(client, 'enterprise', 'dsh')])
  }
  if (scope === 'personal' && settingsPath) {
    const settings = await readLegacySettings(settingsPath)
    if (settings['dshDataMode'] !== 'isolated') sources.reverse()
  }

  const candidates: LegacySourceCandidate[] = []
  for (const [kind, sourceDataDir] of sources) {
    if (!await isDirectory(sourceDataDir)) continue
    candidates.push({ kind, sourceDataDir, estimatedBytes: await estimateFilteredBytes(sourceDataDir, []) })
  }
  const first = candidates[0]
  if (!first && scope === 'enterprise') return null
  return {
    scope, settingsPath, candidates,
    sourceDataDir: first?.sourceDataDir ?? null,
    sourceMode: first?.kind ?? 'settings-only',
    settingsOnly: !first,
    estimatedBytes: first?.estimatedBytes ?? 0,
  }
}

async function readLegacySettings(path: string): Promise<Record<string, unknown>> {
  try {
    const settings: unknown = JSON.parse(await readFile(path, 'utf8'))
    return isRecord(settings) ? settings : {}
  } catch {
    return {}
  }
}

function selectSource(detection: LegacyImportDetection, sourceDataDir: unknown, chinese: boolean): string | null {
  if (sourceDataDir === undefined) return detection.sourceDataDir
  if (typeof sourceDataDir === 'string' && detection.candidates.some(c => c.sourceDataDir === sourceDataDir)) return sourceDataDir
  throw new Error(chinese ? '所选旧版数据目录无效，请重新打开设置。' : 'Invalid legacy directory. Reopen settings and select a source.')
}

export async function requestLegacyImport(userHome: string, clientHome: string, scope: LegacyImportScope, options: unknown, chinese: boolean): Promise<void> {
  if (options !== undefined && !isRecord(options)) throw new Error(chinese ? '导入参数无效' : 'Invalid import options')
  const detection = await detectLegacyInstall(userHome, scope)
  if (!detection) throw new Error(chinese ? '未检测到可导入的旧版数据' : 'No legacy installation detected')
  const sourceDataDir = selectSource(detection, options?.['sourceDataDir'], chinese)
  writePendingLegacyImport(clientHome, sourceDataDir === null ? { scope, settingsOnly: true } : { scope, sourceDataDir })
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function checkDirLockFiles(dir: string, errorMessage: string): Promise<void> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return
  }

  for (const name of entries) {
    if (name === 'yarn.lock' || (name !== 'lock' && !name.endsWith('.lock'))) continue
    let raw: string
    try {
      raw = (await readFile(join(dir, name), 'utf8')).trim()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw new Error(errorMessage)
    }
    if (!/^\d+$/.test(raw)) {
      throw new Error(errorMessage)
    }
    const pid = Number.parseInt(raw, 10)
    if (isPidAlive(pid)) {
      throw new Error(errorMessage)
    }
  }
}

async function assertNoActiveLegacyLocks(sourceDataDir: string, chinese: boolean): Promise<void> {
  const lockMsg = chinese
    ? '请先关闭旧版客户端及正在运行的 dsh CLI / Web 后再导入（检测到活跃锁文件）'
    : 'Please close the legacy client and any running dsh CLI / Web processes before importing (active lock detected)'
  const pluginMsg = chinese
    ? '请先关闭旧版客户端及正在运行的插件安装进程后再导入'
    : 'Please close the legacy client and any running plugin installation process before importing'

  await checkDirLockFiles(sourceDataDir, lockMsg)

  const profilesDir = join(sourceDataDir, 'profiles')
  let profiles: string[]
  try {
    profiles = await readdir(profilesDir)
  } catch {
    return
  }

  for (const profile of profiles) {
    const dir = join(profilesDir, profile)
    await checkDirLockFiles(dir, lockMsg)

    try {
      const runInfo = JSON.parse(await readFile(join(dir, '.plugin-manager', 'run.json'), 'utf8')) as { pid?: unknown }
      if (typeof runInfo.pid === 'number' && isPidAlive(runInfo.pid)) {
        throw new Error(pluginMsg)
      }
    } catch (error) {
      if (error instanceof Error && error.message === pluginMsg) throw error
    }
  }
}

function matchesPathPrefix(path: string, source: string): boolean {
  if (path.length < source.length) return false
  const next = path[source.length]
  if (next !== undefined && next !== '/' && next !== '\\') return false
  const head = path.slice(0, source.length)
  return process.platform === 'win32' ? head.toLowerCase() === source.toLowerCase() : head === source
}

function rewriteSinglePrefix(value: string, sourcePrefix: string, targetPrefix: string): string {
  const normSource = sourcePrefix.replaceAll('\\', '/').replace(/\/+$/, '')
  const normTarget = targetPrefix.replaceAll('\\', '/').replace(/\/+$/, '')
  const winSource = sourcePrefix.replaceAll('/', '\\').replace(/\\+$/, '')
  const winTarget = targetPrefix.replaceAll('/', '\\').replace(/\\+$/, '')

  const prefix = value.startsWith('file:') ? 'file:' : ''
  const path = value.slice(prefix.length)
  for (const [source, target] of [[normSource, normTarget], [winSource, winTarget]] as const) {
    if (matchesPathPrefix(path, source)) {
      return prefix + target + path.slice(source.length)
    }
  }
  return value
}

function rewritePathPrefixes(value: string, sourcePrefixes: readonly string[], targetPrefix: string): string {
  for (const prefix of sourcePrefixes) {
    const rewritten = rewriteSinglePrefix(value, prefix, targetPrefix)
    if (rewritten !== value) return rewritten
  }
  return value
}

function rewriteYamlPaths(node: unknown, sourcePrefixes: readonly string[], targetPrefix: string): unknown {
  if (node instanceof YamlTaggedJs) {
    return new YamlTaggedJs(node.tag, node.kind, rewriteYamlPaths(node.value, sourcePrefixes, targetPrefix))
  }
  if (typeof node === 'string') return rewritePathPrefixes(node, sourcePrefixes, targetPrefix)
  if (Array.isArray(node)) return node.map((item) => rewriteYamlPaths(item, sourcePrefixes, targetPrefix))
  if (isRecord(node)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node)) {
      out[k] = rewriteYamlPaths(v, sourcePrefixes, targetPrefix)
    }
    return out
  }
  return node
}

type CopiedLinkKind = 'file' | 'junction'

function normalizeRealDirKey(realDir: string): string {
  return process.platform === 'win32' ? realDir.toLowerCase() : realDir
}

async function copyDirectoryFiltered(
  sourceDir: string,
  targetDir: string,
  relParts: readonly string[],
  sourceRoots: readonly string[],
  linkTargetRoot: string,
  log?: (message: string) => void,
  linkKinds?: Map<string, CopiedLinkKind>,
  visitedRealDirs: ReadonlySet<string> = new Set(),
): Promise<void> {
  const currentRealDir = await realpath(sourceDir).catch(() => resolve(sourceDir))
  const currentDirKey = normalizeRealDirKey(currentRealDir)
  if (visitedRealDirs.has(currentDirKey)) {
    log?.(`[legacy-import] skipped cyclic directory reference: ${sourceDir}`)
    return
  }
  const nextVisited = new Set(visitedRealDirs)
  nextVisited.add(currentDirKey)

  await mkdir(targetDir, { recursive: true, mode: 0o700 })
  const entries = await readdir(sourceDir, { withFileTypes: true })
  for (const entry of entries) {
    if (shouldSkipRelative(relParts, entry.name)) continue
    const src = join(sourceDir, entry.name)
    const dst = join(targetDir, entry.name)
    const info = await lstat(src)

    if (info.isFIFO() || info.isSocket() || info.isBlockDevice() || info.isCharacterDevice()) {
      log?.(`[legacy-import] skipped special file: ${src}`)
      continue
    }

    if (info.isSymbolicLink()) {
      // Only a link whose real target stays inside the legacy source may be
      // migrated. Links reaching the live home or any other outside location
      // are skipped, so a copied link can never point sanitization at live data.
      let realTarget: string
      try {
        realTarget = await realpath(src)
      } catch {
        log?.(`[legacy-import] skipped dangling symlink: ${src}`)
        continue
      }
      if (!sourceRoots.some(root => containsPath(root, realTarget))) {
        log?.('[legacy-import] skipped symlink outside source directory: ' + src)
        continue
      }
      const targetInfo = await stat(src).catch(() => null)
      if (targetInfo === null) {
        log?.(`[legacy-import] skipped dangling symlink: ${src}`)
        continue
      }
      const rawTarget = await readlink(src)
      const resolvedTarget = resolve(dirname(src), rawTarget)
      let nextTarget = rewritePathPrefixes(resolvedTarget, sourceRoots, linkTargetRoot)
      if (nextTarget === resolvedTarget) {
        const rewrittenReal = rewritePathPrefixes(realTarget, sourceRoots, linkTargetRoot)
        if (rewrittenReal === realTarget) {
          log?.('[legacy-import] skipped symlink outside source directory: ' + src)
          continue
        }
        nextTarget = rewrittenReal
      }
      if (!containsPath(linkTargetRoot, nextTarget)) {
        log?.('[legacy-import] skipped symlink outside source directory: ' + src)
        continue
      }
      const linkType = process.platform === 'win32'
        ? (targetInfo.isDirectory() ? 'junction' : 'file')
        : undefined
      try {
        await symlink(nextTarget, dst, linkType)
        if (linkType !== undefined) linkKinds?.set(dst, linkType)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
          log?.(`[legacy-import] symlink permission denied on Windows, copying target instead: ${src}`)
          if (targetInfo.isDirectory()) {
            const targetKey = normalizeRealDirKey(realTarget)
            if (nextVisited.has(targetKey)) {
              log?.(`[legacy-import] skipped cyclic directory symlink: ${src}`)
            } else {
              await copyDirectoryFiltered(src, dst, [...relParts, entry.name], sourceRoots, linkTargetRoot, log, linkKinds, nextVisited)
            }
          } else if (targetInfo.isFile()) {
            await copyFile(src, dst)
          }
          continue
        }
        throw error
      }
      continue
    }

    if (info.isDirectory()) {
      await copyDirectoryFiltered(src, dst, [...relParts, entry.name], sourceRoots, linkTargetRoot, log, linkKinds, nextVisited)
      continue
    }

    if (info.isFile()) {
      await copyFile(src, dst)
    }
  }
}

/**
 * Point migrated internal links at the final data home. The copy pass rewrites
 * every internal target to its staging counterpart so sanitization only ever
 * follows links inside the staging tree; this second pass replaces that staging
 * prefix with the final target path just before the atomic directory swap.
 */
async function rewriteStagingSymlinks(
  stagingDir: string,
  targetDshHome: string,
  linkKinds: ReadonlyMap<string, CopiedLinkKind>,
): Promise<void> {
  const visit = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const path = join(dir, entry.name)
      const info = await lstat(path)
      if (info.isSymbolicLink()) {
        const rawTarget = await readlink(path)
        const nextTarget = rewritePathPrefixes(rawTarget, [stagingDir], targetDshHome)
        if (nextTarget === rawTarget) continue
        let linkKind = linkKinds.get(path)
        if (linkKind === undefined && process.platform === 'win32') {
          const followed = await stat(path).catch(() => null)
          linkKind = followed?.isDirectory() === true ? 'junction' : 'file'
        }
        await removeSymlinkOnly(path)
        try {
          await symlink(nextTarget, path, linkKind)
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          // A target removed by sanitization no longer reveals whether the
          // Windows link was a directory junction; try the other link kind once.
          if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
            await symlink(nextTarget, path, linkKind === 'junction' ? 'file' : 'junction')
          } else {
            throw error
          }
        }
        continue
      }
      if (info.isDirectory()) await visit(path)
    }
  }
  await visit(stagingDir)
}

/**
 * Credential records that carry installation-bound access credentials and must
 * not follow legacy data into a new enterprise home. DSH 0.2.2, the last
 * runtime bundled by the legacy desktop client, stored the DeepSeek account
 * grant and its device identity under `deepseek-account-platform/` and the
 * Host browser-session signing secret under `client-connection/browser-session`.
 * Later runtimes that can share the legacy `~/.dsh` source add the Remote
 * browser-session secret and the `device-credentials-*` login journals. All
 * other records (`llm-pi-ai/*`, `mcp-client/*`, plugin records, ...) are
 * user-owned and preserved.
 */
const ENTERPRISE_STRIPPED_CREDENTIAL_RECORD_KEYS = new Set([
  'client-connection/browser-session',
  'client-remote-connection/browser-session',
])
const ENTERPRISE_STRIPPED_CREDENTIAL_RECORD_PREFIXES = [
  'deepseek-account-platform/',
  'client-remote-connection/device-credentials-',
  'host-authentication-token/device-credentials-',
] as const

function isEnterpriseStrippedCredentialRecord(key: string): boolean {
  return ENTERPRISE_STRIPPED_CREDENTIAL_RECORD_KEYS.has(key)
    || ENTERPRISE_STRIPPED_CREDENTIAL_RECORD_PREFIXES.some(prefix => key.startsWith(prefix))
}

/** Admit one credential record the way the DSH credentials parser does, without echoing values. */
function assertLegacyCredentialRecord(key: string, value: unknown): void {
  if (!isRecord(value)) throw new Error(`credentials record ${key} must be a mapping`)
  const kind = value['kind']
  if (kind === 'api-key') {
    const apiKey = value['key']
    if (apiKey !== undefined && (typeof apiKey !== 'string' || apiKey.length === 0)) {
      throw new Error(`credentials record ${key} has an invalid key`)
    }
    const env = value['env']
    if (env !== undefined) {
      if (!isRecord(env)) throw new Error(`credentials record ${key} has an invalid env mapping`)
      for (const entry of Object.values(env)) {
        if (typeof entry !== 'string' || entry.length === 0) throw new Error(`credentials record ${key} has an invalid env value`)
      }
    }
    return
  }
  if (kind === 'grant') {
    if (!Object.hasOwn(value, 'payload')) throw new Error(`credentials record ${key} has no payload`)
    return
  }
  throw new Error(`credentials record ${key} has no supported kind`)
}

/**
 * Validate the credential document's structure and return its two sections.
 * An absent or null section is the empty mapping; a records-only document is
 * valid. Anything the DSH credentials parser would refuse fails here so an
 * enterprise import stops rather than carrying an unreadable file forward.
 */
function validateLegacyCredentialsDocument(parsed: Record<string, unknown>): {
  refs: Record<string, unknown>
  records: Record<string, unknown>
} {
  if (Object.hasOwn(parsed, 'version') && parsed['version'] !== 1) throw new Error('unsupported credentials document version')
  const refsValue = parsed['refs']
  const recordsValue = parsed['records']
  if (refsValue !== undefined && refsValue !== null && !isRecord(refsValue)) throw new Error('credentials refs section must be a mapping')
  if (recordsValue !== undefined && recordsValue !== null && !isRecord(recordsValue)) throw new Error('credentials records section must be a mapping')
  const refs = isRecord(refsValue) ? refsValue : {}
  const records = isRecord(recordsValue) ? recordsValue : {}
  for (const [key, value] of Object.entries(refs)) {
    if (typeof value !== 'string' || value.length === 0) throw new Error(`credentials reference ${key} must be a non-empty string`)
  }
  for (const [key, value] of Object.entries(records)) assertLegacyCredentialRecord(key, value)
  return { refs, records }
}

async function sanitizeCredentialsFile(stagingDir: string, managedKeys: ReadonlySet<string>, scope: LegacyImportScope, log?: (message: string) => void): Promise<void> {
  const credPath = join(stagingDir, '.credentials.yaml')
  if (!existsSync(credPath)) return
  try {
    const raw = await readFile(credPath, 'utf8')
    const parsed = yaml.load(raw)
    if (parsed === null || parsed === undefined) return
    if (!isRecord(parsed)) throw new Error('credentials document root is not a mapping')
    const { refs: parsedRefs, records: parsedRecords } = validateLegacyCredentialsDocument(parsed)
    const refs = { ...parsedRefs }
    const records = { ...parsedRecords }
    let removedAny = false
    for (const key of managedKeys) {
      if (Object.hasOwn(refs, key)) {
        Reflect.deleteProperty(refs, key)
        removedAny = true
      }
      if (Object.hasOwn(records, key)) {
        Reflect.deleteProperty(records, key)
        removedAny = true
      }
    }
    if (scope === 'enterprise') {
      for (const key of Object.keys(records)) {
        if (!isEnterpriseStrippedCredentialRecord(key)) continue
        Reflect.deleteProperty(records, key)
        removedAny = true
      }
    }
    if (!removedAny) return
    const nextDoc: Record<string, unknown> = { ...parsed }
    if (Object.keys(refs).length > 0) nextDoc['refs'] = refs
    else Reflect.deleteProperty(nextDoc, 'refs')
    if (Object.keys(records).length > 0) nextDoc['records'] = records
    else Reflect.deleteProperty(nextDoc, 'records')
    if (Object.keys(nextDoc).every(key => key === 'version')) {
      const linkInfo = await lstat(credPath).catch(() => null)
      if (linkInfo?.isSymbolicLink()) {
        // Removing the link alone would leave the old records in its staging
        // target; blank that internal file before dropping the link.
        const linkedPath = await realpath(credPath).catch(() => null)
        const linkedInfo = linkedPath === null ? null : await lstat(linkedPath).catch(() => null)
        const realStagingDir = await realpath(stagingDir).catch(() => null)
        const insideStaging = linkedPath !== null && (containsPath(stagingDir, linkedPath)
          || (realStagingDir !== null && containsPath(realStagingDir, linkedPath)))
        if (linkedPath !== null && linkedInfo?.isFile() === true && insideStaging) {
          await writeFile(linkedPath, '', { mode: 0o600 })
        }
        await removeSymlinkOnly(credPath)
        return
      }
      await rm(credPath, { force: true })
      return
    }
    await writeFile(credPath, yaml.dump(nextDoc, { lineWidth: -1, noRefs: true }), { mode: 0o600 })
  } catch (error) {
    if (scope === 'enterprise') throw new Error('无法清洗旧版凭据文件 / Could not sanitize legacy credentials')
    log?.(`[legacy-import] preserved unreadable .credentials.yaml: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function sanitizePatchRow(row: unknown, enterprise: boolean): boolean {
  if (!isRecord(row)) return true
  const identifiers = [row['id'], row['name'], row['plugin']]
  if (enterprise && identifiers.some(value => typeof value === 'string' && ENTERPRISE_PATCH_IDS.has(value.replace(/^@deepseek-ai\/dsh-/, '')))) return false
  const config = row['config']
  if (identifiers.includes('plugin-market') || identifiers.includes('@deepseek-ai/dsh-plugin-market')) {
    if (isRecord(config) && Array.isArray(config['indexes'])) {
      config['indexes'] = config['indexes'].map(index => index === LEGACY_PRESET_URL ? NEW_PRESET_URL : index)
    }
  }
  let hasOperation = false
  for (const key of ['insert', 'update']) {
    const value = row[key]
    if (!Array.isArray(value) && !isRecord(value)) continue
    hasOperation = true
    if (Array.isArray(value)) {
      const kept = value.filter(entry => sanitizePatchRow(entry, enterprise))
      if (kept.length > 0) {
        row[key] = kept
        continue
      }
    } else if (sanitizePatchRow(value, enterprise)) continue
    Reflect.deleteProperty(row, key)
  }
  return !hasOperation || row['insert'] !== undefined || row['update'] !== undefined
}

async function sanitizePatchFile(
  patchPath: string,
  sourceRoots: readonly string[],
  targetDshHome: string,
  scope: LegacyImportScope,
  stripEnterpriseRows: boolean,
  log?: (message: string) => void,
): Promise<void> {
  if (!existsSync(patchPath)) return
  const normalized = (await readFile(patchPath, 'utf8')).replace(/\r\n/g, '\n')
  const stripped = normalized.replace(LEGACY_MANAGED_BLOCK_RE, '\n')
  try {
    const parsed = yaml.load(stripped, { schema: MIGRATION_PATCH_SCHEMA })
    const rewritten = rewriteYamlPaths(parsed, sourceRoots, targetDshHome)
    const keep = (row: unknown): boolean => sanitizePatchRow(row, stripEnterpriseRows && scope === 'enterprise')
    const cleaned = Array.isArray(rewritten) ? rewritten.filter(keep) : keep(rewritten) ? rewritten : []
    await writeFile(patchPath, yaml.dump(cleaned ?? [], { lineWidth: 120, schema: MIGRATION_PATCH_SCHEMA }), { mode: 0o600 })
  } catch {
    if (scope === 'enterprise') throw new Error('无法清洗旧版配置 / Could not sanitize ' + patchPath)
    log?.('[legacy-import] failed to parse YAML ' + patchPath)
    if (stripped !== normalized) await writeFile(patchPath, stripped, { mode: 0o600 })
  }
}

function manifestDeclaresBundledMarket(pkg: Record<string, unknown>): boolean {
  for (const field of ['dependencies', 'optionalDependencies', 'devDependencies', 'peerDependencies']) {
    const section = pkg[field]
    if (isRecord(section) && typeof section[BUNDLED_MARKET_NAME] === 'string') return true
  }
  if (isRecord(pkg['dsh']) && isRecord(pkg['dsh']['profile']) && Array.isArray(pkg['dsh']['profile']['bundles'])) {
    if (pkg['dsh']['profile']['bundles'].includes(BUNDLED_MARKET_NAME)) return true
  }
  return false
}

async function sanitizeStaging(
  stagingDir: string,
  sourceRoots: readonly string[],
  targetDshHome: string,
  scope: LegacyImportScope,
  log?: (message: string) => void,
): Promise<string[]> {
  const desktopDir = join(stagingDir, 'profiles', 'desktop')
  if (!existsSync(join(desktopDir, LEGACY_WEB_MARKER))) {
    migrateWebProfileToDesktop({ dshHome: stagingDir, mode: scope === 'enterprise' ? 'enterprise' : 'personal-isolated' })
  }
  const managedCredentials = new Set<string>([LEGACY_GATEWAY_CREDENTIAL])
  const ledgerPath = join(stagingDir, LEGACY_LEDGER_FILE)
  if (existsSync(ledgerPath)) {
    try {
      const ledger = JSON.parse(await readFile(ledgerPath, 'utf8')) as unknown
      if (isRecord(ledger) && Array.isArray(ledger['credentials'])) {
        for (const key of ledger['credentials']) {
          if (typeof key === 'string' && key.length > 0) managedCredentials.add(key)
        }
      }
    } catch {
      if (scope === 'enterprise') throw new Error('无法读取旧版托管凭据清单 / Invalid managed credential ledger')
    }
  }

  await sanitizeCredentialsFile(stagingDir, managedCredentials, scope, log)
  await rm(ledgerPath, { force: true })
  await sanitizePatchFile(join(stagingDir, 'cordis.patch.yml'), sourceRoots, targetDshHome, scope, true, log)

  const skillsDir = join(stagingDir, 'skills')
  if (existsSync(skillsDir)) {
    for (const skill of await readdir(skillsDir, { withFileTypes: true })) {
      if (!skill.isDirectory() && !skill.isSymbolicLink()) continue
      const skillPath = join(skillsDir, skill.name)
      if (skill.isSymbolicLink() && (await stat(skillPath).catch(() => null))?.isDirectory() !== true) continue
      if (existsSync(join(skillPath, LEGACY_SKILL_MARKER))) {
        // A link may point at a shared directory; remove only the skill link,
        // never the target behind it. A real directory is removed recursively.
        if (skill.isSymbolicLink()) {
          await removeSymlinkOnly(skillPath)
        } else {
          await rm(skillPath, { recursive: true, force: true })
        }
      }
    }
  }

  const thirdPartyPackages = new Set<string>()
  let desktopHadBundledMarket = false
  const profilesDir = join(stagingDir, 'profiles')
  const profiles = existsSync(profilesDir) ? await readdir(profilesDir) : []
  const excluded = scope === 'enterprise' ? ENTERPRISE_BUILTINS : new Set([BUNDLED_MARKET_NAME])

  for (const profile of profiles) {
    const profileDir = join(profilesDir, profile)
    const pkgPath = join(profileDir, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as Record<string, unknown>
        if (profile === 'desktop' && manifestDeclaresBundledMarket(pkg)) {
          desktopHadBundledMarket = true
        }
        if (scope === 'enterprise' && profile === 'desktop') {
          for (const key of ['scripts', 'pnpm', 'packageManager', 'devDependencies', 'peerDependencies']) Reflect.deleteProperty(pkg, key)
        }
        for (const field of ['dependencies', 'optionalDependencies', 'devDependencies', 'peerDependencies']) {
          const dependencies = pkg[field]
          if (!isRecord(dependencies)) continue
          for (const [name, spec] of Object.entries(dependencies)) {
            if (typeof spec !== 'string' || !isValidPluginPackageName(name) || (profile === 'desktop' && excluded.has(name))) {
              Reflect.deleteProperty(dependencies, name)
              continue
            }
            dependencies[name] = rewritePathPrefixes(spec, sourceRoots, targetDshHome)
            if (profile !== 'desktop' || name.startsWith('@deepseek-ai/')) continue
            if (field === 'dependencies' || (scope === 'enterprise' && field === 'optionalDependencies')) thirdPartyPackages.add(name)
          }
        }
        if (profile === 'desktop' && isRecord(pkg['dsh']) && isRecord(pkg['dsh']['profile'])) {
          const metadata = pkg['dsh']['profile']
          if (Array.isArray(metadata['bundles'])) {
            metadata['bundles'] = metadata['bundles'].filter(name => !excluded.has(name))
          }
        }
        await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, { mode: 0o600 })
      } catch (error) {
        if (scope === 'enterprise') throw new Error('无法清洗旧版插件清单 / Invalid legacy manifest: ' + pkgPath)
        log?.(`[legacy-import] left unreadable package.json untouched (${pkgPath}): ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    await sanitizePatchFile(
      join(profileDir, 'cordis.patch.yml'),
      sourceRoots,
      targetDshHome,
      scope,
      profile === 'desktop',
      log,
    )
  }

  const legacyMarketPath = join(desktopDir, LEGACY_MARKET_MARKER)
  const newMarketPath = join(desktopDir, NEW_MARKET_MARKER)
  if (scope === 'enterprise') {
    await rm(newMarketPath, { force: true })
    for (const dir of [stagingDir, profilesDir, desktopDir]) {
      for (const name of ['.npmrc', '.pnpmfile.cjs', 'pnpm-workspace.yaml', 'yarn.lock', 'package-lock.json']) {
        await rm(join(dir, name), { force: true })
      }
    }
  }
  if (existsSync(legacyMarketPath)) {
    if (scope === 'enterprise' || desktopHadBundledMarket) {
      // Remove legacy seeded marker so seatBundledMarketForDesktop reseats the bundled market cleanly.
      await rm(legacyMarketPath, { force: true })
    } else {
      try {
        const parsed = JSON.parse(await readFile(legacyMarketPath, 'utf8')) as unknown
        if (isRecord(parsed) && parsed['owner'] === LEGACY_MARKET_OWNER) {
          parsed['owner'] = NEW_MARKET_OWNER
          await writeFile(newMarketPath, `${JSON.stringify(parsed, null, 2)}\n`, { mode: 0o600 })
          await rm(legacyMarketPath, { force: true })
        } else {
          await rename(legacyMarketPath, newMarketPath)
        }
      } catch {
        await rename(legacyMarketPath, newMarketPath)
      }
    }
  }

  const legacyWebMarkerPath = join(desktopDir, LEGACY_WEB_MARKER)
  const newWebMarkerPath = join(desktopDir, NEW_WEB_MARKER)
  if (existsSync(legacyWebMarkerPath)) {
    await rename(legacyWebMarkerPath, newWebMarkerPath)
  }

  return [...thirdPartyPackages]
}

function formatBackupTimestamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

export function writeAtomicJsonSync(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 })
  writeAtomicFile(filePath, `${JSON.stringify(data, null, 2)}\n`)
}

export function writePendingLegacyImport(clientHome: string, task: Omit<PendingLegacyImport, 'requestedAt'> = { scope: 'personal' }): void {
  writeAtomicJsonSync(join(clientHome, PENDING_LEGACY_IMPORT_FILE), { ...task, requestedAt: new Date().toISOString() })
}

export function readPendingLegacyImport(clientHome: string): PendingLegacyImport | null {
  try {
    const task: unknown = JSON.parse(readFileSync(join(clientHome, PENDING_LEGACY_IMPORT_FILE), 'utf8'))
    if (!isRecord(task) || typeof task['requestedAt'] !== 'string') return null
    const scope = task['scope'] === undefined ? 'personal' : task['scope']
    const sourceDataDir = task['sourceDataDir']
    if (scope !== 'personal' && scope !== 'enterprise') return null
    if (sourceDataDir !== undefined && typeof sourceDataDir !== 'string') return null
    if (task['settingsOnly'] === true && (scope !== 'personal' || sourceDataDir !== undefined)) return null
    return { scope, sourceDataDir, requestedAt: task['requestedAt'], ...(task['settingsOnly'] === true && { settingsOnly: true }) }
  } catch {
    return null
  }
}

export async function runPendingLegacyImport(options: {
  userHome: string
  clientHome: string
  scope: LegacyImportScope
  chinese: boolean
  log?: (message: string) => void
}): Promise<LegacyImportResult | null> {
  const task = readPendingLegacyImport(options.clientHome)
  if (!task || task.scope !== options.scope) {
    clearPendingLegacyImport(options.clientHome)
    return null
  }
  return importLegacyData({ ...options, selectedSourceDir: task.settingsOnly ? null : task.sourceDataDir })
}

export function hasPendingLegacyImport(clientHome: string): boolean {
  return existsSync(join(clientHome, PENDING_LEGACY_IMPORT_FILE))
}

export function clearPendingLegacyImport(clientHome: string): void {
  rmSync(join(clientHome, PENDING_LEGACY_IMPORT_FILE), { force: true })
}

export function writePendingPluginReinstall(clientHome: string, packages: readonly string[]): void {
  if (packages.length === 0) return
  writeAtomicJsonSync(join(clientHome, PENDING_PLUGIN_REINSTALL_FILE), { packages: [...packages] })
}

export function readPendingPluginReinstall(clientHome: string): string[] {
  const filePath = join(clientHome, PENDING_PLUGIN_REINSTALL_FILE)
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as { packages?: unknown }
    return Array.isArray(parsed.packages)
      ? parsed.packages.filter(isValidPluginPackageName)
      : []
  } catch {
    return []
  }
}

export function clearPendingPluginReinstall(clientHome: string): void {
  rmSync(join(clientHome, PENDING_PLUGIN_REINSTALL_FILE), { force: true })
}

export function writeRemovedLegacyPlugins(clientHome: string, packages: readonly RemovedLegacyPluginEntry[]): void {
  if (packages.length === 0) return clearRemovedLegacyPlugins(clientHome)
  writeAtomicJsonSync(join(clientHome, REMOVED_PLUGINS_FILE), { packages })
}

export function readRemovedLegacyPlugins(clientHome: string): RemovedLegacyPluginEntry[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(clientHome, REMOVED_PLUGINS_FILE), 'utf8'))
    const entries = isRecord(parsed) ? parsed['packages'] : parsed
    if (!Array.isArray(entries)) return []
    const result: RemovedLegacyPluginEntry[] = []
    for (const entry of entries) {
      const name = isRecord(entry) ? entry['name'] : entry
      const reason = isRecord(entry) ? entry['reason'] : 'install_failed'
      if (isValidPluginPackageName(name) && (reason === 'install_failed' || reason === 'blocked')) result.push({ name, reason })
    }
    return result
  } catch {
    return []
  }
}

export function clearRemovedLegacyPlugins(clientHome: string): void {
  rmSync(join(clientHome, REMOVED_PLUGINS_FILE), { force: true })
}

export function listLegacyBackupDirs(clientHome: string): string[] {
  if (!existsSync(clientHome)) return []
  try {
    return readdirSync(clientHome, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('dsh.backup-'))
      .map((entry) => join(clientHome, entry.name))
      .sort((a, b) => b.localeCompare(a))
  } catch {
    return []
  }
}

function containsPath(parent: string, path: string): boolean {
  const rel = relative(parent, path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

class LegacyRollbackError extends Error {}

export async function replaceLegacyDirectory(
  targetClientHome: string, now: Date, chinese: boolean, move: (from: string, to: string) => Promise<void> = rename,
): Promise<string | null> {
  const target = join(targetClientHome, 'dsh')
  const staging = join(targetClientHome, 'dsh.import-staging')
  let backup: string | null = null
  try {
    if (existsSync(target)) {
      const base = join(targetClientHome, 'dsh.backup-' + formatBackupTimestamp(now))
      let candidate = base
      let suffix = 0
      while (existsSync(candidate)) candidate = base + '-' + String(++suffix)
      await move(target, candidate)
      backup = candidate
    }
    await move(staging, target)
    return backup
  } catch (error) {
    if (backup !== null && !existsSync(target)) {
      try {
        await move(backup, target)
      } catch (rollbackError) {
        const detail = rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
        throw new LegacyRollbackError(chinese
          ? '无法自动恢复原数据，备份目录为 ' + backup + '（' + detail + '）'
          : 'Could not restore original data. Backup retained at ' + backup + ' (' + detail + ')')
      }
    }
    throw error
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

export async function importLegacyData(options: {
  readonly userHome: string
  readonly clientHome: string
  readonly scope?: LegacyImportScope
  readonly targetClientHome?: string
  readonly selectedSourceDir?: string | null
  readonly chinese?: boolean
  readonly now?: Date
  readonly log?: (message: string) => void
  readonly renameFn?: (from: string, to: string) => Promise<void>
}): Promise<LegacyImportResult> {
  const { userHome, clientHome, log, scope = 'personal' } = options
  const targetClientHome = legacyTargetHome(clientHome, scope)
  if (options.targetClientHome !== undefined && options.targetClientHome !== targetClientHome) throw new Error('Invalid import target')
  const chinese = options.chinese !== false
  const targetDshHome = join(targetClientHome, 'dsh')
  const stagingDir = join(targetClientHome, 'dsh.import-staging')
  let keepPendingFlag = false

  try {
    const detected = await detectLegacyInstall(userHome, scope)
    if (detected === null) {
      throw new Error(chinese ? '未检测到旧版 DSH Desktop Pro 安装目录' : 'Legacy DSH Desktop Pro installation was not found')
    }

    const sourceDataDir = scope === 'personal' && options.selectedSourceDir === null
      ? null
      : selectSource(detected, options.selectedSourceDir, chinese)
    let backupDir: string | null = null
    let pendingPluginReinstalls: string[] = []

    if (sourceDataDir !== null) {
      const source = await realpath(sourceDataDir)
      const destination = await realpath(targetClientHome).catch(() => resolve(targetClientHome))
      if (containsPath(source, destination) || containsPath(join(destination, 'dsh'), source)) {
        throw new Error(chinese ? '旧版目录与目标目录重叠，已停止同步。' : 'Legacy and destination directories overlap.')
      }
      await assertNoActiveLegacyLocks(sourceDataDir, chinese)
      await rm(stagingDir, { recursive: true, force: true })
      const sourceRoots = source === sourceDataDir ? [source] : [sourceDataDir, source]

      const linkKinds = new Map<string, CopiedLinkKind>()
      try {
        await copyDirectoryFiltered(
          sourceDataDir,
          stagingDir,
          [],
          sourceRoots,
          stagingDir,
          log,
          linkKinds,
        )
        pendingPluginReinstalls = await sanitizeStaging(stagingDir, sourceRoots, targetDshHome, scope, log)
        await rewriteStagingSymlinks(stagingDir, targetDshHome, linkKinds)
      } catch (error) {
        await rm(stagingDir, { recursive: true, force: true })
        throw error
      }

      try {
        backupDir = await replaceLegacyDirectory(targetClientHome, options.now ?? new Date(), chinese, options.renameFn)
      } catch (error) {
        keepPendingFlag = error instanceof LegacyRollbackError
        throw error
      }

      clearRemovedLegacyPlugins(targetClientHome)
      if (pendingPluginReinstalls.length > 0) {
        writePendingPluginReinstall(targetClientHome, pendingPluginReinstalls)
      } else {
        clearPendingPluginReinstall(targetClientHome)
      }
    }

    if (scope === 'personal' && detected.settingsPath) {
      const settings = await readLegacySettings(detected.settingsPath)
      const whitelisted: Partial<ClientSettings> = { onboardingCompleted: true }
      for (const key of SETTINGS_WHITELIST) {
        if (settings[key] !== undefined) Object.assign(whitelisted, { [key]: settings[key] })
      }
      createClientSettingsStore(clientHome).patchSettings(whitelisted)
    }

    return {
      importedData: sourceDataDir !== null,
      sourceDataDir,
      targetDshHome,
      backupDir,
      pendingPluginReinstalls,
    }
  } finally {
    if (!keepPendingFlag) {
      clearPendingLegacyImport(clientHome)
    }
  }
}
