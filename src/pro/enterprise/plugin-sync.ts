/**
 * Bring the profile's plugin packages in line with the desired state.
 *
 * Installation goes through the runtime's own `dsh plugin --profile web`
 * command — the same package manager, registry plan and compatibility checks
 * a person's own `dsh plugin add` gets — and runs after the runtime is up, so
 * DSH's module reload picks the change up without a restart.
 *
 * Only `required` and `blocked` packages are touched. Anything else the
 * person installed stays; organisations that want an allow-list enforce it at
 * the registry they point `plugins.registry` at.
 * @module dsh-desktop-pro/enterprise/plugin-sync
 */

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DesiredState } from '@dsh-desktop-pro/protocol'
import { DESKTOP_PROFILE } from './profile-name.ts'
import { readManagedRequiredPlugins, writeManagedRequiredPlugins } from './reconcile.ts'

export interface PluginPlan {
  install: Array<{ name: string; spec: string }>
  remove: string[]
}

interface ProfileManifest {
  dependencies?: Record<string, string>
  dsh?: { profile?: { bundles?: string[] } }
  [key: string]: unknown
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
    const manifest = JSON.parse(readFileSync(join(dshHome, 'profiles', DESKTOP_PROFILE, 'node_modules', name, 'package.json'), 'utf8')) as { version?: unknown }
    return typeof manifest.version === 'string' ? manifest.version : undefined
  } catch {
    return undefined
  }
}

/** What has to change, judged from the profile on disk and the managed required-plugin ledger. */
export function planPluginSync(state: DesiredState, dshHome: string): PluginPlan {
  const read = readProfileManifestState(dshHome)
  const manifest = read.status === 'ok' ? read.manifest : {}
  const dependencies = manifest.dependencies ?? {}
  const bundles = new Set(manifest.dsh?.profile?.bundles ?? [])
  const trackedRequired = readManagedRequiredPlugins(dshHome)
  const requiredNames = new Set((state.plugins?.required ?? []).map(plugin => plugin.name))
  const plan: PluginPlan = { install: [], remove: [] }
  for (const plugin of state.plugins?.required ?? []) {
    const declared = dependencies[plugin.name]
    const installed = installedVersion(dshHome, plugin.name)
    const exactVersion = plugin.spec.startsWith(plugin.name + '@') ? plugin.spec.slice(plugin.name.length + 1) : undefined
    const satisfied = declared !== undefined && bundles.has(plugin.name) && installed !== undefined && (exactVersion !== undefined
      ? installed === exactVersion
      // A pinned Git or tarball spec is satisfied when the profile records that same target and the package exists on disk.
      : declared === plugin.spec || declared.includes(plugin.spec.replace(/^git\+/, '').split('#')[1] ?? '\u0000'))
    if (!satisfied) plan.install.push(plugin)
  }
  const removals = new Set<string>()
  for (const name of state.plugins?.blocked ?? []) removals.add(name)
  for (const name of trackedRequired) {
    if (!requiredNames.has(name)) removals.add(name)
  }
  for (const name of removals) {
    if (Object.hasOwn(dependencies, name) || bundles.has(name)) plan.remove.push(name)
  }
  return plan
}

export type PluginCommandRunner = (args: string[], target?: { dshHome?: string }) => Promise<{ ok: boolean; output: string }>

