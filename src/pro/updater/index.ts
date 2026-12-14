import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  accessSync,
  chmodSync,
  constants,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { app, dialog, net, shell } from 'electron'
import gt from 'semver/functions/gt.js'
import gte from 'semver/functions/gte.js'
import parseSemver from 'semver/functions/parse.js'

const runExec = promisify(execFile)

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

export interface UpdateInfo {
  currentVersion: string
  availableVersion: string
  notes?: string
  pubDate?: string
  downloadUrl: string
  sha256?: string
  fileName: string
}

export interface UpdateProgress {
  total: number
  downloaded: number
  percent: number
}

export interface ManagedUpdatePolicy {
  feedUrl?: string
  autoCheck?: boolean
  force?: boolean
  minVersion?: string
}

export interface UpdateState {
  phase: UpdaterPhase
  currentVersion: string
  info: UpdateInfo | null
  progress: UpdateProgress | null
  error: string | null
  dismissed: boolean
  mandatory?: boolean
}

export interface DesktopUpdatePresentation {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly percent?: number
  readonly failure?: 'check' | 'download' | 'install'
}

export interface HostUpdateControl {
  updateTasks?: (action: 'inspect' | 'lock' | 'unlock') => Promise<boolean>
  inspectQuit?: () => Promise<{ activeTasks: boolean; scheduledTasks: boolean }>
}

const DEFAULT_FEED_URL = 'https://github.com/bruc3van/dsh-desktop-pro/releases/latest/download/latest.json'
const DEFAULT_GITHUB_API_URL = 'https://api.github.com/repos/bruc3van/dsh-desktop-pro/releases/latest'
const RELEASES_PAGE_URL = 'https://github.com/bruc3van/dsh-desktop-pro/releases/latest'
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024

const WINDOWS_DEVICE_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
])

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

export function platformFeedKey(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  if (platform === 'win32') return `win-${arch}`
  if (platform === 'darwin') return `darwin-${arch}`
  return `linux-${arch}`
}

export function toDesktopUpdatePresentation(state: UpdateState): DesktopUpdatePresentation {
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

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(filePath), hash)
  return hash.digest('hex')
}

async function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await net.fetch(input, { credentials: 'omit', ...init })
  } catch (error) {
    if (init?.signal?.aborted) throw error
    return await fetch(input, init)
  }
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

export interface ProUpdaterOptions {
  currentVersion: string
  downloadDir: string
  loadPersistence: () => { dismissedVersion?: string; lastCheckedAt?: number }
  savePersistence: (next: { dismissedVersion?: string; lastCheckedAt?: number }) => void
  managedPolicy?: () => ManagedUpdatePolicy | undefined
  hostControl?: () => HostUpdateControl | undefined
  stopRuntimeForUpdate: () => Promise<void>
  chinese: () => boolean
  onStateChange?: (state: UpdateState, presentation: DesktopUpdatePresentation) => void
  fetchImpl?: typeof fetch
}

