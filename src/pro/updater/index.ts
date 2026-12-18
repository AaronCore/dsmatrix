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
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { app, dialog, net, shell } from 'electron'
import {
  DEFAULT_ALLOWED_UPDATE_HOSTS,
  buildMacInstallScript,
  compareVersions,
  fallbackReleaseAssetName,
  isMandatoryUpdate,
  isValidSha256,
  parseSha256Sums,
  platformFeedKey,
  safeDownloadFileName,
  toDesktopUpdatePresentation,
  validateUpdateUrl,
  type DesktopUpdatePresentation,
  type ManagedUpdatePolicy,
  type UpdaterPhase,
} from './feed.ts'

export {
  DEFAULT_ALLOWED_UPDATE_HOSTS,
  buildMacInstallScript,
  compareVersions,
  fallbackReleaseAssetName,
  isMandatoryUpdate,
  isValidSha256,
  parseSha256Sums,
  platformFeedKey,
  safeDownloadFileName,
  toDesktopUpdatePresentation,
  validateUpdateUrl,
  type DesktopUpdatePresentation,
  type ManagedUpdatePolicy,
  type UpdaterPhase,
}

const runExec = promisify(execFile)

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

export interface UpdateState {
  phase: UpdaterPhase
  currentVersion: string
  info: UpdateInfo | null
  progress: UpdateProgress | null
  error: string | null
  dismissed: boolean
  mandatory?: boolean
}

export interface HostUpdateControl {
  updateTasks?: (action: 'inspect' | 'lock' | 'unlock') => Promise<boolean>
  inspectQuit?: () => Promise<{ activeTasks: boolean; scheduledTasks: boolean }>
}

const DEFAULT_FEED_URL = 'https://github.com/bruc3van/dsmatrix/releases/latest/download/dsmatrix-latest.json'
const DEFAULT_GITHUB_API_URL = 'https://api.github.com/repos/bruc3van/dsmatrix/releases/latest'
const RELEASES_PAGE_URL = 'https://github.com/bruc3van/dsmatrix/releases/latest'
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(filePath), hash)
  return hash.digest('hex')
}

async function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  if (typeof net?.fetch === 'function') {
    return await net.fetch(input, { credentials: 'omit', ...init })
  }
  return await fetch(input, { credentials: 'omit', ...init })
}

export interface ProUpdaterOptions {
  currentVersion: string
  downloadDir: string
  loadPersistence: () => { dismissedVersion?: string; lastCheckedAt?: number }
  savePersistence: (next: { dismissedVersion?: string; lastCheckedAt?: number }) => void
  managedPolicy?: () => ManagedUpdatePolicy | undefined
  hostControl?: () => HostUpdateControl | undefined
  stopRuntimeForUpdate: () => Promise<void>
  quitForUpdate?: () => void
  chinese: () => boolean
  resourcesPath?: string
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
    if (this.getState().mandatory === true) return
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
    const isManagedFeed = Boolean(policy?.feedUrl)
    const feedUrl = policy?.feedUrl || DEFAULT_FEED_URL
    try {
      const validatedFeedUrl = validateUpdateUrl(feedUrl, {
        allowHttpLoopback: isManagedFeed,
        ...(isManagedFeed ? {} : { allowedHosts: DEFAULT_ALLOWED_UPDATE_HOSTS }),
      })
      const parsed = await this.fetchFeed(validatedFeedUrl, !isManagedFeed)
      const persisted = this.options.loadPersistence()
      this.options.savePersistence({ ...persisted, lastCheckedAt: Date.now() })

      if (compareVersions(parsed.version, this.options.currentVersion) <= 0) {
        this.info = null
        this.setPhase('upToDate')
        return this.getState()
      }

      const key = platformFeedKey(process.platform, process.arch, this.options.resourcesPath)
      const platformEntry = parsed.platforms[key]
      if (!platformEntry) {
        this.info = null
        this.setPhase('unsupportedPlatform')
        return this.getState()
      }

      const validatedDownloadUrl = validateUpdateUrl(platformEntry.url, {
        allowHttpLoopback: isManagedFeed,
        ...(isManagedFeed ? {} : { allowedHosts: DEFAULT_ALLOWED_UPDATE_HOSTS }),
      })
      const urlName = decodeURIComponent(new URL(validatedDownloadUrl).pathname.split('/').pop() || '')
      const fileName = safeDownloadFileName(urlName || `dsmatrix-${parsed.version}`)
      this.info = {
        currentVersion: this.options.currentVersion,
        availableVersion: parsed.version,
        notes: parsed.notes,
        pubDate: parsed.pubDate,
        downloadUrl: validatedDownloadUrl,
        sha256: isValidSha256(platformEntry.sha256) ? platformEntry.sha256.trim().toLowerCase() : undefined,
        fileName,
      }
      const mandatory = isMandatoryUpdate(policy, this.options.currentVersion, parsed.version)
      this.dismissed = !manual && !mandatory && persisted.dismissedVersion === parsed.version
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
      'user-agent': `dsmatrix/${this.options.currentVersion}`,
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
    const key = platformFeedKey(process.platform, process.arch, this.options.resourcesPath)
    const assetName = fallbackReleaseAssetName(version, process.platform, process.arch, this.options.resourcesPath)
    const asset = (gh.assets ?? []).find((item) => item.name === assetName)
    if (!asset?.browser_download_url) {
      return { version, notes: gh.body, pubDate: gh.published_at, platforms: {} }
    }
    let sha256: string | undefined
    const sumsAsset = (gh.assets ?? []).find((item) => item.name === 'SHA256SUMS.txt')
    if (sumsAsset?.browser_download_url) {
      try {
        const sumsUrl = validateUpdateUrl(sumsAsset.browser_download_url, {
          allowedHosts: DEFAULT_ALLOWED_UPDATE_HOSTS,
        })
        const sumsRes = await this.fetchImpl(sumsUrl, {
          headers: { 'user-agent': headers['user-agent'] },
          signal: AbortSignal.timeout(20_000),
        })
        if (sumsRes.ok) {
          sha256 = parseSha256Sums(await sumsRes.text(), assetName)
        }
      } catch {
        // Leave sha256 undefined; downloadAndInstall will refuse unsigned/unverified execution.
      }
    }
    return {
      version,
      notes: gh.body,
      pubDate: gh.published_at,
      platforms: { [key]: { url: asset.browser_download_url, ...(sha256 ? { sha256 } : {}) } },
    }
  }

