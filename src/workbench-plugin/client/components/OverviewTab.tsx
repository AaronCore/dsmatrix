import { useState } from 'react'
import { formatDeniedTools } from '../shared/tool-labels.ts'
import { formatQuotaRuleLine } from '../shared/quota-format.ts'
import type { WorkbenchTabId } from '../bridge.ts'
import type { CompanyMcpItem, CompanyPluginItemView, CompanyQuotaItem, CompanySkillItem, ConnectionStatus, EnterpriseAccountOverview, TranslateFn, WorkbenchKnowledgeSpace } from '../types.ts'
import { isPluginActionRequired } from './PluginsTab.tsx'

export interface OverviewTabProps {
  status: ConnectionStatus
  skills: CompanySkillItem[]
  skillsLoaded: boolean
  mcps: CompanyMcpItem[]
  mcpsLoaded: boolean
  plugins?: CompanyPluginItemView[]
  pluginsLoaded?: boolean
  quotas: CompanyQuotaItem[]
  quotasLoaded: boolean
  quotasTimeZone: string
  account: EnterpriseAccountOverview | null
  accountLoading: boolean
  accountError?: string | null
  knowledgeAvailable?: boolean
  knowledgeSpaces?: WorkbenchKnowledgeSpace[]
  chinese: boolean
  t: TranslateFn
  onSelectTab: (tab: WorkbenchTabId) => void
  onRevokeDevice?: (id: string) => Promise<{ ok: boolean; error?: string }>
  onChangePassword?: (payload: { currentPassword: string; newPassword: string }) => Promise<{ ok: boolean; error?: string }>
}

function formatTime(value: number | string | undefined, chinese: boolean): string {
  if (value === undefined) return '—'
  try {
    return new Date(value).toLocaleString(chinese ? 'zh-CN' : 'en-US')
  } catch {
    return String(value)
  }
}

function formatPlatform(platform: string, arch: string): string {
  const os = platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : platform === 'linux' ? 'Linux' : platform
  return arch !== '' ? `${os} (${arch})` : os
}

function quotaRatio(q: CompanyQuotaItem): number {
  if (q.amount <= 0) return q.spent ? 100 : 0
  return Math.min(100, Math.round((q.used / q.amount) * 100))
}

function GaugeIcon() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 18a10 10 0 1 1 17 0" />
      <path d="m12 14 4-5" />
      <path d="M12 14h.01" />
    </svg>
  )
}

