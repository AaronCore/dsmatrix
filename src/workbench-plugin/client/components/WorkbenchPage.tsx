import { useCallback, useEffect, useRef, useState } from 'react'
import { describeAgentRuntime } from '../shared/agent-runtime-copy.ts'
import type { WorkbenchTabId } from '../bridge.ts'
import { PinIcon, type UseWorkbenchHook } from '../icons.tsx'
import type { CompanyMcpItem, CompanyPluginItemView, CompanySkillItem, DesktopBridge, TranslateFn, WorkbenchKnowledgeActions } from '../types.ts'
import { EnterpriseClientSettingsTab, PersonalDesktopPage } from './DesktopSettingsTab.tsx'
import { KnowledgeTab } from './KnowledgeTab.tsx'
import { McpsTab } from './McpsTab.tsx'
import { OverviewTab } from './OverviewTab.tsx'
import { isPluginActionRequired, PluginsTab } from './PluginsTab.tsx'
import { QuotasTab } from './QuotasTab.tsx'
import { SkillsTab } from './SkillsTab.tsx'

const NOOP_REFRESH_PLUGINS = async (): Promise<void> => {}
const UNSUPPORTED_INSTALL_PLUGIN = async () => ({ installed: false, error: 'Unsupported' })
const UNSUPPORTED_REMOVE_PLUGIN = async () => ({ removed: false, error: 'Unsupported' })
const UNSUPPORTED_INSTALL_ALL_PLUGINS = async () => ({ attempted: 0, succeeded: 0, failed: 0, errors: [] as string[] })

export interface WorkbenchPageProps {
  useWorkbench: UseWorkbenchHook
  t: TranslateFn
  isChinese: () => boolean
  onSelectTab: (tab: WorkbenchTabId) => void
  onRefreshStatus: () => Promise<void>
  onRepinToSidebar: () => void
  onLoadSkills: () => Promise<void>
  onLoadMcps: () => Promise<void>
  onLoadPlugins?: () => Promise<void>
  onLoadQuotas: () => Promise<void>
  onLoadAccount?: () => Promise<void>
  onRevokeDevice?: (id: string) => Promise<{ ok: boolean; error?: string }>
  onChangePassword?: (payload: { currentPassword: string; newPassword: string }) => Promise<{ ok: boolean; error?: string }>
  onSubmitSkill?: (payload: { skillId: string; title: string; description?: string; files: Record<string, string>; note?: string }) => Promise<{ ok: boolean; error?: string }>
  onWithdrawSkillSubmission?: (id: string) => Promise<{ ok: boolean; error?: string }>
  onOpenSkillChat?: () => Promise<{ ok: boolean; reason?: 'unavailable' | 'draft-exists' | 'cancelled' | 'failed'; message?: string }>
  onToggleSkill: (skill: CompanySkillItem, installed: boolean) => Promise<{ saved: boolean; synced?: boolean; error?: string }>
  onToggleMcp: (mcp: CompanyMcpItem, installed: boolean) => Promise<{ saved: boolean; synced?: boolean; error?: string }>
  onInstallPlugin?: (plugin: CompanyPluginItemView) => Promise<{ installed: boolean; error?: string }>
  onRemovePlugin?: (plugin: CompanyPluginItemView) => Promise<{ removed: boolean; error?: string }>
  onInstallAllPlugins?: () => Promise<{ ok?: boolean; attempted: number; succeeded: number; failed: number; errors: string[] }>
  onEnterpriseAction: (action: 'sync' | 'diagnostics' | 'use-personal' | 'sign-out' | 'sign-out-confirmed') => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>
  knowledgeActions?: WorkbenchKnowledgeActions
  bridge: DesktopBridge
}

