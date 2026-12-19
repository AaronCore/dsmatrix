/**
 * Bring the profile's plugin packages in line with the desired state.
 *
 * Installation goes through the runtime's own `dsh plugin --profile desktop`
 * command — the same package manager, registry plan and compatibility checks
 * a person's own `dsh plugin add` gets — and runs after the runtime is up, so
 * DSH's module reload picks the change up without a restart.
 *
 * Only configured `required` (per policy) and `blocked` packages are touched.
 * Anything else the person installed stays; organisations that want an
 * allow-list enforce it at the registry they point `plugins.registry` at.
 * @module dsmatrix/enterprise/plugin-sync
 */

import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DesiredState, PluginInstallPolicy, RequiredPlugin } from '@dsmatrix/protocol'
import { BUNDLED_PLUGIN_NAME } from '../bundled-market/index.ts'
import { DESKTOP_PROFILE } from './profile-name.ts'
import {
  readManagedRequiredPlugins,
  readManagedSeededPlugins,
  writeManagedRequiredPlugins,
  writeManagedSeededPlugins,
} from './reconcile.ts'

export interface PluginPlan {
  install: Array<{ name: string; spec: string; policy?: PluginInstallPolicy }>
  remove: string[]
}

export type PluginFailureKind = 'not_found' | 'incompatible' | 'build_blocked' | 'network' | 'manifest' | 'unknown'

export interface PluginSyncFailure {
  name: string
  spec: string
  operation: 'install' | 'remove'
  kind: PluginFailureKind
  retryable: boolean
  stableKey: string
  message: string
}

export interface PluginSyncReport {
  problems: string[]
  failures: PluginSyncFailure[]
}

export interface LocalInstalledPluginState {
  declared?: string
  version?: string
  active: boolean
  bundledSeat?: boolean
}

interface ProfileManifest {
  dependencies?: Record<string, string>
  dsh?: { profile?: { bundles?: string[] } }
  [key: string]: unknown
}

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w.-]+))?(?:\+[\w.-]+)?$/

function comparePrerelease(a: string, b: string): number {
  const leftParts = a.split('.')
  const rightParts = b.split('.')
  const limit = Math.min(leftParts.length, rightParts.length)
  for (let index = 0; index < limit; index += 1) {
    const leftPart = leftParts[index] ?? ''
    const rightPart = rightParts[index] ?? ''
    if (leftPart === rightPart) continue
    const leftNum = /^\d+$/.test(leftPart)
    const rightNum = /^\d+$/.test(rightPart)
    if (leftNum && rightNum) return Number(leftPart) - Number(rightPart)
    if (leftNum !== rightNum) return leftNum ? -1 : 1
    return leftPart < rightPart ? -1 : 1
  }
  return leftParts.length - rightParts.length
}

export function compareSemver(a: string, b: string): number {
  const left = SEMVER_RE.exec(a.trim())
  const right = SEMVER_RE.exec(b.trim())
  if (left === null || right === null) return a.localeCompare(b)
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(left[index]) - Number(right[index])
    if (difference !== 0) return difference
  }
  if (left[4] === undefined || right[4] === undefined) {
    return left[4] === undefined ? (right[4] === undefined ? 0 : 1) : -1
  }
  return comparePrerelease(left[4], right[4])
}

function profileManifestPath(dshHome: string): string {
  return join(dshHome, 'profiles', DESKTOP_PROFILE, 'package.json')
}

type ManifestReadResult =
  | { status: 'ok'; manifest: ProfileManifest }
  | { status: 'missing' }
  | { status: 'error'; detail: string }

function readProfileManifestState(dshHome: string): ManifestReadResult {
  try {
    const parsed = JSON.parse(readFileSync(profileManifestPath(dshHome), 'utf8')) as ProfileManifest | null
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'error', detail: 'profile manifest is not a JSON object' }
    }
    return { status: 'ok', manifest: parsed }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing' }
    return { status: 'error', detail: error instanceof Error ? error.message : String(error) }
  }
}

