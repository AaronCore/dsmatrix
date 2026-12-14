import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentRuntimePolicy, AgentRuntimePythonMode, DeviceAgentRuntimeReport } from '@dsh-desktop-pro/protocol'

export interface PrimaryRuntimeInfo {
  readonly desktopVersion: string
  readonly platform: string
  readonly arch: string
  readonly python: string
  readonly node?: string
  readonly pnpm?: string
  readonly pythonPackages: Readonly<Record<string, string>>
}

export interface LegacyRuntimeCleanupState {
  readonly legacyDir: string
  readonly present: boolean
}

export interface AgentRuntimeState {
  readonly primaryRuntimeDir: string
  readonly effectivePrimaryRuntime: string
  readonly pythonExecutable: string
  readonly bundledReady: boolean
  readonly pythonVersion?: string
  readonly mode: AgentRuntimePythonMode
  readonly customVersion?: string
  readonly packages: Readonly<Record<string, string>>
  readonly legacyCleanup: LegacyRuntimeCleanupState
}

export function readPrimaryRuntimeInfo(runtimeDir: string): PrimaryRuntimeInfo | undefined {
  const manifestPath = join(runtimeDir, 'runtime.json')
  if (!existsSync(manifestPath)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as Partial<PrimaryRuntimeInfo>
    if (typeof parsed.python !== 'string' || typeof parsed.platform !== 'string') return undefined
    return {
      desktopVersion: typeof parsed.desktopVersion === 'string' ? parsed.desktopVersion : '0.0.0',
      platform: parsed.platform,
      arch: typeof parsed.arch === 'string' ? parsed.arch : process.arch,
      python: parsed.python,
      node: typeof parsed.node === 'string' ? parsed.node : undefined,
      pnpm: typeof parsed.pnpm === 'string' ? parsed.pnpm : undefined,
      pythonPackages: parsed.pythonPackages && typeof parsed.pythonPackages === 'object' ? parsed.pythonPackages : {},
    }
  } catch {
    return undefined
  }
}

export function resolvePythonExecutable(runtimeDir: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? join(runtimeDir, 'dependencies', 'python', 'python.exe')
    : join(runtimeDir, 'dependencies', 'python', 'bin', 'python3')
}

export function inspectLegacyAgentRuntime(clientHome: string): LegacyRuntimeCleanupState {
  const legacyDir = join(clientHome, 'runtimes', 'agent')
  return { legacyDir, present: existsSync(legacyDir) }
}

export function cleanupLegacyAgentRuntime(clientHome: string): boolean {
  const { legacyDir, present } = inspectLegacyAgentRuntime(clientHome)
  if (!present) return false
  rmSync(legacyDir, { recursive: true, force: true })
  return true
}

export function currentRuntimePlatformKey(): 'win-x64' | 'mac-arm64' | undefined {
  if (process.platform === 'win32' && process.arch === 'x64') return 'win-x64'
  if (process.platform === 'darwin' && process.arch === 'arm64') return 'mac-arm64'
  return undefined
}

export function resolveEffectiveAgentRuntime(options: {
  clientHome: string
  bundledPrimaryRuntime: string
  policy?: AgentRuntimePolicy
  preferredMode?: AgentRuntimePythonMode
}): AgentRuntimeState {
  const customStateFile = join(options.clientHome, 'runtimes', 'custom-agent', 'active.json')
  let customDir: string | undefined
  let customVersion: string | undefined
  if (existsSync(customStateFile)) {
    try {
      const record = JSON.parse(readFileSync(customStateFile, 'utf8')) as { dir?: string; version?: string }
      if (typeof record.dir === 'string' && existsSync(join(record.dir, 'runtime.json'))) {
        customDir = record.dir
        customVersion = typeof record.version === 'string' ? record.version : undefined
      }
    } catch {
      // ignore corrupted active custom record
    }
  }

  const effectiveDir = customDir ?? options.bundledPrimaryRuntime
  const info = readPrimaryRuntimeInfo(effectiveDir)
  const pythonExecutable = resolvePythonExecutable(effectiveDir)
  const bundledReady = info !== undefined && existsSync(pythonExecutable)
  const mode: AgentRuntimePythonMode = options.policy?.python ?? options.preferredMode ?? 'bundled'

  return {
    primaryRuntimeDir: options.bundledPrimaryRuntime,
    effectivePrimaryRuntime: effectiveDir,
    pythonExecutable,
    bundledReady,
    pythonVersion: info?.python,
    mode,
    customVersion,
    packages: info?.pythonPackages ?? {},
    legacyCleanup: inspectLegacyAgentRuntime(options.clientHome),
  }
}

