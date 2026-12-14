import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeDshDataMode, normalizePluginPackageName, type DshDataMode } from './data-home.ts'
import {
  normalizeDesktopProxyMode,
  normalizeDesktopProxyUrl,
  normalizePluginRegistryMode,
  normalizePluginRegistryUrl,
  type DesktopPluginRegistryMode,
  type DesktopProxyMode,
} from './network/index.ts'

export const PROTECTED_FOLDERS = ['documents', 'desktop', 'downloads', 'volumes'] as const
export type ProtectedFolder = typeof PROTECTED_FOLDERS[number]

export interface ClientSettings {
  updateDismissedVersion?: string
  legacyBundleNoticeShown?: boolean
  legacyConnectNoticeShown?: boolean
  legacyAgentRuntimeCleanupDismissed?: boolean
  updateLastCheckedAt?: number
  bundledMarketDisabled?: boolean
  dshDataMode?: DshDataMode
  dshDataFallbackReason?: 'plugin-compatibility'
  dshDataFallbackPlugin?: string
  dshDataFallbackPlugins?: string[]
  dshDataFallbackNoticeShown?: boolean
  macFolderAccessHintDismissed?: ProtectedFolder[]
  onboardingCompleted?: boolean
  trayIconEnabled?: boolean
  agentPythonSource?: 'auto' | 'bundled'
  agentRuntimeAutoImportDisabled?: boolean
  networkProxyMode?: DesktopProxyMode
  networkProxyUrl?: string
  pluginRegistryMode?: DesktopPluginRegistryMode
  pluginRegistryUrl?: string
}

interface RawLegacySettings extends ClientSettings {
  serverUrl?: unknown
  customUrl?: unknown
  connectionMode?: unknown
  smartRuntimes?: unknown
  localWebPort?: unknown
}

export interface LoadedClientSettings {
  readonly settings: ClientSettings
  readonly migratedFromLegacyConnect: boolean
}

export function shouldShowOnboarding(options: {
  hasSettingsFile: boolean
  onboardingCompleted?: boolean
  enterpriseActive: boolean
  joinable: boolean
  skipOnboarding?: boolean
}): boolean {
  if (options.skipOnboarding === true) return false
  if (options.enterpriseActive || !options.joinable) return false
  return !options.hasSettingsFile || options.onboardingCompleted === false
}

function sanitizeClientSettings(raw: RawLegacySettings): ClientSettings {
  const next: ClientSettings = {}
  if (typeof raw.bundledMarketDisabled === 'boolean') next.bundledMarketDisabled = raw.bundledMarketDisabled
  if (raw.dshDataMode !== undefined) next.dshDataMode = normalizeDshDataMode(raw.dshDataMode)
  if (raw.dshDataFallbackReason === 'plugin-compatibility') next.dshDataFallbackReason = raw.dshDataFallbackReason
  const plugin = normalizePluginPackageName(raw.dshDataFallbackPlugin)
  if (plugin !== undefined) next.dshDataFallbackPlugin = plugin
  if (Array.isArray(raw.dshDataFallbackPlugins)) {
    const plugins = [...new Set(raw.dshDataFallbackPlugins
      .map(normalizePluginPackageName)
      .filter((item): item is string => item !== undefined))]
    if (plugins.length > 0) next.dshDataFallbackPlugins = plugins
  }
  if (typeof raw.dshDataFallbackNoticeShown === 'boolean') next.dshDataFallbackNoticeShown = raw.dshDataFallbackNoticeShown
  if (typeof raw.updateDismissedVersion === 'string') next.updateDismissedVersion = raw.updateDismissedVersion
  if (typeof raw.updateLastCheckedAt === 'number' && Number.isFinite(raw.updateLastCheckedAt)) {
    next.updateLastCheckedAt = raw.updateLastCheckedAt
  }
  if (typeof raw.legacyBundleNoticeShown === 'boolean') next.legacyBundleNoticeShown = raw.legacyBundleNoticeShown
  if (typeof raw.legacyConnectNoticeShown === 'boolean') next.legacyConnectNoticeShown = raw.legacyConnectNoticeShown
  if (typeof raw.legacyAgentRuntimeCleanupDismissed === 'boolean') {
    next.legacyAgentRuntimeCleanupDismissed = raw.legacyAgentRuntimeCleanupDismissed
  }
  if (Array.isArray(raw.macFolderAccessHintDismissed)) {
    const folders = PROTECTED_FOLDERS.filter((folder) => raw.macFolderAccessHintDismissed?.includes(folder))
    if (folders.length > 0) next.macFolderAccessHintDismissed = folders
  }
  if (typeof raw.onboardingCompleted === 'boolean') next.onboardingCompleted = raw.onboardingCompleted
  if (typeof raw.trayIconEnabled === 'boolean') next.trayIconEnabled = raw.trayIconEnabled
  if (raw.agentPythonSource === 'auto' || raw.agentPythonSource === 'bundled') {
    next.agentPythonSource = raw.agentPythonSource
  }
  if (typeof raw.agentRuntimeAutoImportDisabled === 'boolean') {
    next.agentRuntimeAutoImportDisabled = raw.agentRuntimeAutoImportDisabled
  }
  if (raw.networkProxyMode !== undefined) next.networkProxyMode = normalizeDesktopProxyMode(raw.networkProxyMode)
  const proxyUrl = normalizeDesktopProxyUrl(raw.networkProxyUrl)
  if (proxyUrl !== undefined) next.networkProxyUrl = proxyUrl
  if (raw.pluginRegistryMode !== undefined) next.pluginRegistryMode = normalizePluginRegistryMode(raw.pluginRegistryMode)
  const registryUrl = normalizePluginRegistryUrl(raw.pluginRegistryUrl)
  if (registryUrl !== undefined) next.pluginRegistryUrl = registryUrl
  return next
}

