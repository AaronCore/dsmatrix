import { contextBridge, ipcRenderer } from 'electron'
import type { AgentRuntimeDiagnosticsView } from '../agent-runtime-copy.ts'
import { installMacNotificationFallback } from '../mac-notification-fallback.ts'
import { installWindowsNotificationActivation } from '../windows-notification-activation.ts'
import { setWorkbenchPluginMounted } from './settings-observer.ts'

export type { AgentRuntimeDiagnosticsView }

export interface EnterpriseBranding {
  appName?: string
  workbenchTitle?: string
  logoSvg?: string
}

export interface CompanySkillItem {
  id: string
  title: string
  description?: string
  distribution: 'everyone' | 'optional' | 'profile'
  sourceProfiles?: string[]
  version: number
  updatedAt: string
  installed: boolean
}

export interface CompanySkillSubmissionItem {
  id: string
  skillId: string
  title: string
  description?: string
  note?: string
  status: 'pending' | 'approved' | 'rejected'
  reviewNote?: string
  createdAt: string
  reviewedAt?: string
}

export interface EnterpriseAccountOverview {
  user: {
    id: string
    name: string
    email?: string
    hasPassword: boolean
  }
  passwordLoginMode: 'off' | 'admins_only' | 'all'
  profiles: Array<{ id: string; name: string; version: number }>
  deviceLimit: { max: number; policy: 'kick_oldest' | 'reject' }
  currentDeviceId: string
  devices: Array<{
    id: string
    hostname: string
    platform: string
    arch: string
    clientVersion: string
    createdAt: string
    lastSeenAt: string
    current: boolean
  }>
}

export interface CompanyMcpItem {
  id: string
  title: string
  description?: string
  transport: 'stdio' | 'streamable-http'
  distribution: 'everyone' | 'optional'
  version: number
  updatedAt: string
  installed: boolean
}

export interface CompanyQuotaItem {
  id: string
  targetType: 'llm' | 'mcp'
  targetId: string | null
  scopeType: 'tenant' | 'department' | 'member_default' | 'user'
  period: 'minute' | '5h' | 'day' | 'week' | 'month'
  metric: 'tokens' | 'cost' | 'requests'
  amount: number
  used: number
  resetAt: string | null
  spent: boolean
  action: 'block' | 'fallback'
  fallbackModel: string | null
}

export interface MarketInstallation {
  state: 'unknown' | 'missing' | 'incomplete' | 'registered' | 'unregistered'
  version?: string
  owned: boolean
  uninstalled?: boolean
  disabledInProfile?: boolean
}

/** Connection facts mirrored from the main process. */
export interface ConnectionStatus {
  mode: 'local' | 'probe' | 'connect'
  targetUrl: string
  desktopVersion: string
  dshVersion: string | null
  savedServerUrl: string
  selectedMode: 'smart' | 'connect'
  canSwitch: boolean
  childPid?: number
  lastError?: string
  /** Which dsh the local child runs. Absent for a remote caller. */
  runtimeSource?: 'override' | 'installed' | 'npx' | 'bundled' | 'checkout' | 'path'
  installedDshVersion?: string
  /** The selected npx cache lags the bundled runtime (note, not veto). */
  npxCacheOutdated?: boolean
  /** Smart-mode sources currently enabled. Missing means all four. */
  smartRuntimes?: Array<'probe' | 'installed' | 'npx' | 'bundled'>
  /** Bind port for a client-started dsh. 0 = automatic. */
  localWebPort?: number
  /** Which DSH_HOME family the desktop runtime uses. */
  dshDataMode?: 'shared' | 'isolated'
  /** Resolved local path; absent for a configured remote caller. */
  dshDataHome?: string
  dshDataModeSelectable?: boolean
  networkProxyMode?: 'system' | 'direct' | 'custom'
  networkProxyUrl?: string
  resolvedSystemProxy?: string
  pluginRegistryMode?: 'auto' | 'npmmirror' | 'official' | 'custom'
  pluginRegistryUrl?: string
  dshDataFallbackReason?: 'plugin-compatibility'
  dshDataFallbackPlugin?: string
  dshDataFallbackPlugins?: string[]
  bundledMarketEnabled?: boolean
  marketRestartAvailable?: boolean
  bundledMarketInstallation?: MarketInstallation
  agentRuntime?: AgentRuntimeDiagnosticsView
  /** Organisation management; `personal` when the client is not managed. */
  enterprise?: {
    mode: 'personal' | 'file' | 'server' | 'invalid'
    organization?: string
    user?: string
    revision?: number
    offline?: boolean
    signed?: boolean
    lastCheckedAt?: number
    managedFile?: string
    updates?: { feedManaged: boolean; autoCheck?: boolean; force?: boolean; minVersion?: string }
    /** Personal mode on an enrolled machine: the organisation to return to. */
    available?: string
    /** The organisation lets this person switch to personal mode. */
    personalAllowed?: boolean
    joinable?: boolean
    joined?: boolean
    policy?: { models: string[]; defaultModel?: string; deniedTools: string[] }
    branding?: EnterpriseBranding
    problems: string[]
  }
}

