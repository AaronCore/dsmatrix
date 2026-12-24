import { useEffect, useState } from 'react'
import type {
  DesktopBridge,
  LocalSecurityGuardrailsView,
  SecurityGuardEventView,
  SecurityGuardStateView,
  TranslateFn,
} from '../types.ts'

export interface SecurityGuardrailsSectionProps {
  mode: 'enterprise' | 'personal'
  compact?: boolean
  chinese: boolean
  t: TranslateFn
  bridge?: DesktopBridge
}

function formatEventTime(iso: string, chinese: boolean): string {
  try {
    return new Date(iso).toLocaleString(chinese ? 'zh-CN' : 'en-US')
  } catch {
    return iso
  }
}

function actionTone(action: SecurityGuardEventView['action']): string {
  if (action === 'security.blocked') return 'is-err'
  if (action === 'security.redacted' || action === 'security.prompted') return 'is-warn'
  return ''
}

function actionLabel(action: SecurityGuardEventView['action'], t: TranslateFn): string {
  if (action === 'security.blocked') return t('sec.events.blocked')
  if (action === 'security.redacted') return t('sec.events.redacted')
  if (action === 'security.detected') return t('sec.events.detected')
  if (action === 'security.prompted') return t('sec.events.prompted')
  return t('sec.events.dropped')
}

function dlpActionLabel(action: 'audit' | 'redact' | 'block' | undefined, t: TranslateFn): string {
  if (action === 'block') return t('sec.action.block')
  if (action === 'redact') return t('sec.action.redact')
  return t('sec.action.audit')
}

function tierLabel(tier: 'relaxed' | 'standard' | 'strict' | undefined, t: TranslateFn): string {
  if (tier === 'strict') return t('sec.tier.strict')
  if (tier === 'relaxed') return t('sec.tier.relaxed')
  return t('sec.tier.standard')
}

function boundaryLabel(mode: 'workspace' | 'allowlisted-roots' | 'host' | undefined, t: TranslateFn): string {
  if (mode === 'workspace') return t('sec.boundary.workspace')
  if (mode === 'allowlisted-roots') return t('sec.boundary.allowlisted-roots')
  return t('sec.boundary.host')
}

