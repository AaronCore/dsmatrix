import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DesiredState } from '@dsmatrix/protocol'
import { automaticallyInstalledPlugins, blockedPluginNameSet, pluginRegistries } from '../enterprise/plugin-sync.ts'
import {
  PENDING_PLUGIN_REINSTALL_FILE,
  clearPendingPluginReinstall,
  readPendingPluginReinstall,
  readRemovedLegacyPlugins,
  writeAtomicJsonSync,
  writeRemovedLegacyPlugins,
  type RemovedLegacyPluginEntry,
} from './legacy-import.ts'

interface Manifest {
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  dsh?: { profile?: { bundles?: string[] } }
}

interface Declaration {
  name: string
  spec: string
  optional: boolean
  bundled: boolean
}

type RunPlugin = (args: string[], home: string, env?: Record<string, string | undefined>) => Promise<{ ok: boolean; output: string }>

interface QueueFile {
  declarations?: Declaration[]
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readQueueFile(root: string): QueueFile | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, PENDING_PLUGIN_REINSTALL_FILE), 'utf8'))
    return isObjectRecord(parsed) ? (parsed as QueueFile) : null
  } catch {
    return null
  }
}

function tryReadManifest(profile: string): Manifest | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
    return isObjectRecord(parsed) ? (parsed as Manifest) : null
  } catch {
    return null
  }
}

function detach(manifest: Manifest, names: ReadonlySet<string>): void {
  for (const name of names) {
    if (manifest.dependencies) Reflect.deleteProperty(manifest.dependencies, name)
    if (manifest.optionalDependencies) Reflect.deleteProperty(manifest.optionalDependencies, name)
  }
  const meta = manifest.dsh?.profile
  if (Array.isArray(meta?.bundles)) meta.bundles = meta.bundles.filter(name => !names.has(name))
}

function saveQueue(root: string, declarations: Declaration[]): void {
  if (!declarations.length) return clearPendingPluginReinstall(root)
  writeAtomicJsonSync(join(root, PENDING_PLUGIN_REINSTALL_FILE), { packages: declarations.map(item => item.name), declarations })
}

// pnpm resolves the whole manifest even for a single required plugin. Isolate pending declarations before managed sync.
export function prepareLegacyPlugins(root: string): boolean {
  const names = new Set(readPendingPluginReinstall(root))
  if (!names.size) return false
  const queue = readQueueFile(root)
  if (!queue) return false
  const profile = join(root, 'dsh', 'profiles', 'desktop')
  const manifest = tryReadManifest(profile)
  if (!manifest) return false
  if (!Array.isArray(queue.declarations)) {
    const declarations = [...names].map(name => ({
      name,
      spec: manifest.dependencies?.[name] ?? manifest.optionalDependencies?.[name] ?? '*',
      optional: manifest.dependencies?.[name] === undefined && manifest.optionalDependencies?.[name] !== undefined,
      bundled: manifest.dsh?.profile?.bundles?.includes(name) === true,
    }))
    saveQueue(root, declarations)
  }
  detach(manifest, names)
  writeAtomicJsonSync(join(profile, 'package.json'), manifest)
  return true
}

/**
 * Put pending declarations back when reinstall is deferred. Managed sync may
 * have changed the manifest in the meantime, so keep any declaration it added
 * and only restore entries that are still absent.
 */
export function restorePendingLegacyPlugins(root: string): void {
  const names = new Set(readPendingPluginReinstall(root))
  if (!names.size) return
  const queue = readQueueFile(root)
  if (!queue || !Array.isArray(queue.declarations)) return
  const profile = join(root, 'dsh', 'profiles', 'desktop')
  const manifest = tryReadManifest(profile)
  if (!manifest) return
  let changed = false
  for (const item of queue.declarations) {
    if (!names.has(item.name)) continue
    const declared = manifest.dependencies?.[item.name] !== undefined
      || manifest.optionalDependencies?.[item.name] !== undefined
    if (!declared) {
      const field = item.optional ? 'optionalDependencies' : 'dependencies'
      manifest[field] = { ...manifest[field], [item.name]: item.spec }
      changed = true
    }
    if (item.bundled) {
      const meta = (manifest.dsh ??= {}).profile ??= {}
      if (!meta.bundles?.includes(item.name)) {
        meta.bundles = [...(meta.bundles ?? []), item.name]
        changed = true
      }
    }
  }
  if (changed) writeAtomicJsonSync(join(profile, 'package.json'), manifest)
}

