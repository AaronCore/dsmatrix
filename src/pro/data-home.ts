import { cpSync, existsSync, lstatSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type DshDataMode = 'shared' | 'isolated'

export function resolveClientHome(env: Record<string, string | undefined> = process.env, userHome = homedir()): string {
  const configured = env.DSH_DESKTOP_HOME?.trim() || env.DSH_DESKTOP_CLIENT_HOME?.trim()
  if (configured) return configured
  const nextHome = join(userHome, '.bruc3van-dsh-desktop')
  migrateLegacyClientHome(join(userHome, '.dsh-desktop'), nextHome)
  return nextHome
}

export function normalizeDshDataMode(value: unknown): DshDataMode {
  return value === 'isolated' ? 'isolated' : 'shared'
}

export function dshHomeForMode(mode: DshDataMode, userHome: string, clientHome: string): string {
  return mode === 'isolated' ? join(clientHome, 'dsh') : join(userHome, '.dsh')
}

const NPM_PACKAGE_NAME_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/iu

export function normalizePluginPackageName(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 214 && NPM_PACKAGE_NAME_PATTERN.test(value)
    ? value
    : undefined
}

export type ClientHomeMigrationResult = 'not-needed' | 'moved' | 'copied'

const LEGACY_SETTING_KEYS = new Set([
  'serverUrl',
  'connectionMode',
  'updateDismissedVersion',
  'legacyBundleNoticeShown',
  'updateLastCheckedAt',
  'bundledMarketDisabled',
  'smartRuntimes',
  'localWebPort',
])

export function isLegacyClientHome(legacyHome: string): boolean {
  try {
    if (!lstatSync(legacyHome).isDirectory()) return false
    const parsed = JSON.parse(readFileSync(join(legacyHome, 'settings.json'), 'utf8')) as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      && Object.keys(parsed).some((key) => LEGACY_SETTING_KEYS.has(key))
  } catch {
    return false
  }
}

export function migrateLegacyClientHome(legacyHome: string, nextHome: string): ClientHomeMigrationResult {
  if (!existsSync(legacyHome) || existsSync(nextHome) || !isLegacyClientHome(legacyHome)) return 'not-needed'
  try {
    renameSync(legacyHome, nextHome)
    return 'moved'
  } catch {
    const temporary = `${nextHome}.migration-${String(process.pid)}`
    try {
      rmSync(temporary, { recursive: true, force: true })
      cpSync(legacyHome, temporary, { recursive: true, errorOnExist: true })
      renameSync(temporary, nextHome)
      return 'copied'
    } catch (error) {
      try { rmSync(temporary, { recursive: true, force: true }) } catch { /* noop */ }
      throw error
    }
  }
}