export interface PluginSyncCopy {
  /** Employee-facing problem copy follows the host UI language. */
  chinese?(): boolean
  /** Ordered npm registries to try (`registry` followed by `fallbackRegistries`). */
  registries?: readonly string[]
  /** When set, allows orphan `dsh.profile.bundles` cleanup without invoking `pnpm remove`. */
  dshHome?: string
  /** Package names removed because they are blocked (others are withdrawn required plugins). */
  blocked?: ReadonlySet<string>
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

function explainPluginInstallFailure(spec: string, output: string, copy: PluginSyncCopy): string {
  const safeOutput = redactMarketTokens(output)
  const tail = safeOutput.slice(-400)
  const isGit = /^git\+/i.test(spec)
  if (isGit && /allowBuilds|prepare|ignored build scripts/i.test(safeOutput)) {
    return zh(copy,
      '无法安装组织要求的 Git 插件（' + spec + '）：构建脚本被 pnpm 拦截。请联系管理员/IT 改用内部 npm 镜像或上传 .tgz 安装包。（' + tail + '）',
      'A Git plugin required by your organisation (' + spec + ') could not be installed because its build script was blocked by pnpm. Contact your administrator/IT to use an internal npm mirror or upload a .tgz package. (' + tail + ')')
  }
  if (isGit && /Could not resolve|unable to access|Authentication failed|Permission denied|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fatal:/i.test(safeOutput)) {
    return zh(copy,
      '无法连接组织要求的 Git 插件仓库（' + spec + '）。客户端会稍后重试；如在内网环境，请联系管理员/IT 改用内部 npm 镜像或上传 .tgz 安装包。（' + tail + '）',
      'Could not reach the Git repository for a required plugin (' + spec + '). The client will retry; in an intranet environment, ask your administrator/IT to use an internal npm mirror or upload a .tgz package. (' + tail + ')')
  }
  if (/ERR_PNPM_FETCH_404|\bE404\b|404 Not Found/i.test(safeOutput)) {
    return zh(copy,
      '在配置的镜像源中未找到组织要求的插件（' + spec + '）。客户端会稍后重试；请联系管理员/IT 检查包名、版本或镜像源配置。（' + tail + '）',
      'A plugin required by your organisation (' + spec + ') was not found in the configured registry. The client will retry; contact your administrator/IT to verify the package name, version, or registry. (' + tail + ')')
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|ERR_PNPM_FETCH/i.test(safeOutput)) {
    return zh(copy,
      '无法连接插件镜像源，未能安装组织要求的插件（' + spec + '）。客户端会稍后重试；请检查内网/VPN 或联系管理员/IT。（' + tail + '）',
      'Could not reach the plugin registry while installing a required plugin (' + spec + '). The client will retry; check your network/VPN or contact your administrator/IT. (' + tail + ')')
  }
  return zh(copy,
    '无法安装组织要求的插件（' + spec + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（could not install ' + spec + ': ' + tail + '）',
    'A plugin required by your organisation could not be installed (' + spec + '). The client will retry; if this keeps happening, contact your administrator/IT. (could not install ' + spec + ': ' + tail + ')')
}

export interface PluginSyncOutcome {
  problems: string[]
  failedRemovals: ReadonlySet<string>
  failedInstalls: ReadonlySet<string>
}

async function executePluginSync(plan: PluginPlan, run: PluginCommandRunner, copy: PluginSyncCopy = {}): Promise<PluginSyncOutcome> {
  const problems: string[] = []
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
        problems.push(zh(copy,
          '无法读取 Web Profile 清单，未能移除插件（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（' + read.detail + '）',
          'Could not read the web profile manifest while removing plugin (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT. (' + read.detail + ')'))
        continue
      }
      if (read.status === 'missing') continue
      if (!Object.hasOwn(read.manifest.dependencies ?? {}, name)) {
        if (!pruneOrphanBundle(copy.dshHome, name)) {
          failedRemovals.add(name)
          problems.push(zh(copy,
            '无法移除残留插件配置（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。',
            'Could not remove leftover plugin entry (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT.'))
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
      problems.push(isBlocked
        ? zh(copy,
          '无法移除组织禁用的插件（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（could not remove blocked plugins: ' + tail + '）',
          'The plugins blocked by your organisation could not be removed (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT. (could not remove blocked plugins: ' + tail + ')')
        : zh(copy,
          '无法移除组织已取消的必装插件（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（could not remove withdrawn required plugin: ' + tail + '）',
          'A plugin no longer required by your organisation could not be removed (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT. (could not remove withdrawn required plugin: ' + tail + ')'))
    } else if (copy.dshHome !== undefined && !pruneOrphanBundle(copy.dshHome, name)) {
      failedRemovals.add(name)
      problems.push(zh(copy,
        '无法清理已卸载插件的残留配置（' + name + '）。客户端会稍后重试；如果仍然失败，请联系管理员/IT。',
        'Could not clean up leftover configuration for removed plugin (' + name + '). The client will retry; if this keeps happening, contact your administrator/IT.'))
    }
  }
  for (const plugin of plan.install) {
    let result: { ok: boolean; output: string } = { ok: false, output: '' }
    if (registries.length === 0) {
      result = await run(['plugin', '--profile', DESKTOP_PROFILE, 'add', plugin.spec], runTarget)
    } else {
      for (const registry of registries) {
        result = await run(['plugin', '--profile', DESKTOP_PROFILE, 'add', plugin.spec, '--registry=' + registry], runTarget)
        if (result.ok) break
      }
    }
    if (!result.ok) {
      failedInstalls.add(plugin.name)
      problems.push(explainPluginInstallFailure(plugin.spec, result.output, copy))
    }
  }
  return { problems, failedRemovals, failedInstalls }
}