export class ProUpdater {
  private phase: UpdaterPhase = 'idle'
  private info: UpdateInfo | null = null
  private progress: UpdateProgress | null = null
  private error: string | null = null
  private dismissed = false
  private downloadedFile: string | undefined
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: ProUpdaterOptions) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => defaultFetch(String(input), init))
  }

  getState(): UpdateState {
    return {
      phase: this.phase,
      currentVersion: this.options.currentVersion,
      info: this.info,
      progress: this.progress,
      error: this.error,
      dismissed: this.dismissed,
      mandatory: isMandatoryUpdate(this.options.managedPolicy?.(), this.options.currentVersion, this.info?.availableVersion),
    }
  }

  private emit(): void {
    const state = this.getState()
    this.options.onStateChange?.(state, toDesktopUpdatePresentation(state))
  }

  private setPhase(phase: UpdaterPhase): void {
    this.phase = phase
    this.emit()
  }

  dismiss(): void {
    if (this.info) {
      this.dismissed = true
      const current = this.options.loadPersistence()
      this.options.savePersistence({ ...current, dismissedVersion: this.info.availableVersion })
      this.emit()
    }
  }

  async checkForUpdates(manual = false): Promise<UpdateState> {
    if (this.phase === 'downloading' || this.phase === 'installing') return this.getState()
    this.error = null
    this.setPhase('checking')
    const policy = this.options.managedPolicy?.()
    const feedUrl = policy?.feedUrl || DEFAULT_FEED_URL
    try {
      const parsed = await this.fetchFeed(feedUrl, !policy?.feedUrl)
      const persisted = this.options.loadPersistence()
      this.options.savePersistence({ ...persisted, lastCheckedAt: Date.now() })

      if (compareVersions(parsed.version, this.options.currentVersion) <= 0) {
        this.info = null
        this.setPhase('upToDate')
        return this.getState()
      }

      const key = platformFeedKey()
      const platformEntry = parsed.platforms[key]
      if (!platformEntry) {
        this.info = null
        this.setPhase('unsupportedPlatform')
        return this.getState()
      }

      const urlName = decodeURIComponent(new URL(platformEntry.url).pathname.split('/').pop() || '')
      const fileName = safeDownloadFileName(urlName || `dsh-desktop-pro-${parsed.version}`)
      this.info = {
        currentVersion: this.options.currentVersion,
        availableVersion: parsed.version,
        notes: parsed.notes,
        pubDate: parsed.pubDate,
        downloadUrl: platformEntry.url,
        sha256: platformEntry.sha256,
        fileName,
      }
      this.dismissed = !manual && persisted.dismissedVersion === parsed.version
      this.setPhase('available')
      return this.getState()
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err)
      this.setPhase('error')
      return this.getState()
    }
  }

  private async fetchFeed(feedUrl: string, allowGithubFallback: boolean): Promise<{
    version: string
    notes?: string
    pubDate?: string
    platforms: Record<string, { url: string; sha256?: string }>
  }> {
    const headers = {
      'user-agent': `dsh-desktop-pro/${this.options.currentVersion}`,
      accept: 'application/json',
    }
    const res = await this.fetchImpl(feedUrl, { headers, signal: AbortSignal.timeout(20_000) })
    if (res.ok) {
      const body = await res.json() as { version?: string; notes?: string; pubDate?: string; platforms?: Record<string, { url?: string; sha256?: string }> }
      if (typeof body.version === 'string' && body.platforms) {
        const platforms: Record<string, { url: string; sha256?: string }> = {}
        for (const [k, v] of Object.entries(body.platforms)) {
          if (v && typeof v.url === 'string') platforms[k] = { url: v.url, sha256: v.sha256 }
        }
        return { version: body.version.replace(/^v/iu, ''), notes: body.notes, pubDate: body.pubDate, platforms }
      }
    }
    if (!allowGithubFallback) {
      throw new Error(`update feed HTTP ${String(res.status)}`)
    }
    const ghRes = await this.fetchImpl(DEFAULT_GITHUB_API_URL, { headers, signal: AbortSignal.timeout(20_000) })
    if (!ghRes.ok) throw new Error(`GitHub Releases API HTTP ${String(ghRes.status)}`)
    const gh = await ghRes.json() as {
      tag_name?: string
      body?: string
      published_at?: string
      assets?: Array<{ name?: string; browser_download_url?: string }>
    }
    const version = (gh.tag_name ?? '').replace(/^v/iu, '')
    if (!version) throw new Error('missing tag_name in GitHub release')
    const key = platformFeedKey()
    const ext = process.platform === 'win32' ? 'exe' : process.platform === 'darwin' ? 'dmg' : 'AppImage'
    const assetName = `dsh-desktop-pro-${version}-${process.platform === 'darwin' ? 'mac' : process.platform}-${process.arch}.${ext}`
    const asset = (gh.assets ?? []).find((item) => item.name === assetName)
    if (!asset?.browser_download_url) {
      return { version, notes: gh.body, pubDate: gh.published_at, platforms: {} }
    }
    return {
      version,
      notes: gh.body,
      pubDate: gh.published_at,
      platforms: { [key]: { url: asset.browser_download_url } },
    }
  }

  async downloadAndInstall(): Promise<void> {
    if (!this.info) throw new Error('no update available')
    if (this.phase === 'downloading' || this.phase === 'installing') return

    mkdirSync(this.options.downloadDir, { recursive: true })
    const destination = join(this.options.downloadDir, this.info.fileName)
    this.error = null
    this.progress = { total: 0, downloaded: 0, percent: 0 }
    this.setPhase('downloading')

    try {
      if (existsSync(destination) && this.info.sha256) {
        const existingHash = await sha256File(destination)
        if (existingHash === this.info.sha256.toLowerCase()) {
          this.downloadedFile = destination
          this.setPhase('downloaded')
          await this.handoffInstall(destination, this.info.availableVersion)
          return
        }
      }

      const res = await this.fetchImpl(this.info.downloadUrl, { signal: AbortSignal.timeout(600_000) })
      if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${String(res.status)}`)
      const total = Number(res.headers.get('content-length') ?? '0')
      const tempFile = `${destination}.${randomUUID().slice(0, 8)}.part`
      let downloaded = 0
      const out = createWriteStream(tempFile)
      const reader = Readable.fromWeb(res.body as never)
      for await (const chunk of reader) {
        const buf = Buffer.from(chunk as Uint8Array)
        downloaded += buf.length
        if (downloaded > MAX_DOWNLOAD_BYTES) {
          out.destroy()
          try { unlinkSync(tempFile) } catch { /* noop */ }
          throw new Error('installer exceeds size limit')
        }
        if (!out.write(buf)) {
          await new Promise<void>((resolveDrain) => out.once('drain', resolveDrain))
        }
        const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0
        this.progress = { total, downloaded, percent }
        this.emit()
      }
      await new Promise<void>((resolveEnd, rejectEnd) => {
        out.once('error', rejectEnd)
        out.end(resolveEnd)
      })

      if (this.info.sha256) {
        const actual = await sha256File(tempFile)
        if (actual !== this.info.sha256.toLowerCase()) {
          try { unlinkSync(tempFile) } catch { /* noop */ }
          throw new Error('installer SHA-256 verification failed')
        }
      }
      renameSync(tempFile, destination)
      this.downloadedFile = destination
      this.setPhase('downloaded')
      await this.handoffInstall(destination, this.info.availableVersion)
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err)
      this.setPhase('error')
      throw err
    }
  }

  private async handoffInstall(installerFile: string, version: string): Promise<void> {
    const chinese = this.options.chinese()
    const host = this.options.hostControl?.()
    if (host?.updateTasks) {
      const active = await host.updateTasks('inspect').catch(() => false)
      if (active) {
        const { response } = await dialog.showMessageBox({
          type: 'warning',
          title: chinese ? '确认安装更新' : 'Confirm Update Installation',
          message: chinese ? '当前仍有进行中的 Agent 任务' : 'Agent tasks are currently running',
          detail: chinese ? '安装更新会终止当前任务并重启客户端。' : 'Installing the update will stop running tasks and restart the app.',
          buttons: [chinese ? '停止任务并安装' : 'Stop Tasks & Install', chinese ? '稍后' : 'Later'],
          defaultId: 1,
          cancelId: 1,
        })
        if (response !== 0) {
          this.setPhase('downloaded')
          return
        }
      }
      await host.updateTasks('lock').catch(() => false)
    }

    this.setPhase('installing')
    try {
      await this.options.stopRuntimeForUpdate()
      if (process.platform === 'linux') {
        shell.showItemInFolder(installerFile)
        this.setPhase('restartRequired')
        return
      }
      if (process.platform === 'win32') {
        const child = spawn(installerFile, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' })
        child.unref()
        app.quit()
        return
      }
      if (process.platform === 'darwin') {
        await this.installMacDmg(installerFile, version, chinese)
        app.quit()
      }
    } catch (err) {
      await host?.updateTasks?.('unlock').catch(() => false)
      this.error = err instanceof Error ? err.message : String(err)
      this.setPhase('error')
      throw err
    }
  }

  private async installMacDmg(image: string, version: string, chinese: boolean): Promise<void> {
    const targetApp = dirname(dirname(dirname(process.execPath)))
    if (!targetApp.endsWith('.app') || targetApp.startsWith('/Volumes/')) {
      throw new Error(chinese ? '请先将应用移至可写的应用程序目录后再更新' : 'Move the app to a writable Applications folder before updating.')
    }
    accessSync(dirname(targetApp), constants.W_OK)
    const stageDir = join(dirname(targetApp), `.dsh-update-${randomUUID().slice(0, 8)}`)
    const mountDir = join(stageDir, 'image')
    mkdirSync(stageDir, { recursive: true })
    let mounted = false
    try {
      await runExec('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mountDir, image], { timeout: 120_000 })
      mounted = true
      const appEntry = readdirSync(mountDir, { withFileTypes: true }).find((entry) => entry.isDirectory() && entry.name.endsWith('.app'))
      if (!appEntry) throw new Error('DMG does not contain an .app bundle')
      const sourceApp = join(mountDir, appEntry.name)
      const readField = async (plist: string, key: string) =>
        (await runExec('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim()
      const currentId = await readField(join(targetApp, 'Contents', 'Info.plist'), 'CFBundleIdentifier')
      if (await readField(join(sourceApp, 'Contents', 'Info.plist'), 'CFBundleIdentifier') !== currentId
        || await readField(join(sourceApp, 'Contents', 'Info.plist'), 'CFBundleShortVersionString') !== version) {
        throw new Error('update app identifier or version mismatch')
      }
      const nextApp = join(stageDir, 'next.app')
      await runExec('/usr/bin/ditto', [sourceApp, nextApp], { timeout: 180_000 })
      await runExec('/usr/bin/hdiutil', ['detach', mountDir], { timeout: 30_000 })
      mounted = false
      const scriptPath = join(stageDir, 'install.sh')
      const script = [
        '#!/bin/sh',
        'set -eu',
        'root=$1; target=$2; owner=$3',
        'i=0; while kill -0 "$owner" 2>/dev/null; do i=$((i+1)); [ "$i" -lt 120 ] || exit 1; sleep 1; done',
        'mv "$target" "$root/previous.app"',
        'mv "$root/next.app" "$target"',
        '/usr/bin/open -n "$target"',
      ].join('\n')
      writeFileSync(scriptPath, `${script}\n`, { mode: 0o700 })
      chmodSync(scriptPath, 0o700)
      const child = spawn('/bin/sh', [scriptPath, stageDir, targetApp, String(process.pid)], { detached: true, stdio: 'ignore' })
      child.unref()
    } finally {
      if (mounted) {
        await runExec('/usr/bin/hdiutil', ['detach', mountDir], { timeout: 30_000 }).catch(() => undefined)
      }
    }
  }

  openReleasesPage(): void {
    void shell.openExternal(RELEASES_PAGE_URL)
  }

  getDownloadedFile(): string | undefined {
    return this.downloadedFile && statSync(this.downloadedFile, { throwIfNoEntry: false }) ? this.downloadedFile : undefined
  }
}