export function buildDeviceAgentRuntimeReport(state: AgentRuntimeState): DeviceAgentRuntimeReport {
  return {
    pythonKind: state.bundledReady ? 'bundled' : 'missing',
    pythonVersion: state.pythonVersion,
    installedVersion: state.customVersion ?? state.pythonVersion,
    bundledVersion: state.pythonVersion,
    mode: state.mode,
    trust: state.customVersion ? 'org-pinned' : 'official-signed',
    integrity: state.bundledReady ? 'ok' : 'none',
    officeLibraries: state.bundledReady && Object.hasOwn(state.packages, 'pdfplumber') ? 'ready' : 'unavailable',
  }
}

export async function installEnterpriseCustomRuntime(options: {
  clientHome: string
  version: string
  url: string
  sha256: string
  fetchFn?: typeof fetch
}): Promise<{ dir: string; version: string }> {
  const targetDir = join(options.clientHome, 'runtimes', 'custom-agent', options.version)
  if (existsSync(join(targetDir, 'runtime.json'))) {
    writeActiveCustomRuntime(options.clientHome, targetDir, options.version)
    return { dir: targetDir, version: options.version }
  }

  const fetcher = options.fetchFn ?? fetch
  const response = await fetcher(options.url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) {
    throw new Error(`custom agent runtime download failed: HTTP ${String(response.status)}`)
  }
  const archiveBytes = Buffer.from(await response.arrayBuffer())
  const actualSha = createHash('sha256').update(archiveBytes).digest('hex')
  if (actualSha !== options.sha256.toLowerCase()) {
    throw new Error(`custom agent runtime SHA-256 mismatch: expected ${options.sha256}, got ${actualSha}`)
  }

  const stagingDir = `${targetDir}.staging-${String(process.pid)}`
  const archiveFile = join(options.clientHome, 'runtimes', `custom-${String(process.pid)}.archive`)
  mkdirSync(join(options.clientHome, 'runtimes'), { recursive: true })
  rmSync(stagingDir, { recursive: true, force: true })
  mkdirSync(stagingDir, { recursive: true })
  writeFileSync(archiveFile, archiveBytes)

  try {
    if (options.url.endsWith('.zip')) {
      execFileSync(process.platform === 'win32' ? 'tar.exe' : 'unzip', ['-q', archiveFile, '-d', stagingDir], { stdio: 'pipe' })
    } else {
      execFileSync('tar', ['-xzf', archiveFile, '-C', stagingDir], { stdio: 'pipe' })
    }
    const nested = join(stagingDir, 'primary-runtime')
    const resolvedRoot = existsSync(join(nested, 'runtime.json')) ? nested : stagingDir
    if (!existsSync(join(resolvedRoot, 'runtime.json'))) {
      throw new Error('custom agent runtime archive lacks runtime.json')
    }
    rmSync(targetDir, { recursive: true, force: true })
    mkdirSync(join(options.clientHome, 'runtimes', 'custom-agent'), { recursive: true })
    if (resolvedRoot === nested) {
      execFileSync(process.platform === 'win32' ? 'cmd' : 'mv', process.platform === 'win32' ? ['/c', 'move', nested, targetDir] : [nested, targetDir])
    } else {
      execFileSync(process.platform === 'win32' ? 'cmd' : 'mv', process.platform === 'win32' ? ['/c', 'move', stagingDir, targetDir] : [stagingDir, targetDir])
    }
    writeActiveCustomRuntime(options.clientHome, targetDir, options.version)
    return { dir: targetDir, version: options.version }
  } finally {
    rmSync(archiveFile, { force: true })
    rmSync(stagingDir, { recursive: true, force: true })
  }
}

function writeActiveCustomRuntime(clientHome: string, dir: string, version: string): void {
  const customRoot = join(clientHome, 'runtimes', 'custom-agent')
  mkdirSync(customRoot, { recursive: true })
  writeFileSync(join(customRoot, 'active.json'), `${JSON.stringify({ dir, version }, null, 2)}\n`, 'utf8')
}