function writeProfileManifestAtomic(dshHome: string, manifest: ProfileManifest): void {
  const file = profileManifestPath(dshHome)
  const temporary = file + '.' + String(process.pid) + '.managed.tmp'
  const backup = file + '.' + String(process.pid) + '.managed.bak'
  writeFileSync(temporary, JSON.stringify(manifest, undefined, 2) + '\n', { mode: 0o600 })
  try {
    renameSync(temporary, file)
  } catch {
    // Windows: a rename onto a live file can fail transiently; move aside to .bak
    // and roll back on failure so package.json is never deleted without replacement.
    try { rmSync(backup, { force: true }) } catch { /* nothing to clean up */ }
    try {
      try { renameSync(file, backup) } catch { /* nothing there yet */ }
      renameSync(temporary, file)
    } catch (error) {
      if (!existsSync(file)) {
        try { renameSync(backup, file) } catch { /* best effort */ }
      }
      try { rmSync(temporary, { force: true }) } catch { /* nothing to clean up */ }
      throw error
    }
    try { rmSync(backup, { force: true }) } catch { /* best effort */ }
  }
}

/** Remove an orphan bundle entry that has no matching dependency in `package.json`. */
function pruneOrphanBundle(dshHome: string, name: string): boolean {
  const read = readProfileManifestState(dshHome)
  if (read.status === 'missing') return true
  if (read.status === 'error') return false
  const manifest = read.manifest
  const dependencies = manifest.dependencies ?? {}
  if (Object.hasOwn(dependencies, name)) return false
  const bundles = manifest.dsh?.profile?.bundles
  if (!Array.isArray(bundles) || !bundles.includes(name)) return true
  manifest.dsh = {
    ...manifest.dsh,
    profile: { ...manifest.dsh?.profile, bundles: bundles.filter(entry => entry !== name) },
  }
  try {
    writeProfileManifestAtomic(dshHome, manifest)
    return true
  } catch {
    return false
  }
}

function installedVersion(dshHome: string, name: string): string | undefined {
  try {
    const pkgPath = join(dshHome, 'profiles', DESKTOP_PROFILE, 'node_modules', ...name.split('/'), 'package.json')
    const manifest = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown }
    return typeof manifest.version === 'string' ? manifest.version : undefined
  } catch {
    return undefined
  }
}

function hasBundledSeatDir(dshHome: string, name: string): boolean {
  const seatDir = join(dshHome, 'profiles', DESKTOP_PROFILE, 'node_modules', ...name.split('/'))
  try {
    if (lstatSync(seatDir).isSymbolicLink()) return false
  } catch {
    return false
  }
  const markerPath = join(seatDir, '.dsmatrix-seat.json')
  if (!existsSync(markerPath)) return false
  try {
    return (JSON.parse(readFileSync(markerPath, 'utf8')) as { owner?: unknown } | null)?.owner === 'dsmatrix'
  } catch {
    return false
  }
}

export function readLocalInstalledPlugins(dshHome: string): Map<string, LocalInstalledPluginState> {
  const read = readProfileManifestState(dshHome)
  const manifest = read.status === 'ok' ? read.manifest : {}
  const dependencies = manifest.dependencies ?? {}
  const bundles = new Set(manifest.dsh?.profile?.bundles ?? [])
  const names = new Set<string>([...Object.keys(dependencies), ...bundles])
  if (hasBundledSeatDir(dshHome, BUNDLED_PLUGIN_NAME)) names.add(BUNDLED_PLUGIN_NAME)
  const out = new Map<string, LocalInstalledPluginState>()
  for (const name of names) {
    const declared = typeof dependencies[name] === 'string' ? dependencies[name] : undefined
    const version = installedVersion(dshHome, name)
    const bundledSeat = hasBundledSeatDir(dshHome, name)
    if (declared === undefined && version === undefined && !bundledSeat) continue
    out.set(name, {
      ...declared !== undefined && { declared },
      ...version !== undefined && { version },
      active: bundles.has(name),
      ...bundledSeat && { bundledSeat: true },
    })
  }
  return out
}

export function isPluginPolicySatisfied(
  plugin: { name: string; spec: string; policy?: PluginInstallPolicy },
  local: LocalInstalledPluginState | undefined,
): boolean {
  const policy = plugin.policy ?? 'exact'
  if (policy === 'manual') return local?.version !== undefined && local.active
  const hasOrigin = local?.declared !== undefined || local?.bundledSeat === true
  if (policy === 'seed') return hasOrigin && local?.version !== undefined && local.active
  const declared = local?.declared
  const installed = local?.version
  if (!hasOrigin || installed === undefined || local?.active !== true) return false
  const exactVersion = plugin.spec.startsWith(plugin.name + '@') ? plugin.spec.slice(plugin.name.length + 1) : undefined
  if (exactVersion === undefined) {
    if (declared === undefined) return false
    // A pinned Git or tarball spec is satisfied when the profile records that same target and the package exists on disk.
    return declared === plugin.spec || declared.includes(plugin.spec.replace(/^git\+/, '').split('#')[1] ?? '\u0000')
  }
  return policy === 'min' ? compareSemver(installed, exactVersion) >= 0 : installed === exactVersion
}

