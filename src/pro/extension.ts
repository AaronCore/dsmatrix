import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BrowserWindow,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeTheme,
  session,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron'
import { dump } from 'js-yaml'
import {
  buildDeviceAgentRuntimeReport,
  cleanupLegacyAgentRuntime,
  inspectLegacyAgentRuntime,
  resolveEffectiveAgentRuntime,
  type AgentRuntimeState,
} from './agent-runtime/index.ts'
import {
  BUNDLED_PLUGIN_NAME,
  clearBundledMarketUninstallRecord,
  inspectBundledMarketInstallation,
  seatBundledMarketForDesktop,
  withdrawBundledPlugin,
} from './bundled-market/index.ts'
import { createClientSettingsStore, shouldShowOnboarding, type ClientSettings } from './client-settings.ts'
import { dshHomeForMode, normalizeDshDataMode, type DshDataMode } from './data-home.ts'
import { PRO_IPC } from './ipc-channels.ts'
import {
  applySessionProxy,
  buildPluginManagerOverlayConfig,
  normalizeDesktopProxyMode,
  normalizeDesktopProxyUrl,
  normalizePluginRegistryMode,
  normalizePluginRegistryUrl,
  parseElectronProxyResult,
  readExistingPluginManagerPatchConfig,
  readUserNpmRegistry,
  redactPluginRegistryUrlForDisplay,
  redactProxyUrlForDisplay,
  runtimeNetworkEnv,
  writeRuntimeNetworkOverlayPatch,
} from './network/index.ts'
import {
  renderEnterpriseLoginHtml,
  renderErrorHtml,
  renderOnboardingHtml,
  renderUpdateDialogHtml,
} from './shell-pages/index.ts'
import { ProTrayAndDockController } from './tray-and-dock.ts'
import { ProUpdater, toDesktopUpdatePresentation, type HostUpdateControl } from './updater/index.ts'

export interface ProBeforeBootOptions {
  readonly defaultPrimaryRuntime: string
  readonly bundledDshVersion: string
  readonly defaultDshHome: string
}

export interface ProBeforeBootResult {
  readonly dshHome: string
  readonly primaryRuntime: string
}

export interface ProAfterApplyReleaseOptions {
  readonly dshHome: string
  readonly bundledDshVersion: string
  readonly runtimeAnchor: string
}

export interface ProHostLaunchBase {
  readonly environment: NodeJS.ProcessEnv
  readonly primaryRuntime: string
  readonly patchFiles?: readonly string[]
}

export interface ProHostLaunchResult {
  readonly environment: NodeJS.ProcessEnv
  readonly primaryRuntime: string
  readonly patchFiles: readonly string[]
}

export interface ProBrandingBridgeContext {
  readonly getMainWindow: () => BrowserWindow | undefined
  readonly focusPrimaryWindow: () => void
  readonly restartHost: () => Promise<void>
  readonly getHostState: () => {
    readonly url?: string | undefined
    readonly pid?: number | undefined
    readonly lastError?: string | undefined
  }
  readonly setHostUpdateControl: HostUpdateControl
  readonly onUpdatePresentation: (presentation: ReturnType<typeof toDesktopUpdatePresentation>) => void
  readonly appIconPath: string
}

export interface ProExtensionHooks {
  readonly version: string
  currentDshHome(): string | undefined
  readonly singleInstance: {
    registerProtocol(focusPrimaryWindow: () => void): void
    onSecondInstance(argv: readonly string[] | undefined, workingDirectory: string | undefined, focusPrimaryWindow: () => void): void
  }
  beforeBoot(options: ProBeforeBootOptions): Promise<ProBeforeBootResult>
  afterApplyRelease(options: ProAfterApplyReleaseOptions): Promise<void>
  hostLaunchOptions(base: ProHostLaunchBase): ProHostLaunchResult
  readonly updater: {
    status(): ReturnType<typeof toDesktopUpdatePresentation>
    openPrompt(manual?: boolean): Promise<void>
    automaticCheck(): void
  }
  brandingAndBridge(context: ProBrandingBridgeContext): {
    handleShellRequest(request: Request): Response | undefined
  }
  dispose(): void
}

