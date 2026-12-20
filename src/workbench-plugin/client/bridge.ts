import type {
  CompanyMcpItem,
  CompanyPluginItemView,
  CompanyQuotaItem,
  CompanySkillItem,
  CompanySkillSubmissionItem,
  ConnectionStatus,
  DesktopBridge,
  EnterpriseAccountOverview,
  SnapshotSource,
  UpdateState,
  WorkbenchKnowledgeSpace,
} from './types.ts'

export type WorkbenchTabId = 'overview' | 'skills' | 'mcps' | 'plugins' | 'knowledge' | 'quotas' | 'client' | 'connection' | 'runtime' | 'enterprise' | 'updates'

export interface WorkbenchStoreState {
  status: ConnectionStatus | null
  statusError: string | null
  update: UpdateState | null
  activeTab: WorkbenchTabId
  sidebarPinned: boolean
  skills: CompanySkillItem[]
  skillsLoading: boolean
  skillsLoaded: boolean
  skillsError: string | null
  skillSubmissions: CompanySkillSubmissionItem[]
  skillSubmissionsLoaded: boolean
  mcps: CompanyMcpItem[]
  mcpsLoading: boolean
  mcpsLoaded: boolean
  mcpsError: string | null
  plugins: CompanyPluginItemView[]
  pluginsLoading: boolean
  pluginsLoaded: boolean
  pluginsError: string | null
  quotas: CompanyQuotaItem[]
  quotasTimeZone: string
  quotasLoading: boolean
  quotasLoaded: boolean
  quotasError: string | null
  account: EnterpriseAccountOverview | null
  accountLoading: boolean
  accountError: string | null
  knowledgeAvailable: boolean
  knowledgeSyncing: boolean
  knowledgeAuthError: string | null
  knowledgeSpaces: WorkbenchKnowledgeSpace[]
}

function createStore<T>(initial: T): SnapshotSource<T> & { set(next: T): void; patch(partial: Partial<T>): void } {
  let value = initial
  const listeners = new Set<() => void>()
  const set = (next: T): void => {
    if (Object.is(value, next)) return
    value = next
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => value,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set,
    patch: (partial) => {
      set({ ...value, ...partial })
    },
  }
}

export function getDesktopBridge(): DesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const candidate = (window as unknown as { desktop?: unknown }).desktop
  if (candidate === null || typeof candidate !== 'object') return undefined
  const bridge = candidate as Partial<DesktopBridge>
  if (typeof bridge.connection?.getStatus !== 'function' || typeof bridge.update?.getStatus !== 'function') {
    return undefined
  }
  return bridge as DesktopBridge
}