export function automaticallyInstalledPlugins(state: DesiredState): RequiredPlugin[] {
  return (state.plugins?.required ?? []).filter(plugin => plugin.policy !== 'manual')
}

/** What has to change, judged from the profile on disk and the managed required-plugin ledger. */
export function planPluginSync(state: DesiredState, dshHome: string): PluginPlan {
  const read = readProfileManifestState(dshHome)
  const manifest = read.status === 'ok' ? read.manifest : {}
  const dependencies = manifest.dependencies ?? {}
  const bundles = new Set(manifest.dsh?.profile?.bundles ?? [])
  const trackedRequired = readManagedRequiredPlugins(dshHome)
  const seeded = new Set(readManagedSeededPlugins(dshHome))
  const allRequiredNames = new Set((state.plugins?.required ?? []).map(plugin => plugin.name))
  const plan: PluginPlan = { install: [], remove: [] }
  for (const plugin of automaticallyInstalledPlugins(state)) {
    const declared = dependencies[plugin.name]
    const installed = installedVersion(dshHome, plugin.name)
    const bundledSeat = hasBundledSeatDir(dshHome, plugin.name)
    const satisfied = isPluginPolicySatisfied(plugin, {
      ...declared !== undefined && { declared },
      ...installed !== undefined && { version: installed },
      active: bundles.has(plugin.name),
      ...bundledSeat && { bundledSeat: true },
    })
    if (plugin.policy === 'seed') {
      if (!seeded.has(plugin.name) && !satisfied) plan.install.push(plugin)
      continue
    }
    if (!satisfied) plan.install.push(plugin)
  }
  const removals = new Set<string>()
  const blockedSet = blockedPluginNameSet(state)
  for (const name of blockedSet) removals.add(name)
  for (const name of trackedRequired) {
    if (!allRequiredNames.has(name)) removals.add(name)
  }
  for (const name of removals) {
    if (Object.hasOwn(dependencies, name) || bundles.has(name) || (blockedSet.has(name) && hasBundledSeatDir(dshHome, name))) {
      plan.remove.push(name)
    }
  }
  return plan
}

export type PluginCommandRunner = (args: string[], target?: { dshHome?: string }) => Promise<{ ok: boolean; output: string }>

export interface PluginSyncCopy {
  /** Employee-facing problem copy follows the host UI language. */
  chinese?(): boolean
  /** Ordered npm registries to try (`registry` followed by `fallbackRegistries`). */
  registries?: readonly string[]
  /** Optional per-plugin registry override (used to isolate self-hosted packages from public fallbacks). */
  registriesForPlugin?: (name: string) => readonly string[] | undefined
  /** When set, allows orphan `dsh.profile.bundles` cleanup without invoking `pnpm remove`. */
  dshHome?: string
  /** Package names removed because they are blocked (others are withdrawn required plugins). */
  blocked?: ReadonlySet<string>
  /** Explicit single-plugin removal removes unlinked bundled-seat directories too. */
  removeBundledSeat?: boolean
  /** Interactive workbench action: report direct failure reasons without auto-retry wording. */
  manual?: boolean
  /** Skip installing these package names during background sync (per-plugin retry backoff). */
  skipInstallNames?: ReadonlySet<string>
  /** Skip removing these package names during background sync (per-plugin retry backoff). */
  skipRemoveNames?: ReadonlySet<string>
}

export function blockedPluginNameSet(state: DesiredState): ReadonlySet<string> {
  return new Set(state.plugins?.blocked ?? [])
}

export function pluginRegistries(state: DesiredState): string[] {
  const out: string[] = []
  for (const url of [state.plugins?.registry, ...(state.plugins?.fallbackRegistries ?? [])]) {
    if (typeof url === 'string' && url !== '' && !out.includes(url)) out.push(url)
  }
  return out
}

export function redactMarketTokens(text: string): string {
  return text.replace(/(\/v1\/market\/)[^/\s]+(\/)/g, '$1<redacted>$2')
}

function zh(copy: PluginSyncCopy, chineseText: string, englishText: string): string {
  return copy.chinese?.() === true ? chineseText : englishText
}