function hasDeprecatedFields(raw: RawLegacySettings): boolean {
  return raw.connectionMode !== undefined
    || raw.smartRuntimes !== undefined
    || raw.customUrl !== undefined
    || raw.serverUrl !== undefined
    || raw.localWebPort !== undefined
}

export function createClientSettingsStore(home: string) {
  const settingsFile = join(home, 'settings.json')
  let reportedReadFailure = false

  function readRawSettings(): RawLegacySettings {
    try {
      const parsed = JSON.parse(readFileSync(settingsFile, 'utf8')) as RawLegacySettings
      reportedReadFailure = false
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
      if (!missing && !reportedReadFailure) {
        reportedReadFailure = true
        console.warn('[desktop] could not load settings.json ('
          + (error instanceof SyntaxError ? 'invalid JSON' : 'read failed') + '); using defaults')
      }
      return {}
    }
  }

  function saveSettings(settings: ClientSettings): void {
    mkdirSync(home, { recursive: true, mode: 0o700 })
    const temporary = `${settingsFile}.${String(process.pid)}.tmp`
    const backup = `${settingsFile}.${String(process.pid)}.bak`
    writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 })
    try {
      renameSync(temporary, settingsFile)
    } catch {
      try { rmSync(backup, { force: true }) } catch { /* noop */ }
      try {
        try { renameSync(settingsFile, backup) } catch { /* noop */ }
        renameSync(temporary, settingsFile)
      } catch (error) {
        if (!existsSync(settingsFile)) {
          try { renameSync(backup, settingsFile) } catch { /* noop */ }
        }
        try { rmSync(temporary, { force: true }) } catch { /* noop */ }
        throw error
      }
      try { rmSync(backup, { force: true }) } catch { /* noop */ }
    }
    if (process.platform !== 'win32') {
      try {
        chmodSync(home, 0o700)
        chmodSync(settingsFile, 0o600)
      } catch { /* noop */ }
    }
  }

  function loadWithLegacyCheck(): LoadedClientSettings {
    const raw = readRawSettings()
    const migratedFromLegacyConnect = raw.connectionMode === 'connect' && raw.legacyConnectNoticeShown !== true
    const clean = sanitizeClientSettings(raw)
    if (existsSync(settingsFile) && hasDeprecatedFields(raw)) {
      saveSettings(clean)
    }
    return { settings: clean, migratedFromLegacyConnect }
  }

  function loadSettings(): ClientSettings {
    return sanitizeClientSettings(readRawSettings())
  }

  function patchSettings(patch: Partial<ClientSettings> = {}, unset: readonly (keyof ClientSettings)[] = []): void {
    const merged: RawLegacySettings = { ...loadSettings(), ...patch }
    const next = sanitizeClientSettings(merged)
    for (const key of unset) {
      Reflect.deleteProperty(next, key)
    }
    saveSettings(next)
  }

  return {
    loadSettings,
    loadWithLegacyCheck,
    patchSettings,
    hasSettingsFile: () => existsSync(settingsFile),
  }
}