export function createWorkbenchController(bridge: DesktopBridge) {
  const store = createStore<WorkbenchStoreState>({
    status: null,
    statusError: null,
    update: null,
    activeTab: 'overview',
    sidebarPinned: true,
    skills: [],
    skillsLoading: false,
    skillsLoaded: false,
    skillsError: null,
    skillSubmissions: [],
    skillSubmissionsLoaded: false,
    mcps: [],
    mcpsLoading: false,
    mcpsLoaded: false,
    mcpsError: null,
    plugins: [],
    pluginsLoading: false,
    pluginsLoaded: false,
    pluginsError: null,
    quotas: [],
    quotasTimeZone: 'UTC',
    quotasLoading: false,
    quotasLoaded: false,
    quotasError: null,
    account: null,
    accountLoading: false,
    accountError: null,
    knowledgeAvailable: false,
    knowledgeSyncing: false,
    knowledgeAuthError: null,
    knowledgeSpaces: [],
  })

  let disposed = false
  let statusGeneration = 0
  let updateGeneration = 0
  let skillsGeneration = 0
  let submissionsGeneration = 0
  let mcpsGeneration = 0
  let pluginsGeneration = 0
  let quotasGeneration = 0
  let quotasInFlight: Promise<void> | null = null
  let accountGeneration = 0

  const refreshStatus = async (): Promise<ConnectionStatus | null> => {
    const gen = ++statusGeneration
    try {
      const next = await bridge.connection.getStatus()
      if (disposed || gen !== statusGeneration) return null
      store.patch({ status: next, statusError: null })
      return next
    } catch (error) {
      if (disposed || gen !== statusGeneration) return null
      store.patch({ statusError: error instanceof Error ? error.message : String(error) })
      return null
    }
  }

  const refreshUpdate = async (): Promise<void> => {
    const gen = ++updateGeneration
    try {
      const next = await bridge.update.getStatus()
      if (!disposed && gen === updateGeneration) store.patch({ update: next })
    } catch {
      /* Update status stays optional; button remains clickable for manual check. */
    }
  }

  const loadSkills = async (): Promise<void> => {
    const gen = ++skillsGeneration
    store.patch({ skillsLoading: true, skillsError: null })
    try {
      const res = await bridge.connection.enterpriseSkills()
      if (disposed || gen !== skillsGeneration) return
      if (!res.ok) throw new Error(res.error ?? 'Failed to load company skills')
      store.patch({ skills: res.skills ?? [], skillsLoading: false, skillsLoaded: true, skillsError: null })
    } catch (error) {
      if (disposed || gen !== skillsGeneration) return
      store.patch({ skillsLoading: false, skillsError: error instanceof Error ? error.message : String(error) })
    }
  }

  const loadMcps = async (): Promise<void> => {
    const gen = ++mcpsGeneration
    store.patch({ mcpsLoading: true, mcpsError: null })
    try {
      const res = await bridge.connection.enterpriseMcps()
      if (disposed || gen !== mcpsGeneration) return
      if (!res.ok) throw new Error(res.error ?? 'Failed to load company MCP servers')
      store.patch({ mcps: res.mcps ?? [], mcpsLoading: false, mcpsLoaded: true, mcpsError: null })
    } catch (error) {
      if (disposed || gen !== mcpsGeneration) return
      store.patch({ mcpsLoading: false, mcpsError: error instanceof Error ? error.message : String(error) })
    }
  }

  const loadPlugins = async (): Promise<void> => {
    if (typeof bridge.connection.enterprisePlugins !== 'function') {
      store.patch({ plugins: [], pluginsLoading: false, pluginsLoaded: true, pluginsError: null })
      return
    }
    const gen = ++pluginsGeneration
    store.patch({ pluginsLoading: true, pluginsError: null })
    try {
      const res = await bridge.connection.enterprisePlugins()
      if (disposed || gen !== pluginsGeneration) return
      if (!res.ok) throw new Error(res.error ?? 'Failed to load company plugins')
      store.patch({ plugins: res.plugins ?? [], pluginsLoading: false, pluginsLoaded: true, pluginsError: null })
    } catch (error) {
      if (disposed || gen !== pluginsGeneration) return
      store.patch({ pluginsLoading: false, pluginsError: error instanceof Error ? error.message : String(error) })
    }
  }

  const applyPluginsSnapshot = (plugins: CompanyPluginItemView[]): void => {
    ++pluginsGeneration
    store.patch({ plugins, pluginsLoading: false, pluginsLoaded: true, pluginsError: null })
  }

  const loadQuotas = async (): Promise<void> => {
    const ent = store.getSnapshot().status?.enterprise
    if (ent?.mode !== 'server' || ent.user === undefined) return
    if (quotasInFlight !== null) return quotasInFlight
    const gen = ++quotasGeneration
    store.patch({ quotasLoading: true, quotasError: null })
    const run = async (): Promise<void> => {
      try {
        const res = await bridge.connection.enterpriseQuotas()
        if (disposed || gen !== quotasGeneration) return
        if (!res.ok) throw new Error(res.error ?? 'Failed to load quotas')
        store.patch({
          quotas: res.quotas ?? [],
          quotasTimeZone: res.timeZone ?? 'UTC',
          quotasLoading: false,
          quotasLoaded: true,
          quotasError: null,
        })
      } catch (error) {
        if (disposed || gen !== quotasGeneration) return
        store.patch({ quotasLoading: false, quotasError: error instanceof Error ? error.message : String(error) })
      } finally {
        if (quotasInFlight === task) quotasInFlight = null
      }
    }
    const task = run()
    quotasInFlight = task
    return task
  }

  const loadAccount = async (): Promise<void> => {
    if (typeof bridge.connection.enterpriseAccount !== 'function') return
    const gen = ++accountGeneration
    store.patch({ accountLoading: true, accountError: null })
    try {
      const res = await bridge.connection.enterpriseAccount()
      if (disposed || gen !== accountGeneration) return
      if (!res.ok) throw new Error(res.error ?? 'Failed to load account info')
      store.patch({ account: res.account ?? null, accountLoading: false, accountError: null })
    } catch (error) {
      if (disposed || gen !== accountGeneration) return
      store.patch({ accountLoading: false, accountError: error instanceof Error ? error.message : String(error) })
    }
  }

  const loadSkillSubmissions = async (): Promise<void> => {
    if (typeof bridge.connection.enterpriseSkillSubmissions !== 'function') return
    const gen = ++submissionsGeneration
    try {
      const res = await bridge.connection.enterpriseSkillSubmissions()
      if (disposed || gen !== submissionsGeneration) return
      if (res.ok) {
        store.patch({ skillSubmissions: res.submissions ?? [], skillSubmissionsLoaded: true })
      }
    } catch {
      /* Submissions stay optional when talking to an older server. */
    }
  }

  const loadEnterpriseResources = async (): Promise<void> => {
    const snap = store.getSnapshot().status
    const ent = snap?.enterprise
    if (ent === undefined || ent.mode === 'personal') return
    if (ent.mode === 'file') {
      await Promise.all([loadSkills(), loadMcps(), loadPlugins()])
      return
    }
    if (ent.mode === 'server' && ent.user !== undefined) {
      await Promise.all([loadSkills(), loadMcps(), loadPlugins(), loadQuotas(), loadAccount(), loadSkillSubmissions()])
    }
  }

  const setActiveTab = (tab: WorkbenchTabId): void => {
    store.patch({ activeTab: tab })
    if (tab === 'quotas' || tab === 'overview') {
      void loadQuotas()
    } else if (tab === 'plugins') {
      void loadPlugins()
    }
  }

  const setSidebarPinned = (pinned: boolean): void => {
    if (store.getSnapshot().sidebarPinned !== pinned) {
      store.patch({ sidebarPinned: pinned })
    }
  }

  const unsubStatus = bridge.connection.subscribe?.((next) => {
    if (disposed) return
    ++statusGeneration
    const prevEnt = store.getSnapshot().status?.enterprise
    const prevRevision = prevEnt?.revision
    const nextEnt = next.enterprise
    store.patch({ status: next, statusError: null })
    if (nextEnt === undefined || nextEnt.mode === 'personal') {
      if (prevEnt !== undefined && prevEnt.mode !== 'personal') {
        ++skillsGeneration
        ++submissionsGeneration
        ++mcpsGeneration
        ++pluginsGeneration
        ++quotasGeneration
        quotasInFlight = null
        ++accountGeneration
        store.patch({
          skills: [], skillsLoading: false, skillsLoaded: false, skillsError: null,
          mcps: [], mcpsLoading: false, mcpsLoaded: false, mcpsError: null,
          plugins: [], pluginsLoading: false, pluginsLoaded: false, pluginsError: null,
          quotas: [], quotasLoading: false, quotasLoaded: false, quotasError: null,
          account: null, accountLoading: false, accountError: null,
          skillSubmissions: [], skillSubmissionsLoaded: false,
          knowledgeSyncing: false, knowledgeAuthError: null, knowledgeSpaces: [],
        })
      }
      return
    }
    const modeChanged = prevEnt?.mode !== nextEnt.mode
    const problemsChanged = JSON.stringify(prevEnt?.problems ?? []) !== JSON.stringify(nextEnt.problems ?? [])
    if (nextEnt.mode === 'file') {
      if (modeChanged || nextEnt.revision !== prevRevision) void loadEnterpriseResources()
      else if (problemsChanged) void loadPlugins()
    } else if (nextEnt.mode === 'server' && nextEnt.user !== undefined) {
      if (modeChanged || nextEnt.revision !== prevRevision) void loadEnterpriseResources()
      else if (problemsChanged) void loadPlugins()
    }
  })

  const unsubUpdate = bridge.update.subscribe?.((next) => {
    if (disposed) return
    ++updateGeneration
    store.patch({ update: next })
  })

  const init = async (): Promise<void> => {
    const status = await refreshStatus()
    await refreshUpdate()
    if (status?.enterprise !== undefined && status.enterprise.mode !== 'personal') {
      await loadEnterpriseResources()
    }
  }

  return {
    bridge,
    store,
    init,
    refreshStatus,
    refreshUpdate,
    loadSkills,
    loadSkillSubmissions,
    loadMcps,
    loadPlugins,
    applyPluginsSnapshot,
    loadQuotas,
    loadAccount,
    loadEnterpriseResources,
    setActiveTab,
    setSidebarPinned,
    dispose: (): void => {
      disposed = true
      ++quotasGeneration
      quotasInFlight = null
      unsubStatus?.()
      unsubUpdate?.()
    },
  }
}

export type WorkbenchController = ReturnType<typeof createWorkbenchController>