function explainPluginInstallFailure(
  spec: string,
  output: string,
  copy: PluginSyncCopy,
): { kind: PluginFailureKind; retryable: boolean; message: string } {
  const safeSpec = redactMarketTokens(spec)
  const safeOutput = redactMarketTokens(output)
  const tail = safeOutput.slice(-400)
  const isGit = /^git\+/i.test(spec)
  const manual = copy.manual === true
  if (isGit && /allowBuilds|prepare|ignored build scripts/i.test(safeOutput)) {
    return {
      kind: 'build_blocked',
      retryable: false,
      message: manual
        ? zh(copy,
          '无法安装 Git 插件（' + safeSpec + '）：构建脚本被 pnpm 拦截。（' + tail + '）',
          'Could not install Git plugin (' + safeSpec + '): build script blocked by pnpm. (' + tail + ')')
        : zh(copy,
          '无法安装组织要求的 Git 插件（' + safeSpec + '）：构建脚本被 pnpm 拦截。请联系管理员/IT 改用内部 npm 镜像或上传 .tgz 安装包。（' + tail + '）',
          'A Git plugin required by your organisation (' + safeSpec + ') could not be installed because its build script was blocked by pnpm. Contact your administrator/IT to use an internal npm mirror or upload a .tgz package. (' + tail + ')'),
    }
  }
  if (isGit && /Could not resolve|unable to access|Authentication failed|Permission denied|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fatal:/i.test(safeOutput)) {
    return {
      kind: 'network',
      retryable: true,
      message: manual
        ? zh(copy,
          '无法连接 Git 插件仓库（' + safeSpec + '），请检查网络或代理设置后重试。（' + tail + '）',
          'Could not reach the Git repository for plugin (' + safeSpec + '). Check your network or proxy and try again. (' + tail + ')')
        : zh(copy,
          '无法连接组织要求的 Git 插件仓库（' + safeSpec + '）。客户端会稍后重试；如在内网环境，请联系管理员/IT 改用内部 npm 镜像或上传 .tgz 安装包。（' + tail + '）',
          'Could not reach the Git repository for a required plugin (' + safeSpec + '). The client will retry; in an intranet environment, ask your administrator/IT to use an internal npm mirror or upload a .tgz package. (' + tail + ')'),
    }
  }
  if (/ERR_PNPM_FETCH_404|\bE404\b|404 Not Found/i.test(safeOutput)) {
    return {
      kind: 'not_found',
      retryable: false,
      message: manual
        ? zh(copy,
          '在配置的镜像源中未找到插件（' + safeSpec + '），请联系管理员/IT 检查包名、版本或镜像源配置。（' + tail + '）',
          'Plugin (' + safeSpec + ') was not found in the configured registry. Contact your administrator/IT to verify the package name, version, or registry. (' + tail + ')')
        : zh(copy,
          '在配置的镜像源中未找到组织要求的插件（' + safeSpec + '）。已暂停自动重试；请联系管理员/IT 检查包名、版本或镜像源配置后，在企业工作台点击「立即同步」或手动重试。（' + tail + '）',
          'A plugin required by your organisation (' + safeSpec + ') was not found in the configured registry. Automatic retries are paused; contact your administrator/IT to verify the package name, version, or registry, then use Sync Now or retry in Enterprise Workbench. (' + tail + ')'),
    }
  }
  if (/installation rejected|bundle activation rejected|\bincompatible\b/i.test(safeOutput)) {
    return {
      kind: 'incompatible',
      retryable: false,
      message: manual
        ? zh(copy,
          '无法安装插件（' + safeSpec + '）：插件与当前客户端运行时版本不兼容。（' + tail + '）',
          'Could not install plugin (' + safeSpec + '): incompatible with the current client runtime. (' + tail + ')')
        : zh(copy,
          '无法安装组织要求的插件（' + safeSpec + '）：插件与当前客户端运行时版本不兼容，已暂停自动重试；请联系管理员/IT。（' + tail + '）',
          'A plugin required by your organisation (' + safeSpec + ') is incompatible with the current runtime and automatic retries are paused; contact your administrator/IT. (' + tail + ')'),
    }
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|ERR_PNPM_FETCH/i.test(safeOutput)) {
    return {
      kind: 'network',
      retryable: true,
      message: manual
        ? zh(copy,
          '无法连接插件镜像源，未能安装插件（' + safeSpec + '），请检查网络或 VPN 后重试。（' + tail + '）',
          'Could not reach the plugin registry to install (' + safeSpec + '). Check your network or VPN and try again. (' + tail + ')')
        : zh(copy,
          '无法连接插件镜像源，未能安装组织要求的插件（' + safeSpec + '）。客户端会稍后重试；请检查内网/VPN 或联系管理员/IT。（' + tail + '）',
          'Could not reach the plugin registry while installing a required plugin (' + safeSpec + '). The client will retry; check your network/VPN or contact your administrator/IT. (' + tail + ')'),
    }
  }
  return {
    kind: 'unknown',
    retryable: true,
    message: manual
      ? zh(copy,
        '安装插件失败（' + safeSpec + '）：' + tail,
        'Could not install plugin (' + safeSpec + '): ' + tail)
      : zh(copy,
        '无法安装组织要求的插件（' + safeSpec + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（could not install ' + safeSpec + ': ' + tail + '）',
        'A plugin required by your organisation could not be installed (' + safeSpec + '). The client will retry; if this keeps happening, contact your administrator/IT. (could not install ' + safeSpec + ': ' + tail + ')'),
  }
}

