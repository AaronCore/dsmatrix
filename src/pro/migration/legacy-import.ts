import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import yaml from 'js-yaml'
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
const LEGACY_MANAGED_BLOCK_RE = /(?:^|\n)# --- dsh-desktop-pro managed [\s\S]*?# --- end dsh-desktop-pro managed ---\n?/g

const TOP_LEVEL_SKIPS = new Set([
  'dsh-runtimes',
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

export interface LegacyInstallDetection {
  readonly settingsPath: string
  readonly sourceDataDir: string | null
  readonly sourceMode: 'isolated' | 'shared' | 'settings-only'
  readonly estimatedBytes: number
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
  if (name.endsWith('.lock') && isRuntimeLockDir(relParts)) return true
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

export async function detectLegacyInstall(userHome: string): Promise<LegacyInstallDetection | null> {
  const legacyClientHome = join(userHome, LEGACY_CLIENT_DIR_NAME)
  const settingsPath = join(legacyClientHome, 'settings.json')
  try {
    const info = await lstat(settingsPath)
    if (!info.isFile()) return null
  } catch {
    return null
  }

  let dshDataMode: unknown
  try {
    const parsed = JSON.parse(await readFile(settingsPath, 'utf8')) as unknown
    if (isRecord(parsed)) dshDataMode = parsed['dshDataMode']
  } catch {
    // Corrupted legacy settings still allow data directory detection via shared fallback.
  }

  const isolatedDsh = join(legacyClientHome, 'dsh')
  const sharedDsh = join(userHome, LEGACY_SHARED_DSH_NAME)
  let sourceDataDir: string | null = null
  let sourceMode: LegacyInstallDetection['sourceMode'] = 'settings-only'

  if (dshDataMode === 'isolated') {
    try {
      if ((await stat(isolatedDsh)).isDirectory()) {
        sourceDataDir = isolatedDsh
        sourceMode = 'isolated'
      }
    } catch {
      // Fall back to checking shared ~/.dsh when isolated data directory is absent.
    }
  }
  if (sourceDataDir === null) {
    try {
      if ((await stat(sharedDsh)).isDirectory()) {
        sourceDataDir = sharedDsh
        sourceMode = 'shared'
      }
    } catch {
      // Check isolated fallback below when ~/.dsh does not exist.
    }
  }
  if (sourceDataDir === null && dshDataMode !== 'shared') {
    try {
      if ((await stat(isolatedDsh)).isDirectory()) {
        sourceDataDir = isolatedDsh
        sourceMode = 'isolated'
      }
    } catch {
      // Settings-only when neither ~/.dsh nor isolated dsh directory exists.
    }
  }

  const estimatedBytes = sourceDataDir === null ? 0 : await estimateFilteredBytes(sourceDataDir, [])
  return { settingsPath, sourceDataDir, sourceMode, estimatedBytes }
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
    if (name !== 'lock' && !name.endsWith('.lock')) continue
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

function rewriteSinglePrefix(value: string, sourcePrefix: string, targetPrefix: string): string {
  const normSource = sourcePrefix.replaceAll('\\', '/').replace(/\/+$/, '')
  const normTarget = targetPrefix.replaceAll('\\', '/').replace(/\/+$/, '')
  const winSource = sourcePrefix.replaceAll('/', '\\').replace(/\\+$/, '')
  const winTarget = targetPrefix.replaceAll('/', '\\').replace(/\\+$/, '')

  if (value.startsWith(`file:${normSource}/`) || value === `file:${normSource}`) {
    return `file:${normTarget}${value.slice(`file:${normSource}`.length)}`
  }
  if (value.startsWith(`file:${winSource}\\`) || value === `file:${winSource}`) {
    return `file:${winTarget}${value.slice(`file:${winSource}`.length)}`
  }
  if (value === normSource || value.startsWith(`${normSource}/`)) {
    return `${normTarget}${value.slice(normSource.length)}`
  }
  if (value === winSource || value.startsWith(`${winSource}\\`)) {
    return `${winTarget}${value.slice(winSource.length)}`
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

async function copyDirectoryFiltered(
  sourceDir: string,
  targetDir: string,
  relParts: readonly string[],
  sourceRoots: readonly string[],
  targetRoot: string,
  log?: (message: string) => void,
): Promise<void> {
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
      let targetInfo
      try {
        targetInfo = await stat(src)
      } catch {
        log?.(`[legacy-import] skipped dangling symlink: ${src}`)
        continue
      }
      const rawTarget = await readlink(src)
      const resolvedTarget = resolve(dirname(src), rawTarget)
      const nextTarget = rewritePathPrefixes(resolvedTarget, sourceRoots, targetRoot)
      const linkTarget = nextTarget === resolvedTarget ? rawTarget : nextTarget
      const linkType = process.platform === 'win32'
        ? (targetInfo.isDirectory() ? 'junction' : 'file')
        : undefined
      try {
        await symlink(linkTarget, dst, linkType)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
          log?.(`[legacy-import] symlink permission denied on Windows, copying target instead: ${src}`)
          if (targetInfo.isDirectory()) {
            await copyDirectoryFiltered(src, dst, [...relParts, entry.name], sourceRoots, targetRoot, log)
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
      await copyDirectoryFiltered(src, dst, [...relParts, entry.name], sourceRoots, targetRoot, log)
      continue
    }

    if (info.isFile()) {
      await copyFile(src, dst)
    }
  }
}

async function sanitizeCredentialsFile(stagingDir: string, managedKeys: ReadonlySet<string>, log?: (message: string) => void): Promise<void> {
  const credPath = join(stagingDir, '.credentials.yaml')
  if (!existsSync(credPath)) return
  try {
    const raw = await readFile(credPath, 'utf8')
    const parsed = yaml.load(raw)
    if (!isRecord(parsed) || !isRecord(parsed['refs'])) return
    const refs = { ...parsed['refs'] }
    let removedAny = false
    for (const key of managedKeys) {
      if (Object.hasOwn(refs, key)) {
        Reflect.deleteProperty(refs, key)
        removedAny = true
      }
    }
    if (!removedAny) return
    if (Object.keys(refs).length === 0) {
      await rm(credPath, { force: true })
      return
    }
    const nextDoc = { ...parsed, refs }
    await writeFile(credPath, yaml.dump(nextDoc, { lineWidth: -1, noRefs: true }), { mode: 0o600 })
  } catch (error) {
    log?.(`[legacy-import] preserved unreadable .credentials.yaml: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function sanitizePatchFile(
  patchPath: string,
  sourceRoots: readonly string[],
  targetDshHome: string,
  replacePresetIndex: boolean,
  log?: (message: string) => void,
): Promise<void> {
  if (!existsSync(patchPath)) return
  const original = await readFile(patchPath, 'utf8')
  const normalized = original.replace(/\r\n/g, '\n')
  const stripped = normalized.replace(LEGACY_MANAGED_BLOCK_RE, '\n')
  try {
    const parsed = yaml.load(stripped, { schema: MIGRATION_PATCH_SCHEMA })
    const rewritten = rewriteYamlPaths(parsed, sourceRoots, targetDshHome)
    if (replacePresetIndex && Array.isArray(rewritten)) {
      for (const op of rewritten) {
        if (!isRecord(op)) continue
        const candidates: unknown[] = []
        if (op['id'] === 'plugin-market') candidates.push(op)
        if (Array.isArray(op['insert'])) candidates.push(...op['insert'])
        if (Array.isArray(op['update'])) candidates.push(...op['update'])
        for (const row of candidates) {
          if (!isRecord(row)) continue
          if (row['id'] !== 'plugin-market' && row['name'] !== '@deepseek-ai/dsh-plugin-market') continue
          const config = row['config']
          if (!isRecord(config) || !Array.isArray(config['indexes'])) continue
          config['indexes'] = config['indexes'].map((idx: unknown) =>
            idx === LEGACY_PRESET_URL ? NEW_PRESET_URL : idx,
          )
        }
      }
    }
    const dumped = rewritten == null ? '[]\n' : yaml.dump(rewritten, { lineWidth: 120, schema: MIGRATION_PATCH_SCHEMA })
    await writeFile(patchPath, dumped, { mode: 0o600 })
  } catch (error) {
    log?.(`[legacy-import] failed to parse YAML ${patchPath}: ${error instanceof Error ? error.message : String(error)}`)
    if (stripped !== normalized) {
      await writeFile(patchPath, stripped, { mode: 0o600 })
    }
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
  log?: (message: string) => void,
): Promise<string[]> {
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
      // Malformed legacy ledger still removes the ledger file and default gateway credential.
    }
  }

  await sanitizeCredentialsFile(stagingDir, managedCredentials, log)
  await rm(ledgerPath, { force: true })
  await sanitizePatchFile(join(stagingDir, 'cordis.patch.yml'), sourceRoots, targetDshHome, false, log)

  const skillsDir = join(stagingDir, 'skills')
  try {
    const skills = await readdir(skillsDir)
    for (const skill of skills) {
      const skillPath = join(skillsDir, skill)
      if (existsSync(join(skillPath, LEGACY_SKILL_MARKER))) {
        await rm(skillPath, { recursive: true, force: true })
      }
    }
  } catch {
    // No skills directory to clean.
  }

  const thirdPartyPackages = new Set<string>()
  let desktopHadBundledMarket = false
  const profilesDir = join(stagingDir, 'profiles')
  let profiles: string[] = []
  try {
    profiles = await readdir(profilesDir)
  } catch {
    profiles = []
  }

  for (const profile of profiles) {
    const profileDir = join(profilesDir, profile)
    const pkgPath = join(profileDir, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as Record<string, unknown>
        if (profile === 'desktop' && manifestDeclaresBundledMarket(pkg)) {
          desktopHadBundledMarket = true
        }
        if (isRecord(pkg['dependencies'])) {
          const nextDeps: Record<string, string> = {}
          for (const [dep, spec] of Object.entries(pkg['dependencies'])) {
            if (typeof spec !== 'string') continue
            if (profile === 'desktop' && dep === BUNDLED_MARKET_NAME) continue
            nextDeps[dep] = rewritePathPrefixes(spec, sourceRoots, targetDshHome)
            if (profile === 'desktop' && !dep.startsWith('@deepseek-ai/')) {
              thirdPartyPackages.add(dep)
            }
          }
          pkg['dependencies'] = nextDeps
        }
        if (profile === 'desktop') {
          for (const field of ['optionalDependencies', 'devDependencies', 'peerDependencies']) {
            if (isRecord(pkg[field])) {
              const nextSection = { ...pkg[field] }
              Reflect.deleteProperty(nextSection, BUNDLED_MARKET_NAME)
              pkg[field] = nextSection
            }
          }
          if (isRecord(pkg['dsh']) && isRecord(pkg['dsh']['profile']) && Array.isArray(pkg['dsh']['profile']['bundles'])) {
            pkg['dsh']['profile']['bundles'] = pkg['dsh']['profile']['bundles'].filter((b) => b !== BUNDLED_MARKET_NAME)
          }
        }
        await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, { mode: 0o600 })
      } catch (error) {
        log?.(`[legacy-import] left unreadable package.json untouched (${pkgPath}): ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    await sanitizePatchFile(
      join(profileDir, 'cordis.patch.yml'),
      sourceRoots,
      targetDshHome,
      profile === 'desktop',
      log,
    )
  }

  const desktopDir = join(profilesDir, 'desktop')
  const legacyMarketPath = join(desktopDir, LEGACY_MARKET_MARKER)
  const newMarketPath = join(desktopDir, NEW_MARKET_MARKER)
  if (existsSync(legacyMarketPath)) {
    if (desktopHadBundledMarket) {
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

function writeAtomicJsonSync(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 })
  const tmp = `${filePath}.${String(process.pid)}.tmp`
  const payload = `${JSON.stringify(data, null, 2)}\n`
  writeFileSync(tmp, payload, { mode: 0o600 })
  try {
    renameSync(tmp, filePath)
  } catch {
    rmSync(filePath, { force: true })
    renameSync(tmp, filePath)
  }
}

export function writePendingLegacyImport(clientHome: string, requestedAt = new Date().toISOString()): void {
  writeAtomicJsonSync(join(clientHome, PENDING_LEGACY_IMPORT_FILE), { requestedAt })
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
      ? parsed.packages.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : []
  } catch {
    return []
  }
}

export function clearPendingPluginReinstall(clientHome: string): void {
  rmSync(join(clientHome, PENDING_PLUGIN_REINSTALL_FILE), { force: true })
}

export function writeRemovedLegacyPlugins(clientHome: string, packages: readonly string[]): void {
  if (packages.length === 0) return
  writeAtomicJsonSync(join(clientHome, REMOVED_PLUGINS_FILE), { packages: [...packages] })
}

export function readRemovedLegacyPlugins(clientHome: string): string[] {
  const filePath = join(clientHome, REMOVED_PLUGINS_FILE)
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as { packages?: unknown }
    return Array.isArray(parsed.packages)
      ? parsed.packages.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : []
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

export async function importLegacyData(options: {
  readonly userHome: string
  readonly clientHome: string
  readonly chinese?: boolean
  readonly now?: Date
  readonly log?: (message: string) => void
  readonly renameFn?: (from: string, to: string) => Promise<void>
}): Promise<LegacyImportResult> {
  const { userHome, clientHome, log } = options
  const chinese = options.chinese !== false
  const doRename = options.renameFn ?? rename
  const targetDshHome = join(clientHome, 'dsh')
  const stagingDir = join(clientHome, 'dsh.import-staging')
  let keepPendingFlag = false

  try {
    const detected = await detectLegacyInstall(userHome)
    if (detected === null) {
      throw new Error(chinese ? '未检测到旧版 DSH Desktop Pro 安装目录' : 'Legacy DSH Desktop Pro installation was not found')
    }

    let backupDir: string | null = null
    let pendingPluginReinstalls: string[] = []

    if (detected.sourceDataDir !== null) {
      await assertNoActiveLegacyLocks(detected.sourceDataDir, chinese)
      await rm(stagingDir, { recursive: true, force: true })

      const sourceRoots = [detected.sourceDataDir]
      try {
        const resolvedReal = await realpath(detected.sourceDataDir)
        if (resolvedReal !== detected.sourceDataDir) sourceRoots.push(resolvedReal)
      } catch {
        // Keep original sourceDataDir when realpath is unavailable.
      }

      try {
        await copyDirectoryFiltered(
          detected.sourceDataDir,
          stagingDir,
          [],
          sourceRoots,
          targetDshHome,
          log,
        )
        pendingPluginReinstalls = await sanitizeStaging(stagingDir, sourceRoots, targetDshHome, log)
      } catch (error) {
        await rm(stagingDir, { recursive: true, force: true })
        throw error
      }

      if (existsSync(targetDshHome)) {
        const stamp = formatBackupTimestamp(options.now ?? new Date())
        let candidate = join(clientHome, `dsh.backup-${stamp}`)
        let suffix = 1
        while (existsSync(candidate)) {
          candidate = join(clientHome, `dsh.backup-${stamp}-${String(suffix)}`)
          suffix += 1
        }
        await doRename(targetDshHome, candidate)
        backupDir = candidate
      }

      try {
        await doRename(stagingDir, targetDshHome)
      } catch (swapError) {
        await rm(stagingDir, { recursive: true, force: true })
        if (backupDir !== null && !existsSync(targetDshHome)) {
          try {
            await doRename(backupDir, targetDshHome)
          } catch (rollbackError) {
            keepPendingFlag = true
            const detail = rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
            throw new Error(
              chinese
                ? `替换目标目录失败且无法自动恢复原数据，原数据已保留在备份目录 ${backupDir}（${detail}）`
                : `Failed to swap imported data and could not restore original directory; backup remains at ${backupDir} (${detail})`,
            )
          }
        }
        throw swapError
      }

      clearRemovedLegacyPlugins(clientHome)
      if (pendingPluginReinstalls.length > 0) {
        writePendingPluginReinstall(clientHome, pendingPluginReinstalls)
      } else {
        clearPendingPluginReinstall(clientHome)
      }
    }

    let rawLegacySettings: unknown = {}
    try {
      rawLegacySettings = JSON.parse(await readFile(detected.settingsPath, 'utf8')) as unknown
    } catch {
      rawLegacySettings = {}
    }
    const whitelisted: Partial<ClientSettings> = { onboardingCompleted: true }
    if (isRecord(rawLegacySettings)) {
      for (const key of SETTINGS_WHITELIST) {
        if (rawLegacySettings[key] !== undefined) {
          ;(whitelisted as Record<string, unknown>)[key] = rawLegacySettings[key]
        }
      }
    }
    createClientSettingsStore(clientHome).patchSettings(whitelisted)

    return {
      importedData: detected.sourceDataDir !== null,
      sourceDataDir: detected.sourceDataDir,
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
