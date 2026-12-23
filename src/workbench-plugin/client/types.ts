import type { LegacyImportDetection, RemovedLegacyPluginEntry } from '../../shared/legacy-import.ts'
import type { AgentRuntimeDiagnosticsView } from './shared/agent-runtime-copy.ts'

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
  fileCount?: number
  scriptCount?: number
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
  distribution: 'everyone' | 'optional' | 'profile'
  sourceProfiles?: string[]
  version: number
  updatedAt: string
  installed: boolean
}

export interface CompanyPluginItemView {
  name: string
  title: string
  description?: string
  version: string
  spec: string
  distribution: 'exact' | 'min' | 'seed' | 'manual' | 'optional'
  sourceProfiles?: string[]
  sourceType: 'hosted' | 'npm' | 'git'
  featured?: boolean
  installed: boolean
  active?: boolean
  installedVersion?: string
  satisfied: boolean
  actionRequired?: boolean
  canUninstall: boolean
  lastError?: string
  retryable?: boolean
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

export interface ConnectionStatus {
  mode: 'local' | 'enterprise'
  targetUrl: string
  desktopVersion: string
  dshVersion: string | null
  canSwitch: boolean
  childPid?: number
  lastError?: string
  runtimeSource?: 'bundled'
  installedDshVersion?: string
  dshDataHome?: string
  dshHomeOverridden?: boolean
  trayIconEnabled?: boolean
  networkProxyMode?: 'system' | 'direct' | 'custom'
  networkProxyUrl?: string
  resolvedSystemProxy?: string
  networkProxyRestartRequired?: boolean
  pluginRegistryMode?: 'auto' | 'npmmirror' | 'official' | 'custom'
  pluginRegistryUrl?: string
  pluginRegistryRestartRequired?: boolean
  bundledMarketEnabled?: boolean
  marketRestartAvailable?: boolean
  bundledMarketInstallation?: MarketInstallation
  legacyImport?: LegacyImportDetection | null
  legacyImportRemovedPluginDetails?: RemovedLegacyPluginEntry[]
  legacyImportPendingPlugins?: string[]
  legacyBackupDirs?: string[]
  legacyImportRemovedPlugins?: string[]
  legacyAgentRuntimePresent?: boolean
  legacyAgentRuntimeDir?: string
  agentRuntime?: AgentRuntimeDiagnosticsView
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
    available?: string
    personalAllowed?: boolean
    joinable?: boolean
    joined?: boolean
    policy?: { models: string[]; defaultModel?: string; deniedTools: string[] }
    branding?: EnterpriseBranding
    problems?: string[]
  }
}

export interface UpdateInfo {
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
  failure?: 'check' | 'download' | 'install'
  dismissed: boolean
  mandatory?: boolean
}

export interface WorkbenchKnowledgeSpace {
  id: string
  slug: string
  name: string
  permission: 'read' | 'maintain'
  syncPolicy: 'auto' | 'optional'
  subscribed: boolean
  allowContributions?: boolean
  manifestRevision?: number
  manifestHash?: string
  status: 'idle' | 'syncing' | 'synced' | 'error' | 'locked' | 'auth_error'
  fileCount: number
  totalBytes: number
  syncedFiles: number
  lastError?: string
}

export interface WorkbenchKnowledgeDocument {
  id: string
  spaceId: string
  slug: string
  relPath: string
  name: string
  title: string
  sizeBytes: number
  version: number
  mimeType: string
  sha256: string
  updatedAt: string
  tags: string[]
}

export interface WorkbenchKnowledgePreview {
  kind: 'markdown' | 'csv' | 'text' | 'image' | 'pdf' | 'unsupported'
  fileName: string
  relPath: string
  mimeType: string
  sizeBytes: number
  version?: number
  text?: string
  dataUrl?: string
  reason?: 'too_large' | 'binary'
}

export interface WorkbenchKnowledgeDownload {
  fileName: string
  relPath: string
  mimeType: string
  sizeBytes: number
  base64: string
}