export interface PluginSyncOutcome {
  problems: string[]
  failures: PluginSyncFailure[]
  failedRemovals: ReadonlySet<string>
  failedInstalls: ReadonlySet<string>
}

async function runInstallCommand(
  spec: string,
  run: PluginCommandRunner,
  copy: PluginSyncCopy,
): Promise<{ ok: boolean; output: string }> {
  const registries = copy.registries ?? []
  const runTarget = copy.dshHome === undefined ? undefined : { dshHome: copy.dshHome }
  if (registries.length === 0) {
    return run(['plugin', '--profile', DESKTOP_PROFILE, 'add', spec], runTarget)
  }
  let firstFailure: { ok: boolean; output: string } | undefined
  let firstRetryableFailure: { ok: boolean; output: string } | undefined
  let lastResult: { ok: boolean; output: string } = { ok: false, output: '' }
  for (const registry of registries) {
    lastResult = await run(['plugin', '--profile', DESKTOP_PROFILE, 'add', spec, '--registry=' + registry], runTarget)
    if (lastResult.ok) return lastResult
    if (firstFailure === undefined) firstFailure = lastResult
    const explained = explainPluginInstallFailure(spec, lastResult.output, copy)
    if (explained.kind === 'incompatible' || explained.kind === 'build_blocked') {
      // Switching registries cannot resolve compatibility or build-script refusals.
      return lastResult
    }
    if (firstRetryableFailure === undefined && explained.retryable) {
      firstRetryableFailure = lastResult
    }
  }
  return firstRetryableFailure ?? firstFailure ?? lastResult
}