export function WorkbenchPage({
  useWorkbench,
  t,
  isChinese,
  onSelectTab,
  onRefreshStatus,
  onRepinToSidebar,
  onLoadSkills,
  onLoadMcps,
  onLoadPlugins,
  onLoadQuotas,
  onLoadAccount,
  onRevokeDevice,
  onChangePassword,
  onSubmitSkill,
  onWithdrawSkillSubmission,
  onOpenSkillChat,
  onToggleSkill,
  onToggleMcp,
  onInstallPlugin,
  onRemovePlugin,
  onInstallAllPlugins,
  onEnterpriseAction,
  knowledgeActions,
  bridge,
}: WorkbenchPageProps) {
  const activeTab = useWorkbench(s => s.activeTab)
  const status = useWorkbench(s => s.status)
  const statusError = useWorkbench(s => s.statusError)
  const sidebarPinned = useWorkbench(s => s.sidebarPinned)
  const skills = useWorkbench(s => s.skills)
  const skillsLoaded = useWorkbench(s => s.skillsLoaded)
  const skillsLoading = useWorkbench(s => s.skillsLoading)
  const skillsError = useWorkbench(s => s.skillsError)
  const skillSubmissions = useWorkbench(s => s.skillSubmissions)
  const mcps = useWorkbench(s => s.mcps)
  const mcpsLoaded = useWorkbench(s => s.mcpsLoaded)
  const mcpsLoading = useWorkbench(s => s.mcpsLoading)
  const mcpsError = useWorkbench(s => s.mcpsError)
  const plugins = useWorkbench(s => s.plugins)
  const pluginsLoaded = useWorkbench(s => s.pluginsLoaded)
  const pluginsLoading = useWorkbench(s => s.pluginsLoading)
  const pluginsError = useWorkbench(s => s.pluginsError)
  const quotas = useWorkbench(s => s.quotas)
  const quotasLoaded = useWorkbench(s => s.quotasLoaded)
  const quotasLoading = useWorkbench(s => s.quotasLoading)
  const quotasError = useWorkbench(s => s.quotasError)
  const quotasTimeZone = useWorkbench(s => s.quotasTimeZone)
  const account = useWorkbench(s => s.account)
  const accountLoading = useWorkbench(s => s.accountLoading)
  const accountError = useWorkbench(s => s.accountError)
  const knowledgeAvailable = useWorkbench(s => s.knowledgeAvailable)
  const knowledgeSyncing = useWorkbench(s => s.knowledgeSyncing)
  const knowledgeAuthError = useWorkbench(s => s.knowledgeAuthError)
  const knowledgeSpaces = useWorkbench(s => s.knowledgeSpaces)
  const state = {
    activeTab, status, statusError, sidebarPinned,
    skills, skillsLoaded, skillsLoading, skillsError, skillSubmissions,
    mcps, mcpsLoaded, mcpsLoading, mcpsError,
    plugins, pluginsLoaded, pluginsLoading, pluginsError,
    quotas, quotasLoaded, quotasLoading, quotasError, quotasTimeZone,
    account, accountLoading, accountError,
    knowledgeAvailable, knowledgeSyncing, knowledgeAuthError, knowledgeSpaces,
  }
  const chinese = isChinese()
  const [busyAction, setBusyAction] = useState<'sync' | 'diagnostics' | 'use-personal' | 'sign-out' | 'sign-out-confirmed' | null>(null)
  const [banner, setBanner] = useState<{ text: string; isError: boolean } | null>(null)
  const mountedRef = useRef(true)
  const syncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (syncTimeoutRef.current !== null) {
        clearTimeout(syncTimeoutRef.current)
        syncTimeoutRef.current = null
      }
    }
  }, [])
  const onLoadQuotasRef = useRef<(() => Promise<void>) | null>(onLoadQuotas)
  onLoadQuotasRef.current = onLoadQuotas
  const activeTabRef = useRef<WorkbenchTabId>(state.activeTab)
  activeTabRef.current = state.activeTab

  const entMode = state.status?.enterprise?.mode
  const entUser = state.status?.enterprise?.user
  useEffect(() => {
    if (entMode !== 'server' || entUser === undefined) return
    if (activeTabRef.current === 'overview' || activeTabRef.current === 'quotas') {
      void onLoadQuotasRef.current?.()
    }
  }, [entMode, entUser])

  const handleRefreshEnterprise = useCallback(async () => {
    const res = await onEnterpriseAction('sync')
    await onRefreshStatus()
    return res
  }, [onEnterpriseAction, onRefreshStatus])

  const handleAction = useCallback(async (action: 'sync' | 'diagnostics' | 'use-personal' | 'sign-out' | 'sign-out-confirmed'): Promise<void> => {
    if (busyAction !== null) return
    setBusyAction(action)
    if (action === 'sync') setBanner({ text: t('wb.syncing'), isError: false })
    try {
      if (action === 'sync') {
        let timedOut = false
        const syncWork = (async (): Promise<{ ok: boolean; error?: string; kbError?: string }> => {
          const res = await onEnterpriseAction('sync')
          if (timedOut || !mountedRef.current) return { ok: false, error: '' }
          await onRefreshStatus()
          if (timedOut || !mountedRef.current) return { ok: false, error: '' }
          const kbSyncPromise = knowledgeAvailable && knowledgeActions !== undefined
            ? knowledgeActions.syncNow().catch((err: unknown) => ({
                ok: false as const,
                error: err instanceof Error ? err.message : String(err),
              }))
            : Promise.resolve(undefined)
          const [, , , , , kbRes] = await Promise.all([
            onLoadSkills(),
            onLoadMcps(),
            onLoadPlugins?.(),
            onLoadQuotas(),
            onLoadAccount?.(),
            kbSyncPromise,
          ])
          return {
            ok: res.ok,
            ...(res.error !== undefined ? { error: res.error } : {}),
            ...(kbRes !== undefined && !kbRes.ok ? { kbError: kbRes.error ?? t('wb.kb.syncFail') } : {}),
          }
        })().catch((err: unknown) => {
          if (timedOut) return { ok: false as const, error: '' }
          throw err
        })
        const timeoutPromise = new Promise<{ ok: false; error: string }>((resolve) => {
          syncTimeoutRef.current = setTimeout(() => {
            timedOut = true
            syncTimeoutRef.current = null
            resolve({ ok: false, error: t('wb.syncTimeout') })
          }, 60_000)
        })
        const syncResult = await Promise.race([syncWork, timeoutPromise])
        if (syncTimeoutRef.current !== null) {
          clearTimeout(syncTimeoutRef.current)
          syncTimeoutRef.current = null
        }
        if (!mountedRef.current) return
        if (timedOut) {
          void onRefreshStatus().catch(() => undefined)
          setBanner({ text: syncResult.error ?? t('wb.syncTimeout'), isError: true })
          return
        }
        if (!syncResult.ok) {
          setBanner({ text: syncResult.error ?? 'Operation failed', isError: true })
          return
        }
        if (syncResult.kbError !== undefined) {
          setBanner({ text: t('wb.syncPartialKb', { error: syncResult.kbError }), isError: true })
          return
        }
        setBanner({ text: t('wb.syncDone'), isError: false })
        return
      }
      const result = await onEnterpriseAction(action)
      if (!mountedRef.current) return
      if (action === 'diagnostics' && result.cancelled === true) {
        setBanner(null)
        return
      }
      if (!result.ok) {
        setBanner({ text: result.error ?? 'Operation failed', isError: true })
        return
      }
      if (action === 'diagnostics') {
        setBanner({ text: t('wb.exportDone'), isError: false })
      } else {
        setBanner(null)
      }
    } catch (err) {
      if (mountedRef.current) setBanner({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      if (syncTimeoutRef.current !== null) {
        clearTimeout(syncTimeoutRef.current)
        syncTimeoutRef.current = null
      }
      if (mountedRef.current) setBusyAction(null)
    }
  }, [
    busyAction,
    knowledgeActions,
    knowledgeAvailable,
    onEnterpriseAction,
    onLoadAccount,
    onLoadMcps,
    onLoadPlugins,
    onLoadQuotas,
    onLoadSkills,
    onRefreshStatus,
    t,
  ])

  if (status === null) {
    return (
      <div className="dsh_wb_page">
        <div className="dsh_wb_scroll">
          <div className="dsh_wb_container">
            <div className="dsh_wb_content">
              <div className="dsh_wb_empty">{state.statusError ?? 'Loading…'}</div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const ent = status.enterprise
  if (ent === undefined || ent.mode === 'personal') {
    return (
      <PersonalDesktopPage
        useWorkbench={useWorkbench}
        t={t}
        isChinese={isChinese}
        activeTab={state.activeTab}
        onSelectTab={onSelectTab}
        onRefreshStatus={onRefreshStatus}
        onRepinToSidebar={onRepinToSidebar}
        bridge={bridge}
      />
    )
  }

  const activeEnterpriseTab: 'overview' | 'skills' | 'mcps' | 'plugins' | 'knowledge' | 'quotas' | 'client' =
    state.activeTab === 'skills'
      || state.activeTab === 'mcps'
      || state.activeTab === 'plugins'
      || state.activeTab === 'client'
      || ((state.activeTab === 'knowledge' || state.activeTab === 'quotas') && ent.mode === 'server')
      ? state.activeTab
      : 'overview'

  const problems = ent.problems ?? []
  const branding = ent.branding
  const headerTitle = branding?.appName ?? ent.organization ?? t('wb.defaultOrg')
  const pillClass = ent.mode === 'invalid'
    ? 'is-err'
    : ent.offline === true
      ? 'is-warn'
      : problems.length > 0
        ? 'is-err'
        : 'is-ok'
  const pillLabel = ent.mode === 'invalid'
    ? t('wb.status.invalid')
    : ent.mode === 'file'
      ? t('wb.status.file')
      : ent.offline === true
        ? t('wb.status.offline')
        : problems.length > 0
          ? t('wb.status.issues')
          : t('wb.status.online')

  const runtimeAttention = status.agentRuntime !== undefined
    && describeAgentRuntime(status.agentRuntime, chinese).attention
  const pluginsList = Array.isArray(state.plugins) ? state.plugins : []
  const pluginsAttention = pluginsList.some(p => p.lastError !== undefined || isPluginActionRequired(p))
  const tabs: Array<{ id: WorkbenchTabId; label: string; count?: number; attention?: boolean }> = [
    { id: 'overview', label: t('wb.tab.overview') },
    { id: 'skills', label: t('wb.tab.skills'), count: state.skillsLoaded ? state.skills.length : undefined },
    { id: 'mcps', label: t('wb.tab.mcps'), count: state.mcpsLoaded ? state.mcps.length : undefined },
    { id: 'plugins', label: t('wb.tab.plugins'), count: state.pluginsLoaded ? pluginsList.length : undefined, attention: pluginsAttention },
    ...(ent.mode === 'server'
      ? [{ id: 'knowledge' as const, label: t('wb.tab.knowledge'), count: state.knowledgeAvailable ? state.knowledgeSpaces.length : undefined }]
      : []),
    ...(ent.mode === 'server'
      ? [{ id: 'quotas' as const, label: t('wb.tab.quotas'), count: state.quotasLoaded ? state.quotas.length : undefined }]
      : []),
    { id: 'client', label: t('wb.tab.client'), attention: runtimeAttention },
  ]

  return (
    <div className="dsh_wb_page">
      <div className="dsh_wb_scroll">
        <div className="dsh_wb_container">
          <header className="dsh_wb_header" data-window-drag>
            <div className="dsh_wb_heading">
              <h1 className="dsh_wb_title">{headerTitle}</h1>
              <div className="dsh_wb_meta">
                <span className={`dsh_wb_pill ${pillClass}`}>
                  <span className="dsh_wb_pillDot" aria-hidden="true" />
                  {pillLabel}
                </span>
                {ent.revision !== undefined && <span>{t('wb.rev', { n: ent.revision })}</span>}
                {ent.user !== undefined && (
                  <>
                    <span className="dsh_wb_metaSep" aria-hidden="true">·</span>
                    <span>{ent.user}</span>
                  </>
                )}
              </div>
            </div>
            <div className="dsh_wb_headerActions">
              {!state.sidebarPinned && (
                <button
                  type="button"
                  className="dsh_wb_btn"
                  onClick={onRepinToSidebar}
                >
                  <PinIcon size={14} />
                  <span>{t('wb.pinToSidebar')}</span>
                </button>
              )}
              {ent.mode === 'server' && (
                <button
                  type="button"
                  className="dsh_wb_btn is-primary"
                  disabled={busyAction !== null}
                  onClick={() => { void handleAction('sync') }}
                >
                  {busyAction === 'sync' ? t('wb.syncing') : t('wb.syncNow')}
                </button>
              )}
              <button
                type="button"
                className="dsh_wb_btn"
                disabled={busyAction !== null}
                onClick={() => { void handleAction('diagnostics') }}
              >
                {t('wb.exportDiag')}
              </button>
            </div>
          </header>

          <div className="dsh_wb_tabsRow">
            <div className="dsh_wb_tabs" role="tablist">
              {tabs.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeEnterpriseTab === tab.id ? 'true' : 'false'}
                  className={`dsh_wb_tab ${activeEnterpriseTab === tab.id ? 'is-active' : ''}`}
                  onClick={() => { onSelectTab(tab.id) }}
                >
                  <span>{tab.label}</span>
                  {tab.count !== undefined && <span className="dsh_wb_tabCount">{tab.count}</span>}
                  {tab.attention === true && <span className="dsh_wb_tabDot" aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>

          <div className="dsh_wb_content">
            {banner !== null && (
              <div className={`dsh_wb_notice ${banner.isError ? 'is-err' : 'is-ok'}`} role={banner.isError ? 'alert' : 'status'}>
                {banner.text}
              </div>
            )}
            {activeEnterpriseTab === 'overview' && (
              <OverviewTab
                status={status}
                skills={state.skills}
                skillsLoaded={state.skillsLoaded}
                mcps={state.mcps}
                mcpsLoaded={state.mcpsLoaded}
                plugins={pluginsList}
                pluginsLoaded={state.pluginsLoaded}
                quotas={state.quotas}
                quotasLoaded={state.quotasLoaded}
                quotasTimeZone={state.quotasTimeZone}
                account={state.account}
                accountLoading={state.accountLoading}
                accountError={state.accountError}
                knowledgeAvailable={state.knowledgeAvailable}
                knowledgeSpaces={state.knowledgeSpaces}
                chinese={chinese}
                t={t}
                onSelectTab={onSelectTab}
                onRevokeDevice={onRevokeDevice}
                onChangePassword={onChangePassword}
                bridge={bridge}
              />
            )}
            {activeEnterpriseTab === 'skills' && (
              <SkillsTab
                mode={ent.mode}
                skills={state.skills}
                submissions={state.skillSubmissions}
                loading={state.skillsLoading}
                error={state.skillsError}
                t={t}
                onRefresh={onLoadSkills}
                onToggleSkill={onToggleSkill}
                onSubmitSkill={onSubmitSkill}
                onWithdrawSkillSubmission={onWithdrawSkillSubmission}
                onOpenSkillChat={onOpenSkillChat}
              />
            )}
            {activeEnterpriseTab === 'mcps' && (
              <McpsTab
                mode={ent.mode}
                mcps={state.mcps}
                loading={state.mcpsLoading}
                error={state.mcpsError}
                t={t}
                onRefresh={onLoadMcps}
                onToggleMcp={onToggleMcp}
              />
            )}
            {activeEnterpriseTab === 'plugins' && (
              <PluginsTab
                mode={ent.mode}
                plugins={pluginsList}
                loading={Boolean(state.pluginsLoading)}
                error={state.pluginsError ?? null}
                t={t}
                onRefresh={onLoadPlugins ?? NOOP_REFRESH_PLUGINS}
                onInstallPlugin={onInstallPlugin ?? UNSUPPORTED_INSTALL_PLUGIN}
                onRemovePlugin={onRemovePlugin ?? UNSUPPORTED_REMOVE_PLUGIN}
                onInstallAllPending={onInstallAllPlugins ?? UNSUPPORTED_INSTALL_ALL_PLUGINS}
              />
            )}
            {activeEnterpriseTab === 'knowledge' && ent.mode === 'server' && (
              <KnowledgeTab
                available={state.knowledgeAvailable}
                syncing={state.knowledgeSyncing}
                authError={state.knowledgeAuthError}
                spaces={state.knowledgeSpaces}
                actions={knowledgeActions}
                onRefreshEnterprise={handleRefreshEnterprise}
                t={t}
              />
            )}
            {activeEnterpriseTab === 'quotas' && ent.mode === 'server' && (
              <QuotasTab
                quotas={state.quotas}
                timeZone={state.quotasTimeZone}
                loading={state.quotasLoading}
                error={state.quotasError}
                chinese={chinese}
                t={t}
                onRefresh={onLoadQuotas}
              />
            )}
            {activeEnterpriseTab === 'client' && (
              <EnterpriseClientSettingsTab
                useWorkbench={useWorkbench}
                t={t}
                isChinese={isChinese}
                onAction={handleAction}
                onRefreshStatus={onRefreshStatus}
                actionBusy={busyAction !== null}
                bridge={bridge}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