function networkFailure(output: string): boolean {
  if (/ERR_PNPM_FETCH_4\d\d|\b404\b|NOT_FOUND|NO_MATCHING_VERSION|incompatible|rejected|build.*blocked/i.test(output)) return false
  return /\b(ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ERR_PNPM_META_FETCH_FAIL|ERR_PNPM_FETCH(?:_\d+)?|EAI_NONAME)\b/i.test(output)
}

function pluginPath(profile: string, name: string): string {
  return join(profile, 'node_modules', ...name.split('/'))
}

function appendUniqueRemoved(removed: RemovedLegacyPluginEntry[], entry: RemovedLegacyPluginEntry): void {
  const index = removed.findIndex(item => item.name === entry.name)
  if (index >= 0) removed[index] = entry
  else removed.push(entry)
}

async function installDeclaration(
  root: string, declaration: Declaration, registries: readonly string[], enterprise: boolean, run: RunPlugin,
): Promise<'installed' | 'all_offline' | 'partial_offline' | 'install_failed'> {
  const home = join(root, 'dsh')
  const profile = join(home, 'profiles', 'desktop')
  const path = join(profile, 'package.json')
  const { name, spec, optional, bundled } = declaration
  if (enterprise && /[:/\\]/.test(spec)) return 'install_failed'
  const original = tryReadManifest(profile)
  if (!original) return 'partial_offline'
  let anyNetworkFailure = false
  let allNetworkFailures = true
  for (const registry of registries.length ? registries : [undefined]) {
    const next = structuredClone(original)
    const field = optional ? 'optionalDependencies' : 'dependencies'
    next[field] = { ...next[field], [name]: spec }
    if (bundled) {
      const meta = (next.dsh ??= {}).profile ??= {}
      meta.bundles = [...(meta.bundles ?? []), name]
    }
    writeAtomicJsonSync(path, next)
    const args = ['plugin', '--profile', 'desktop', 'install', '--fetch-retries=0']
    if (registry) args.push('--registry=' + registry)
    const env = registry ? { npm_config_registry: registry, NPM_CONFIG_REGISTRY: registry, pnpm_config_registry: registry } : undefined
    let installed = false
    try {
      const result = await run(args, home, env)
      installed = result.ok && existsSync(join(pluginPath(profile, name), 'package.json'))
      if (installed) return 'installed'
      if (networkFailure(result.output)) anyNetworkFailure = true
      else allNetworkFailures = false
    } finally {
      if (!installed) {
        writeAtomicJsonSync(path, original)
        rmSync(pluginPath(profile, name), { recursive: true, force: true })
      }
    }
  }
  if (!anyNetworkFailure) return 'install_failed'
  return allNetworkFailures ? 'all_offline' : 'partial_offline'
}

export async function reinstallLegacyPlugins(
  root: string, state: DesiredState | null, defaultRegistries: readonly string[], run: RunPlugin,
): Promise<void> {
  const names = new Set(readPendingPluginReinstall(root))
  if (!names.size) return
  const queue = readQueueFile(root)
  if (!queue || !Array.isArray(queue.declarations)) return
  const profile = join(root, 'dsh', 'profiles', 'desktop')
  if (!tryReadManifest(profile)) return
  const declarations = queue.declarations.filter(item => names.has(item.name))
  const blocked = state ? blockedPluginNameSet(state) : new Set<string>()
  const managed = new Set(state ? automaticallyInstalledPlugins(state).map(plugin => plugin.name) : [])
  const organisationRegistries = state ? pluginRegistries(state) : []
  const registries = organisationRegistries.length > 0 ? organisationRegistries : defaultRegistries
  const removed: RemovedLegacyPluginEntry[] = readRemovedLegacyPlugins(root)
  const retry: Declaration[] = []
  let registriesOffline = false
  for (const item of declarations) {
    const { name } = item
    if (blocked.has(name)) {
      const manifest = tryReadManifest(profile)
      if (manifest) {
        detach(manifest, new Set([name]))
        writeAtomicJsonSync(join(profile, 'package.json'), manifest)
      }
      rmSync(pluginPath(profile, name), { recursive: true, force: true })
      appendUniqueRemoved(removed, { name, reason: 'blocked' })
      continue
    }
    if (managed.has(name)) continue
    if (registriesOffline && !/^(file|link):/.test(item.spec)) {
      retry.push(item)
      continue
    }
    const result = await installDeclaration(root, item, registries, state !== null, run)
    if (result === 'all_offline') {
      registriesOffline = true
      retry.push(item)
    } else if (result === 'partial_offline') {
      retry.push(item)
    } else if (result === 'install_failed') {
      appendUniqueRemoved(removed, { name, reason: result })
    }
  }
  writeRemovedLegacyPlugins(root, removed)
  saveQueue(root, retry)
}