async function executePluginSync(plan: PluginPlan, run: PluginCommandRunner, copy: PluginSyncCopy = {}): Promise<PluginSyncOutcome> {
  const problems: string[] = []
  const failures: PluginSyncFailure[] = []
  const failedRemovals = new Set<string>()
  const failedInstalls = new Set<string>()
  const registries = copy.registries ?? []
  const blocked = copy.blocked
  const runTarget = copy.dshHome === undefined ? undefined : { dshHome: copy.dshHome }
  for (const name of plan.remove) {
    if (copy.dshHome !== undefined) {
      const read = readProfileManifestState(copy.dshHome)
      if (read.status === 'error') {
        failedRemovals.add(name)
        const message = zh(copy,
          '无法读取 Web Profile 清单，未能移除插件（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（' + read.detail + '）',
          'Could not read the web profile manifest while removing plugin (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT. (' + read.detail + ')')
        problems.push(message)
        failures.push({ name, spec: name, operation: 'remove', kind: 'manifest', retryable: true, stableKey: 'remove:' + name + ':manifest', message })
        continue
      }
      if (read.status === 'missing') continue
      if (!Object.hasOwn(read.manifest.dependencies ?? {}, name)) {
        if (!pruneOrphanBundle(copy.dshHome, name)) {
          failedRemovals.add(name)
          const message = zh(copy,
            '无法移除残留插件配置（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。',
            'Could not remove leftover plugin entry (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT.')
          problems.push(message)
          failures.push({ name, spec: name, operation: 'remove', kind: 'manifest', retryable: true, stableKey: 'remove:' + name + ':orphan', message })
        }
        const shouldRemoveSeat = copy.removeBundledSeat === true || blocked === undefined || blocked.has(name)
        if (shouldRemoveSeat && hasBundledSeatDir(copy.dshHome, name)) {
          try {
            rmSync(join(copy.dshHome, 'profiles', DESKTOP_PROFILE, 'node_modules', ...name.split('/')), { recursive: true, force: true })
          } catch {
            failedRemovals.add(name)
            const message = copy.manual === true
              ? zh(copy,
                '无法移除内置插件副本（' + name + '），请稍后重试。',
                'Could not remove bundled plugin copy (' + name + '). Please try again.')
              : zh(copy,
                '无法移除组织禁用的内置插件（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。',
                'Could not remove the bundled plugin blocked by your organisation (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT.')
            problems.push(message)
            failures.push({ name, spec: name, operation: 'remove', kind: 'manifest', retryable: true, stableKey: 'remove:' + name + ':seat', message })
          }
        }
        continue
      }
    }
    const args = ['plugin', '--profile', DESKTOP_PROFILE, 'remove', name]
    if (registries[0] !== undefined) args.push('--config.registry=' + registries[0])
    const result = await run(args, runTarget)
    if (!result.ok) {
      failedRemovals.add(name)
      const tail = redactMarketTokens(result.output).slice(-400)
      const isBlocked = blocked === undefined || blocked.has(name)
      const message = copy.manual === true
        ? zh(copy,
          '无法卸载插件（' + name + '）。（' + tail + '）',
          'Could not uninstall plugin (' + name + '). (' + tail + ')')
        : isBlocked
          ? zh(copy,
            '无法移除组织禁用的插件（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（could not remove blocked plugins: ' + tail + '）',
            'The plugins blocked by your organisation could not be removed (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT. (could not remove blocked plugins: ' + tail + ')')
          : zh(copy,
            '无法移除组织已取消的必装插件（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（could not remove withdrawn required plugin: ' + tail + '）',
            'A plugin no longer required by your organisation could not be removed (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT. (could not remove withdrawn required plugin: ' + tail + ')')
      problems.push(message)
      failures.push({ name, spec: name, operation: 'remove', kind: 'unknown', retryable: true, stableKey: 'remove:' + name, message })
    } else if (copy.dshHome !== undefined && !pruneOrphanBundle(copy.dshHome, name)) {
      failedRemovals.add(name)
      const message = zh(copy,
        '无法清理已卸载插件的残留配置（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。',
        'Could not clean up leftover configuration for removed plugin (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT.')
      problems.push(message)
      failures.push({ name, spec: name, operation: 'remove', kind: 'manifest', retryable: true, stableKey: 'remove:' + name + ':cleanup', message })
    }
  }
  for (const plugin of plan.install) {
    const itemRegistries = copy.registriesForPlugin?.(plugin.name)
    const installCopy = itemRegistries !== undefined ? { ...copy, registries: itemRegistries } : copy
    const result = await runInstallCommand(plugin.spec, run, installCopy)
    if (!result.ok) {
      failedInstalls.add(plugin.name)
      const explained = explainPluginInstallFailure(plugin.spec, result.output, copy)
      problems.push(explained.message)
      failures.push({
        name: plugin.name,
        spec: plugin.spec,
        operation: 'install',
        kind: explained.kind,
        retryable: explained.retryable,
        stableKey: 'install:' + plugin.spec + ':' + explained.kind,
        message: explained.message,
      })
    }
  }
  return { problems, failures, failedRemovals, failedInstalls }
}

/** Run the plan; every step is attempted and failures are returned as problems. */
export async function runPluginSync(plan: PluginPlan, run: PluginCommandRunner, copy: PluginSyncCopy = {}): Promise<string[]> {
  return (await executePluginSync(plan, run, copy)).problems
}