function writeAtomicFile(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const temporary = `${filePath}.${String(process.pid)}.tmp`
  writeFileSync(temporary, content, { mode: 0o600 })
  try {
    renameSync(temporary, filePath)
  } catch {
    try {
      rmSync(filePath, { force: true })
      renameSync(temporary, filePath)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
  }
}

function toPythonMode(source: 'auto' | 'bundled' | undefined): 'bundled' | 'local-first' {
  return source === 'auto' ? 'local-first' : 'bundled'
}

function isChineseLocale(): boolean {
  const loc = (app.getLocale() || '').toLowerCase()
  return loc.startsWith('zh')
}

function shellPreloadPath(): string {
  const adjacent = fileURLToPath(new URL('./pro-shell-preload.cjs', import.meta.url))
  if (existsSync(adjacent)) return adjacent
  return join(process.cwd(), '.build', 'pro-shell-preload.cjs')
}

function resolveResourceDirs(): {
  readonly resourcesDir: string
  readonly workbenchPluginDir: string
  readonly iconsDir: string
  readonly bundledMarketDir: string | undefined
  readonly bundledOverlayFile: string | undefined
} {
  const resourcesDir = app.isPackaged && typeof process.resourcesPath === 'string'
    ? process.resourcesPath
    : process.cwd()
  const packagedWorkbench = join(resourcesDir, 'workbench-plugin')
  const devWorkbench = join(process.cwd(), '.build', 'workbench-plugin')
  const workbenchPluginDir = existsSync(join(packagedWorkbench, 'package.json'))
    ? packagedWorkbench
    : existsSync(join(devWorkbench, 'package.json'))
      ? devWorkbench
      : packagedWorkbench

  const packagedIcons = join(resourcesDir, 'pro-icons')
  const devIcons = join(process.cwd(), 'resources')
  const iconsDir = existsSync(packagedIcons) ? packagedIcons : devIcons

  const packagedMarketNested = join(resourcesDir, 'bundled-plugins', BUNDLED_PLUGIN_NAME)
  const packagedMarketFlat = join(resourcesDir, BUNDLED_PLUGIN_NAME)
  const devMarket = join(process.cwd(), 'bundled-plugins', BUNDLED_PLUGIN_NAME)
  const bundledMarketDir = existsSync(join(packagedMarketNested, 'package.json'))
    ? packagedMarketNested
    : existsSync(join(packagedMarketFlat, 'package.json'))
      ? packagedMarketFlat
      : existsSync(join(devMarket, 'package.json'))
        ? devMarket
        : undefined

  const packagedOverlay = join(resourcesDir, 'pro-overlay.patch.yml')
  const devOverlay = join(process.cwd(), 'src', 'pro', 'pro-overlay.patch.yml')
  const bundledOverlayFile = existsSync(packagedOverlay)
    ? packagedOverlay
    : existsSync(devOverlay)
      ? devOverlay
      : undefined

  return { resourcesDir, workbenchPluginDir, iconsDir, bundledMarketDir, bundledOverlayFile }
}

function readPackageVersion(): string {
  try {
    const manifestPath = join(app.getAppPath(), 'package.json')
    if (existsSync(manifestPath)) {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version.trim() !== '') {
        return parsed.version.trim()
      }
    }
  } catch {
    // fallback to Electron app.getVersion()
  }
  return app.getVersion()
}