export interface WorkbenchKnowledgeSnapshot {
  enabled: boolean
  knowledgeDir: string
  syncing: boolean
  authError?: string
  spaces: WorkbenchKnowledgeSpace[]
  updatedAt: number
}

export interface WorkbenchKnowledgeActions {
  syncNow(): Promise<{ ok: boolean; error?: string }>
  setSubscription(spaceId: string, subscribed: boolean): Promise<{ ok: boolean; error?: string }>
  listSpaceDocuments(spaceId: string): Promise<{ ok: boolean; documents?: WorkbenchKnowledgeDocument[]; error?: string }>
  previewDocument(spaceId: string, relPath: string): Promise<{ ok: boolean; preview?: WorkbenchKnowledgePreview; error?: string }>
  downloadDocument(spaceId: string, relPath: string): Promise<{ ok: boolean; file?: WorkbenchKnowledgeDownload; error?: string }>
}

export interface WorkbenchNavigatePayload {
  target: 'workbench' | 'settings'
  tab?: 'overview' | 'skills' | 'mcps' | 'plugins' | 'knowledge' | 'quotas' | 'client' | 'connection' | 'runtime' | 'enterprise' | 'updates'
}

export type DiagnosticsPrivacyLevelView = 'anonymous' | 'enterprise-it'

export interface DiagnosticsRedactionReportView {
  privacyLevel: DiagnosticsPrivacyLevelView
  totalRedactions: number
  counts: {
    secret: number
    path: number
    identity: number
    privateHost: number
    urlParam: number
    truncated: number
  }
  excludedDataNotice: string[]
}

export interface DiagnosticsProbeSummaryView {
  total: number
  ok: number
  failed: number
  skipped: number
}

export interface DiagnosticsRequestOptionsView {
  privacyLevel?: DiagnosticsPrivacyLevelView
  includeProbes?: boolean
}