/** Plan, run, and update the required/seeded plugin ledgers atomically for one desired state. */
export async function syncManagedPluginsDetailed(
  state: DesiredState,
  dshHome: string,
  run: PluginCommandRunner,
  copy: Omit<PluginSyncCopy, 'dshHome' | 'blocked'> = {},
): Promise<PluginSyncReport> {
  const before = readProfileManifestState(dshHome)
  if (before.status === 'error') {
    const message = zh(copy,
      '无法读取 Web Profile 清单，暂未同步组织插件。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（' + before.detail + '）',
      'Could not read the web profile manifest, so organisation plugins were not synced. The client will retry; if this keeps happening, contact your administrator/IT. (' + before.detail + ')')
    return {
      problems: [message],
      failures: [{
        name: '',
        spec: '',
        operation: 'install',
        kind: 'manifest',
        retryable: true,
        stableKey: 'manifest:before',
        message,
      }],
    }
  }
  const rawPlan = planPluginSync(state, dshHome)
  const plan: PluginPlan = {
    install: copy.skipInstallNames === undefined ? rawPlan.install : rawPlan.install.filter(item => !copy.skipInstallNames?.has(item.name)),
    remove: copy.skipRemoveNames === undefined ? rawPlan.remove : rawPlan.remove.filter(name => !copy.skipRemoveNames?.has(name)),
  }
  const blocked = blockedPluginNameSet(state)
  const outcome = await executePluginSync(plan, run, {
    ...copy,
    registries: copy.registries ?? pluginRegistries(state),
    dshHome,
    blocked,
  })
  const previousTracked = readManagedRequiredPlugins(dshHome)
  const previousSeeded = readManagedSeededPlugins(dshHome)
  const enforcedNames = (state.plugins?.required ?? [])
    .filter(plugin => {
      const policy = plugin.policy ?? 'exact'
      return policy === 'exact' || policy === 'min'
    })
    .map(plugin => plugin.name)
  const seededPolicyNames = (state.plugins?.required ?? [])
    .filter(plugin => plugin.policy === 'seed')
    .map(plugin => plugin.name)
  const plannedSeedInstalls = new Set(plan.install.filter(p => p.policy === 'seed').map(p => p.name))
  const after = readProfileManifestState(dshHome)
  if (after.status === 'error') {
    const preserved = new Set(previousTracked)
    for (const name of enforcedNames) {
      if (!outcome.failedInstalls.has(name) && copy.skipInstallNames?.has(name) !== true) preserved.add(name)
    }
    writeManagedRequiredPlugins(dshHome, [...preserved])
    const preservedSeeded = new Set(previousSeeded.filter(name => !blocked.has(name) || outcome.failedRemovals.has(name) || copy.skipRemoveNames?.has(name) === true))
    for (const name of seededPolicyNames) {
      if (plannedSeedInstalls.has(name) && !outcome.failedInstalls.has(name)) preservedSeeded.add(name)
    }
    writeManagedSeededPlugins(dshHome, [...preservedSeeded])
    const message = zh(copy,
      '同步后无法读取 Web Profile 清单，已保留插件台账等待下次重试。（' + after.detail + '）',
      'Could not read the web profile manifest after plugin sync; keeping the plugin ledger for the next retry. (' + after.detail + ')')
    return {
      problems: [...outcome.problems, message],
      failures: [
        ...outcome.failures,
        {
          name: '',
          spec: '',
          operation: 'install',
          kind: 'manifest',
          retryable: true,
          stableKey: 'manifest:after',
          message,
        },
      ],
    }
  }
  const dependencies = after.status === 'ok' ? (after.manifest.dependencies ?? {}) : {}
  const bundles = new Set(after.status === 'ok' ? (after.manifest.dsh?.profile?.bundles ?? []) : [])
  const nextTracked = new Set<string>()
  for (const name of enforcedNames) {
    if ((!outcome.failedInstalls.has(name) && copy.skipInstallNames?.has(name) !== true) || Object.hasOwn(dependencies, name) || bundles.has(name) || hasBundledSeatDir(dshHome, name)) {
      nextTracked.add(name)
    }
  }
  for (const name of previousTracked) {
    if (!nextTracked.has(name) && (outcome.failedRemovals.has(name) || copy.skipRemoveNames?.has(name) === true)) {
      nextTracked.add(name)
    }
  }
  writeManagedRequiredPlugins(dshHome, [...nextTracked])
  const nextSeeded = new Set<string>()
  for (const name of previousSeeded) {
    if (!blocked.has(name) || outcome.failedRemovals.has(name) || copy.skipRemoveNames?.has(name) === true) {
      nextSeeded.add(name)
    }
  }
  for (const name of seededPolicyNames) {
    if ((Object.hasOwn(dependencies, name) || hasBundledSeatDir(dshHome, name)) && installedVersion(dshHome, name) !== undefined && bundles.has(name)) {
      nextSeeded.add(name)
    }
  }
  writeManagedSeededPlugins(dshHome, [...nextSeeded])
  return { problems: outcome.problems, failures: outcome.failures }
}

