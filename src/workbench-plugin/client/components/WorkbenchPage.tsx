import { useEffect, useRef, useState } from 'react'
import { describeAgentRuntime } from '../shared/agent-runtime-copy.ts'
import type { WorkbenchTabId } from '../bridge.ts'
import { EnterpriseBrandMark, PinIcon, WorkbenchNavIcon, type UseWorkbenchHook } from '../icons.tsx'
import type { CompanyMcpItem, CompanySkillItem, DesktopBridge, TranslateFn } from '../types.ts'
import { EnterpriseClientSettingsTab, PersonalDesktopPage } from './DesktopSettingsTab.tsx'
import { McpsTab } from './McpsTab.tsx'
import { OverviewTab } from './OverviewTab.tsx'
import { QuotasTab } from './QuotasTab.tsx'
import { SkillsTab } from './SkillsTab.tsx'

export interface WorkbenchPageProps {
  useWorkbench: UseWorkbenchHook
  t: TranslateFn
  isChinese: () => boolean
  onSelectTab: (tab: WorkbenchTabId) => void
  onRefreshStatus: () => Promise<void>
  onRepinToSidebar: () => void
  onLoadSkills: () => Promise<void>
  onLoadMcps: () => Promise<void>
  onLoadQuotas: () => Promise<void>
  onLoadAccount?: () => Promise<void>
  onRevokeDevice?: (id: string) => Promise<{ ok: boolean; error?: string }>
  onChangePassword?: (payload: { currentPassword: string; newPassword: string }) => Promise<{ ok: boolean; error?: string }>
  onSubmitSkill?: (payload: { skillId: string; title: string; description?: string; files: Record<string, string>; note?: string }) => Promise<{ ok: boolean; error?: string }>
  onToggleSkill: (skill: CompanySkillItem, installed: boolean) => Promise<{ saved: boolean; synced?: boolean; error?: string }>
  onToggleMcp: (mcp: CompanyMcpItem, installed: boolean) => Promise<{ saved: boolean; synced?: boolean; error?: string }>
  onEnterpriseAction: (action: 'sync' | 'diagnostics' | 'use-personal' | 'sign-out' | 'sign-out-confirmed') => Promise<{ ok: boolean; error?: string }>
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
  onLoadQuotas,
  onLoadAccount,
  onRevokeDevice,
  onChangePassword,
  onSubmitSkill,
  onToggleSkill,
  onToggleMcp,
  onEnterpriseAction,
  bridge,
}: WorkbenchPageProps) {
  const state = useWorkbench(s => s)
  const chinese = isChinese()
  const [actionBusy, setActionBusy] = useState(false)
  const [banner, setBanner] = useState<{ text: string; isError: boolean } | null>(null)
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

  const status = state.status
  if (status === null) {
    return (
      <div className="dsh_wb_page">
        <div className="dsh_wb_body">
          <div className="dsh_wb_empty">{state.statusError ?? 'Loading…'}</div>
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

  const activeEnterpriseTab: 'overview' | 'skills' | 'mcps' | 'quotas' | 'client' =
    state.activeTab === 'skills'
      || state.activeTab === 'mcps'
      || state.activeTab === 'client'
      || (state.activeTab === 'quotas' && ent.mode === 'server')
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

  const handleAction = async (action: 'sync' | 'diagnostics' | 'use-personal' | 'sign-out' | 'sign-out-confirmed'): Promise<void> => {
    setActionBusy(true)
    if (action === 'sync') setBanner({ text: t('wb.syncing'), isError: false })
    try {
      const result = await onEnterpriseAction(action)
      if (!result.ok) {
        setBanner({ text: result.error ?? 'Operation failed', isError: true })
        return
      }
      if (action === 'sync') {
        await onRefreshStatus()
        await Promise.all([onLoadSkills(), onLoadMcps(), onLoadQuotas(), onLoadAccount?.()])
        setBanner({ text: t('wb.syncDone'), isError: false })
      } else if (action === 'diagnostics') {
        setBanner({ text: t('wb.exportDone'), isError: false })
      } else {
        setBanner(null)
      }
    } catch (err) {
      setBanner({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setActionBusy(false)
    }
  }

  const runtimeAttention = status.agentRuntime !== undefined
    && describeAgentRuntime(status.agentRuntime, chinese).attention
  const tabs: Array<{ id: WorkbenchTabId; label: string; count?: number; attention?: boolean }> = [
    { id: 'overview', label: t('wb.tab.overview') },
    { id: 'skills', label: t('wb.tab.skills'), count: state.skillsLoaded ? state.skills.length : undefined },
    { id: 'mcps', label: t('wb.tab.mcps'), count: state.mcpsLoaded ? state.mcps.length : undefined },
    ...(ent.mode === 'server'
      ? [{ id: 'quotas' as const, label: t('wb.tab.quotas'), count: state.quotasLoaded ? state.quotas.length : undefined }]
      : []),
    { id: 'client', label: t('wb.tab.client'), attention: runtimeAttention },
  ]

  return (
    <div className="dsh_wb_page">
      <header className="dsh_wb_header">
        <div className="dsh_wb_titleWrap">
          <div className="dsh_wb_logoBox">
            {branding?.logoSvg !== undefined || branding?.appName !== undefined ? (
              <EnterpriseBrandMark size={24} useWorkbench={useWorkbench} />
            ) : (
              <WorkbenchNavIcon size={22} />
            )}
          </div>
          <div>
            <h1 className="dsh_wb_title">{headerTitle}</h1>
            <div className="dsh_wb_meta">
              <span className={`dsh_wb_pill ${pillClass}`}>
                <span className="dsh_wb_pillDot" aria-hidden="true" />
                {pillLabel}
              </span>
              {ent.revision !== undefined && <span>{t('wb.rev', { n: ent.revision })}</span>}
              {ent.user !== undefined && <span>{ent.user}</span>}
            </div>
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
              disabled={actionBusy}
              onClick={() => { void handleAction('sync') }}
            >
              {actionBusy ? t('wb.syncing') : t('wb.syncNow')}
            </button>
          )}
          <button
            type="button"
            className="dsh_wb_btn"
            disabled={actionBusy}
            onClick={() => { void handleAction('diagnostics') }}
          >
            {t('wb.exportDiag')}
          </button>
        </div>
      </header>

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

      <div className="dsh_wb_body">
        {banner !== null && (
          <div className="dsh_wb_inner" style={{ marginBottom: 14 }}>
            <div className={`dsh_wb_notice ${banner.isError ? 'is-err' : 'is-ok'}`} role={banner.isError ? 'alert' : 'status'}>
              {banner.text}
            </div>
          </div>
        )}
        {activeEnterpriseTab === 'overview' && (
          <OverviewTab
            status={status}
            skills={state.skills}
            skillsLoaded={state.skillsLoaded}
            mcps={state.mcps}
            mcpsLoaded={state.mcpsLoaded}
            quotas={state.quotas}
            quotasLoaded={state.quotasLoaded}
            quotasTimeZone={state.quotasTimeZone}
            account={state.account}
            accountLoading={state.accountLoading}
            accountError={state.accountError}
            chinese={chinese}
            t={t}
            onSelectTab={onSelectTab}
            onRevokeDevice={onRevokeDevice}
            onChangePassword={onChangePassword}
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
            onAction={action => handleAction(action)}
            onRefreshStatus={onRefreshStatus}
            actionBusy={actionBusy}
            bridge={bridge}
          />
        )}
      </div>
    </div>
  )
}