  async downloadAndInstall(): Promise<void> {
    if (!this.info) throw new Error('no update available')
    if (this.phase === 'downloading' || this.phase === 'installing') return

    const policy = this.options.managedPolicy?.()
    const isManagedFeed = Boolean(policy?.feedUrl)
    const chinese = this.options.chinese()
    if (!isValidSha256(this.info.sha256)) {
      const msg = chinese
        ? '更新清单缺少有效的 SHA-256 校验值，已拒绝自动下载安装。请前往发布页手动核验后安装。'
        : 'Update metadata is missing a valid SHA-256 checksum; refusing automatic installation. Verify and download manually from the Releases page.'
      this.error = msg
      this.setPhase('error')
      throw new Error(msg)
    }
    const expectedSha = this.info.sha256.trim().toLowerCase()
    const downloadUrl = validateUpdateUrl(this.info.downloadUrl, {
      allowHttpLoopback: isManagedFeed,
      ...(isManagedFeed ? {} : { allowedHosts: DEFAULT_ALLOWED_UPDATE_HOSTS }),
    })

    mkdirSync(this.options.downloadDir, { recursive: true })
    const destination = join(this.options.downloadDir, this.info.fileName)
    this.error = null
    this.progress = { total: 0, downloaded: 0, percent: 0 }
    this.setPhase('downloading')

    try {
      if (existsSync(destination)) {
        const existingHash = await sha256File(destination)
        if (existingHash === expectedSha) {
          this.downloadedFile = destination
          this.setPhase('downloaded')
          await this.handoffInstall(destination, this.info.availableVersion)
          return
        }
      }

      const res = await this.fetchImpl(downloadUrl, { signal: AbortSignal.timeout(600_000) })
      if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${String(res.status)}`)
      const total = Number(res.headers.get('content-length') ?? '0')
      const tempFile = `${destination}.${randomUUID().slice(0, 8)}.part`
      let downloaded = 0
      let lastEmittedPercent = -1
      let lastEmittedAt = 0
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
        const now = Date.now()
        const shouldEmit = total > 0
          ? (percent !== lastEmittedPercent && (percent === 100 || now - lastEmittedAt >= 150))
          : (now - lastEmittedAt >= 250)
        if (shouldEmit) {
          lastEmittedPercent = percent
          lastEmittedAt = now
          this.emit()
        }
      }
      await new Promise<void>((resolveEnd, rejectEnd) => {
        out.once('error', rejectEnd)
        out.end(resolveEnd)
      })

      const actual = await sha256File(tempFile)
      if (actual !== expectedSha) {
        try { unlinkSync(tempFile) } catch { /* noop */ }
        throw new Error('installer SHA-256 verification failed')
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
    if (process.platform === 'linux') {
      shell.showItemInFolder(installerFile)
      this.setPhase('restartRequired')
      return
    }

    const host = this.options.hostControl?.()
    let activeAtInspect = false
    if (host?.updateTasks) {
      activeAtInspect = await host.updateTasks('inspect').catch(() => false)
      if (activeAtInspect) {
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
    }

    this.setPhase('installing')
    let locked = false
    let stopped = false
    let macStaged: { readonly stageDir: string; readonly scriptPath: string; readonly targetApp: string } | undefined
    try {
      if (process.platform === 'darwin') {
        macStaged = await this.stageMacDmg(installerFile, version, chinese)
      }
      if (host?.updateTasks) {
        const activeAtLock = await host.updateTasks('lock').catch(() => false)
        locked = true
        if (activeAtLock && !activeAtInspect) {
          await host.updateTasks('unlock').catch(() => false)
          locked = false
          const { response } = await dialog.showMessageBox({
            type: 'warning',
            title: chinese ? '确认安装更新' : 'Confirm Update Installation',
            message: chinese ? '有新任务开始运行' : 'New tasks have started',
            detail: chinese
              ? '准备安装期间检测到新启动的 Agent 任务。安装更新会终止当前任务并重启客户端。'
              : 'New Agent tasks started while preparing the update. Installing will stop running tasks and restart the app.',
            buttons: [chinese ? '停止任务并安装' : 'Stop Tasks & Install', chinese ? '稍后' : 'Later'],
            defaultId: 1,
            cancelId: 1,
          })
          if (response !== 0) {
            if (macStaged !== undefined) {
              try { rmSync(macStaged.stageDir, { recursive: true, force: true }) } catch { /* noop */ }
              macStaged = undefined
            }
            this.setPhase('downloaded')
            return
          }
          await host.updateTasks('lock').catch(() => false)
          locked = true
        }
      }
      await this.options.stopRuntimeForUpdate()
      stopped = true
      if (process.platform === 'win32') {
        const child = spawn(installerFile, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' })
        child.unref()
        if (this.options.quitForUpdate) this.options.quitForUpdate()
        else app.quit()
        return
      }
      if (process.platform === 'darwin' && macStaged !== undefined) {
        const child = spawn('/bin/sh', [macStaged.scriptPath, macStaged.stageDir, macStaged.targetApp, String(process.pid)], { detached: true, stdio: 'ignore' })
        child.unref()
        if (this.options.quitForUpdate) this.options.quitForUpdate()
        else app.quit()
      }
    } catch (err) {
      if (macStaged !== undefined) {
        try { rmSync(macStaged.stageDir, { recursive: true, force: true }) } catch { /* noop */ }
      }
      if (locked && !stopped) {
        await host?.updateTasks?.('unlock').catch(() => false)
      }
      this.error = err instanceof Error ? err.message : String(err)
      this.setPhase('error')
      throw err
    }
  }

  private async stageMacDmg(image: string, version: string, chinese: boolean): Promise<{
    readonly stageDir: string
    readonly scriptPath: string
    readonly targetApp: string
  }> {
    const targetApp = dirname(dirname(dirname(process.execPath)))
    if (!targetApp.endsWith('.app') || targetApp.startsWith('/Volumes/')) {
      throw new Error(chinese ? '请先将应用移至可写的应用程序目录后再更新' : 'Move the app to a writable Applications folder before updating.')
    }
    accessSync(dirname(targetApp), constants.W_OK)
    const stageDir = join(dirname(targetApp), `.dsmatrix-update-${randomUUID().slice(0, 8)}`)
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
      await runExec('/usr/bin/codesign', ['--verify', '--strict', nextApp], { timeout: 60_000 })
      const readCertLeaf = async (bundlePath: string): Promise<string | undefined> => {
        const res = await runExec('/usr/bin/codesign', ['-d', '-r-', bundlePath], { timeout: 30_000 })
        const match = /certificate leaf = H"([0-9a-f]{40})"/iu.exec(`${res.stdout}\n${res.stderr}`)
        return match?.[1]?.toLowerCase()
      }
      const currentLeaf = await readCertLeaf(targetApp).catch(() => undefined)
      if (currentLeaf !== undefined) {
        const nextLeaf = await readCertLeaf(nextApp).catch(() => undefined)
        if (nextLeaf !== currentLeaf) {
          throw new Error('update app signing certificate does not match the running application')
        }
      }
      await runExec('/usr/bin/hdiutil', ['detach', mountDir], { timeout: 30_000 })
      mounted = false
      const scriptPath = join(stageDir, 'install.sh')
      const script = buildMacInstallScript()
      writeFileSync(scriptPath, `${script}\n`, { mode: 0o700 })
      chmodSync(scriptPath, 0o700)
      return { stageDir, scriptPath, targetApp }
    } catch (err) {
      if (mounted) {
        await runExec('/usr/bin/hdiutil', ['detach', mountDir], { timeout: 30_000 }).catch(() => undefined)
        mounted = false
      }
      try { rmSync(stageDir, { recursive: true, force: true }) } catch { /* noop */ }
      throw err
    }
  }

  openReleasesPage(): void {
    void shell.openExternal(RELEASES_PAGE_URL)
  }

  getDownloadedFile(): string | undefined {
    return this.downloadedFile && statSync(this.downloadedFile, { throwIfNoEntry: false }) ? this.downloadedFile : undefined
  }
}