export interface DesktopBridge {
  platform: string
  versions: { electron: string; chrome: string; node: string }
  connection: {
    restart(): Promise<{ started: boolean; error?: string }>
    getStatus(): Promise<ConnectionStatus>
    enterpriseAction(action: 'sync' | 'diagnostics' | 'sign-out' | 'sign-out-confirmed' | 'use-personal' | 'use-organisation'): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>
    previewJoinOrganisation?(server: string): Promise<{ ok: boolean; organization?: { id: string; name: string }; server?: string; check?: { checked: boolean; plainHttp: boolean }; confirmationToken?: string; error?: string }>
    joinOrganisation(server: string, options?: { confirmed?: boolean; confirmationToken?: string }): Promise<{ saved: boolean; cancelled?: boolean; error?: string }>
    enterpriseSkills(): Promise<{ ok: boolean; skills?: CompanySkillItem[]; error?: string }>
    setEnterpriseSkill(skill: { id: string; installed: boolean }): Promise<{ saved: boolean; skills?: CompanySkillItem[]; synced?: boolean; error?: string }>
    enterpriseMcps(): Promise<{ ok: boolean; mcps?: CompanyMcpItem[]; error?: string }>
    setEnterpriseMcp(mcp: { id: string; installed: boolean }): Promise<{ saved: boolean; mcps?: CompanyMcpItem[]; synced?: boolean; error?: string }>
    enterprisePlugins?(): Promise<{ ok: boolean; plugins?: CompanyPluginItemView[]; error?: string }>
    installEnterprisePlugin?(payload: { name: string }): Promise<{ plugins?: CompanyPluginItemView[]; installed: boolean; error?: string }>
    removeEnterprisePlugin?(payload: { name: string }): Promise<{ plugins?: CompanyPluginItemView[]; removed: boolean; error?: string }>
    installAllEnterprisePlugins?(): Promise<{ ok?: boolean; plugins?: CompanyPluginItemView[]; attempted: number; succeeded: number; failed: number; errors: string[] }>
    enterpriseQuotas(): Promise<{ ok: boolean; timeZone?: string; quotas?: CompanyQuotaItem[]; error?: string }>
    enterpriseAccount?(): Promise<{ ok: boolean; account?: EnterpriseAccountOverview; error?: string }>
    revokeEnterpriseDevice?(id: string): Promise<{ ok: boolean; account?: EnterpriseAccountOverview; error?: string }>
    changeEnterprisePassword?(payload: { currentPassword: string; newPassword: string }): Promise<{ ok: boolean; error?: string }>
    enterpriseSkillSubmissions?(): Promise<{ ok: boolean; submissions?: CompanySkillSubmissionItem[]; error?: string }>
    submitEnterpriseSkill?(payload: { skillId: string; title: string; description?: string; files: Record<string, string>; note?: string }): Promise<{ ok: boolean; submissions?: CompanySkillSubmissionItem[]; error?: string }>
    setNetworkProxy?(payload: { mode: 'system' | 'direct' | 'custom'; url?: string }): Promise<{ saved: boolean; networkProxyMode?: string; networkProxyUrl?: string; resolvedSystemProxy?: string; applied?: boolean; restartRequired?: boolean; error?: string }>
    setPluginRegistry?(payload: { mode: 'auto' | 'npmmirror' | 'official' | 'custom'; url?: string }): Promise<{ saved: boolean; pluginRegistryMode?: string; pluginRegistryUrl?: string; applied?: boolean; restartRequired?: boolean; error?: string }>
    setBundledMarketEnabled(enabled: boolean): Promise<{ enabled: boolean }>
    setTrayIconEnabled?(enabled: boolean): Promise<{ saved: boolean; trayIconEnabled: boolean; error?: string }>
    getLegacyImportInfo?(): Promise<{
      detection: LegacyImportDetection | null
      backupDirs: string[]
      removedPlugins: RemovedLegacyPluginEntry[]
    }>
    requestLegacyImport?(options?: { sourceDataDir?: string }): Promise<{ started: boolean; error?: string }>
    dismissRemovedPlugins?(): Promise<{ ok: boolean }>
    subscribe?(listener: (status: ConnectionStatus) => void): () => void
  }
  agentRuntime?: {
    setSource(source: 'auto' | 'bundled', options?: { confirmInPage?: boolean }): Promise<{ saved: boolean; needsInstall?: boolean; restartRequired?: boolean; activeTasks?: boolean; error?: string }>
    importZip(): Promise<{ ok: boolean; version?: string; activated?: boolean; error?: string; cancelled?: boolean }>
    installBuiltin?(): Promise<{ ok: boolean; version?: string; error?: string }>
    recheck?(): Promise<{ ok: boolean; restartRequired?: boolean; error?: string }>
    repair(): Promise<{ ok: boolean; error?: string }>
    remove(): Promise<{ ok: boolean; error?: string }>
    cleanupLegacy?(): Promise<{ ok: boolean; removed?: boolean; error?: string }>
    copyInfo(): Promise<{ ok: boolean; text?: string; redactionCount?: number; error?: string }>
  }
  diagnostics?: {
    preview(options?: DiagnosticsRequestOptionsView): Promise<{
      ok: boolean
      summary: string
      privacyLevel: DiagnosticsPrivacyLevelView
      redaction: DiagnosticsRedactionReportView
      probeSummary: DiagnosticsProbeSummaryView
      error?: string
    }>
    copySummary(options?: DiagnosticsRequestOptionsView): Promise<{
      ok: boolean
      text?: string
      privacyLevel?: DiagnosticsPrivacyLevelView
      redactionCount?: number
      probeSummary?: DiagnosticsProbeSummaryView
      error?: string
    }>
    exportBundle(options?: DiagnosticsRequestOptionsView): Promise<{
      ok: boolean
      cancelled?: boolean
      filePath?: string
      sizeBytes?: number
      privacyLevel?: DiagnosticsPrivacyLevelView
      redactionCount?: number
      error?: string
    }>
  }
  update: {
    getStatus(): Promise<UpdateState>
    check(): Promise<{ hasUpdate: false } | { hasUpdate: true; info: UpdateInfo }>
    install(): Promise<{ started: boolean; error?: string; cancelled?: boolean }>
    dismiss(): Promise<void>
    subscribe?(listener: (state: UpdateState) => void): () => void
  }
  workbench?: {
    notifyMounted(info: { mounted: boolean; hasSidebar?: boolean }): void
    onNavigate(listener: (payload: WorkbenchNavigatePayload) => void): () => void
  }
  openConnectionSettings?(): void
}