/** Plan, run, and update the required-plugin ledger atomically for one desired state. */
export async function syncManagedPlugins(
  state: DesiredState,
  dshHome: string,
  run: PluginCommandRunner,
  copy: Omit<PluginSyncCopy, 'dshHome' | 'blocked'> = {},
): Promise<string[]> {
  return (await syncManagedPluginsDetailed(state, dshHome, run, copy)).problems
}

export async function installSinglePlugin(
  plugin: { name: string; spec: string; markSeeded?: boolean; trackRequired?: boolean },
  dshHome: string,
  run: PluginCommandRunner,
  copy: Omit<PluginSyncCopy, 'dshHome' | 'blocked'> = {},
): Promise<{ ok: boolean; version?: string; failure?: PluginSyncFailure }> {
  const effectiveCopy: PluginSyncCopy = { manual: true, ...copy, dshHome }
  const result = await runInstallCommand(plugin.spec, run, effectiveCopy)
  if (!result.ok) {
    const explained = explainPluginInstallFailure(plugin.spec, result.output, effectiveCopy)
    return {
      ok: false,
      failure: {
        name: plugin.name,
        spec: plugin.spec,
        operation: 'install',
        kind: explained.kind,
        retryable: explained.retryable,
        stableKey: 'install:' + plugin.spec + ':' + explained.kind,
        message: explained.message,
      },
    }
  }
  if (plugin.markSeeded === true) {
    const seeded = readManagedSeededPlugins(dshHome)
    if (!seeded.includes(plugin.name)) writeManagedSeededPlugins(dshHome, [...seeded, plugin.name])
  }
  if (plugin.trackRequired === true) {
    const tracked = readManagedRequiredPlugins(dshHome)
    if (!tracked.includes(plugin.name)) writeManagedRequiredPlugins(dshHome, [...tracked, plugin.name])
  }
  const version = installedVersion(dshHome, plugin.name)
  return { ok: true, ...version !== undefined && { version } }
}

export async function removeSinglePlugin(
  name: string,
  dshHome: string,
  run: PluginCommandRunner,
  copy: Omit<PluginSyncCopy, 'dshHome' | 'blocked'> = {},
): Promise<{ ok: boolean; failure?: PluginSyncFailure }> {
  const outcome = await executePluginSync({ install: [], remove: [name] }, run, {
    manual: true,
    ...copy,
    dshHome,
    blocked: new Set(),
    removeBundledSeat: true,
  })
  if (outcome.failures.length > 0) {
    return { ok: false, failure: outcome.failures[0] }
  }
  const tracked = readManagedRequiredPlugins(dshHome)
  if (tracked.includes(name)) {
    writeManagedRequiredPlugins(dshHome, tracked.filter(entry => entry !== name))
  }
  return { ok: true }
}

/** Remove all enterprise-required plugins recorded in the ledger (used on sign-out / wipe). */
export async function removeManagedPlugins(
  dshHome: string,
  run: PluginCommandRunner,
  copy: Omit<PluginSyncCopy, 'dshHome' | 'blocked'> = {},
): Promise<string[]> {
  const tracked = readManagedRequiredPlugins(dshHome)
  if (tracked.length === 0) {
    writeManagedSeededPlugins(dshHome, [])
    return []
  }
  const read = readProfileManifestState(dshHome)
  if (read.status === 'error') {
    return [zh(copy,
      '无法读取 Web Profile 清单，未能卸载企业必装插件。请稍后重试或联系管理员/IT。（' + read.detail + '）',
      'Could not read the web profile manifest while removing required organisation plugins. Retry later or contact your administrator/IT. (' + read.detail + ')')]
  }
  if (read.status === 'missing') {
    writeManagedRequiredPlugins(dshHome, [])
    writeManagedSeededPlugins(dshHome, [])
    return []
  }
  const dependencies = read.manifest.dependencies ?? {}
  const bundles = new Set(read.manifest.dsh?.profile?.bundles ?? [])
  const remove = tracked.filter(name => Object.hasOwn(dependencies, name) || bundles.has(name))
  if (remove.length === 0) {
    writeManagedRequiredPlugins(dshHome, [])
    writeManagedSeededPlugins(dshHome, [])
    return []
  }
  const outcome = await executePluginSync({ install: [], remove }, run, { ...copy, dshHome, blocked: new Set() })
  writeManagedRequiredPlugins(dshHome, tracked.filter(name => outcome.failedRemovals.has(name)))
  writeManagedSeededPlugins(dshHome, [])
  return outcome.problems
}
