import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import {
  BrowserWindow,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeTheme,
  safeStorage,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron'
import { dump } from 'js-yaml'
import {
  buildAgentRuntimeDiagnosticsView,
  buildAgentRuntimeLaunchEnv,
  buildDeviceAgentRuntimeReport,
  cleanupLegacyAgentRuntime,
  currentRuntimePlatformKey,
  detectLocalPython,
  inspectLegacyAgentRuntime,
  installEnterpriseCustomRuntime,
  probeLocalOfficeLibraries,
  readPathEnv,
  removePathEntries,
  resolveEffectiveAgentRuntime,
  resolvePythonBinDirs,
  syncAgentRuntimeOverlayPatch,
  type AgentRuntimeState,
  type LocalPythonProbe,
} from './agent-runtime/index.ts'
import {
  BUNDLED_PLUGIN_NAME,
  clearBundledMarketUninstallRecord,
  inspectBundledMarketInstallation,
  seatBundledMarketForDesktop,
  withdrawBundledPlugin,
} from './bundled-market/index.ts'
import { createClientSettingsStore, shouldShowOnboarding, type ClientSettings } from './client-settings.ts'
import { dshHomeForMode, normalizeDshDataMode, resolveClientHome, type DshDataMode } from './data-home.ts'
import { createEnterpriseController } from './enterprise/controller.ts'
import { systemManagedDir } from './enterprise/managed-source.ts'
import {
  DESKTOP_PLUGIN_POLICY_ENV,
  serializeDesktopPluginPolicy,
  writeDesktopPluginPolicyFile,
} from './enterprise/plugin-policy-cache.ts'
import { applyDesiredState, readManagedRequiredPlugins } from './enterprise/reconcile.ts'
import { PRO_BRAND_MARK_PATH } from './brand-mark.ts'
import { PRO_IPC } from './ipc-channels.ts'
import { migrateWebProfileToDesktop } from './migration/web-to-desktop.ts'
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
  FILES_AND_FOLDERS_SETTINGS_URL,
  createMacFolderAccessController,
  type ProtectedFolder,
} from './security/mac-folder-access.ts'
import { createPlatformSecretCodecManager, defaultOpenMacKeychain } from './security/secret-codec.ts'
import {
  renderBootSplashHtml,
  renderEnterpriseLoginHtml,
  renderErrorHtml,
  renderOnboardingHtml,
  renderUpdateDialogHtml,
} from './shell-pages/index.ts'
import { ProTrayAndDockController } from './tray-and-dock.ts'
import { ProUpdater, toDesktopUpdatePresentation, type HostUpdateControl } from './updater/index.ts'

const runExecFile = promisify(execFile)

const PRO_WELCOME_BRAND_SVG = `<svg width="472" height="40" viewBox="0 0 472 40" fill="none" xmlns="http://www.w3.org/2000/svg">
<style>
  :root { --pro-fg: #0f1115; --pro-inv: #ffffff; }
  @media (prefers-color-scheme: dark) {
    :root { --pro-fg: #f9fafb; --pro-inv: #151517; }
  }
  .pro-title { font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "Microsoft YaHei UI", sans-serif; font-size: 20px; font-weight: 700; fill: var(--pro-fg); }
  .pro-badge-text { font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif; font-size: 11px; font-weight: 700; letter-spacing: 0.6px; fill: var(--pro-inv); }
</style>
<g transform="translate(132, 4) scale(0.64)">
  <path d="${PRO_BRAND_MARK_PATH}" fill="var(--pro-fg)"/>
</g>
<text x="172" y="27" class="pro-title">DSH Desktop</text>
<rect x="302" y="11" width="38" height="19" rx="4" fill="var(--pro-fg)"/>
<text x="321" y="24.5" text-anchor="middle" class="pro-badge-text">PRO</text>
</svg>
`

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
  readonly stopHost: () => Promise<void>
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
    registerProtocol(focusPrimaryWindow: () => void, initialUrls?: readonly string[]): void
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
    syncWindowBranding(): void
  }
  aboutInfo(): { readonly productName: string; readonly detail: string }
  recoveryArgs(): readonly [managedBundles?: readonly string[], afterSanitize?: (profileDir: string) => void | Promise<void>]
  onFatalError?(error: unknown, source: string): boolean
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
  return source === 'bundled' ? 'bundled' : 'local-first'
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
  readonly policyPluginFile: string | undefined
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

  const packagedPolicy = join(resourcesDir, 'policy-plugin.mjs')
  const devPolicy = join(process.cwd(), '.build', 'policy-plugin.mjs')
  const policyPluginFile = existsSync(packagedPolicy)
    ? packagedPolicy
    : existsSync(devPolicy)
      ? devPolicy
      : undefined

  const packagedIcons = join(resourcesDir, 'pro-icons')
  const devIcons = join(process.cwd(), 'resources')
  const iconsDir = existsSync(packagedIcons) ? packagedIcons : devIcons

  const packagedMarketNested = join(resourcesDir, 'bundled-plugins', BUNDLED_PLUGIN_NAME)
  const packagedMarketFlat = join(resourcesDir, BUNDLED_PLUGIN_NAME)
  const devBuiltMarket = join(process.cwd(), '.build', 'bundled-plugins', BUNDLED_PLUGIN_NAME)
  const devMarket = join(process.cwd(), 'bundled-plugins', BUNDLED_PLUGIN_NAME)
  const bundledMarketDir = existsSync(join(packagedMarketNested, 'package.json'))
    ? packagedMarketNested
    : existsSync(join(packagedMarketFlat, 'package.json'))
      ? packagedMarketFlat
      : existsSync(join(devBuiltMarket, 'package.json'))
        ? devBuiltMarket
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

  return { resourcesDir, workbenchPluginDir, policyPluginFile, iconsDir, bundledMarketDir, bundledOverlayFile }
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

function resolveKeychainRuntimeRoot(runtimeAnchor: string): string {
  const candidates = [
    runtimeAnchor ? dirname(dirname(dirname(runtimeAnchor))) : '',
    join(app.getAppPath(), 'dsh'),
    app.getAppPath(),
    process.cwd(),
  ]
  for (const candidate of candidates) {
    if (candidate && existsSync(join(candidate, 'package.json'))) {
      return candidate
    }
  }
  return process.cwd()
}