/** The connection bridge: read/save the Web UI origin through the main process. */
export const connection = {
  restart: (): Promise<{ started: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:restart') as Promise<{ started: boolean; error?: string }>,
  getStatus: (): Promise<ConnectionStatus> => ipcRenderer.invoke('desktop:connection:status') as Promise<ConnectionStatus>,
  saveServerUrl: (serverUrl: string): Promise<{ saved: boolean; mode?: 'smart' | 'connect'; error?: string }> =>
    ipcRenderer.invoke('desktop:connection:save', serverUrl) as Promise<{
      saved: boolean
      mode?: 'smart' | 'connect'
      error?: string
    }>,
  switchMode: (): Promise<{ switched: boolean; mode?: 'smart' | 'connect'; error?: string }> =>
    ipcRenderer.invoke('desktop:connection:switch') as Promise<{ switched: boolean; mode?: 'smart' | 'connect'; error?: string }>,
  /** Organisation actions in enterprise mode: sync now, export diagnostics, sign out. */
  enterpriseAction: (action: 'sync' | 'diagnostics' | 'sign-out' | 'use-personal' | 'use-organisation'): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:action', action) as Promise<{ ok: boolean; error?: string }>,
  joinOrganisation: (server: string): Promise<{ saved: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:join', server) as Promise<{ saved: boolean; error?: string }>,
  enterpriseSkills: (): Promise<{ ok: boolean; skills?: CompanySkillItem[]; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:skills') as Promise<{ ok: boolean; skills?: CompanySkillItem[]; error?: string }>,
  setEnterpriseSkill: (skill: { id: string; installed: boolean }): Promise<{ saved: boolean; skills?: CompanySkillItem[]; synced?: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:skill', skill) as Promise<{ saved: boolean; skills?: CompanySkillItem[]; synced?: boolean; error?: string }>,
  enterpriseMcps: (): Promise<{ ok: boolean; mcps?: CompanyMcpItem[]; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:mcps') as Promise<{ ok: boolean; mcps?: CompanyMcpItem[]; error?: string }>,
  setEnterpriseMcp: (mcp: { id: string; installed: boolean }): Promise<{ saved: boolean; mcps?: CompanyMcpItem[]; synced?: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:mcp', mcp) as Promise<{ saved: boolean; mcps?: CompanyMcpItem[]; synced?: boolean; error?: string }>,
  enterpriseQuotas: (): Promise<{ ok: boolean; timeZone?: string; quotas?: CompanyQuotaItem[]; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:quotas') as Promise<{ ok: boolean; timeZone?: string; quotas?: CompanyQuotaItem[]; error?: string }>,
  enterpriseAccount: (): Promise<{ ok: boolean; account?: EnterpriseAccountOverview; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:account') as Promise<{ ok: boolean; account?: EnterpriseAccountOverview; error?: string }>,
  revokeEnterpriseDevice: (id: string): Promise<{ ok: boolean; account?: EnterpriseAccountOverview; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:revoke-device', id) as Promise<{ ok: boolean; account?: EnterpriseAccountOverview; error?: string }>,
  changeEnterprisePassword: (payload: { currentPassword: string; newPassword: string }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:change-password', payload) as Promise<{ ok: boolean; error?: string }>,
  enterpriseSkillSubmissions: (): Promise<{ ok: boolean; submissions?: CompanySkillSubmissionItem[]; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:skill-submissions') as Promise<{ ok: boolean; submissions?: CompanySkillSubmissionItem[]; error?: string }>,
  submitEnterpriseSkill: (payload: { skillId: string; title: string; description?: string; files: Record<string, string>; note?: string }): Promise<{ ok: boolean; submissions?: CompanySkillSubmissionItem[]; error?: string }> =>
    ipcRenderer.invoke('desktop:enterprise:submit-skill', payload) as Promise<{ ok: boolean; submissions?: CompanySkillSubmissionItem[]; error?: string }>,
  setNetworkProxy: (payload: { mode: 'system' | 'direct' | 'custom'; url?: string }): Promise<{
    saved: boolean
    networkProxyMode?: string
    networkProxyUrl?: string
    resolvedSystemProxy?: string
    applied?: boolean
    error?: string
  }> => ipcRenderer.invoke('desktop:network-proxy:set', payload) as Promise<{
    saved: boolean
    networkProxyMode?: string
    networkProxyUrl?: string
    resolvedSystemProxy?: string
    applied?: boolean
    error?: string
  }>,
  setPluginRegistry: (payload: { mode: 'auto' | 'npmmirror' | 'official' | 'custom'; url?: string }): Promise<{
    saved: boolean
    pluginRegistryMode?: string
    pluginRegistryUrl?: string
    applied?: boolean
    error?: string
  }> => ipcRenderer.invoke('desktop:plugin-registry:set', payload) as Promise<{
    saved: boolean
    pluginRegistryMode?: string
    pluginRegistryUrl?: string
    applied?: boolean
    error?: string
  }>,
  setBundledMarketEnabled: (enabled: boolean): Promise<{ enabled: boolean }> =>
    ipcRenderer.invoke('desktop:market:set', enabled) as Promise<{ enabled: boolean }>,
  validateDeepSeekApiKey: (key: string): Promise<{ status: 'valid' | 'invalid' | 'unknown'; httpStatus?: number }> =>
    ipcRenderer.invoke('desktop:validate-deepseek-key', key) as Promise<{ status: 'valid' | 'invalid' | 'unknown'; httpStatus?: number }>,
  /** An official Web UI answering on the default port right now, if any. */
  probeLocal: (): Promise<{ url: string | null }> =>
    ipcRenderer.invoke('desktop:connection:probe') as Promise<{ url: string | null }>,
  /** Which Smart-mode sources this client will try. At least one must remain. */
  setSmartRuntimes: (runtimes: Array<'probe' | 'installed' | 'npx' | 'bundled'>): Promise<{
    saved: boolean
    smartRuntimes: Array<'probe' | 'installed' | 'npx' | 'bundled'>
    error?: string
  }> =>
    ipcRenderer.invoke('desktop:connection:smartRuntimes', runtimes) as Promise<{
      saved: boolean
      smartRuntimes: Array<'probe' | 'installed' | 'npx' | 'bundled'>
      error?: string
    }>,
  /** Bind port for a client-started dsh. 0 / blank = automatic. */
  setLocalWebPort: (port: number | string): Promise<{
    saved: boolean
    localWebPort: number
    applied?: boolean
    error?: string
  }> =>
    ipcRenderer.invoke('desktop:connection:localWebPort', port) as Promise<{
      saved: boolean
      localWebPort: number
      applied?: boolean
      error?: string
    }>,
  setDshDataMode: (mode: 'shared' | 'isolated'): Promise<{
    saved: boolean
    dshDataMode: 'shared' | 'isolated'
    applied?: boolean
    error?: string
  }> => ipcRenderer.invoke('desktop:data-mode:set', mode) as Promise<{
    saved: boolean
    dshDataMode: 'shared' | 'isolated'
    applied?: boolean
    error?: string
  }>,
  subscribe: (listener: (status: ConnectionStatus) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: ConnectionStatus): void => { listener(status) }
    ipcRenderer.on('desktop:status:changed', handler)
    return () => { ipcRenderer.removeListener('desktop:status:changed', handler) }
  },
}

interface UpdateInfo {
  fileName: string
  currentVersion: string
  availableVersion: string
  notes?: string
  pubDate?: string
}

export interface UpdateState {
  phase: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'restartRequired' | 'upToDate'
    | 'unsupportedPlatform' | 'error'
  currentVersion: string
  info: UpdateInfo | null
  progress: { total: number; downloaded: number; percent: number } | null
  error: string | null
  dismissed: boolean
  mandatory?: boolean
}

type CheckUpdateResult = { hasUpdate: false } | { hasUpdate: true; info: UpdateInfo }

export const update = {
  getStatus: (): Promise<UpdateState> => ipcRenderer.invoke('desktop:update:status') as Promise<UpdateState>,
  check: (): Promise<CheckUpdateResult> => ipcRenderer.invoke('desktop:update:check') as Promise<CheckUpdateResult>,
  install: (): Promise<{ started: boolean; error?: string; cancelled?: boolean }> =>
    ipcRenderer.invoke('desktop:update:install') as Promise<{ started: boolean; error?: string; cancelled?: boolean }>,
  dismiss: (): Promise<void> => ipcRenderer.invoke('desktop:update:dismiss') as Promise<void>,
  subscribe: (listener: (state: UpdateState) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: UpdateState): void => { listener(state) }
    ipcRenderer.on('desktop:update:changed', handler)
    return () => { ipcRenderer.removeListener('desktop:update:changed', handler) }
  },
}

export const agentRuntime = {
  setSource: (source: 'auto' | 'bundled'): Promise<{ saved: boolean; needsInstall?: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:agent-runtime:source', source) as Promise<{ saved: boolean; needsInstall?: boolean; error?: string }>,
  importZip: (): Promise<{ ok: boolean; version?: string; activated?: boolean; error?: string; cancelled?: boolean }> =>
    ipcRenderer.invoke('desktop:agent-runtime:import') as Promise<{ ok: boolean; version?: string; activated?: boolean; error?: string; cancelled?: boolean }>,
  installBuiltin: (): Promise<{ ok: boolean; version?: string; error?: string }> =>
    ipcRenderer.invoke('desktop:agent-runtime:install') as Promise<{ ok: boolean; version?: string; error?: string }>,
  recheck: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:agent-runtime:recheck') as Promise<{ ok: boolean; error?: string }>,
  repair: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:agent-runtime:repair') as Promise<{ ok: boolean; error?: string }>,
  remove: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:agent-runtime:remove') as Promise<{ ok: boolean; error?: string }>,
  copyInfo: (): Promise<{ ok: boolean; text?: string; error?: string }> =>
    ipcRenderer.invoke('desktop:agent-runtime:copy') as Promise<{ ok: boolean; text?: string; error?: string }>,
}

export interface WorkbenchNavigatePayload {
  target: 'workbench' | 'settings'
  tab?: 'overview' | 'skills' | 'mcps' | 'quotas' | 'client' | 'connection' | 'runtime' | 'enterprise' | 'updates'
}

export const workbench = {
  notifyMounted: (info: { mounted: boolean; hasSidebar?: boolean }): void => {
    void ipcRenderer.invoke('desktop:workbench:mounted', info)
      .then((res: { accepted?: unknown } | undefined) => {
        if (res?.accepted === true) setWorkbenchPluginMounted(info.mounted)
      })
      .catch(() => {})
  },
  onNavigate: (listener: (payload: WorkbenchNavigatePayload) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: WorkbenchNavigatePayload): void => { listener(payload) }
    ipcRenderer.on('desktop:navigate', handler)
    return () => { ipcRenderer.removeListener('desktop:navigate', handler) }
  },
}

/**
 * Seats the client's OWN local documents use (the loading surface and the
 * connection-failure surface). The main process accepts them only from those
 * data: documents in the main window, so a remote page holding this same
 * bridge cannot repoint the connection or end the application with them.
 */
const local = {
  retry: (): void => { ipcRenderer.send('desktop:local:retry') },
  quit: (): void => { ipcRenderer.send('desktop:local:quit') },
  /** Leave a pinned address for Smart mode, from the failure surface. */
  useSmart: (): void => { ipcRenderer.send('desktop:local:use-smart') },
  /** Organisation gate: personal mode, when the enrollment allows it. */
  personal: (): void => { ipcRenderer.send('desktop:local:personal') },
  /** Organisation gate: save a support bundle for IT. */
  diagnostics: (): void => { ipcRenderer.send('desktop:local:diagnostics') },
  completeOnboardingPersonal: (): void => { ipcRenderer.send('desktop:local:onboarding-personal') },
  cancelSignIn: (): void => { ipcRenderer.send('desktop:local:cancel-signin') },
  joinFromOnboarding: (server: string): Promise<{ saved: boolean; error?: string }> =>
    ipcRenderer.invoke('desktop:local:onboarding-join', server) as Promise<{ saved: boolean; error?: string }>,
}

const notificationFallback = {
  post: (payload: { id: string; title: string; body: string; tag: string }): void => {
    ipcRenderer.send('desktop:notification:fallback', payload)
  },
  clear: (id: string): void => {
    ipcRenderer.send('desktop:notification:clear', id)
  },
}

const notificationActivation = {
  activate: (): void => {
    ipcRenderer.send('desktop:notification:activate')
  },
}

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  connection,
  agentRuntime,
  update,
  workbench,
  local,
  ...process.platform === 'win32' && { notificationActivation },
  ...process.platform === 'darwin' && { notificationFallback },
  /** Open the client's native connection-settings window (tray-era fallback). */
  openConnectionSettings: (): void => { ipcRenderer.send('desktop:open-connection-settings') },
})

// Current macOS artifacts carry a self-signed certificate, not a Developer ID
// (local builds are ad-hoc). Electron's native UNNotification path is not
// reliable without a trusted signature, so
// preserve the Web Notification contract while rendering attention through
// the Dock and an in-app toast. Windows and Linux retain the native API.
if (process.platform === 'darwin') {
  contextBridge.executeInMainWorld({ func: installMacNotificationFallback })
}
if (process.platform === 'win32') {
  contextBridge.executeInMainWorld({ func: installWindowsNotificationActivation })
}