/** Run the plan; every step is attempted and failures are returned as problems. */
export async function runPluginSync(plan: PluginPlan, run: PluginCommandRunner, copy: PluginSyncCopy = {}): Promise<string[]> {
  return (await executePluginSync(plan, run, copy)).problems
}

/** Plan, run, and update the required-plugin ledger atomically for one desired state. */
export async function syncManagedPlugins(
  state: DesiredState,
  dshHome: string,
  run: PluginCommandRunner,
  copy: Omit<PluginSyncCopy, 'dshHome' | 'blocked'> = {},
): Promise<string[]> {
  const before = readProfileManifestState(dshHome)
  if (before.status === 'error') {
    return [zh(copy,
      '无法读取 Web Profile 清单，暂未同步组织插件。客户端会稍后重试；如果仍然失败，请联系管理员/IT。（' + before.detail + '）',
      'Could not read the web profile manifest, so organisation plugins were not synced. The client will retry; if this keeps happening, contact your administrator/IT. (' + before.detail + ')')]
  }
  const plan = planPluginSync(state, dshHome)
  const blocked = new Set(state.plugins?.blocked ?? [])
  const outcome = await executePluginSync(plan, run, { ...copy, dshHome, blocked })
  const previousTracked = readManagedRequiredPlugins(dshHome)
  const requiredNames = (state.plugins?.required ?? []).map(plugin => plugin.name)
  const after = readProfileManifestState(dshHome)
  if (after.status === 'error') {
    const preserved = new Set(previousTracked)
    for (const name of requiredNames) {
      if (!outcome.failedInstalls.has(name)) preserved.add(name)
    }
    writeManagedRequiredPlugins(dshHome, [...preserved])
    return [
      ...outcome.problems,
      zh(copy,
        '同步后无法读取 Web Profile 清单，已保留插件台账等待下次重试。（' + after.detail + '）',
        'Could not read the web profile manifest after plugin sync; keeping the plugin ledger for the next retry. (' + after.detail + ')'),
    ]
  }
  const dependencies = after.status === 'ok' ? (after.manifest.dependencies ?? {}) : {}
  const bundles = new Set(after.status === 'ok' ? (after.manifest.dsh?.profile?.bundles ?? []) : [])
  const nextTracked = new Set<string>()
  for (const name of requiredNames) {
    if (!outcome.failedInstalls.has(name) || Object.hasOwn(dependencies, name) || bundles.has(name)) {
      nextTracked.add(name)
    }
  }
  for (const name of previousTracked) {
    if (!nextTracked.has(name) && outcome.failedRemovals.has(name)) {
      nextTracked.add(name)
    }
  }
  writeManagedRequiredPlugins(dshHome, [...nextTracked])
  return outcome.problems
}

/** Remove all enterprise-required plugins recorded in the ledger (used on sign-out / wipe). */
export async function removeManagedPlugins(
  dshHome: string,
  run: PluginCommandRunner,
  copy: Omit<PluginSyncCopy, 'dshHome' | 'blocked'> = {},
): Promise<string[]> {
  const tracked = readManagedRequiredPlugins(dshHome)
  if (tracked.length === 0) return []
  const read = readProfileManifestState(dshHome)
  if (read.status === 'error') {
    return [zh(copy,
      '无法读取 Web Profile 清单，未能卸载企业必装插件。请稍后重试或联系管理员/IT。（' + read.detail + '）',
      'Could not read the web profile manifest while removing required organisation plugins. Retry later or contact your administrator/IT. (' + read.detail + ')')]
  }
  if (read.status === 'missing') {
    writeManagedRequiredPlugins(dshHome, [])
    return []
  }
  const dependencies = read.manifest.dependencies ?? {}
  const bundles = new Set(read.manifest.dsh?.profile?.bundles ?? [])
  const remove = tracked.filter(name => Object.hasOwn(dependencies, name) || bundles.has(name))
  if (remove.length === 0) {
    writeManagedRequiredPlugins(dshHome, [])
    return []
  }
  const outcome = await executePluginSync({ install: [], remove }, run, { ...copy, dshHome, blocked: new Set() })
  writeManagedRequiredPlugins(dshHome, tracked.filter(name => outcome.failedRemovals.has(name)))
  return outcome.problems
}
