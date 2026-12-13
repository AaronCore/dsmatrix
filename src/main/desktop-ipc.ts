import { app, ipcMain } from 'electron'
import type { ClientSettings } from './client-settings.ts'
import type { DshDataMode } from './data-home.ts'
import type { DeepSeekKeyCheckResult } from './deepseek-key-check.ts'
import type { SmartRuntimeId } from './smart-runtimes.ts'
import type { DesktopUpdater, UpdateState } from './updater.ts'
interface BridgeCaller { trusted: boolean; remote: boolean }
interface Options {
  requestRestart: () => { started: boolean; error?: string }
  enterpriseAction: (action: unknown) => Promise<{ ok: boolean; error?: string }>
  joinOrganisation: (value: unknown) => Promise<{ saved: boolean; error?: string }>
  enterpriseSkills: () => Promise<{ ok: boolean; skills?: unknown; error?: string }>
  setEnterpriseSkill: (value: unknown) => Promise<{ saved: boolean; skills?: unknown; synced?: boolean; error?: string }>
  enterpriseMcps: () => Promise<{ ok: boolean; mcps?: unknown; error?: string }>
  setEnterpriseMcp: (value: unknown) => Promise<{ saved: boolean; mcps?: unknown; synced?: boolean; error?: string }>
  enterpriseQuotas?: () => Promise<{ ok: boolean; timeZone?: string; quotas?: unknown; error?: string }>
  enterpriseAccount?: () => Promise<{ ok: boolean; account?: unknown; error?: string }>
  revokeEnterpriseDevice?: (id: unknown) => Promise<{ ok: boolean; account?: unknown; error?: string }>
  changeEnterprisePassword?: (payload: unknown) => Promise<{ ok: boolean; error?: string }>
  enterpriseSkillSubmissions?: () => Promise<{ ok: boolean; submissions?: unknown; error?: string }>
  submitEnterpriseSkill?: (payload: unknown) => Promise<{ ok: boolean; submissions?: unknown; error?: string }>
  requestNetworkProxySave?: (value: unknown) => { saved: boolean; networkProxyMode?: string; networkProxyUrl?: string; resolvedSystemProxy?: string; applied?: boolean; error?: string } | Promise<{ saved: boolean; networkProxyMode?: string; networkProxyUrl?: string; resolvedSystemProxy?: string; applied?: boolean; error?: string }>
  requestPluginRegistrySave?: (value: unknown) => { saved: boolean; pluginRegistryMode?: string; pluginRegistryUrl?: string; applied?: boolean; error?: string } | Promise<{ saved: boolean; pluginRegistryMode?: string; pluginRegistryUrl?: string; applied?: boolean; error?: string }>
  setBundledMarketEnabled: (enabled: unknown, remoteCaller: boolean) => Promise<{ enabled: boolean }>
  validateDeepSeekKey?: (key: unknown) => Promise<DeepSeekKeyCheckResult>
  bridgeCaller: (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => BridgeCaller
  bridgeDenied: () => Error
  getStatusJson: (includeLocalDetail?: boolean) => Record<string, unknown>
  loadSettings: () => ClientSettings
  localeChinese: () => boolean
  confirmSensitiveAction: (message: string, detail: string) => Promise<boolean>
  currentTarget: () => string | undefined
  requestSmartRuntimesSave: (value: unknown, remoteCaller: boolean) => Promise<{ saved: boolean; smartRuntimes: SmartRuntimeId[]; error?: string }>
  requestLocalWebPortSave: (value: unknown, remoteCaller: boolean) => Promise<{ saved: boolean; localWebPort: number; applied?: boolean; error?: string }>
  selectedDshDataMode: (settings?: ClientSettings) => DshDataMode
  requestDshDataModeSave: (value: unknown) => { saved: boolean; dshDataMode: DshDataMode; applied?: boolean; error?: string }
  probeDefaultWebUi: () => Promise<{ url: string | null }>
  requestServerUrlSave: (serverUrl: unknown, remoteCaller: boolean) => Promise<{ saved: boolean; mode?: "smart" | "connect"; error?: string }>
  switchConnectionMode: () => Promise<{ switched: boolean; mode?: "smart" | "connect"; error?: string }>
  openSettingsWindow: () => void
  localDocumentCaller: (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => boolean
  retryConnection: () => void
  useSmartFromLocalDocument: () => void
  completeOnboardingPersonal: () => void
  cancelSignInFromLocalDocument?: () => void
  /** Organisation gate: opt out to personal mode (when allowed) / save a support bundle. */
  personalFromGate: () => void
  diagnosticsFromGate: () => void
  getDesktopUpdater: () => Pick<DesktopUpdater, 'getState' | 'resetDismiss' | 'check' | 'dismiss'> | undefined
  updateStateForCaller: (state: UpdateState, remote: boolean) => UpdateState
  installDesktopUpdate: () => Promise<{ started: boolean; error?: string }>
  scheduleQuitAfterWindowsInstall: () => void
  isWorkbenchPluginActive?: () => boolean
  onWorkbenchMounted?: (info: { mounted: boolean; hasSidebar: boolean }) => void
  setAgentPythonSource?: (value: unknown) => { saved: boolean; needsInstall?: boolean; error?: string } | Promise<{ saved: boolean; needsInstall?: boolean; error?: string }>
  importAgentRuntimeZip?: () => Promise<{ ok: boolean; version?: string; activated?: boolean; error?: string; cancelled?: boolean }>
  installAgentRuntimeBuiltin?: () => Promise<{ ok: boolean; version?: string; error?: string }>
  recheckAgentRuntime?: () => { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>
  repairAgentRuntime?: () => Promise<{ ok: boolean; error?: string }>
  removeAgentRuntime?: () => Promise<{ ok: boolean; error?: string }>
  copyAgentRuntimeInfo?: () => { ok: boolean; text?: string; error?: string }
}

export function createDesktopIpc(options: Options) {
  const { bridgeCaller, bridgeDenied, getStatusJson, localeChinese, confirmSensitiveAction, currentTarget, requestSmartRuntimesSave, requestLocalWebPortSave, selectedDshDataMode, requestDshDataModeSave, probeDefaultWebUi, requestServerUrlSave, switchConnectionMode, openSettingsWindow, localDocumentCaller, retryConnection, useSmartFromLocalDocument, updateStateForCaller, installDesktopUpdate, scheduleQuitAfterWindowsInstall } = options


  function registerDesktopIpc(): void {
    ipcMain.handle('desktop:restart', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      if (caller.remote && !await confirmSensitiveAction(
        localeChinese() ? '当前页面请求重启客户端' : 'The current page asked to restart the client',
        (localeChinese() ? '客户端将关闭并重新打开。请求来自：' : 'The client will close and reopen. Requested by: ') + (currentTarget() ?? ''),
      )) return { started: false, error: localeChinese() ? '已取消' : 'Cancelled' }
      return options.requestRestart()
    })
    // The official page's enhanced-features card bridges through these. Every
    // handler resolves its sender first (see bridgeCaller): the preload rides
    // on whatever the window loads, so "the renderer asked" is not by itself
    // evidence that the client's own UI asked.
    ipcMain.handle('desktop:connection:status', (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      return getStatusJson(!caller.remote)
    })
    // Organisation actions are for this machine's person, never a remote page.
    ipcMain.handle('desktop:enterprise:action', async (event, action: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.enterpriseAction(action)
    })
    ipcMain.handle('desktop:enterprise:join', async (event, server: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.joinOrganisation(server)
    })
    ipcMain.handle('desktop:enterprise:skills', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.enterpriseSkills()
    })
    ipcMain.handle('desktop:enterprise:skill', async (event, skill: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.setEnterpriseSkill(skill)
    })
    ipcMain.handle('desktop:enterprise:mcps', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.enterpriseMcps()
    })
    ipcMain.handle('desktop:enterprise:mcp', async (event, mcp: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.setEnterpriseMcp(mcp)
    })
    ipcMain.handle('desktop:enterprise:quotas', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.enterpriseQuotas?.() ?? { ok: true, timeZone: 'UTC', quotas: [] }
    })
    ipcMain.handle('desktop:enterprise:account', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.enterpriseAccount?.() ?? { ok: false, error: 'not available' }
    })
    ipcMain.handle('desktop:enterprise:revoke-device', async (event, id: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.revokeEnterpriseDevice?.(id) ?? { ok: false, error: 'not available' }
    })
    ipcMain.handle('desktop:enterprise:change-password', async (event, payload: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.changeEnterprisePassword?.(payload) ?? { ok: false, error: 'not available' }
    })
    ipcMain.handle('desktop:enterprise:skill-submissions', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.enterpriseSkillSubmissions?.() ?? { ok: true, submissions: [] }
    })
    ipcMain.handle('desktop:enterprise:submit-skill', async (event, payload: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      return options.submitEnterpriseSkill?.(payload) ?? { ok: false, error: 'not available' }
    })
    ipcMain.handle('desktop:network-proxy:set', async (event, payload: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.requestNetworkProxySave === undefined) return { saved: false, error: 'network proxy setting not configured' }
      return options.requestNetworkProxySave(payload)
    })
    ipcMain.handle('desktop:plugin-registry:set', async (event, payload: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.requestPluginRegistrySave === undefined) return { saved: false, error: 'plugin registry setting not configured' }
      return options.requestPluginRegistrySave(payload)
    })
    ipcMain.handle('desktop:market:set', async (event, enabled: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      return options.setBundledMarketEnabled(enabled, caller.remote)
    })
    ipcMain.handle('desktop:agent-runtime:source', async (event, source: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.setAgentPythonSource === undefined) return { saved: false, error: 'agent runtime not configured' }
      return options.setAgentPythonSource(source)
    })
    ipcMain.handle('desktop:agent-runtime:import', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.importAgentRuntimeZip === undefined) return { ok: false, error: 'agent runtime not configured' }
      return options.importAgentRuntimeZip()
    })
    ipcMain.handle('desktop:agent-runtime:install', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.installAgentRuntimeBuiltin === undefined) return { ok: false, error: 'agent runtime not configured' }
      return options.installAgentRuntimeBuiltin()
    })
    ipcMain.handle('desktop:agent-runtime:recheck', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.recheckAgentRuntime === undefined) return { ok: false, error: 'agent runtime not configured' }
      return options.recheckAgentRuntime()
    })
    ipcMain.handle('desktop:agent-runtime:repair', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.repairAgentRuntime === undefined) return { ok: false, error: 'agent runtime not configured' }
      return options.repairAgentRuntime()
    })
    ipcMain.handle('desktop:agent-runtime:remove', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.removeAgentRuntime === undefined) return { ok: false, error: 'agent runtime not configured' }
      return options.removeAgentRuntime()
    })
    ipcMain.handle('desktop:agent-runtime:copy', (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.copyAgentRuntimeInfo === undefined) return { ok: false, error: 'agent runtime not configured' }
      return options.copyAgentRuntimeInfo()
    })
    ipcMain.handle('desktop:validate-deepseek-key', async (event, key: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote) throw bridgeDenied()
      if (options.validateDeepSeekKey === undefined) return { status: 'unknown' as const }
      return options.validateDeepSeekKey(key)
    })
    ipcMain.handle('desktop:connection:smartRuntimes', async (event, runtimes: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      return requestSmartRuntimesSave(runtimes, caller.remote)
    })
    ipcMain.handle('desktop:connection:localWebPort', async (event, port: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      return requestLocalWebPortSave(port, caller.remote)
    })
    ipcMain.handle('desktop:data-mode:set', async (event, mode: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      if (caller.remote) {
        const confirmed = await confirmSensitiveAction(
          localeChinese() ? '当前页面请求切换本机数据环境' : 'The current page asked to switch the local data environment',
          (localeChinese()
            ? '这会重启客户端，并决定本机运行时使用共享数据还是桌面端独立数据。请求来自：'
            : 'This restarts the client and chooses whether its local runtime uses shared or isolated desktop data. Requested by: ')
          + (currentTarget() ?? ''),
        )
        if (!confirmed) {
          return {
            saved: false,
            dshDataMode: selectedDshDataMode(),
            error: localeChinese() ? '已取消' : 'Cancelled',
          }
        }
      }
      return requestDshDataModeSave(mode)
    })
    ipcMain.handle('desktop:connection:probe', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      // What answers on this machine's loopback is local detail: a configured
      // remote page may render the connection card, not survey the port.
      if (caller.remote) return { url: null }
      return probeDefaultWebUi()
    })
    ipcMain.handle('desktop:connection:save', async (event, serverUrl: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      return requestServerUrlSave(serverUrl, caller.remote)
    })
    ipcMain.handle('desktop:connection:switch', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      // A persistent mode flip asked for by a REMOTE origin gets the same
      // native confirmation every other state change does: the window may be
      // pointed at a page that must not repoint the client silently.
      if (caller.remote) {
        const confirmed = await confirmSensitiveAction(
          localeChinese() ? '当前页面请求切换连接模式' : 'The current page asked to switch the connection mode',
          (localeChinese()
            ? '这会让客户端在智能模式与自定义地址之间切换。请求来自：'
            : 'This flips the client between Smart mode and a custom address. Requested by: ')
          + (currentTarget() ?? ''),
        )
        if (!confirmed) return { switched: false, error: localeChinese() ? '已取消' : 'Cancelled' }
      }
      return switchConnectionMode()
    })
    ipcMain.on('desktop:open-connection-settings', (event) => {
      if (!bridgeCaller(event).trusted) return
      openSettingsWindow()
    })
    ipcMain.handle('desktop:workbench:mounted', (event, payload: unknown) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted || caller.remote || typeof payload !== 'object' || payload === null) {
        return { accepted: false }
      }
      const mounted = (payload as { mounted?: unknown }).mounted === true
      const hasSidebar = (payload as { hasSidebar?: unknown }).hasSidebar === true
      if (mounted && options.isWorkbenchPluginActive?.() === false) {
        return { accepted: false }
      }
      options.onWorkbenchMounted?.({ mounted, hasSidebar })
      return { accepted: true }
    })
    ipcMain.on('desktop:local:retry', (event) => {
      if (!localDocumentCaller(event)) return
      retryConnection()
    })
    ipcMain.on('desktop:local:quit', (event) => {
      if (!localDocumentCaller(event)) return
      app.quit()
    })
    // The way out of a pinned address that stopped answering. The address is
    // kept, so switching back is one click once it is up again.
    ipcMain.on('desktop:local:use-smart', (event) => {
      if (!localDocumentCaller(event)) return
      useSmartFromLocalDocument()
    })
    ipcMain.on('desktop:local:personal', (event) => {
      if (!localDocumentCaller(event)) return
      options.personalFromGate()
    })
    ipcMain.on('desktop:local:diagnostics', (event) => {
      if (!localDocumentCaller(event)) return
      options.diagnosticsFromGate()
    })
    ipcMain.on('desktop:local:onboarding-personal', (event) => {
      if (!localDocumentCaller(event)) return
      options.completeOnboardingPersonal()
    })
    ipcMain.on('desktop:local:cancel-signin', (event) => {
      if (!localDocumentCaller(event)) return
      options.cancelSignInFromLocalDocument?.()
    })
    ipcMain.handle('desktop:local:onboarding-join', async (event, server: unknown) => {
      if (!localDocumentCaller(event)) throw bridgeDenied()
      return options.joinOrganisation(server)
    })
    ipcMain.handle('desktop:update:status', (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      const state = options.getDesktopUpdater()?.getState()
      return state === undefined ? undefined : updateStateForCaller(state, caller.remote)
    })
    ipcMain.handle('desktop:update:check', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      // A check also clears "ignore this version" and spends this machine's
      // requests against the update host; a remote page may not do either
      // without the person at the keyboard.
      if (caller.remote) {
        const confirmed = await confirmSensitiveAction(
          localeChinese() ? '当前页面请求检查更新' : 'The current page asked to check for updates',
          (localeChinese() ? '这会清除「忽略此版本」记录并访问更新服务器。请求来自：' : 'This clears the "skip this version" record and contacts the update server. Requested by: ')
          + (currentTarget() ?? ''),
        )
        if (!confirmed) return { hasUpdate: false }
      }
      options.getDesktopUpdater()?.resetDismiss()
      return options.getDesktopUpdater()?.check() ?? { hasUpdate: false }
    })
    ipcMain.handle('desktop:update:install', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) throw bridgeDenied()
      const chinese = localeChinese()
      // Installing runs an executable this machine downloaded. A remote page
      // may ask; only the person at the keyboard may answer.
      if (caller.remote) {
        const confirmed = await confirmSensitiveAction(
          process.platform === 'linux'
            ? (chinese ? '当前页面请求下载更新' : 'The current page asked to download an update')
            : (chinese ? '当前页面请求下载并安装更新' : 'The current page asked to download and install an update'),
          (process.platform === 'linux'
            ? (chinese ? '下载并校验后打开文件位置，请退出客户端后手动安装新版。请求来自：' : 'The verified download will be revealed for manual installation after quitting the client. Requested by: ')
            : (chinese ? '安装程序会在本机运行。请求来自：' : 'The installer will run on this machine. Requested by: '))
          + (currentTarget() ?? ''),
        )
        // Declining is an answer, not a failure: the card says so, and says
        // it without the "update failed" prefix.
        if (!confirmed) return { started: false, cancelled: true }
      }
      const result = await installDesktopUpdate()
      if (result.started) scheduleQuitAfterWindowsInstall()
      // The failure reason names local paths for the same reasons the status
      // does; a remote caller learns that it failed, not where.
      if (!result.started && caller.remote && result.error !== undefined) {
        return { started: false, error: chinese ? '更新失败' : 'Update failed' }
      }
      return result
    })
    ipcMain.handle('desktop:update:dismiss', async (event) => {
      const caller = bridgeCaller(event)
      if (!caller.trusted) return
      // The third button on the card that check and install are the other two
      // of, and it needs an answer from the same person they do: dismissing
      // writes the version into THIS machine's settings, which silences the
      // tray entry, the status tip and every automatic prompt for that version
      // until someone checks by hand. A remote page may ask to be left alone;
      // only the person at the keyboard may make this client quiet about a
      // version it has already found.
      if (caller.remote) {
        const chinese = localeChinese()
        const confirmed = await confirmSensitiveAction(
          chinese ? '当前页面请求忽略此版本更新' : 'The current page asked to skip this update',
          (chinese
            ? '客户端将不再提示该版本，直到你手动检查更新。请求来自：'
            : 'This client will stop offering that version until you check for updates by hand. Requested by: ')
          + (currentTarget() ?? ''),
        )
        if (!confirmed) return
      }
      options.getDesktopUpdater()?.dismiss()
    })
  }
  return { registerDesktopIpc }
}