export interface SnapshotSource<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface CordisClientContext {
  effect(callback: () => void | (() => void), label?: string): () => void
  inject(deps: readonly string[], callback: (ctx: CordisClientContext) => void | (() => void)): () => void
  locale: {
    register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void
    bind(namespace: string): (key: string, params?: Record<string, string | number>) => string
    getSnapshot(): { active: string; current?: string; revision: number }
    subscribe(listener: () => void): () => void
  }
  layout: {
    selectPanel(id: string | null): void
    panelInfo: SnapshotSource<{ activePanel: string | null }>
  }
  slots: {
    inject(key: string, callback: () => () => void): () => void
    register(options: Record<string, unknown>, component: unknown): () => void
  }
  remote?: {
    $stream?<T>(options: {
      name: string
      open: (signal: AbortSignal) => AsyncIterable<T>
      ended: (accepted: boolean) => Error
      carrierFailed?: (error: unknown) => void
    }): AsyncIterable<{ value: T; accept(): void }> & { dispose(): Promise<void> | void }
    knowledge?: {
      getSnapshot(signal?: AbortSignal): Promise<{ ok: true; value: WorkbenchKnowledgeSnapshot } | { ok: false; error: { message?: string; code?: string } }>
      watch(signal: AbortSignal): AsyncIterable<WorkbenchKnowledgeSnapshot>
      syncNow(signal?: AbortSignal): Promise<{ ok: true; value: WorkbenchKnowledgeSnapshot } | { ok: false; error: { message?: string; code?: string } }>
      setSubscription(spaceId: string, subscribed: boolean, signal?: AbortSignal): Promise<{ ok: true; value: WorkbenchKnowledgeSnapshot } | { ok: false; error: { message?: string; code?: string } }>
      listSpaceDocuments(spaceId: string, signal?: AbortSignal): Promise<{ ok: true; value: WorkbenchKnowledgeDocument[] } | { ok: false; error: { message?: string; code?: string } }>
      previewDocument(spaceId: string, relPath: string, signal?: AbortSignal): Promise<{ ok: true; value: WorkbenchKnowledgePreview } | { ok: false; error: { message?: string; code?: string } }>
      downloadDocument(spaceId: string, relPath: string, signal?: AbortSignal): Promise<{ ok: true; value: WorkbenchKnowledgeDownload } | { ok: false; error: { message?: string; code?: string } }>
    }
  }
  sessions?: {
    readonly list?: { getSnapshot(): { readonly phase?: string; readonly byId?: Readonly<Record<string, { readonly id: string; readonly updatedAt?: number; readonly retainedBy?: { readonly mainView?: number } }>> } }
    binding?(sessionId: string): unknown
    scope?(sessionId: string): unknown
  }
  workspaces?: {
    readonly list?: { getSnapshot(): { readonly phase?: string; readonly items?: readonly { readonly workspaceId: unknown; readonly sessionIds: readonly string[]; readonly createdAt?: string }[] } }
    initializeDefault?(signal?: AbortSignal): Promise<{ readonly workspaceId?: unknown } | undefined>
  }
  uiWorkspace?: {
    openWorkspace?(workspaceId: unknown, onSession?: (sessionId: string) => void): Promise<unknown>
  }
  conversation?: {
    readonly input?: {
      requestDraftInitialization?(binding: unknown, options: { prompt: string; whenDraftExists: 'keep' }): string
      for?(scope: unknown): {
        readonly state?: { getSnapshot(): { readonly draft?: string; readonly attachmentIds?: readonly unknown[]; readonly phase?: string } }
        setDraft(prompt: string): void
      }
    }
  }
}

export type TranslateFn = (key: string, params?: Record<string, string | number>) => string