export function createProExtension(): ProExtensionHooks {
  const userHome = homedir()
  const clientHome = resolveClientHome(process.env, userHome)
  const settingsStore = createClientSettingsStore(clientHome)
  const trayController = new ProTrayAndDockController()
  const desktopVersion = readPackageVersion()

  let activeDshHome: string | undefined
  let activeRuntimeAnchor = ''
  let activeBundledDshVersion = desktopVersion
  let activePrimaryRuntimeDir = ''
  let activeAgentRuntime: AgentRuntimeState | undefined
  let activeHostEffectivePython: 'bundled' | 'local' | 'missing' | undefined
  let lastHostBaseEnv: NodeJS.ProcessEnv | undefined
  let cachedLocalPython: { pathKey: string; runtimeDir: string; probe: LocalPythonProbe; officeReady?: boolean } | undefined
  let resolvedSystemProxy: string | undefined
  let bridgeContext: ProBrandingBridgeContext | undefined
  let ipcRegistered = false
  let pendingUpdatePresentation: ((presentation: ReturnType<typeof toDesktopUpdatePresentation>) => void) | undefined
  const pendingDeepLinks: string[] = []
  let drainingDeepLinks = false
  let pendingLegacyConnectNotice = false
  let fatalErrorShowing = false
  let shellWindow: BrowserWindow | undefined
  let activeShellError: { title?: string; message: string; detail?: string } = { message: '' }
  let activeShellEnterprise: { serverUrl?: string; orgName?: string; error?: string } = {}
  const managedSessions = new Set<Electron.Session>()

  const effectiveRuntimePreferredMode = (settings: ClientSettings): 'bundled' | 'local-first' => (
    enterprise.active() ? enterprise.pythonMode() : toPythonMode(settings.agentPythonSource)
  )

  const refreshActiveAgentRuntime = (
    settings: ClientSettings,
    bundledPrimaryRuntime = activePrimaryRuntimeDir,
  ): AgentRuntimeState | undefined => {
    if (!bundledPrimaryRuntime) return activeAgentRuntime
    const runtimePolicy = enterprise.active() ? enterprise.agentRuntimePolicy() : undefined
    activeAgentRuntime = resolveEffectiveAgentRuntime({
      clientHome,
      bundledPrimaryRuntime,
      policy: runtimePolicy,
      preferredMode: effectiveRuntimePreferredMode(settings),
    })
    return activeAgentRuntime
  }

  const getLocalPythonObservation = (
    state: AgentRuntimeState | undefined,
  ): { readonly probe?: LocalPythonProbe; readonly officeReady?: boolean } => {
    if (state?.mode !== 'local-first') return {}
    const runtimeDir = state.effectivePrimaryRuntime
    const baseEnv = lastHostBaseEnv ?? process.env
    const pathKey = readPathEnv(baseEnv)
    if (cachedLocalPython?.pathKey === pathKey && cachedLocalPython.runtimeDir === runtimeDir) {
      return {
        probe: cachedLocalPython.probe,
        ...(cachedLocalPython.officeReady !== undefined ? { officeReady: cachedLocalPython.officeReady } : {}),
      }
    }
    const excludeDirs = resolvePythonBinDirs(runtimeDir)
    const probe = detectLocalPython({ env: baseEnv, excludeDirs })
    const probeEnv = removePathEntries(baseEnv, excludeDirs)
    const officeReady = probe.kind === 'found' ? probeLocalOfficeLibraries(probe.path, probeEnv) : undefined
    cachedLocalPython = {
      pathKey,
      runtimeDir,
      probe,
      ...(officeReady !== undefined ? { officeReady } : {}),
    }
    return {
      probe,
      ...(officeReady !== undefined ? { officeReady } : {}),
    }
  }

  const readDshEnvOverride = (): string | undefined => {
    const raw = process.env.DSH_HOME?.trim()
    return raw ? raw : undefined
  }

  const secretCodec = createPlatformSecretCodecManager({
    platform: process.platform,
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: (plain) => safeStorage.encryptString(plain),
    decryptString: (cipher) => safeStorage.decryptString(cipher),
    applicationName: app.isPackaged ? app.getName() : 'Electron',
    chinese: isChineseLocale,
    openKeychain: () => defaultOpenMacKeychain(resolveKeychainRuntimeRoot(activeRuntimeAnchor)),
    confirmAuthorization: async (opts) => {
      const parent = bridgeContext?.getMainWindow()
      const box = {
        type: 'question' as const,
        title: opts.title,
        message: opts.message,
        detail: opts.detail,
        buttons: [...opts.buttons],
        defaultId: opts.defaultId,
        cancelId: opts.cancelId,
      }
      const res = parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, box)
        : await dialog.showMessageBox(box)
      return res.response
    },
  })

  const enterprise = createEnterpriseController({
    clientHome,
    managedDir: (!app.isPackaged ? process.env.DSH_DESKTOP_MANAGED_DIR?.trim() : undefined) || systemManagedDir(),
    clientVersion: desktopVersion,
    chinese: isChineseLocale,
    policyPluginPath: () => resolveResourceDirs().policyPluginFile,
    secrets: () => secretCodec(),
    openBrowser: async (url) => {
      await shell.openExternal(url)
    },
    focusApp: () => {
      bridgeContext?.focusPrimaryWindow()
    },
    runPluginCommand: async (args, cmdOptions) => {
      const desktopCliEntry = activeRuntimeAnchor
        ? join(dirname(dirname(activeRuntimeAnchor)), 'dsh-desktop-host', 'lib', 'cli.js')
        : ''
      const fallbackCliEntry = activeRuntimeAnchor ? join(dirname(activeRuntimeAnchor), 'lib', 'bin.js') : ''
      const cliEntry = desktopCliEntry && existsSync(desktopCliEntry) ? desktopCliEntry : fallbackCliEntry
      if (!cliEntry || !existsSync(cliEntry)) {
        return { ok: false, output: 'bundled dsh CLI entry is unavailable' }
      }
      const targetHome = cmdOptions?.dshHome ?? enterprise.dshHome()
      try {
        const { stdout, stderr } = await runExecFile(process.execPath, ['--expose-internals', cliEntry, ...args], {
          cwd: targetHome,
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1',
            DSH_HOME: targetHome,
          },
          timeout: 180_000,
          windowsHide: true,
        })
        return { ok: true, output: `${stdout}${stderr}` }
      } catch (error) {
        const err = error as { stdout?: string; stderr?: string; message?: string }
        return { ok: false, output: `${err.stdout ?? ''}${err.stderr ?? ''}${err.message ?? ''}` }
      }
    },
    dshVersion: () => activeBundledDshVersion,
    agentRuntimeReport: () => {
      if (!activeAgentRuntime) return undefined
      const local = getLocalPythonObservation(activeAgentRuntime)
      return buildDeviceAgentRuntimeReport(activeAgentRuntime, local.probe, local.officeReady)
    },
    onStatusChanged: () => {
      refreshActiveAgentRuntime(settingsStore.loadSettings())
      syncPolicySnapshot()
      broadcastStatus()
    },
    log: (line) => {
      console.info(line)
    },
  })

  const policyFilePath = join(clientHome, 'desktop-plugin-policy.json')
  const syncPolicySnapshot = (): string => {
    const policy = serializeDesktopPluginPolicy(enterprise.active() ? enterprise.currentDesiredState() : undefined)
    return writeDesktopPluginPolicyFile(policyFilePath, policy)
  }

  const macFolderAccess = createMacFolderAccessController({
    platform: process.platform,
    home: userHome,
    dshHome: () => activeDshHome ?? join(userHome, '.dsh'),
    managesRuntime: () => true,
    chinese: isChineseLocale,
    dismissed: () => settingsStore.loadSettings().macFolderAccessHintDismissed ?? [],
    dismiss: (folders: readonly ProtectedFolder[]) => {
      const current = settingsStore.loadSettings().macFolderAccessHintDismissed ?? []
      settingsStore.patchSettings({ macFolderAccessHintDismissed: [...new Set([...current, ...folders])] })
    },
    ask: async (msg) => {
      const parent = bridgeContext?.getMainWindow()
      const opts = {
        type: 'warning' as const,
        title: isChineseLocale() ? '文件夹访问权限受限' : 'Folder Access Blocked',
        message: msg.message,
        detail: msg.detail,
        buttons: msg.buttons,
        defaultId: 0,
        cancelId: 1,
        checkboxLabel: msg.checkboxLabel,
      }
      const res = parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, opts)
        : await dialog.showMessageBox(opts)
      return { response: res.response, checkboxChecked: res.checkboxChecked }
    },
    openSettings: () => {
      void shell.openExternal(FILES_AND_FOLDERS_SETTINGS_URL)
    },
  })

  const computeEffectiveDshHome = (settings: ClientSettings, fallback: string): string => {
    const envOverride = readDshEnvOverride()
    if (envOverride !== undefined) return envOverride
    if (enterprise.active()) return enterprise.dshHome()
    const mode = settings.dshDataMode ?? 'shared'
    return dshHomeForMode(mode, userHome, clientHome) || fallback
  }

  const applyProxyToAllSessions = async (settings: ClientSettings): Promise<string | undefined> => {
    const mode = settings.networkProxyMode ?? 'system'
    const targets = new Set<Electron.Session>([session.defaultSession, ...managedSessions])
    await Promise.all([...targets].map((sess) => applySessionProxy(sess, mode, settings.networkProxyUrl)))
    if (mode !== 'system') return undefined
    const raw = await session.defaultSession.resolveProxy('https://registry.npmjs.org').catch(() => '')
    return parseElectronProxyResult(raw)
  }

  const onSessionCreated = (created: Electron.Session): void => {
    managedSessions.add(created)
    const current = settingsStore.loadSettings()
    void applySessionProxy(created, current.networkProxyMode ?? 'system', current.networkProxyUrl).catch(() => undefined)
  }
  app.on('session-created', onSessionCreated)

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
    managedPolicy: () => enterprise.managedUpdates(),
    hostControl: () => bridgeContext?.setHostUpdateControl,
    stopRuntimeForUpdate: async () => {
      await bridgeContext?.stopHost()
    },
    chinese: isChineseLocale,
    resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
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
    const dshDataModeSelectable = readDshEnvOverride() === undefined && !enterprise.active()
    const dshDataMode: DshDataMode = enterprise.active() ? 'isolated' : normalizeDshDataMode(settings.dshDataMode)
    const runtimePolicy = enterprise.active() ? enterprise.agentRuntimePolicy() : undefined
    const runtimeState = refreshActiveAgentRuntime(settings)
    const legacyCleanup = inspectLegacyAgentRuntime(clientHome)
    const localObservation = getLocalPythonObservation(runtimeState)
    const diagnosticsView = runtimeState
      ? buildAgentRuntimeDiagnosticsView({
        state: runtimeState,
        enterpriseActive: enterprise.active(),
        enterpriseEnforced: runtimePolicy?.python === 'bundled',
        personalPythonSource: settings.agentPythonSource ?? 'auto',
        autoImportDisabled: settings.agentRuntimeAutoImportDisabled === true,
        policy: runtimePolicy,
        ...(localObservation.probe !== undefined ? { localPython: localObservation.probe } : {}),
        ...(localObservation.officeReady !== undefined ? { localOfficeReady: localObservation.officeReady } : {}),
      })
      : undefined
    const hostState = bridgeContext?.getHostState() ?? {}
    const marketInstall = inspectBundledMarketInstallation({
      dshHome,
      profileName: 'desktop',
    })
    const entStatus = enterprise.status()

    return {
      mode: enterprise.active() ? 'enterprise' : 'local',
      targetUrl: hostState.url ?? '',
      desktopVersion,
      dshVersion: activeBundledDshVersion,
      canSwitch: !enterprise.active(),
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
      ...(diagnosticsView !== undefined ? { agentRuntime: diagnosticsView } : {}),
      enterprise: entStatus,
    }
  }

  const resolveBrandName = (): string => {
    const appName = enterprise.active() ? enterprise.status().branding?.appName : undefined
    return appName?.trim() || 'DSH Desktop Pro'
  }

  const buildAboutInfo = (): { readonly productName: string; readonly detail: string; readonly copyright: string } => {
    const productName = resolveBrandName()
    const zh = isChineseLocale()
    const copyright = zh
      ? '独立开源社区桌面客户端（Apache-2.0），非 DeepSeek 官方发行版本。'
      : 'Independent open-source community client (Apache-2.0), not affiliated with DeepSeek.'
    const versionLine = zh
      ? `版本 v${desktopVersion}（内置 DeepSeek Harness v${activeBundledDshVersion}）`
      : `Version v${desktopVersion} (Bundled DeepSeek Harness v${activeBundledDshVersion})`
    return {
      productName,
      detail: `${versionLine}\n\n${copyright}`,
      copyright,
    }
  }

  const applyBrandTitle = (title: string): string => {
    const targetName = resolveBrandName()
    for (const prefix of ['DeepSeek Harness', 'DSH 本地构建', 'DSH Local Build']) {
      if (title.startsWith(prefix)) {
        return `${targetName}${title.slice(prefix.length)}`
      }
    }
    return title
  }

  let brandedWindow: BrowserWindow | undefined
  let splashWindow: BrowserWindow | undefined
  let creatingInternalWindow = false
  let initialWindowRaised = false
  let mainWindowRaised = false
  let bootKeepAliveActive = false

  // Prevent Electron's default window-all-closed -> app.quit() from firing when closing
  // pre-boot modals (onboarding / enterprise login / boot splash) before main.ts mounts mainWindow.
  const keepAliveDuringBoot = (): void => {}

  const acquireBootKeepAlive = (): void => {
    if (bootKeepAliveActive || initialWindowRaised) return
    bootKeepAliveActive = true
    app.on('window-all-closed', keepAliveDuringBoot)
  }

  const releaseBootKeepAlive = (): void => {
    if (!bootKeepAliveActive) return
    bootKeepAliveActive = false
    setTimeout(() => { app.off('window-all-closed', keepAliveDuringBoot) }, 100)
  }

  const closeBootSplash = (): void => {
    const win = splashWindow
    splashWindow = undefined
    if (win && !win.isDestroyed()) {
      win.close()
    }
  }

  const showBootSplash = (): void => {
    if (mainWindowRaised || (splashWindow && !splashWindow.isDestroyed())) return
    acquireBootKeepAlive()
    const html = renderBootSplashHtml({
      chinese: isChineseLocale(),
      dark: nativeTheme.shouldUseDarkColors,
      brandName: resolveBrandName(),
      version: desktopVersion,
    })
    creatingInternalWindow = true
    let win: BrowserWindow
    try {
      win = new BrowserWindow({
        width: 400,
        height: 230,
        resizable: false,
        minimizable: false,
        maximizable: false,
        frame: false,
        center: true,
        show: false,
        skipTaskbar: false,
        autoHideMenuBar: true,
        title: resolveBrandName(),
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#151517' : '#ffffff',
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      })
      splashWindow = win
    } finally {
      creatingInternalWindow = false
    }
    win.removeMenu()
    win.once('closed', () => {
      if (splashWindow === win) splashWindow = undefined
    })
    win.once('ready-to-show', () => {
      if (!mainWindowRaised && !win.isDestroyed()) {
        bringWindowToFront(win)
      }
    })
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  }

  const bringWindowToFront = (win: BrowserWindow): void => {
    if (win.isDestroyed()) return
    if (!win.isVisible()) win.show()
    if (win.isMinimized()) win.restore()
    if (process.platform === 'win32') {
      // Keep always-on-top briefly so DWM commits Z-order promotion before releasing topmost.
      win.setAlwaysOnTop(true)
      win.moveTop()
      win.focus()
      setTimeout(() => {
        if (!win.isDestroyed()) win.setAlwaysOnTop(false)
      }, 150)
      return
    }
    if (process.platform === 'darwin') {
      app.focus({ steal: true })
    }
    win.moveTop()
    win.focus()
  }

  const onBrowserWindowCreated = (_event: Electron.Event, win: BrowserWindow): void => {
    if (creatingInternalWindow) return
    attachInitialWindowRaise(win)
  }

  const attachInitialWindowRaise = (win: BrowserWindow): void => {
    if (initialWindowRaised || win.isDestroyed() || win === splashWindow || win === shellWindow) return
    const finishBoot = (): void => {
      closeBootSplash()
      releaseBootKeepAlive()
    }
    const raiseOnce = (): void => {
      if (initialWindowRaised || win.isDestroyed() || win === splashWindow || win === shellWindow) return
      initialWindowRaised = true
      app.off('browser-window-created', onBrowserWindowCreated)
      finishBoot()
      bringWindowToFront(win)
    }
    if (win.isVisible()) {
      raiseOnce()
      return
    }
    win.once('show', raiseOnce)
    win.webContents.once('did-finish-load', finishBoot)
    win.once('closed', finishBoot)
  }

  app.on('browser-window-created', onBrowserWindowCreated)

  const onTitleUpdated = (event: Electron.Event, title: string): void => {
    const next = applyBrandTitle(title)
    if (next !== title && brandedWindow && !brandedWindow.isDestroyed()) {
      event.preventDefault()
      brandedWindow.setTitle(next)
    }
  }

  const syncWindowBranding = (): void => {
    const win = bridgeContext?.getMainWindow()
    if (!win || win.isDestroyed()) return
    attachInitialWindowRaise(win)
    if (!mainWindowRaised) {
      const raiseMain = (): void => {
        if (mainWindowRaised || win.isDestroyed()) return
        mainWindowRaised = true
        closeBootSplash()
        releaseBootKeepAlive()
        bringWindowToFront(win)
      }
      if (win.isVisible()) raiseMain()
      else win.once('show', raiseMain)
    }
    trayController.watchTaskbarTheme(win)
    if (brandedWindow !== win) {
      brandedWindow?.off('page-title-updated', onTitleUpdated)
      brandedWindow = win
      win.on('page-title-updated', onTitleUpdated)
    }
    const nextTitle = applyBrandTitle(win.getTitle() || 'DeepSeek Harness')
    if (win.getTitle() !== nextTitle) win.setTitle(nextTitle)
  }

  const broadcastStatus = (): void => {
    const status = buildStatusSnapshot()
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(PRO_IPC.connectionStatusChanged, status)
      }
    }
    syncWindowBranding()
    syncTray()
  }

  const showFrontMessageBox = async (
    options: Electron.MessageBoxOptions,
  ): Promise<Electron.MessageBoxReturnValue> => {
    const parent = bridgeContext?.getMainWindow()
    if (parent && !parent.isDestroyed() && parent.isVisible() && !parent.isMinimized()) {
      return await dialog.showMessageBox(parent, options)
    }
    return await dialog.showMessageBox(options)
  }

  const focusAndRaisePrimaryWindow = (): void => {
    bridgeContext?.focusPrimaryWindow()
    const main = bridgeContext?.getMainWindow()
    const target = (main && !main.isDestroyed() && (mainWindowRaised || main.isVisible()))
      ? main
      : (splashWindow && !splashWindow.isDestroyed())
        ? splashWindow
        : BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed() && candidate.isVisible())
    if (target && !target.isDestroyed()) {
      bringWindowToFront(target)
    }
  }

  const sendNavigate = (tab: string): void => {
    focusAndRaisePrimaryWindow()
    const win = bridgeContext?.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(PRO_IPC.workbenchNavigate, { target: 'workbench', tab })
    }
  }

  const exportEnterpriseDiagnostics = async (): Promise<{ ok: boolean; error?: string }> => {
    const payload = JSON.stringify(enterprise.diagnostics(), null, 2)
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: `dsh-enterprise-diagnostics-${Date.now()}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (canceled || !filePath) return { ok: false }
    writeAtomicFile(filePath, `${payload}\n`)
    return { ok: true }
  }

  const relaunchClient = (): void => {
    if (bridgeContext !== undefined) {
      void bridgeContext.restartHost().catch((error: unknown) => {
        console.error('[pro] restartHost failed:', error)
        app.relaunch()
        app.quit()
      })
      return
    }
    app.relaunch()
    app.quit()
  }

  const syncTray = (): void => {
    if (!bridgeContext) return
    const settings = settingsStore.loadSettings()
    const { iconsDir } = resolveResourceDirs()
    const updateInfo = updater.getState().info
    const entStatus = enterprise.status()
    const personalOpt = enterprise.personalOption()
    const switchMode = enterprise.active() && personalOpt
      ? {
        zh: '切换到个人模式',
        en: 'Switch to Personal Mode',
        click: () => {
          void enterprise.choosePersonal(true).then(() => { relaunchClient() })
        },
      }
      : !enterprise.active() && entStatus.available
        ? {
          zh: `切回 ${entStatus.available}`,
          en: `Return to ${entStatus.available}`,
          click: () => {
            void enterprise.choosePersonal(false).then(() => { relaunchClient() })
          },
        }
        : undefined
    const signOut = entStatus.mode === 'server'
      ? {
        leaves: entStatus.joined === true,
        click: () => {
          void enterprise.signOut().then(() => { relaunchClient() })
        },
      }
      : undefined
    trayController.sync({
      chinese: isChineseLocale(),
      enabled: settings.trayIconEnabled !== false,
      updateAvailableVersion: updateInfo?.availableVersion,
      iconsDir,
      actions: {
        showWindow: () => { focusAndRaisePrimaryWindow() },
        openSettings: () => { sendNavigate(enterprise.active() ? 'client' : 'connection') },
        checkUpdates: () => { void openUpdatePrompt(true) },
        ...(enterprise.active() ? { exportDiagnostics: () => { void exportEnterpriseDiagnostics() } } : {}),
        ...(switchMode !== undefined ? { switchMode } : {}),
        ...(signOut !== undefined ? { signOut } : {}),
        restart: () => { relaunchClient() },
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

  const renderShellRouteHtml = (route: string): string | undefined => {
    const dark = nativeTheme.shouldUseDarkColors
    const chinese = isChineseLocale()
    if (route === 'onboarding') return renderOnboardingHtml({ chinese, dark })
    if (route === 'error') {
      return renderErrorHtml({
        chinese,
        dark,
        title: activeShellError.title,
        message: activeShellError.message || (chinese ? '运行环境初始化失败' : 'Failed to initialize runtime'),
        detail: activeShellError.detail,
      })
    }
    if (route === 'enterprise') {
      return renderEnterpriseLoginHtml({
        chinese,
        dark,
        serverUrl: activeShellEnterprise.serverUrl,
        orgName: activeShellEnterprise.orgName,
        error: activeShellEnterprise.error,
      })
    }
    if (route === 'update') {
      const state = updater.getState()
      return renderUpdateDialogHtml({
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
    return undefined
  }

  const disableThirdPartyPluginsSafely = (): void => {
    const settings = settingsStore.loadSettings()
    const dshHome = activeDshHome ?? computeEffectiveDshHome(settings, join(userHome, '.dsh'))
    const patchPath = join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml')
    if (existsSync(patchPath)) {
      const backupPath = `${patchPath}.backup-${String(Date.now())}`
      renameSync(patchPath, backupPath)
      writeAtomicFile(patchPath, '[]\n')
    }
    if (enterprise.active()) {
      const cached = enterprise.currentDesiredState()
      const { policyPluginFile } = resolveResourceDirs()
      if (cached !== undefined) {
        applyDesiredState(cached, {
          dshHome,
          ...(policyPluginFile !== undefined ? { policyPluginPath: policyPluginFile } : {}),
          chinese: isChineseLocale,
        })
      }
    }
  }

  const openShellModal = async (route: 'onboarding' | 'error' | 'enterprise' | 'update'): Promise<string | null> => {
    const parent = bridgeContext?.getMainWindow()
    if (shellWindow && !shellWindow.isDestroyed()) {
      shellWindow.focus()
      return null
    }
    if (parent === undefined || parent.isDestroyed()) {
      acquireBootKeepAlive()
    }
    const useCustomProtocol = bridgeContext !== undefined
    const tempHtmlPath = join(clientHome, '.shell-pages', `${route}.html`)
    const loadCurrentRoute = (win: BrowserWindow): void => {
      if (useCustomProtocol) {
        void win.loadURL(`dsh-app://shell/pro/${route}`)
        return
      }
      const html = renderShellRouteHtml(route) ?? ''
      writeAtomicFile(tempHtmlPath, html)
      void win.loadFile(tempHtmlPath)
    }

    return await new Promise((resolveChoice) => {
      creatingInternalWindow = true
      let win: BrowserWindow
      try {
        win = new BrowserWindow({
          width: 560,
          height: 460,
          resizable: false,
          show: false,
          autoHideMenuBar: true,
          title: resolveBrandName(),
          backgroundColor: nativeTheme.shouldUseDarkColors ? '#151517' : '#f5f6f7',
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
      } finally {
        creatingInternalWindow = false
      }
      win.removeMenu()
      win.once('ready-to-show', () => {
        if (!win.isDestroyed()) bringWindowToFront(win)
      })
      let settled = false
      const settle = (value: string | null): void => {
        if (settled) return
        settled = true
        resolveChoice(value)
      }
      const assertModalSender = (event: IpcMainInvokeEvent): void => {
        if (event.sender !== win.webContents) {
          throw new Error('pro-shell: rejected IPC from unknown modal sender')
        }
      }

      const channels = [
        PRO_IPC.shellOnboardingChoose,
        PRO_IPC.shellErrorAction,
        PRO_IPC.shellEnterpriseConnect,
        PRO_IPC.shellEnterpriseSwitchPersonal,
        PRO_IPC.shellUpdateInstall,
        PRO_IPC.shellUpdateLater,
      ]

      ipcMain.handle(PRO_IPC.shellOnboardingChoose, (event: IpcMainInvokeEvent, choice: unknown) => {
        assertModalSender(event)
        if (typeof choice === 'string') {
          settle(choice)
          if (!win.isDestroyed()) win.close()
          return true
        }
        return false
      })
      ipcMain.handle(PRO_IPC.shellErrorAction, async (event: IpcMainInvokeEvent, action: unknown) => {
        assertModalSender(event)
        if (action === 'reset-proxy') {
          settingsStore.patchSettings({ networkProxyMode: 'system' }, ['networkProxyUrl'])
          resolvedSystemProxy = await applyProxyToAllSessions(settingsStore.loadSettings())
          settle('reset-proxy')
          if (!win.isDestroyed()) win.close()
          if (bridgeContext) {
            await bridgeContext.restartHost()
          } else {
            app.relaunch()
            app.quit()
          }
          return true
        }
        if (action === 'disable-plugins') {
          disableThirdPartyPluginsSafely()
          settle('disable-plugins')
          if (!win.isDestroyed()) win.close()
          app.relaunch()
          app.quit()
          return true
        }
        if (action === 'diagnostics-or-switch') {
          const zh = isChineseLocale()
          if (enterprise.active() && enterprise.personalOption()) {
            const answer = await dialog.showMessageBox(win, {
              type: 'question',
              title: zh ? '故障恢复' : 'Recovery Options',
              message: zh ? '选择恢复方式' : 'Choose recovery option',
              buttons: [
                zh ? '导出诊断包' : 'Export Diagnostics',
                zh ? '切换到个人模式' : 'Switch to Personal Mode',
                zh ? '取消' : 'Cancel',
              ],
              defaultId: 0,
              cancelId: 2,
            })
            if (answer.response === 1) {
              await enterprise.choosePersonal(true)
              settle('personal')
              if (!win.isDestroyed()) win.close()
              app.relaunch()
              app.quit()
              return true
            }
            if (answer.response !== 0) return false
          }
          await exportEnterpriseDiagnostics()
          return true
        }
        return false
      })
      ipcMain.handle(PRO_IPC.shellEnterpriseConnect, async (event: IpcMainInvokeEvent, serverInput: unknown) => {
        assertModalSender(event)
        const trimmed = typeof serverInput === 'string' ? serverInput.trim() : ''
        if (enterprise.active() && (trimmed === '' || trimmed === activeShellEnterprise.serverUrl)) {
          const nextReadiness = await enterprise.prepare(true)
          if (nextReadiness.kind === 'ready') {
            settle('enterprise')
            if (!win.isDestroyed()) win.close()
            if (bridgeContext) {
              app.relaunch()
              app.quit()
            }
            return { ok: true }
          }
          const errMsg = nextReadiness.kind === 'sign-in' || nextReadiness.kind === 'blocked'
            ? (nextReadiness.reason ?? (isChineseLocale() ? '企业认证未完成' : 'Organisation sign-in did not finish'))
            : undefined
          activeShellEnterprise = { ...activeShellEnterprise, error: errMsg }
          loadCurrentRoute(win)
          return { ok: false, error: errMsg }
        }
        if (!trimmed) {
          activeShellEnterprise = { ...activeShellEnterprise, error: isChineseLocale() ? '请输入企业服务地址或加入链接' : 'Enter an organisation server URL or join link' }
          loadCurrentRoute(win)
          return { ok: false }
        }
        const joined = await handleJoinOrganisation(trimmed)
        if (joined.saved) {
          settle('enterprise')
          if (!win.isDestroyed()) win.close()
          if (bridgeContext) {
            app.relaunch()
            app.quit()
          }
          return { ok: true }
        }
        activeShellEnterprise = { ...activeShellEnterprise, serverUrl: trimmed, error: joined.error }
        loadCurrentRoute(win)
        return { ok: false, error: joined.error }
      })
      ipcMain.handle(PRO_IPC.shellEnterpriseSwitchPersonal, async (event: IpcMainInvokeEvent) => {
        assertModalSender(event)
        if (enterprise.active()) {
          const ok = await enterprise.choosePersonal(true)
          if (!ok) {
            activeShellEnterprise = {
              ...activeShellEnterprise,
              error: isChineseLocale() ? '组织策略禁止切换到个人模式' : 'Your organisation policy does not allow switching to Personal Mode',
            }
            loadCurrentRoute(win)
            return false
          }
        }
        settle('personal')
        if (!win.isDestroyed()) win.close()
        return true
      })
      ipcMain.handle(PRO_IPC.shellUpdateInstall, async (event: IpcMainInvokeEvent) => {
        assertModalSender(event)
        try {
          await updater.downloadAndInstall()
          settle('install')
          if (!win.isDestroyed()) win.close()
          return { ok: true }
        } catch (error) {
          loadCurrentRoute(win)
          return { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
      })
      ipcMain.handle(PRO_IPC.shellUpdateLater, (event: IpcMainInvokeEvent) => {
        assertModalSender(event)
        updater.dismiss()
        settle('later')
        if (!win.isDestroyed()) win.close()
        return true
      })

      win.once('closed', () => {
        if (shellWindow === win) shellWindow = undefined
        for (const ch of channels) ipcMain.removeHandler(ch)
        rmSync(tempHtmlPath, { force: true })
        settle(null)
      })
      loadCurrentRoute(win)
    })
  }

  const openUpdatePrompt = async (manual = false): Promise<void> => {
    const state = await updater.checkForUpdates(manual)
    if ((state.phase === 'available' || state.phase === 'downloaded') && state.info) {
      const zh = isChineseLocale()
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
      const answer = await showFrontMessageBox(box)
      if (answer.response === 0) {
        await updater.downloadAndInstall()
      } else {
        updater.dismiss()
      }
      return
    }
    if (manual) {
      const zh = isChineseLocale()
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
      await showFrontMessageBox(box)
    }
  }

  const handleJoinOrganisation = async (serverInput: string): Promise<{ saved: boolean; error?: string }> => {
    const result = await enterprise.joinOrganisation(serverInput, async (org, server, check) => {
      const zh = isChineseLocale()
      const note = !check.checked
        ? (zh ? '（无校验码，请确认地址正确）' : ' (no verification code; confirm the URL)')
        : check.plainHttp
          ? (zh ? '（HTTP 明文连接）' : ' (plain HTTP)')
          : ''
      const res = await dialog.showMessageBox({
        type: 'question',
        title: zh ? '加入企业组织' : 'Join Organisation',
        message: zh ? `确认加入「${org}」？` : `Join "${org}"?`,
        detail: `${server}${note}`,
        buttons: [zh ? '继续并在浏览器登录' : 'Continue in Browser', zh ? '取消' : 'Cancel'],
        defaultId: 0,
        cancelId: 1,
      })
      return res.response === 0
    })
    if (result.ok) {
      broadcastStatus()
      return { saved: true }
    }
    return { saved: false, error: result.error }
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
      relaunchClient()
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
      resolvedSystemProxy = await applyProxyToAllSessions(next)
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
      if (!enterprise.active()) {
        if (nextEnabled) {
          clearBundledMarketUninstallRecord(dshHome, 'desktop')
          const { bundledMarketDir } = resolveResourceDirs()
          const runtimeAnchor = activeRuntimeAnchor || join(app.getAppPath(), 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
          seatBundledMarketForDesktop({ dshHome, profileName: 'desktop', pluginDir: bundledMarketDir, runtimeAnchor })
        } else {
          withdrawBundledPlugin(dshHome, 'desktop')
        }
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
      if (readDshEnvOverride() !== undefined || enterprise.active()) {
        return { saved: false, dshDataMode: 'isolated', error: 'Data directory mode is fixed' }
      }
      const nextMode = normalizeDshDataMode(mode)
      settingsStore.patchSettings({ dshDataMode: nextMode })
      activeDshHome = dshHomeForMode(nextMode, userHome, clientHome)
      broadcastStatus()
      setImmediate(() => {
        app.relaunch()
        app.quit()
      })
      return { saved: true, dshDataMode: nextMode, applied: true }
    })
    ipcMain.handle(PRO_IPC.agentRuntimeSetSource, async (event, source: unknown) => {
      assertProductSender(event)
      if (enterprise.active()) {
        return {
          saved: false,
          error: isChineseLocale()
            ? '企业模式下由组织策略管理 Python 来源'
            : 'Python source is managed by your organisation',
        }
      }
      const previous = settingsStore.loadSettings().agentPythonSource ?? 'auto'
      const normalized = source === 'auto' ? 'auto' : 'bundled'
      settingsStore.patchSettings({ agentPythonSource: normalized })
      refreshActiveAgentRuntime(settingsStore.loadSettings())
      cachedLocalPython = undefined
      broadcastStatus()
      if (previous !== normalized) {
        const quitState = await bridgeContext?.setHostUpdateControl.inspectQuit?.().catch(() => undefined)
        let shouldRestart = true
        if (quitState?.activeTasks === true) {
          const zh = isChineseLocale()
          const parent = bridgeContext?.getMainWindow()
          const opts = {
            type: 'question' as const,
            title: zh ? '切换 Python 来源' : 'Switch Python Source',
            message: zh
              ? '当前有正在执行的 Agent 任务，是否立即重启以应用新的 Python 环境？'
              : 'An Agent task is currently running. Restart now to apply the new Python environment?',
            buttons: zh ? ['立即重启', '稍后重启'] : ['Restart Now', 'Restart Later'],
            defaultId: 0,
            cancelId: 1,
          }
          const answer = parent && !parent.isDestroyed()
            ? await dialog.showMessageBox(parent, opts)
            : await dialog.showMessageBox(opts)
          shouldRestart = answer.response === 0
        }
        if (shouldRestart) {
          setImmediate(() => { relaunchClient() })
        }
      }
      return { saved: true, needsInstall: false }
    })
    ipcMain.handle(PRO_IPC.agentRuntimeRecheck, (event) => {
      assertProductSender(event)
      cachedLocalPython = undefined
      const state = refreshActiveAgentRuntime(settingsStore.loadSettings())
      let restartRequired = false
      if (state !== undefined && activeHostEffectivePython !== undefined) {
        const obs = getLocalPythonObservation(state)
        const nextEffective: 'bundled' | 'local' | 'missing' = state.mode === 'local-first' && obs.probe?.kind === 'found'
          ? 'local'
          : (state.bundledReady ? 'bundled' : 'missing')
        restartRequired = nextEffective !== activeHostEffectivePython
      }
      broadcastStatus()
      return { ok: true, restartRequired }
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
    ipcMain.handle(PRO_IPC.enterpriseAction, async (event, action: unknown) => {
      assertProductSender(event)
      try {
        if (action === 'sync') {
          await enterprise.checkNow()
          broadcastStatus()
          return { ok: true }
        }
        if (action === 'diagnostics') {
          return await exportEnterpriseDiagnostics()
        }
        if (action === 'sign-out') {
          await enterprise.signOut()
          app.relaunch()
          app.quit()
          return { ok: true }
        }
        if (action === 'use-personal' || action === 'use-organisation') {
          const ok = await enterprise.choosePersonal(action === 'use-personal')
          if (ok) {
            app.relaunch()
            app.quit()
          }
          return { ok }
        }
        return { ok: false, error: 'Unsupported action' }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseJoin, async (event, server: unknown) => {
      assertProductSender(event)
      if (typeof server !== 'string') return { saved: false, error: 'Invalid server URL' }
      const result = await handleJoinOrganisation(server)
      if (result.saved) {
        app.relaunch()
        app.quit()
      }
      return result
    })
    ipcMain.handle(PRO_IPC.enterpriseSkills, async (event) => {
      assertProductSender(event)
      try {
        return { ok: true, skills: await enterprise.companySkills() }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseSetSkill, async (event, payload: unknown) => {
      assertProductSender(event)
      const p = (payload && typeof payload === 'object' ? payload : {}) as { id?: unknown; installed?: unknown }
      if (typeof p.id !== 'string' || typeof p.installed !== 'boolean') return { saved: false, error: 'Invalid request' }
      try {
        const res = await enterprise.setCompanySkill(p.id, p.installed)
        return { saved: true, skills: res.skills, synced: res.synced }
      } catch (error) {
        return { saved: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseMcps, async (event) => {
      assertProductSender(event)
      try {
        return { ok: true, mcps: await enterprise.companyMcps() }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseSetMcp, async (event, payload: unknown) => {
      assertProductSender(event)
      const p = (payload && typeof payload === 'object' ? payload : {}) as { id?: unknown; installed?: unknown }
      if (typeof p.id !== 'string' || typeof p.installed !== 'boolean') return { saved: false, error: 'Invalid request' }
      try {
        const res = await enterprise.setCompanyMcp(p.id, p.installed)
        return { saved: true, mcps: res.mcps, synced: res.synced }
      } catch (error) {
        return { saved: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseQuotas, async (event) => {
      assertProductSender(event)
      try {
        const q = await enterprise.companyQuotas()
        return { ok: true, timeZone: q.timeZone, quotas: q.quotas }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseAccount, async (event) => {
      assertProductSender(event)
      try {
        return { ok: true, account: await enterprise.companyAccount() }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseRevokeDevice, async (event, id: unknown) => {
      assertProductSender(event)
      if (typeof id !== 'string') return { ok: false, error: 'Invalid device ID' }
      try {
        return { ok: true, account: await enterprise.revokeOwnDevice(id) }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseChangePassword, async (event, payload: unknown) => {
      assertProductSender(event)
      const p = (payload && typeof payload === 'object' ? payload : {}) as { currentPassword?: unknown; newPassword?: unknown }
      if (typeof p.currentPassword !== 'string' || typeof p.newPassword !== 'string') {
        return { ok: false, error: 'Invalid password payload' }
      }
      try {
        await enterprise.changeOwnPassword(p.currentPassword, p.newPassword)
        return { ok: true }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseSkillSubmissions, async (event) => {
      assertProductSender(event)
      try {
        return { ok: true, submissions: await enterprise.companySkillSubmissions() }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.handle(PRO_IPC.enterpriseSubmitSkill, async (event, payload: unknown) => {
      assertProductSender(event)
      const p = (payload && typeof payload === 'object' ? payload : {}) as {
        skillId?: unknown; title?: unknown; description?: unknown; files?: unknown; note?: unknown
      }
      if (typeof p.skillId !== 'string' || typeof p.title !== 'string' || !p.files || typeof p.files !== 'object') {
        return { ok: false, error: 'Invalid skill submission' }
      }
      try {
        const submissions = await enterprise.submitCompanySkill({
          skillId: p.skillId,
          title: p.title,
          ...(typeof p.description === 'string' ? { description: p.description } : {}),
          files: p.files as Record<string, string>,
          ...(typeof p.note === 'string' ? { note: p.note } : {}),
        })
        return { ok: true, submissions }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    })
    ipcMain.on(PRO_IPC.workbenchMounted, (event) => {
      try {
        assertProductSender(event)
        void macFolderAccess.onWebUiLoaded()
      } catch {
        // ignore unowned sender notifications
      }
    })
    ipcMain.on(PRO_IPC.workbenchOpenSettings, (event) => {
      try {
        assertProductSender(event)
        sendNavigate(enterprise.active() ? 'client' : 'connection')
      } catch {
        // ignore unowned sender notifications
      }
    })
  }

  const drainPendingDeepLinks = async (): Promise<void> => {
    if (drainingDeepLinks || !bridgeContext) return
    drainingDeepLinks = true
    try {
      while (pendingDeepLinks.length > 0) {
        const nextUrl = pendingDeepLinks.shift()
        if (!nextUrl) continue
        if (nextUrl.startsWith('dsh-pro://onboarding-enterprise')) {
          activeShellEnterprise = {}
          await openShellModal('enterprise')
          continue
        }
        if (nextUrl.startsWith('dsh-pro://')) {
          const result = await handleJoinOrganisation(nextUrl)
          if (result.saved) {
            app.relaunch()
            app.quit()
            return
          }
          if (result.error) {
            const zh = isChineseLocale()
            const parent = bridgeContext?.getMainWindow()
            const box = {
              type: 'error' as const,
              title: zh ? '加入企业组织失败' : 'Failed to Join Organisation',
              message: result.error,
            }
            if (parent && !parent.isDestroyed()) await dialog.showMessageBox(parent, box)
            else await dialog.showMessageBox(box)
          }
        }
      }
    } finally {
      drainingDeepLinks = false
    }
  }

  return {
    version: desktopVersion,
    currentDshHome: () => activeDshHome,
    singleInstance: {
      registerProtocol(focusPrimaryWindow, initialUrls) {
        if (initialUrls) {
          for (const url of initialUrls) {
            if (url.startsWith('dsh-pro://')) pendingDeepLinks.push(url)
          }
        }
        if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === '1') {
          app.setAsDefaultProtocolClient('dsh-pro')
        }
        app.on('open-url', (event, url) => {
          event.preventDefault()
          if (url.startsWith('dsh-pro://')) {
            pendingDeepLinks.push(url)
            focusPrimaryWindow()
            void drainPendingDeepLinks()
          }
        })
        if (pendingDeepLinks.length > 0 && bridgeContext) {
          focusPrimaryWindow()
          void drainPendingDeepLinks()
        }
      },
      onSecondInstance(argv) {
        const deepLink = argv?.find((arg) => arg.startsWith('dsh-pro://'))
        if (deepLink) {
          pendingDeepLinks.push(deepLink)
          void drainPendingDeepLinks()
        }
        focusAndRaisePrimaryWindow()
      },
    },
    async beforeBoot(options) {
      activeBundledDshVersion = options.bundledDshVersion
      activePrimaryRuntimeDir = options.defaultPrimaryRuntime
      const hasSettingsFile = settingsStore.hasSettingsFile()
      const loaded = settingsStore.loadWithLegacyCheck()
      if (loaded.migratedFromLegacyConnect && loaded.settings.legacyConnectNoticeShown !== true) {
        settingsStore.patchSettings({ legacyConnectNoticeShown: true })
        pendingLegacyConnectNotice = true
      }
      resolvedSystemProxy = await applyProxyToAllSessions(loaded.settings)

      if (enterprise.active()) {
        let readiness = await enterprise.prepare(false)
        if (readiness.kind === 'sign-in') {
          activeShellEnterprise = {
            serverUrl: readiness.server,
            orgName: readiness.organization,
            error: readiness.reason,
          }
          await openShellModal('enterprise')
          if (enterprise.active()) {
            readiness = await enterprise.prepare(false)
          }
        }
        if (readiness.kind === 'blocked') {
          await dialog.showMessageBox({
            type: 'error',
            title: readiness.title,
            message: readiness.reason,
          })
          if (readiness.personalAllowed === true) {
            await enterprise.choosePersonal(true)
          } else {
            closeBootSplash()
            releaseBootKeepAlive()
            app.quit()
            return {
              dshHome: options.defaultDshHome,
              primaryRuntime: options.defaultPrimaryRuntime,
            }
          }
        }
      }

      const dshHome = computeEffectiveDshHome(loaded.settings, options.defaultDshHome)
      activeDshHome = dshHome
      const runtimePolicy = enterprise.active() ? enterprise.agentRuntimePolicy() : undefined
      const platformKey = currentRuntimePlatformKey()
      const customPkg = platformKey ? runtimePolicy?.packages?.[platformKey] : undefined
      if (customPkg?.url && customPkg.sha256) {
        await installEnterpriseCustomRuntime({
          clientHome,
          version: customPkg.sha256.slice(0, 12),
          url: customPkg.url,
          sha256: customPkg.sha256,
        }).catch((err: unknown) => { console.warn('[pro] custom agent runtime install failed:', err) })
      }
      const resolvedRuntime = refreshActiveAgentRuntime(loaded.settings, options.defaultPrimaryRuntime)

      if (shouldShowOnboarding({
        hasSettingsFile,
        onboardingCompleted: loaded.settings.onboardingCompleted,
        enterpriseActive: enterprise.active(),
        joinable: true,
        skipOnboarding: process.env.DSH_PRO_SKIP_ONBOARDING === '1',
      })) {
        const choice = await openShellModal('onboarding')
        if (choice !== null) {
          settingsStore.patchSettings({ onboardingCompleted: true })
        }
        if (choice === 'enterprise') {
          activeShellEnterprise = {}
          await openShellModal('enterprise')
        }
      }
      showBootSplash()
      return {
        dshHome,
        primaryRuntime: resolvedRuntime?.effectivePrimaryRuntime ?? options.defaultPrimaryRuntime,
      }
    },
    async afterApplyRelease(options) {
      activeDshHome = options.dshHome
      activeBundledDshVersion = options.bundledDshVersion
      activeRuntimeAnchor = options.runtimeAnchor
      const settings = settingsStore.loadSettings()

      migrateWebProfileToDesktop({
        dshHome: options.dshHome,
        mode: enterprise.active()
          ? 'enterprise'
          : (settings.dshDataMode === 'isolated' ? 'personal-isolated' : 'personal-shared'),
      })

      if (enterprise.active()) {
        const cached = enterprise.currentDesiredState()
        const { policyPluginFile } = resolveResourceDirs()
        if (cached !== undefined) {
          applyDesiredState(cached, {
            dshHome: options.dshHome,
            ...(policyPluginFile !== undefined ? { policyPluginPath: policyPluginFile } : {}),
            chinese: isChineseLocale,
          })
        }
        syncPolicySnapshot()
        enterprise.startPolling(() => {
          syncTray()
          broadcastStatus()
        })
        await enterprise.afterRuntimeReady().catch(() => undefined)
        return
      }

      const { bundledMarketDir } = resolveResourceDirs()
      seatBundledMarketForDesktop({
        dshHome: options.dshHome,
        profileName: 'desktop',
        pluginDir: bundledMarketDir,
        runtimeAnchor: options.runtimeAnchor,
        disabled: settings.bundledMarketDisabled === true,
      })
    },
    hostLaunchOptions(base) {
      const settings = settingsStore.loadSettings()
      const dshHome = activeDshHome ?? computeEffectiveDshHome(settings, join(userHome, '.dsh'))
      const profileDir = join(dshHome, 'profiles', 'desktop')
      const networkConfig = buildPluginManagerOverlayConfig({
        enterpriseActive: enterprise.active(),
        chinese: isChineseLocale(),
        registryMode: settings.pluginRegistryMode ?? 'auto',
        registryUrl: settings.pluginRegistryUrl,
        userNpmRegistry: readUserNpmRegistry(userHome, profileDir, base.environment),
        existingConfig: readExistingPluginManagerPatchConfig(profileDir, dshHome),
      })

      const { workbenchPluginDir, bundledOverlayFile } = resolveResourceDirs()
      const workbenchEntryPath = join(workbenchPluginDir, 'lib', 'index.js')
      const pluginsOverlayPath = join(clientHome, 'desktop-plugins-overlay.patch.yml')
      const pluginOverlayRows: unknown[] = existsSync(workbenchEntryPath)
        ? [{ insert: [{ id: 'dsh-desktop-workbench', name: workbenchEntryPath.replaceAll('\\', '/') }] }]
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

      const policySnapshotPath = enterprise.active() ? syncPolicySnapshot() : undefined
      lastHostBaseEnv = { ...base.environment }
      const runtimeDir = activePrimaryRuntimeDir || base.primaryRuntime
      if (runtimeDir) {
        refreshActiveAgentRuntime(settings, runtimeDir)
      }
      const baseEnv: NodeJS.ProcessEnv = { ...base.environment, DSH_HOME: dshHome }
      const networkOverlay = runtimeNetworkEnv({
        proxyMode: settings.networkProxyMode ?? 'system',
        proxyUrl: settings.networkProxyUrl,
        systemProxy: resolvedSystemProxy,
        baseEnv,
      })
      const env: NodeJS.ProcessEnv = { ...baseEnv }
      for (const [key, value] of Object.entries(networkOverlay)) {
        if (value === undefined) Reflect.deleteProperty(env, key)
        else env[key] = value
      }
      if (policySnapshotPath !== undefined) env[DESKTOP_PLUGIN_POLICY_ENV] = policySnapshotPath
      let launchEnv = env
      let runtimePatchFile: string | undefined
      if (activeAgentRuntime !== undefined) {
        const runtimeEnv = buildAgentRuntimeLaunchEnv({
          state: activeAgentRuntime,
          baseEnv: env,
        })
        launchEnv = runtimeEnv.env
        activeHostEffectivePython = runtimeEnv.effectivePython
        runtimePatchFile = syncAgentRuntimeOverlayPatch(clientHome, runtimeEnv.effectivePython)
        if (runtimeEnv.localPython !== undefined) {
          const pathKey = readPathEnv(env)
          const effectiveDir = activeAgentRuntime.effectivePrimaryRuntime
          const canReuseOffice = cachedLocalPython !== undefined
            && cachedLocalPython.pathKey === pathKey
            && cachedLocalPython.runtimeDir === effectiveDir
            && cachedLocalPython.probe.kind === 'found'
            && runtimeEnv.localPython.kind === 'found'
            && cachedLocalPython.probe.path === runtimeEnv.localPython.path
          const existingReady = canReuseOffice ? cachedLocalPython?.officeReady : undefined
          const probeEnv = removePathEntries(env, resolvePythonBinDirs(effectiveDir))
          const officeReady = existingReady ?? (runtimeEnv.localPython.kind === 'found'
            ? probeLocalOfficeLibraries(runtimeEnv.localPython.path, probeEnv)
            : undefined)
          cachedLocalPython = {
            pathKey,
            runtimeDir: effectiveDir,
            probe: runtimeEnv.localPython,
            ...(officeReady !== undefined ? { officeReady } : {}),
          }
        }
      } else {
        activeHostEffectivePython = undefined
        syncAgentRuntimeOverlayPatch(clientHome, 'missing')
      }
      if (runtimePatchFile !== undefined && !patchFiles.includes(runtimePatchFile)) {
        patchFiles.push(runtimePatchFile)
      }
      return {
        environment: launchEnv,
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
      const about = buildAboutInfo()
      app.setAboutPanelOptions({
        applicationName: about.productName,
        applicationVersion: desktopVersion,
        version: `DSH v${activeBundledDshVersion}`,
        copyright: about.copyright,
        iconPath: context.appIconPath,
      })
      registerIpcHandlers()
      syncWindowBranding()
      syncTray()

      if (pendingLegacyConnectNotice) {
        pendingLegacyConnectNotice = false
        const zh = isChineseLocale()
        const parent = context.getMainWindow()
        const noticeBox = {
          type: 'info' as const,
          title: 'DSH Desktop Pro',
          message: zh ? '已切换为官方内置桌面运行时' : 'Switched to Official Built-in Desktop Runtime',
          detail: zh
            ? '新版 DSH Desktop Pro 已升级为官方桌面内核架构，原有的自定义地址/连接模式设置已不再使用；你的工作区、对话与凭据已保留。'
            : 'DSH Desktop Pro now uses the official built-in desktop runtime. Legacy custom Web UI connection settings are no longer used; your workspaces, sessions, and credentials have been preserved.',
        }
        if (parent && !parent.isDestroyed()) void dialog.showMessageBox(parent, noticeBox)
        else void dialog.showMessageBox(noticeBox)
      }
      if (pendingDeepLinks.length > 0) {
        void drainPendingDeepLinks()
      }

      return {
        handleShellRequest(request) {
          let parsed: URL
          try {
            parsed = new URL(request.url)
          } catch {
            return undefined
          }
          if (parsed.protocol !== 'dsh-app:' || parsed.hostname !== 'shell') return undefined
          if (parsed.pathname === '/assets/welcome-brand.svg') {
            return new Response(PRO_WELCOME_BRAND_SVG, { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } })
          }
          const route = parsed.pathname.replace(/^\/pro\//, '/').slice(1)
          if (route === 'error' && parsed.searchParams.has('message')) {
            activeShellError = {
              message: parsed.searchParams.get('message') ?? activeShellError.message,
              ...(parsed.searchParams.get('detail') ? { detail: parsed.searchParams.get('detail') ?? undefined } : {}),
            }
          }
          const html = renderShellRouteHtml(route)
          if (html === undefined) return undefined
          return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        },
        syncWindowBranding,
      }
    },
    aboutInfo() {
      const { productName, detail } = buildAboutInfo()
      return { productName, detail }
    },
    recoveryArgs() {
      if (!enterprise.active()) return []
      const dshHome = activeDshHome ?? enterprise.dshHome()
      const cached = enterprise.currentDesiredState()
      const managedBundles = [
        ...new Set([
          ...readManagedRequiredPlugins(dshHome),
          ...(cached?.plugins?.required?.map((plugin) => plugin.name) ?? []),
        ]),
      ]
      const { policyPluginFile } = resolveResourceDirs()
      return [
        managedBundles,
        async () => {
          if (cached !== undefined) {
            applyDesiredState(cached, {
              dshHome,
              ...(policyPluginFile !== undefined ? { policyPluginPath: policyPluginFile } : {}),
              chinese: isChineseLocale,
            })
          }
          syncPolicySnapshot()
        },
      ]
    },
    onFatalError(error, source) {
      if (source !== 'host' && source !== 'web-boot' && source !== 'backend') return false
      if (fatalErrorShowing) return true
      fatalErrorShowing = true
      closeBootSplash()
      const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
      const message = error instanceof Error ? error.message : String(error)
      activeShellError = { message, detail }
      void openShellModal('error').finally(() => {
        fatalErrorShowing = false
        if (!initialWindowRaised) releaseBootKeepAlive()
      })
      return true
    },
    dispose() {
      closeBootSplash()
      bootKeepAliveActive = false
      app.off('window-all-closed', keepAliveDuringBoot)
      app.off('browser-window-created', onBrowserWindowCreated)
      app.off('session-created', onSessionCreated)
      managedSessions.clear()
      brandedWindow?.off('page-title-updated', onTitleUpdated)
      brandedWindow = undefined
      enterprise.stop()
      macFolderAccess.dispose()
      trayController.dispose()
      pendingUpdatePresentation = undefined
      bridgeContext = undefined
    },
  }
}
