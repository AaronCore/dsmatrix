import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import gt from 'semver/functions/gt.js'
import gte from 'semver/functions/gte.js'
import parseSemver from 'semver/functions/parse.js'

const WINDOWS_DEVICE_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
])

export type UpdaterPhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'restartRequired'
  | 'upToDate'
  | 'unsupportedPlatform'
  | 'error'

export interface ManagedUpdatePolicy {
  feedUrl?: string
  autoCheck?: boolean
  force?: boolean
  minVersion?: string
}

export interface DesktopUpdatePresentation {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly percent?: number
  readonly failure?: 'check' | 'download' | 'install'
}

export function safeDownloadFileName(fileName: string): string {
  const trimmed = fileName.replace(/[\\/:]/gu, '_').replace(/[. ]+$/u, '')
  if (trimmed === '' || trimmed === '.' || trimmed === '..') {
    throw new Error('invalid installer file name in update feed')
  }
  const stem = (trimmed.split('.')[0] ?? '').toUpperCase().replace(/[. ]+$/u, '')
  return WINDOWS_DEVICE_NAMES.has(stem) ? `_${trimmed}` : trimmed
}

export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a.replace(/^v/iu, ''))
  const pb = parseSemver(b.replace(/^v/iu, ''))
  if (!pa || !pb) return a.localeCompare(b)
  if (gt(pa, pb)) return 1
  if (gte(pa, pb)) return 0
  return -1
}

function isLinuxDebPackage(platform: NodeJS.Platform, resourcesPath?: string): boolean {
  if (platform !== 'linux' || !resourcesPath) return false
  try {
    return readFileSync(join(resourcesPath, 'package-type'), 'utf8').trim() === 'deb'
  } catch {
    return false
  }
}

export function platformFeedKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  resourcesPath?: string,
): string {
  if (platform === 'win32') return `win-${arch}`
  if (platform === 'darwin') return `mac-${arch}`
  if (isLinuxDebPackage(platform, resourcesPath)) return `linux-deb-${arch}`
  return `linux-${arch}`
}

export function fallbackReleaseAssetName(
  version: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  resourcesPath?: string,
): string {
  if (platform === 'win32') return `dsh-desktop-pro-${version}-win-${arch}.exe`
  if (platform === 'darwin') return `dsh-desktop-pro-${version}-mac-${arch}.dmg`
  if (isLinuxDebPackage(platform, resourcesPath)) {
    return `dsh-desktop-pro-${version}-linux-${arch === 'x64' ? 'amd64' : arch}.deb`
  }
  return `dsh-desktop-pro-${version}-linux-${arch === 'x64' ? 'x86_64' : arch}.AppImage`
}

export function isMandatoryUpdate(policy: ManagedUpdatePolicy | undefined, currentVersion: string, availableVersion?: string): boolean {
  if (!policy) return false
  if (policy.minVersion) {
    const c = parseSemver(currentVersion.replace(/^v/iu, ''))
    const m = parseSemver(policy.minVersion.replace(/^v/iu, ''))
    if (c && m && gt(m, c)) return true
  }
  return policy.force === true && availableVersion !== undefined && compareVersions(availableVersion, currentVersion) > 0
}

export function toDesktopUpdatePresentation(state: {
  phase: UpdaterPhase
  info: { availableVersion: string } | null
  progress: { percent: number } | null
}): DesktopUpdatePresentation {
  switch (state.phase) {
    case 'checking':
      return { phase: 'checking' }
    case 'available':
      return { phase: 'available', version: state.info?.availableVersion }
    case 'downloading':
      return { phase: 'downloading', version: state.info?.availableVersion, percent: state.progress?.percent }
    case 'downloaded':
      return { phase: 'ready', version: state.info?.availableVersion }
    case 'installing':
    case 'restartRequired':
      return { phase: 'installing', version: state.info?.availableVersion }
    case 'error':
      return { phase: 'error', version: state.info?.availableVersion, failure: 'check' }
    case 'idle':
    case 'upToDate':
    case 'unsupportedPlatform':
      return { phase: 'idle' }
  }
}