export function OverviewTab({
  status,
  skills,
  skillsLoaded,
  mcps,
  mcpsLoaded,
  plugins = [],
  pluginsLoaded = false,
  quotas,
  quotasLoaded,
  quotasTimeZone,
  account,
  accountLoading,
  accountError = null,
  knowledgeAvailable = false,
  knowledgeSpaces = [],
  chinese,
  t,
  onSelectTab,
  onRevokeDevice,
  onChangePassword,
}: OverviewTabProps) {
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [deviceNote, setDeviceNote] = useState<{ text: string; isError: boolean } | null>(null)

  const [pwdOpen, setPwdOpen] = useState(false)
  const [currentPwd, setCurrentPwd] = useState('')
  const [nextPwd, setNextPwd] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [pwdBusy, setPwdBusy] = useState(false)
  const [pwdNote, setPwdNote] = useState<{ text: string; isError: boolean } | null>(null)

  const ent = status.enterprise
  if (ent === undefined || ent.mode === 'personal') return null
  const problems = ent.problems ?? []
  const policy = ent.policy
  const models = Array.isArray(policy?.models) ? policy.models : []
  const deniedTools = Array.isArray(policy?.deniedTools) ? policy.deniedTools : []
  const deniedLabel = deniedTools.length > 0
    ? formatDeniedTools(deniedTools, chinese)
    : ''
  const safeQuotas = Array.isArray(quotas) ? quotas : []
  const safeSkills = Array.isArray(skills) ? skills : []
  const safeMcps = Array.isArray(mcps) ? mcps : []
  const safePlugins = Array.isArray(plugins) ? plugins : []
  const topQuotas = safeQuotas.slice(0, 3)

  const skillsInstalled = safeSkills.filter(s => s.installed).length
  const skillsRequired = safeSkills.filter(s => s.distribution === 'everyone' || s.distribution === 'profile').length
  const mcpsEnabled = safeMcps.filter(m => m.installed).length
  const mcpsEveryone = safeMcps.filter(m => m.distribution === 'everyone' || m.distribution === 'profile').length
  const pluginsInstalled = safePlugins.filter(p => p.installed).length
  const pluginsPending = safePlugins.filter(isPluginActionRequired).length
  const safeSpaces = Array.isArray(knowledgeSpaces) ? knowledgeSpaces : []
  const viewOnlySpaces = safeSpaces.filter(s => s.allowDownload === false).length
  const exhaustedCount = safeQuotas.filter(q => q.spent).length

  const canChangePassword = ent.mode === 'server' && account !== null && account.user?.hasPassword === true && onChangePassword !== undefined

  const handleRevoke = async (id: string): Promise<void> => {
    if (onRevokeDevice === undefined || revokingId !== null) return
    setRevokingId(id)
    setDeviceNote(null)
    try {
      const res = await onRevokeDevice(id)
      if (!res.ok) throw new Error(res.error ?? 'Failed to remove device')
      setDeviceNote({ text: t('wb.overview.deviceRevoked'), isError: false })
    } catch (error) {
      setDeviceNote({ text: error instanceof Error ? error.message : String(error), isError: true })
    } finally {
      setRevokingId(null)
    }
  }

  const handlePasswordSubmit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (onChangePassword === undefined || pwdBusy) return
    if (nextPwd !== confirmPwd) {
      setPwdNote({ text: t('wb.password.mismatch'), isError: true })
      return
    }
    if (nextPwd.length < 8 || nextPwd.length > 128 || !/[A-Za-z]/.test(nextPwd) || !/\d/.test(nextPwd)) {
      setPwdNote({ text: t('wb.password.tooShort'), isError: true })
      return
    }
    setPwdBusy(true)
    setPwdNote(null)
    try {
      const res = await onChangePassword({ currentPassword: currentPwd, newPassword: nextPwd })
      if (!res.ok) throw new Error(res.error ?? 'Password change failed')
      setCurrentPwd('')
      setNextPwd('')
      setConfirmPwd('')
      setPwdOpen(false)
      setPwdNote({ text: t('wb.password.changedOk'), isError: false })
    } catch (error) {
      setPwdNote({ text: error instanceof Error ? error.message : String(error), isError: true })
    } finally {
      setPwdBusy(false)
    }
  }

  return (
    <div className="dsh_wb_inner">
      {problems.length > 0 && (
        <div className="dsh_wb_notice is-err" role="alert">
          {problems.join(chinese ? '；' : '; ')}
        </div>
      )}

      <div className="dsh_wb_kpiGrid">
        <button type="button" className="dsh_wb_kpiCard is-clickable" onClick={() => { onSelectTab('skills') }}>
          <span className="dsh_wb_kpiLabel">{t('wb.kpi.skills')}</span>
          <span className="dsh_wb_kpiVal">{skillsLoaded ? String(skills.length) : '—'}</span>
          <span className="dsh_wb_kpiSub">
            {skillsLoaded
              ? t('wb.kpi.skillsSub', { installed: skillsInstalled, everyone: skillsRequired })
              : t('wb.kpi.loading')}
          </span>
        </button>

        <button type="button" className="dsh_wb_kpiCard is-clickable" onClick={() => { onSelectTab('mcps') }}>
          <span className="dsh_wb_kpiLabel">{t('wb.kpi.mcps')}</span>
          <span className="dsh_wb_kpiVal">{mcpsLoaded ? String(mcps.length) : '—'}</span>
          <span className="dsh_wb_kpiSub">
            {mcpsLoaded
              ? t('wb.kpi.mcpsSub', { enabled: mcpsEnabled, everyone: mcpsEveryone })
              : t('wb.kpi.loading')}
          </span>
        </button>

        <button type="button" className="dsh_wb_kpiCard is-clickable" onClick={() => { onSelectTab('plugins') }}>
          <span className="dsh_wb_kpiLabel">{t('wb.kpi.plugins')}</span>
          <span className="dsh_wb_kpiVal">{pluginsLoaded ? String(safePlugins.length) : '—'}</span>
          <span className="dsh_wb_kpiSub">
            {!pluginsLoaded
              ? t('wb.kpi.loading')
              : pluginsPending > 0
                ? t('wb.kpi.pluginsPending', { installed: pluginsInstalled, pending: pluginsPending })
                : t('wb.kpi.pluginsSub', { installed: pluginsInstalled })}
          </span>
        </button>

        {ent.mode === 'server' && (
          <button type="button" className="dsh_wb_kpiCard is-clickable" onClick={() => { onSelectTab('knowledge') }}>
            <span className="dsh_wb_kpiLabel">{t('wb.kpi.knowledge')}</span>
            <span className="dsh_wb_kpiVal">{knowledgeAvailable ? String(safeSpaces.length) : '—'}</span>
            <span className="dsh_wb_kpiSub">
              {!knowledgeAvailable
                ? t('wb.kpi.knowledgeUnavailable')
                : safeSpaces.length === 0
                  ? t('wb.kpi.knowledgeEmpty')
                  : viewOnlySpaces > 0
                    ? t('wb.kpi.knowledgeViewOnly', { total: safeSpaces.length, viewOnly: viewOnlySpaces })
                    : t('wb.kpi.knowledgeSub', { total: safeSpaces.length })}
            </span>
          </button>
        )}

        <div className="dsh_wb_kpiCard">
          <span className="dsh_wb_kpiLabel">{t('wb.kpi.models')}</span>
          <span className="dsh_wb_kpiVal">{models.length > 0 ? String(models.length) : '—'}</span>
          <span className="dsh_wb_kpiSub">
            {policy?.defaultModel !== undefined
              ? t('wb.kpi.modelsSub', { model: policy.defaultModel })
              : t(models.length > 0 ? 'wb.kpi.noDefaultModel' : 'wb.overview.noModels')}
          </span>
        </div>

        <button
          type="button"
          className={`dsh_wb_kpiCard ${ent.mode === 'server' ? 'is-clickable' : ''}`}
          onClick={() => { if (ent.mode === 'server') onSelectTab('quotas') }}
        >
          <span className="dsh_wb_kpiLabel">{t('wb.kpi.quotas')}</span>
          <span className="dsh_wb_kpiVal">
            {ent.mode === 'server' ? (quotasLoaded ? String(quotas.length) : '—') : '0'}
          </span>
          <span className="dsh_wb_kpiSub">
            {ent.mode !== 'server' || (quotasLoaded && quotas.length === 0)
              ? t('wb.kpi.unlimited')
              : !quotasLoaded
                ? t('wb.kpi.loading')
                : exhaustedCount > 0
                  ? t('wb.kpi.quotasExhausted', { n: exhaustedCount })
                  : t('wb.kpi.quotasSub', { total: quotas.length })}
          </span>
        </button>
      </div>

      <div className="dsh_wb_splitGrid">
        <section className="dsh_wb_card">
          <div className="dsh_wb_cardHead">
            <h2 className="dsh_wb_cardTitle">{t('wb.overview.policyConnCard')}</h2>
            <span className="dsh_wb_badge">{ent.organization ?? t('wb.defaultOrg')}</span>
          </div>
          <dl className="dsh_wb_facts">
            {ent.mode === 'server' && (
              <>
                <dt>{t('wb.overview.profiles')}</dt>
                <dd>
                  {account !== null && account.profiles.length > 0 ? (
                    <div className="dsh_wb_chips">
                      {account.profiles.map(p => (
                        <span key={p.id} className="dsh_wb_chip">{p.name}</span>
                      ))}
                    </div>
                  ) : accountLoading
                    ? t('wb.kpi.loading')
                    : accountError !== null
                      ? <span className="is-err">{t('wb.overview.accountLoadFailed', { error: accountError })}</span>
                      : t('wb.overview.noProfiles')}
                </dd>
              </>
            )}
            {policy?.defaultModel !== undefined && (
              <>
                <dt>{t('wb.overview.defaultModel')}</dt>
                <dd>{policy.defaultModel}</dd>
              </>
            )}
            <dt>{t('wb.overview.models')}</dt>
            <dd>
              {models.length > 0 ? (
                <div className="dsh_wb_chips">
                  {models.map(m => <span key={m} className="dsh_wb_chip">{m}</span>)}
                </div>
              ) : t('wb.overview.noModels')}
            </dd>
            <dt>{t('wb.overview.webSearch')}</dt>
            <dd>{t('wb.overview.webSearchUnavailable')}</dd>
            <dt>{t('wb.overview.deniedTools')}</dt>
            <dd>
              {deniedLabel !== '' ? (
                <div className="dsh_wb_chips">
                  <span className="dsh_wb_chip is-warn">{deniedLabel}</span>
                </div>
              ) : t('wb.overview.none')}
            </dd>
          </dl>

          <details className="dsh_wb_details">
            <summary className="dsh_wb_detailsSummary">
              {t('wb.overview.techDetails')}
            </summary>
            <dl className="dsh_wb_facts">
              <dt>{t('wb.overview.mode')}</dt>
              <dd>{ent.mode === 'file' ? t('wb.overview.modeFile') : t('wb.overview.modeServer')}</dd>
              {ent.revision !== undefined && (
                <>
                  <dt>{t('wb.overview.policyCard')}</dt>
                  <dd>{t('wb.rev', { n: ent.revision })}</dd>
                </>
              )}
              {ent.lastCheckedAt !== undefined && (
                <>
                  <dt>{t('wb.overview.lastCheck')}</dt>
                  <dd>{formatTime(ent.lastCheckedAt, chinese)}</dd>
                </>
              )}
              {ent.managedFile !== undefined && (
                <>
                  <dt>{t('wb.overview.managedFile')}</dt>
                  <dd className="dsh_wb_mono">{ent.managedFile}</dd>
                </>
              )}
            </dl>
          </details>
        </section>

        <section className="dsh_wb_card">
          <div className="dsh_wb_cardHead">
            <h2 className="dsh_wb_cardTitle">{t('wb.overview.quotaCard')}</h2>
            {ent.mode === 'server' && (
              <button type="button" className="dsh_wb_btn" onClick={() => { onSelectTab('quotas') }}>
                {t('wb.overview.viewAllQuotas')}
              </button>
            )}
          </div>
          {topQuotas.length === 0 ? (
            <div className="dsh_wb_emptyBox">
              <div className="dsh_wb_emptyIcon"><GaugeIcon /></div>
              <div className="dsh_wb_groupLabel">{t('wb.quotas.emptyTitle')}</div>
              <p className="dsh_wb_cardDesc">{t('wb.quotas.emptyDesc')}</p>
            </div>
          ) : (
            <div className="dsh_wb_quotaList">
              {topQuotas.map((q) => {
                const pct = quotaRatio(q)
                const line = formatQuotaRuleLine(q, quotasTimeZone, !chinese)
                const fillTone = q.spent || pct >= 100 ? 'is-err' : pct >= 80 ? 'is-warn' : ''
                return (
                  <div key={q.id} className="dsh_wb_quotaItem">
                    <div className="dsh_wb_cardHead">
                      <span className="dsh_wb_quotaTitle">{line.title}</span>
                      <span className="dsh_wb_quotaPct">{pct}%</span>
                    </div>
                    <div className="dsh_wb_progressTrack">
                      <div className={`dsh_wb_progressFill ${fillTone}`} style={{ width: `${String(pct)}%` }} />
                    </div>
                    <span className="dsh_wb_cardDesc">{line.detail}</span>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>

      {ent.mode === 'server' && account === null && !accountLoading && accountError !== null && (
        <div className="dsh_wb_notice is-err" role="status">
          {t('wb.overview.accountLoadFailed', { error: accountError })}
        </div>
      )}

      {ent.mode === 'server' && account !== null && (
        <div className="dsh_wb_splitGrid">
          <section className="dsh_wb_card">
            <div className="dsh_wb_cardHead">
              <h2 className="dsh_wb_cardTitle">{t('wb.overview.devicesCard')}</h2>
              <span className="dsh_wb_badge">
                {account.deviceLimit.max > 0
                  ? t('wb.overview.devicesLimit', { count: account.devices.length, max: account.deviceLimit.max })
                  : t('wb.overview.devicesUnlimited', { count: account.devices.length })}
              </span>
            </div>
            {deviceNote !== null && (
              <div className={`dsh_wb_notice is-compact ${deviceNote.isError ? 'is-err' : 'is-ok'}`}>
                {deviceNote.text}
              </div>
            )}
            <div className="dsh_wb_subList">
              {account.devices.map((dev) => (
                <div key={dev.id} className="dsh_wb_subRow">
                  <div className="dsh_wb_subRowMain">
                    <div className="dsh_wb_subRowTitle">
                      <span>{dev.hostname || dev.id}</span>
                      {dev.current && <span className="dsh_wb_badge is-ok">{t('wb.overview.deviceCurrent')}</span>}
                    </div>
                    <div className="dsh_wb_cardDesc">
                      {formatPlatform(dev.platform, dev.arch)}
                      {dev.clientVersion !== '' ? ` · v${dev.clientVersion}` : ''}
                      {' · '}
                      {t('wb.overview.deviceLastSeen', { time: formatTime(dev.lastSeenAt, chinese) })}
                    </div>
                  </div>
                  {!dev.current && onRevokeDevice !== undefined && (
                    <button
                      type="button"
                      className="dsh_wb_btn is-danger"
                      disabled={revokingId !== null}
                      onClick={() => { void handleRevoke(dev.id) }}
                    >
                      {revokingId === dev.id ? t('wb.overview.deviceRevoking') : t('wb.overview.deviceRevoke')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="dsh_wb_card">
            <div className="dsh_wb_cardHead">
              <h2 className="dsh_wb_cardTitle">{t('wb.password.cardTitle')}</h2>
              {canChangePassword && !pwdOpen && (
                <button type="button" className="dsh_wb_btn" onClick={() => { setPwdOpen(true); setPwdNote(null) }}>
                  {t('wb.password.changeBtn')}
                </button>
              )}
            </div>
            {pwdNote !== null && (
              <div className={`dsh_wb_notice is-compact ${pwdNote.isError ? 'is-err' : 'is-ok'}`}>
                {pwdNote.text}
              </div>
            )}
            {!canChangePassword ? (
              <p className="dsh_wb_cardDesc">{t('wb.password.ssoOnlyNote')}</p>
            ) : !pwdOpen ? (
              <p className="dsh_wb_cardDesc">{t('wb.password.hint')}</p>
            ) : (
              <form onSubmit={(event) => { void handlePasswordSubmit(event) }} className="dsh_wb_formStack">
                <input
                  type="password"
                  className="dsh_wb_input"
                  autoComplete="current-password"
                  placeholder={t('wb.password.current')}
                  value={currentPwd}
                  onChange={(event) => { setCurrentPwd(event.target.value) }}
                  required
                />
                <input
                  type="password"
                  className="dsh_wb_input"
                  autoComplete="new-password"
                  placeholder={t('wb.password.next')}
                  value={nextPwd}
                  onChange={(event) => { setNextPwd(event.target.value) }}
                  required
                />
                <input
                  type="password"
                  className="dsh_wb_input"
                  autoComplete="new-password"
                  placeholder={t('wb.password.confirm')}
                  value={confirmPwd}
                  onChange={(event) => { setConfirmPwd(event.target.value) }}
                  required
                />
                <p className="dsh_wb_cardDesc">{t('wb.password.hint')}</p>
                <div className="dsh_wb_actionRow">
                  <button type="button" className="dsh_wb_btn" disabled={pwdBusy} onClick={() => { setPwdOpen(false); setPwdNote(null) }}>
                    {t('wb.password.cancelBtn')}
                  </button>
                  <button type="submit" className="dsh_wb_btn is-primary" disabled={pwdBusy}>
                    {pwdBusy ? t('wb.password.saving') : t('wb.password.submitBtn')}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