export function SecurityGuardrailsSection({
  mode,
  compact = false,
  chinese,
  t,
  bridge,
}: SecurityGuardrailsSectionProps) {
  const securityBridge = bridge?.security
  const [state, setState] = useState<SecurityGuardStateView | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null)

  const refresh = async (): Promise<void> => {
    if (securityBridge === undefined) return
    setLoading(true)
    try {
      const next = await securityBridge.getState()
      setState(next)
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), isError: true })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (securityBridge === undefined) return
    let cancelled = false
    setLoading(true)
    void securityBridge.getState().then((next) => {
      if (!cancelled) setState(next)
    }).catch((error: unknown) => {
      if (!cancelled) setNotice({ text: error instanceof Error ? error.message : String(error), isError: true })
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [securityBridge])

  if (securityBridge === undefined) return null

  const handleToggle = async (key: keyof LocalSecurityGuardrailsView): Promise<void> => {
    if (busyKey !== null || state === null || state.locked) return
    const nextVal = !state.localGuardrails[key]
    setBusyKey(key)
    setNotice(null)
    try {
      const res = await securityBridge.updateLocal({ [key]: nextVal })
      if (!res.ok) throw new Error(res.error ?? 'Failed to update security guardrail')
      setState({
        enterprise: res.enterprise,
        locked: res.locked,
        localGuardrails: res.localGuardrails,
        effectivePolicy: res.effectivePolicy,
        gatewayDlpSummary: res.gatewayDlpSummary,
        recentEvents: res.recentEvents,
      })
      setNotice({ text: t('sec.saved'), isError: false })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), isError: true })
    } finally {
      setBusyKey(null)
    }
  }

  const handleClearAudit = async (): Promise<void> => {
    if (busyKey !== null) return
    setBusyKey('clear-audit')
    setNotice(null)
    try {
      const res = await securityBridge.clearLocalAudit()
      if (!res.ok) throw new Error(res.error ?? 'Failed to clear local logs')
      setNotice({ text: t('sec.clearedLocalAudit', { n: res.removed ?? 0 }), isError: false })
      await refresh()
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), isError: true })
    } finally {
      setBusyKey(null)
    }
  }

  const handleCopyEventId = async (eventId: string): Promise<void> => {
    try {
      await navigator.clipboard?.writeText(eventId)
      setNotice({ text: t('sec.events.copied', { id: eventId }), isError: false })
    } catch {
      setNotice({ text: eventId, isError: false })
    }
  }

  const events = (state?.recentEvents ?? []).slice(0, compact ? 5 : 15)

  if (mode === 'enterprise') {
    const policy = state?.effectivePolicy
    const gw = state?.gatewayDlpSummary
    const categories = policy?.commands?.categories ?? {}
    let blockedCats = 0
    let promptedCats = 0
    for (const item of Object.values(categories)) {
      if (item?.effect === 'deny') blockedCats += 1
      else if (item?.effect === 'prompt') promptedCats += 1
    }
    const lockouts: string[] = []
    if (policy?.disablePtcNodeApi === true) lockouts.push(t('sec.lockout.ptc'))
    if (policy?.disallowDangerFullAccess === true) lockouts.push(t('sec.lockout.dangerFull'))

    return (
      <section className="dsh_wb_card">
        <div className="dsh_wb_cardHead">
          <h2 className="dsh_wb_cardTitle">{t('sec.title')}</h2>
          <div className="dsh_wb_chips">
            <span className={`dsh_wb_badge ${gw?.enabled === true ? 'is-ok' : ''}`}>
              {t('sec.sourceGatewayHard')}
              {gw?.enabled === true ? ` · ${dlpActionLabel(gw.action, t)}` : ''}
            </span>
            <span className="dsh_wb_badge">
              {t('sec.sourceEnterpriseSoft')} · {tierLabel(policy?.profile, t)}
            </span>
            {state?.locked === true && (
              <span className="dsh_wb_badge is-warn">{t('sec.lockedBadge')}</span>
            )}
          </div>
        </div>
        <p className="dsh_wb_cardDesc">{t('sec.enterpriseDesc')}</p>

        {state !== null && (
          <dl className="dsh_wb_facts">
            <dt>{t('sec.fact.gatewayDlp')}</dt>
            <dd>
              {gw?.enabled === true
                ? t('sec.gatewayEnabled', { action: dlpActionLabel(gw.action, t) })
                : t('sec.gatewayDisabled')}
            </dd>
            <dt>{t('sec.fact.clientProfile')}</dt>
            <dd>{tierLabel(policy?.profile, t)}</dd>
            <dt>{t('sec.fact.fileProtect')}</dt>
            <dd>
              {policy?.files?.protectSensitiveRead !== false
                ? t('sec.file.detail', { boundary: boundaryLabel(policy?.files?.boundary?.mode, t) })
                : t('sec.state.off')}
            </dd>
            <dt>{t('sec.fact.commandProtect')}</dt>
            <dd>
              {policy?.commands?.enabled !== false
                ? t('sec.cmd.detail', { blocked: blockedCats, prompted: promptedCats })
                : t('sec.state.off')}
            </dd>
            <dt>{t('sec.fact.clientDlp')}</dt>
            <dd>
              {policy?.dlp?.enabled !== false
                ? `${t('sec.state.on')} · ${dlpActionLabel(policy?.dlp?.action, t)}`
                : t('sec.state.off')}
            </dd>
            <dt>{t('sec.fact.runtimeLockouts')}</dt>
            <dd>
              {lockouts.length > 0 ? (
                <div className="dsh_wb_chips">
                  {lockouts.map(item => <span key={item} className="dsh_wb_chip">{item}</span>)}
                </div>
              ) : t('wb.overview.none')}
            </dd>
          </dl>
        )}

        <div className="dsh_wb_sectionDivider" />
        <div className="dsh_wb_cardHead">
          <div className="dsh_wb_subhead">{t('sec.events.title')}</div>
          <div className="dsh_wb_groupControl">
            <button
              type="button"
              className="dsh_wb_btn"
              disabled={loading || busyKey !== null}
              onClick={() => { void refresh() }}
            >
              {t('wb.refresh')}
            </button>
            <button
              type="button"
              className="dsh_wb_btn"
              disabled={busyKey !== null}
              onClick={() => { void handleClearAudit() }}
            >
              {busyKey === 'clear-audit' ? t('sec.clearingLocalAudit') : t('sec.clearLocalAudit')}
            </button>
          </div>
        </div>
        <p className="dsh_wb_caption dsh_wb_captionFlat">{t('sec.clearLocalAuditEnterpriseNote')}</p>

        {notice !== null && (
          <div className={`dsh_wb_notice is-compact ${notice.isError ? 'is-err' : 'is-ok'}`} role="status">
            {notice.text}
          </div>
        )}

        {events.length === 0 ? (
          <p className="dsh_wb_cardDesc">{t('sec.events.empty')}</p>
        ) : (
          <div className="dsh_wb_subList">
            {events.map((ev) => (
              <div key={ev.eventId} className="dsh_wb_subRow">
                <div className="dsh_wb_subRowMain">
                  <div className="dsh_wb_subRowTitle">
                    <span className={`dsh_wb_badge ${actionTone(ev.action)}`}>{actionLabel(ev.action, t)}</span>
                    <span className="dsh_wb_mono">{ev.ruleId}</span>
                    {ev.tool !== undefined && <span className="dsh_wb_chip">{ev.tool}</span>}
                  </div>
                  <div className="dsh_wb_cardDesc">
                    {formatEventTime(ev.at, chinese)}
                    {ev.targetType !== undefined ? ` · ${ev.targetType}` : ''}
                    {` · ${ev.eventId}`}
                  </div>
                </div>
                <button
                  type="button"
                  className="dsh_wb_btn"
                  onClick={() => { void handleCopyEventId(ev.eventId) }}
                >
                  {t('sec.events.copyId')}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    )
  }

  const switches: Array<{
    key: keyof LocalSecurityGuardrailsView
    labelKey: string
    hintKey: string
  }> = [
    {
      key: 'protectSensitiveRead',
      labelKey: 'sec.sw.protectSensitiveRead',
      hintKey: 'sec.sw.protectSensitiveReadHint',
    },
    {
      key: 'blockDangerousCommands',
      labelKey: 'sec.sw.blockDangerousCommands',
      hintKey: 'sec.sw.blockDangerousCommandsHint',
    },
    {
      key: 'preventSecretLeakage',
      labelKey: 'sec.sw.preventSecretLeakage',
      hintKey: 'sec.sw.preventSecretLeakageHint',
    },
    {
      key: 'promptRemotePlaintextHttp',
      labelKey: 'sec.sw.promptRemotePlaintextHttp',
      hintKey: 'sec.sw.promptRemotePlaintextHttpHint',
    },
  ]

  return (
    <div className="dsh_wb_group">
      <h2 className="dsh_wb_groupTitle">
        <span>{t('sec.title')}</span>
        <span className="dsh_wb_badge">{t('sec.sourcePersonalSoft')}</span>
      </h2>
      <div className="dsh_wb_groupCard">
        <div className="dsh_wb_groupRow is-col">
          <div className="dsh_wb_groupHint">{t('sec.personalDesc')}</div>
          {switches.map(({ key, labelKey, hintKey }) => {
            const checked = state?.localGuardrails[key] === true
            const labelId = `dsh_wb_sec_${key}`
            return (
              <div key={key} className="dsh_wb_flatRow">
                <div className="dsh_wb_groupMain">
                  <div id={labelId} className="dsh_wb_groupLabel">{t(labelKey)}</div>
                  <div className="dsh_wb_groupHint">{t(hintKey)}</div>
                </div>
                <div className="dsh_wb_groupControl">
                  <button
                    type="button"
                    role="switch"
                    aria-labelledby={labelId}
                    aria-checked={checked ? 'true' : 'false'}
                    className="dsh_wb_toggle"
                    disabled={state === null || busyKey !== null || state.locked}
                    onClick={() => { void handleToggle(key) }}
                  />
                </div>
              </div>
            )
          })}

          {notice !== null && (
            <div className={`dsh_wb_notice is-compact ${notice.isError ? 'is-err' : 'is-ok'}`} role="status">
              {notice.text}
            </div>
          )}

          <div className="dsh_wb_sectionDivider" />
          <div className="dsh_wb_groupRowInner">
            <div className="dsh_wb_groupLabel">{t('sec.events.title')}</div>
            <div className="dsh_wb_groupControl">
              <button
                type="button"
                className="dsh_wb_btn"
                disabled={loading || busyKey !== null}
                onClick={() => { void refresh() }}
              >
                {t('wb.refresh')}
              </button>
              <button
                type="button"
                className="dsh_wb_btn"
                disabled={busyKey !== null}
                onClick={() => { void handleClearAudit() }}
              >
                {busyKey === 'clear-audit' ? t('sec.clearingLocalAudit') : t('sec.clearLocalAudit')}
              </button>
            </div>
          </div>

          {events.length === 0 ? (
            <div className="dsh_wb_groupHint">{t('sec.events.empty')}</div>
          ) : (
            <div className="dsh_wb_subList">
              {events.map((ev) => (
                <div key={ev.eventId} className="dsh_wb_subRow">
                  <div className="dsh_wb_subRowMain">
                    <div className="dsh_wb_subRowTitle">
                      <span className={`dsh_wb_badge ${actionTone(ev.action)}`}>{actionLabel(ev.action, t)}</span>
                      <span className="dsh_wb_mono">{ev.ruleId}</span>
                      {ev.tool !== undefined && <span className="dsh_wb_chip">{ev.tool}</span>}
                    </div>
                    <div className="dsh_wb_groupHint">
                      {formatEventTime(ev.at, chinese)}
                      {ev.targetType !== undefined ? ` · ${ev.targetType}` : ''}
                      {` · ${ev.eventId}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="dsh_wb_btn"
                    onClick={() => { void handleCopyEventId(ev.eventId) }}
                  >
                    {t('sec.events.copyId')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