export function createProExtension(): ProExtensionHooks {
  const userHome = homedir()
  const clientHome = process.env.DSH_DESKTOP_CLIENT_HOME?.trim() || join(userHome, '.dsh-desktop')
  const settingsStore = createClientSettingsStore(clientHome)
  const trayController = new ProTrayAndDockController()
  const desktopVersion = readPackageVersion()

  let activeDshHome: string | undefined
  let activeRuntimeAnchor = ''
  let activeBundledDshVersion = desktopVersion
  let activePrimaryRuntimeDir = ''
  let activeAgentRuntime: AgentRuntimeState | undefined
  let resolvedSystemProxy: string | undefined
  let bridgeContext: ProBrandingBridgeContext | undefined
  let ipcRegistered = false
  let pendingUpdatePresentation: ((presentation: ReturnType<typeof toDesktopUpdatePresentation>) => void) | undefined
  const pendingDeepLinks: string[] = []
  let shellWindow: BrowserWindow | undefined

  const readDshEnvOverride = (): string | undefined => {
    const raw = process.env.DSH_HOME?.trim()
    return raw ? raw : undefined
  }

  const computeEffectiveDshHome = (settings: ClientSettings, fallback: string): string => {
    const envOverride = readDshEnvOverride()
    if (envOverride !== undefined) return envOverride
    const mode = settings.dshDataMode ?? 'shared'
    return dshHomeForMode(mode, userHome, clientHome) || fallback
  }

  const refreshSystemProxy = async (settings: ClientSettings): Promise<string | undefined> => {
    const mode = settings.networkProxyMode ?? 'system'
    await applySessionProxy(session.defaultSession, mode, settings.networkProxyUrl)
    if (mode !== 'system') return undefined
    const raw = await session.defaultSession.resolveProxy('https://registry.npmjs.org').catch(() => '')
    return parseElectronProxyResult(raw)
  }

  const updater = new ProUpdater({
    currentVersion: desktopVersion,
    downloadDir: join(clientHome, 'updates'),
    loadPersistence: () => {
      const s = settingsStore.loadSettings()
      return { dismissedVersion: s.updateDismissedVersion, lastCheckedAt: s.updateLastCheckedAt }
    },
    savePersistence: (next) => {
      settingsStore.patchSettings({
        ...(next.dismissedVersion !== undefined ? { updateDismissedVersion: next.dismissedVersion } : {}),
        ...(next.lastCheckedAt !== undefined ? { updateLastCheckedAt: next.lastCheckedAt } : {}),
      })
    },
    hostControl: () => bridgeContext?.setHostUpdateControl,
    stopRuntimeForUpdate: async () => {
      await bridgeContext?.restartHost()
    },
    chinese: isChineseLocale,
    onStateChange: (state, presentation) => {
      pendingUpdatePresentation?.(presentation)
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(PRO_IPC.updateStatusChanged, state)
        }
      }
      syncTray()
    },
  })

  const buildStatusSnapshot = (): Record<string, unknown> => {
    const settings = settingsStore.loadSettings()
    const dshHome = activeDshHome ?? computeEffectiveDshHome(settings, join(userHome, '.dsh'))
    const dshDataModeSelectable = readDshEnvOverride() === undefined
    const dshDataMode: DshDataMode = normalizeDshDataMode(settings.dshDataMode)
    const runtimeState = activePrimaryRuntimeDir
      ? resolveEffectiveAgentRuntime({
        clientHome,
        bundledPrimaryRuntime: activePrimaryRuntimeDir,
        preferredMode: toPythonMode(settings.agentPythonSource),
      })
      : activeAgentRuntime
    const legacyCleanup = inspectLegacyAgentRuntime(clientHome)
    const report = runtimeState ? buildDeviceAgentRuntimeReport(runtimeState) : undefined
    const hostState = bridgeContext?.getHostState() ?? {}
    const marketInstall = inspectBundledMarketInstallation({
      dshHome,
      profileName: 'desktop',
    })

    return {
      mode: 'local',
      targetUrl: hostState.url ?? '',
      desktopVersion,
      dshVersion: activeBundledDshVersion,
      canSwitch: true,
      ...(hostState.pid !== undefined ? { childPid: hostState.pid } : {}),
      ...(hostState.lastError !== undefined ? { lastError: hostState.lastError } : {}),
      runtimeSource: 'bundled',
      installedDshVersion: activeBundledDshVersion,
      dshDataMode,
      dshDataHome: dshHome,
      dshDataModeSelectable,
      trayIconEnabled: settings.trayIconEnabled !== false,
      networkProxyMode: normalizeDesktopProxyMode(settings.networkProxyMode),
      ...(settings.networkProxyUrl !== undefined
        ? { networkProxyUrl: redactProxyUrlForDisplay(settings.networkProxyUrl) }
        : {}),
      ...(resolvedSystemProxy !== undefined ? { resolvedSystemProxy } : {}),
      pluginRegistryMode: normalizePluginRegistryMode(settings.pluginRegistryMode),
      ...(settings.pluginRegistryUrl !== undefined
        ? { pluginRegistryUrl: redactPluginRegistryUrlForDisplay(settings.pluginRegistryUrl) }
        : {}),
      ...(settings.dshDataFallbackReason !== undefined ? { dshDataFallbackReason: settings.dshDataFallbackReason } : {}),
      ...(settings.dshDataFallbackPlugins !== undefined ? { dshDataFallbackPlugins: settings.dshDataFallbackPlugins } : {}),
      bundledMarketEnabled: settings.bundledMarketDisabled !== true,
      marketRestartAvailable: true,
      bundledMarketInstallation: marketInstall,
      legacyAgentRuntimePresent: legacyCleanup.present,
      legacyAgentRuntimeDir: legacyCleanup.legacyDir,
      ...(report !== undefined ? {
        agentRuntime: {
          mode: report.mode,
          integrity: report.integrity,
          pythonKind: report.pythonKind,
          pythonVersion: report.pythonVersion,
          installedVersion: report.installedVersion,
          bundledVersion: report.bundledVersion,
          trust: report.trust,
          officeLibraries: report.officeLibraries,
          sourceLocked: false,
          canImport: false,
        },
      } : {}),
      enterprise: { mode: 'personal', joined: false },
    }
  }

  const broadcastStatus = (): void => {
    const status = buildStatusSnapshot()
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(PRO_IPC.connectionStatusChanged, status)
      }
    }
    syncTray()
  }

  const sendNavigate = (tab: string): void => {
    const win = bridgeContext?.getMainWindow()
    if (win && !win.isDestroyed()) {
      bridgeContext?.focusPrimaryWindow()
      win.webContents.send(PRO_IPC.workbenchNavigate, { target: 'settings', tab })
    }
  }

  const syncTray = (): void => {
    if (!bridgeContext) return
    const settings = settingsStore.loadSettings()
    const { iconsDir } = resolveResourceDirs()
    const updateInfo = updater.getState().info
    trayController.sync({
      chinese: isChineseLocale(),
      enabled: settings.trayIconEnabled !== false,
      updateAvailableVersion: updateInfo?.availableVersion,
      iconsDir,
      actions: {
        showWindow: () => { bridgeContext?.focusPrimaryWindow() },
        openSettings: () => { sendNavigate('connection') },
        checkUpdates: () => { void openUpdatePrompt(true) },
        restart: () => { void bridgeContext?.restartHost() },
        quit: () => { app.quit() },
      },
    })
  }

  const assertProductSender = (event: IpcMainInvokeEvent | IpcMainEvent): void => {
    const win = bridgeContext?.getMainWindow()
    if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('pro: rejected IPC from non-primary sender')
    }
    const url = event.senderFrame.url
    if (!url.startsWith('dsh-app://app/')) {
      throw new Error('pro: rejected IPC from unowned origin')
    }
  }

  const openShellModal = async (route: string): Promise<string | null> => {
    const parent = bridgeContext?.getMainWindow()
    if (shellWindow && !shellWindow.isDestroyed()) {
      shellWindow.focus()
      return null
    }
    return await new Promise((resolveChoice) => {
      const win = new BrowserWindow({
        width: 560,
        height: 440,
        resizable: false,
        modal: parent !== undefined && !parent.isDestroyed(),
        ...(parent !== undefined && !parent.isDestroyed() ? { parent } : {}),
        webPreferences: {
          preload: shellPreloadPath(),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      })
      shellWindow = win
      let settled = false
      const settle = (value: string | null): void => {
        if (settled) return
        settled = true
        resolveChoice(value)
      }
      const chooseHandler = (_event: IpcMainInvokeEvent, choice: unknown): boolean => {
        if (typeof choice === 'string') {
          settle(choice)
          if (!win.isDestroyed()) win.close()
          return true
        }
        return false
      }
      ipcMain.handleOnce(PRO_IPC.shellOnboardingChoose, chooseHandler)
      win.once('closed', () => {
        if (shellWindow === win) shellWindow = undefined
        ipcMain.removeHandler(PRO_IPC.shellOnboardingChoose)
        settle(null)
      })
      void win.loadURL(`dsh-app://shell/${route}`)
    })
  }

  const openUpdatePrompt = async (manual = false): Promise<void> => {
    const state = await updater.checkForUpdates(manual)
    if ((state.phase === 'available' || state.phase === 'downloaded') && state.info) {
      const zh = isChineseLocale()
      const parent = bridgeContext?.getMainWindow()
      const box = {
        type: 'info' as const,
        title: zh ? '发现新版本' : 'Update Available',
        message: zh
          ? `DSH Desktop Pro v${state.info.availableVersion} 已发布`
          : `DSH Desktop Pro v${state.info.availableVersion} is available`,
        detail: zh
          ? `当前版本 v${state.info.currentVersion}。\n\n${state.info.notes ?? ''}`
          : `Current version v${state.info.currentVersion}.\n\n${state.info.notes ?? ''}`,
        buttons: zh ? ['下载并安装', '稍后'] : ['Download & Install', 'Later'],
        defaultId: 0,
        cancelId: 1,
      }
      const answer = parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, box)
        : await dialog.showMessageBox(box)
      if (answer.response === 0) {
        await updater.downloadAndInstall()
      } else {
        updater.dismiss()
      }
      return
    }
    if (manual) {
      const zh = isChineseLocale()
      const parent = bridgeContext?.getMainWindow()
      const box = state.phase === 'error'
        ? {
          type: 'error' as const,
          title: zh ? '检查更新失败' : 'Update Check Failed',
          message: state.error ?? (zh ? '无法连接更新服务器' : 'Unable to reach update server'),
        }
        : {
          type: 'info' as const,
          title: zh ? '检查更新' : 'Check for Updates',
          message: zh ? '当前已是最新版本' : 'You are up to date',
          detail: `DSH Desktop Pro v${desktopVersion}`,
        }
      if (parent && !parent.isDestroyed()) {
        await dialog.showMessageBox(parent, box)
      } else {
        await dialog.showMessageBox(box)
      }
    }
  }

  const registerIpcHandlers = (): void => {
    if (ipcRegistered) return
    ipcRegistered = true

    ipcMain.handle(PRO_IPC.connectionStatusGet, (event) => {
      assertProductSender(event)
      return buildStatusSnapshot()
    })
    ipcMain.handle(PRO_IPC.connectionRestart, async (event) => {
      assertProductSender(event)
      await bridgeContext?.restartHost()
      broadcastStatus()
      return { started: true }
    })
    ipcMain.handle(PRO_IPC.connectionSetNetworkProxy, async (event, payload: unknown) => {
      assertProductSender(event)
      const raw = (payload && typeof payload === 'object' ? payload : {}) as { mode?: unknown; url?: unknown }
      const mode = normalizeDesktopProxyMode(raw.mode)
      let normalizedUrl: string | undefined
      if (mode === 'custom') {
        normalizedUrl = normalizeDesktopProxyUrl(raw.url)
        if (normalizedUrl === undefined) {
          return { saved: false, error: isChineseLocale() ? '代理地址无效，需以 http:// 或 https:// 开头' : 'Invalid proxy URL' }
        }
      }
      settingsStore.patchSettings({
        networkProxyMode: mode,
        ...(mode === 'custom' && normalizedUrl !== undefined ? { networkProxyUrl: normalizedUrl } : {}),
      })
      const next = settingsStore.loadSettings()
      resolvedSystemProxy = await refreshSystemProxy(next)
      broadcastStatus()
      return {
        saved: true,
        networkProxyMode: next.networkProxyMode,
        networkProxyUrl: redactProxyUrlForDisplay(next.networkProxyUrl),
        resolvedSystemProxy,
        applied: true,
      }
    })
    ipcMain.handle(PRO_IPC.connectionSetPluginRegistry, (event, payload: unknown) => {
      assertProductSender(event)
      const raw = (payload && typeof payload === 'object' ? payload : {}) as { mode?: unknown; url?: unknown }
      const mode = normalizePluginRegistryMode(raw.mode)
      let normalizedUrl: string | undefined
      if (mode === 'custom') {
        normalizedUrl = normalizePluginRegistryUrl(raw.url)
        if (normalizedUrl === undefined) {
          return { saved: false, error: isChineseLocale() ? 'npm 源地址无效' : 'Invalid registry URL' }
        }
      }
      settingsStore.patchSettings({
        pluginRegistryMode: mode,
        ...(mode === 'custom' && normalizedUrl !== undefined ? { pluginRegistryUrl: normalizedUrl } : {}),
      })
      const next = settingsStore.loadSettings()
      broadcastStatus()
      return {
        saved: true,
        pluginRegistryMode: next.pluginRegistryMode,
        pluginRegistryUrl: redactPluginRegistryUrlForDisplay(next.pluginRegistryUrl),
        applied: true,
      }
    })
    ipcMain.handle(PRO_IPC.connectionSetBundledMarket, (event, enabled: unknown) => {
      assertProductSender(event)
      const nextEnabled = enabled !== false
      settingsStore.patchSettings({ bundledMarketDisabled: !nextEnabled })
      const dshHome = activeDshHome ?? computeEffectiveDshHome(settingsStore.loadSettings(), join(userHome, '.dsh'))
      if (nextEnabled) {
        clearBundledMarketUninstallRecord(dshHome, 'desktop')
        const { bundledMarketDir } = resolveResourceDirs()
        const runtimeAnchor = activeRuntimeAnchor || join(app.getAppPath(), 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
        seatBundledMarketForDesktop({ dshHome, profileName: 'desktop', pluginDir: bundledMarketDir, runtimeAnchor })
      } else {
        withdrawBundledPlugin(dshHome, 'desktop')
      }
      broadcastStatus()
      return { enabled: nextEnabled }
    })
    ipcMain.handle(PRO_IPC.connectionSetTrayIcon, (event, enabled: unknown) => {
      assertProductSender(event)
      const nextEnabled = enabled !== false
      settingsStore.patchSettings({ trayIconEnabled: nextEnabled })
      broadcastStatus()
      return { saved: true, trayIconEnabled: nextEnabled }
    })
    ipcMain.handle(PRO_IPC.connectionSetDataMode, (event, mode: unknown) => {
      assertProductSender(event)
      if (readDshEnvOverride() !== undefined) {
        return { saved: false, dshDataMode: 'shared', error: 'DSH_HOME override is active' }
      }
      const nextMode = normalizeDshDataMode(mode)
      settingsStore.patchSettings({ dshDataMode: nextMode })
      activeDshHome = dshHomeForMode(nextMode, userHome, clientHome)
      broadcastStatus()
      return { saved: true, dshDataMode: nextMode, applied: true }
    })
    ipcMain.handle(PRO_IPC.agentRuntimeSetSource, (event, source: unknown) => {
      assertProductSender(event)
      const normalized = source === 'auto' ? 'auto' : 'bundled'
      settingsStore.patchSettings({ agentPythonSource: normalized })
      broadcastStatus()
      return { saved: true, needsInstall: false }
    })
    ipcMain.handle(PRO_IPC.agentRuntimeRecheck, (event) => {
      assertProductSender(event)
      broadcastStatus()
      return { ok: true }
    })
    ipcMain.handle(PRO_IPC.agentRuntimeCleanupLegacy, (event) => {
      assertProductSender(event)
      const removed = cleanupLegacyAgentRuntime(clientHome)
      broadcastStatus()
      return { ok: true, removed }
    })
    ipcMain.handle(PRO_IPC.agentRuntimeCopyInfo, (event) => {
      assertProductSender(event)
      const status = buildStatusSnapshot()
      const text = JSON.stringify({
        desktopVersion,
        dshVersion: activeBundledDshVersion,
        dshHome: activeDshHome,
        agentRuntime: status.agentRuntime,
      }, null, 2)
      clipboard.writeText(text)
      return { ok: true, text }
    })
    for (const unsupported of [PRO_IPC.agentRuntimeImportZip, PRO_IPC.agentRuntimeInstallBuiltin, PRO_IPC.agentRuntimeRepair, PRO_IPC.agentRuntimeRemove]) {
      ipcMain.handle(unsupported, (event) => {
        assertProductSender(event)
        return { ok: false, error: isChineseLocale() ? '当前使用官方内置统一运行时' : 'Managed by the official bundled primary runtime' }
      })
    }
    ipcMain.handle(PRO_IPC.updateGetStatus, (event) => {
      assertProductSender(event)
      return updater.getState()
    })
    ipcMain.handle(PRO_IPC.updateCheck, async (event) => {
      assertProductSender(event)
      const state = await updater.checkForUpdates(true)
      return state.phase === 'available' && state.info ? { hasUpdate: true, info: state.info } : { hasUpdate: false }
    })
    ipcMain.handle(PRO_IPC.updateInstall, async (event) => {
      assertProductSender(event)
      try {
        await updater.downloadAndInstall()
        return { started: true }
      } catch (error) {
        return { started: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.updateDismiss, (event) => {
      assertProductSender(event)
      updater.dismiss()
    })
    ipcMain.handle(PRO_IPC.enterpriseAction, (event) => {
      assertProductSender(event)
      return { ok: false, error: isChineseLocale() ? '企业模式将在下一步配置接入后启用' : 'Organisation mode is not configured' }
    })
    ipcMain.handle(PRO_IPC.enterpriseJoin, (event) => {
      assertProductSender(event)
      return { saved: false, error: isChineseLocale() ? '企业服务端地址未配置' : 'Organisation server not configured' }
    })
    for (const entChannel of [PRO_IPC.enterpriseSkills, PRO_IPC.enterpriseMcps, PRO_IPC.enterpriseQuotas, PRO_IPC.enterpriseAccount, PRO_IPC.enterpriseSkillSubmissions]) {
      ipcMain.handle(entChannel, (event) => {
        assertProductSender(event)
        return { ok: false, error: 'Organisation mode is inactive' }
      })
    }
    for (const entWrite of [PRO_IPC.enterpriseSetSkill, PRO_IPC.enterpriseSetMcp, PRO_IPC.enterpriseRevokeDevice, PRO_IPC.enterpriseChangePassword, PRO_IPC.enterpriseSubmitSkill]) {
      ipcMain.handle(entWrite, (event) => {
        assertProductSender(event)
        return { ok: false, saved: false, error: 'Organisation mode is inactive' }
      })
    }
    ipcMain.on(PRO_IPC.workbenchMounted, (event) => {
      try {
        assertProductSender(event)
      } catch {
        // ignore unowned sender notifications
      }
    })
    ipcMain.on(PRO_IPC.workbenchOpenSettings, (event) => {
      try {
        assertProductSender(event)
        sendNavigate('connection')
      } catch {
        // ignore unowned sender notifications
      }
    })
  }

  return {
    version: desktopVersion,
    currentDshHome: () => activeDshHome,
    singleInstance: {
      registerProtocol(focusPrimaryWindow) {
        if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === '1') {
          app.setAsDefaultProtocolClient('dsh-pro')
        }
        app.on('open-url', (event, url) => {
          event.preventDefault()
          if (url.startsWith('dsh-pro://')) {
            pendingDeepLinks.push(url)
            focusPrimaryWindow()
          }
        })
      },
      onSecondInstance(argv, _workingDirectory, focusPrimaryWindow) {
        const deepLink = argv?.find((arg) => arg.startsWith('dsh-pro://'))
        if (deepLink) pendingDeepLinks.push(deepLink)
        focusPrimaryWindow()
      },
    },
    async beforeBoot(options) {
      activeBundledDshVersion = options.bundledDshVersion
      activePrimaryRuntimeDir = options.defaultPrimaryRuntime
      const hasSettingsFile = settingsStore.hasSettingsFile()
      const loaded = settingsStore.loadWithLegacyCheck()
      resolvedSystemProxy = await refreshSystemProxy(loaded.settings)
      const dshHome = computeEffectiveDshHome(loaded.settings, options.defaultDshHome)
      activeDshHome = dshHome
      activeAgentRuntime = resolveEffectiveAgentRuntime({
        clientHome,
        bundledPrimaryRuntime: options.defaultPrimaryRuntime,
        preferredMode: toPythonMode(loaded.settings.agentPythonSource),
      })
      if (shouldShowOnboarding({
        hasSettingsFile,
        onboardingCompleted: loaded.settings.onboardingCompleted,
        enterpriseActive: false,
        joinable: true,
        skipOnboarding: process.env.DSH_PRO_SKIP_ONBOARDING === '1',
      })) {
        const choice = await openShellModal('onboarding')
        if (choice === 'enterprise') {
          pendingDeepLinks.push('dsh-pro://onboarding-enterprise')
        }
        settingsStore.patchSettings({ onboardingCompleted: true })
      }
      return {
        dshHome,
        primaryRuntime: activeAgentRuntime.effectivePrimaryRuntime,
      }
    },
    afterApplyRelease(options) {
      activeDshHome = options.dshHome
      activeBundledDshVersion = options.bundledDshVersion
      activeRuntimeAnchor = options.runtimeAnchor
      const settings = settingsStore.loadSettings()
      const { bundledMarketDir } = resolveResourceDirs()
      seatBundledMarketForDesktop({
        dshHome: options.dshHome,
        profileName: 'desktop',
        pluginDir: bundledMarketDir,
        runtimeAnchor: options.runtimeAnchor,
        disabled: settings.bundledMarketDisabled === true,
      })
      return Promise.resolve()
    },
    hostLaunchOptions(base) {
      const settings = settingsStore.loadSettings()
      const dshHome = activeDshHome ?? computeEffectiveDshHome(settings, join(userHome, '.dsh'))
      const profileDir = join(dshHome, 'profiles', 'desktop')
      const networkConfig = buildPluginManagerOverlayConfig({
        enterpriseActive: false,
        chinese: isChineseLocale(),
        registryMode: settings.pluginRegistryMode ?? 'auto',
        registryUrl: settings.pluginRegistryUrl,
        userNpmRegistry: readUserNpmRegistry(userHome, profileDir, base.environment),
        existingConfig: readExistingPluginManagerPatchConfig(profileDir, dshHome),
      })

      const { workbenchPluginDir, bundledOverlayFile } = resolveResourceDirs()
      const pluginsOverlayPath = join(clientHome, 'desktop-plugins-overlay.patch.yml')
      const pluginOverlayRows: unknown[] = existsSync(join(workbenchPluginDir, 'package.json'))
        ? [{ insert: [{ id: 'dsh-desktop-workbench', name: workbenchPluginDir }] }]
        : []
      const patchFiles: string[] = []
      if (bundledOverlayFile) patchFiles.push(bundledOverlayFile)
      if (networkConfig !== undefined) {
        patchFiles.push(writeRuntimeNetworkOverlayPatch(clientHome, networkConfig))
      }
      if (pluginOverlayRows.length > 0) {
        writeAtomicFile(pluginsOverlayPath, `# Generated by DSH Desktop Pro on launch\n${dump(pluginOverlayRows, { lineWidth: -1 })}`)
        patchFiles.push(pluginsOverlayPath)
      }
      for (const existing of base.patchFiles ?? []) {
        if (!patchFiles.includes(existing)) patchFiles.push(existing)
      }

      const env = runtimeNetworkEnv({
        proxyMode: settings.networkProxyMode ?? 'system',
        proxyUrl: settings.networkProxyUrl,
        systemProxy: resolvedSystemProxy,
        baseEnv: { ...base.environment, DSH_HOME: dshHome },
      })
      return {
        environment: env,
        primaryRuntime: activeAgentRuntime?.effectivePrimaryRuntime ?? base.primaryRuntime,
        patchFiles,
      }
    },
    updater: {
      status: () => toDesktopUpdatePresentation(updater.getState()),
      openPrompt: (manual = false) => openUpdatePrompt(manual),
      automaticCheck: () => {
        const last = settingsStore.loadSettings().updateLastCheckedAt ?? 0
        if (Date.now() - last >= 12 * 3600_000) {
          void updater.checkForUpdates(false)
        }
      },
    },
    brandingAndBridge(context) {
      bridgeContext = context
      pendingUpdatePresentation = context.onUpdatePresentation
      app.setAboutPanelOptions({
        applicationName: 'DSH Desktop Pro',
        applicationVersion: desktopVersion,
        version: '',
        copyright: '',
        iconPath: context.appIconPath,
      })
      registerIpcHandlers()
      syncTray()

      return {
        handleShellRequest(request) {
          let parsed: URL
          try {
            parsed = new URL(request.url)
          } catch {
            return undefined
          }
          if (parsed.protocol !== 'dsh-app:' || parsed.hostname !== 'shell') return undefined
          const dark = nativeTheme.shouldUseDarkColors
          const chinese = isChineseLocale()
          let html: string | undefined
          if (parsed.pathname === '/pro/onboarding') {
            html = renderOnboardingHtml({ chinese, dark })
          } else if (parsed.pathname === '/pro/error') {
            const msg = parsed.searchParams.get('message') ?? (chinese ? '运行环境初始化失败' : 'Failed to initialize runtime')
            html = renderErrorHtml({ chinese, dark, message: msg })
          } else if (parsed.pathname === '/pro/enterprise') {
            html = renderEnterpriseLoginHtml({ chinese, dark })
          } else if (parsed.pathname === '/pro/update') {
            const state = updater.getState()
            html = renderUpdateDialogHtml({
              chinese,
              dark,
              currentVersion: state.currentVersion,
              availableVersion: state.info?.availableVersion ?? desktopVersion,
              notes: state.info?.notes,
              mandatory: state.mandatory,
              percent: state.progress?.percent,
              phase: state.phase,
              error: state.error ?? undefined,
            })
          }
          if (html === undefined) return undefined
          return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        },
      }
    },
    dispose() {
      trayController.dispose()
      pendingUpdatePresentation = undefined
      bridgeContext = undefined
    },
  }
}
