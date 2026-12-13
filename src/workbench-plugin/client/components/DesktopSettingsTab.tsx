import { useEffect, useMemo, useRef, useState } from 'react'
import { describeAgentRuntime } from '../../../main/agent-runtime-copy.ts'
import { formatMarketInstallationStatus } from '../../../main/market-status-copy.ts'
import { renderReleaseNotes } from '../../../main/release-notes.ts'
import type { WorkbenchTabId } from '../bridge.ts'
import { DesktopMonitorIcon, PinIcon, type UseWorkbenchHook } from '../icons.tsx'
import type { ConnectionStatus, DesktopBridge, SmartRuntimeId, TranslateFn, UpdateState } from '../types.ts'
import { AgentRuntimeSection } from './AgentRuntimeSection.tsx'

export interface DesktopSettingsTabProps {
  useWorkbench: UseWorkbenchHook
  t: TranslateFn
  isChinese: () => boolean
  close?: () => void
  onOpenWorkbench: () => void
  onRefreshStatus: () => Promise<void>
  bridge: DesktopBridge
}

export interface EnterpriseClientSettingsTabProps {
  useWorkbench: UseWorkbenchHook
  t: TranslateFn
  isChinese: () => boolean
  onAction: (action: 'use-personal' | 'sign-out') => Promise<void>
  onRefreshStatus: () => Promise<void>
  actionBusy: boolean
  bridge: DesktopBridge
}

export interface PersonalDesktopPageProps {
  useWorkbench: UseWorkbenchHook
  t: TranslateFn
  isChinese: () => boolean
  activeTab: WorkbenchTabId
  onSelectTab: (tab: WorkbenchTabId) => void
  onRefreshStatus: () => Promise<void>
  onRepinToSidebar: () => void
  bridge: DesktopBridge
}

const ALL_SMART_RUNTIMES: readonly SmartRuntimeId[] = ['bundled', 'probe', 'installed', 'npx']

function sourceLabel(status: ConnectionStatus, chinese: boolean): string {
  if (status.mode === 'probe') return chinese ? '本机已运行' : 'Already running'
  if (status.mode === 'connect') return chinese ? '自定义地址' : 'Custom address'
  const versionSuffix = status.installedDshVersion ? ` v${status.installedDshVersion}` : ''
  if (status.runtimeSource === 'installed') {
    return (chinese ? '客户端启动·本机已安装' : 'Client-started · installed') + versionSuffix
  }
  if (status.runtimeSource === 'npx') {
    return (chinese ? '客户端启动·npx 缓存' : 'Client-started · npx cache') + versionSuffix
  }
  if (status.runtimeSource === 'bundled') {
    return chinese ? '客户端启动·客户端内置' : 'Client-started · bundled'
  }
  return chinese ? '客户端启动' : 'Client-started'
}

function formatConnectionStatusLine(status: ConnectionStatus, chinese: boolean): string {
  const modeLabel = sourceLabel(status, chinese)
  const target = status.targetUrl.replace(/[?#].*$/, '') || (chinese ? '（未就绪）' : '(not ready)')
  const pid = status.childPid ? ` · PID ${status.childPid}` : ''
  const err = status.lastError ? ` · ${status.lastError}` : ''
  const outdated = status.mode === 'local' && status.npxCacheOutdated
    ? (chinese ? ' · npx 缓存低于内置' : ' · npx cache is older than the bundled runtime')
      + (status.dshVersion ? ` v${status.dshVersion}` : '')
      + (chinese ? '，重新运行 npx 可更新' : '; re-run npx to update it')
    : ''
  return `${modeLabel} → ${target}${pid}${err}${outdated}`
}

function updateSummaryText(state: UpdateState | null, t: TranslateFn): string {
  if (state === null) return ''
  switch (state.phase) {
    case 'checking':
      return t('set.update.checking')
    case 'available':
      return t('set.update.available', { ver: state.info?.availableVersion ?? '' })
    case 'downloading':
      return t('set.update.downloading', { pct: Math.round(state.progress?.percent ?? 0) })
    case 'downloaded':
      return t('set.update.downloaded', { ver: state.info?.availableVersion ?? '' })
    case 'installing':
    case 'restartRequired':
      return t('set.update.installing')
    case 'upToDate':
      return t('set.update.upToDate')
    case 'error':
      return state.error ?? 'Update failed'
    case 'idle':
    case 'unsupportedPlatform':
      return ''
  }
}

function NetworkProxySection({
  status,
  t,
  bridge,
  onRefreshStatus,
}: {
  status: ConnectionStatus
  t: TranslateFn
  bridge: DesktopBridge
  onRefreshStatus: () => Promise<void>
}) {
  const baselineMode = status.networkProxyMode ?? 'system'
  const baselineUrl = status.networkProxyUrl ?? ''
  const [mode, setMode] = useState<'system' | 'direct' | 'custom'>(baselineMode)
  const [url, setUrl] = useState(baselineUrl)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; isError: boolean } | null>(null)
  const prevModeRef = useRef(baselineMode)
  const prevUrlRef = useRef(baselineUrl)

  useEffect(() => {
    if (prevModeRef.current !== baselineMode) {
      prevModeRef.current = baselineMode
      setMode(baselineMode)
    }
  }, [baselineMode])

  useEffect(() => {
    if (prevUrlRef.current !== baselineUrl) {
      prevUrlRef.current = baselineUrl
      setUrl(baselineUrl)
    }
  }, [baselineUrl])

  if (typeof bridge.connection.setNetworkProxy !== 'function') return null

  const save = async (nextMode: 'system' | 'direct' | 'custom', nextUrl?: string): Promise<void> => {
    if (busy || typeof bridge.connection.setNetworkProxy !== 'function') return
    setBusy(true)
    setNote(null)
    try {
      const res = await bridge.connection.setNetworkProxy({ mode: nextMode, ...nextUrl !== undefined && { url: nextUrl } })
      if (!res.saved) throw new Error(res.error ?? 'Failed to save proxy')
      setNote({ text: t('set.proxy.saved'), isError: false })
      await onRefreshStatus()
    } catch (error) {
      setMode(baselineMode)
      setUrl(baselineUrl)
      setNote({ text: error instanceof Error ? error.message : String(error), isError: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dsh_wb_group">
      <h3 className="dsh_wb_groupTitle">{t('set.proxy.title')}</h3>
      <div className="dsh_wb_groupCard">
        <div className="dsh_wb_cardSection">
          <p className="dsh_wb_caption" style={{ marginBottom: 10 }}>{t('set.proxy.hint')}</p>
          <div className="dsh_wb_seg" role="radiogroup" aria-label={t('set.proxy.title')}>
            {([
              ['system', 'set.proxy.system'],
              ['direct', 'set.proxy.direct'],
              ['custom', 'set.proxy.custom'],
            ] as const).map(([value, labelKey]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value ? 'true' : 'false'}
                className={`dsh_wb_segBtn ${mode === value ? 'is-selected' : ''}`}
                disabled={busy}
                onClick={() => {
                  setMode(value)
                  if (value !== 'custom') void save(value)
                }}
              >
                {t(labelKey)}
              </button>
            ))}
          </div>
          {mode === 'system' && (
            <p className="dsh_wb_caption" style={{ marginTop: 8 }}>
              {status.resolvedSystemProxy !== undefined && status.resolvedSystemProxy !== ''
                ? t('set.proxy.systemDetected', { url: status.resolvedSystemProxy })
                : t('set.proxy.systemDirect')}
            </p>
          )}
          {mode === 'custom' && (
            <div className="dsh_wb_fieldRow" style={{ marginTop: 10 }}>
              <input
                type="text"
                spellCheck={false}
                className="dsh_wb_input"
                value={url}
                placeholder={t('set.proxy.customPlaceholder')}
                onChange={(event) => { setUrl(event.target.value) }}
              />
              <button
                type="button"
                className="dsh_wb_btn is-primary"
                disabled={busy}
                onClick={() => { void save('custom', url.trim()) }}
              >
                {t('set.proxy.save')}
              </button>
            </div>
          )}
          {note !== null && (
            <p className={`dsh_wb_caption ${note.isError ? 'is-err' : ''}`} style={{ marginTop: 8 }} role="status">
              {note.text}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function PluginRegistrySection({
  status,
  t,
  bridge,
  onRefreshStatus,
}: {
  status: ConnectionStatus
  t: TranslateFn
  bridge: DesktopBridge
  onRefreshStatus: () => Promise<void>
}) {
  const baselineMode = status.pluginRegistryMode ?? 'auto'
  const baselineUrl = status.pluginRegistryUrl ?? ''
  const [mode, setMode] = useState<'auto' | 'npmmirror' | 'official' | 'custom'>(baselineMode)
  const [url, setUrl] = useState(baselineUrl)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; isError: boolean } | null>(null)
  const prevModeRef = useRef(baselineMode)
  const prevUrlRef = useRef(baselineUrl)

  useEffect(() => {
    if (prevModeRef.current !== baselineMode) {
      prevModeRef.current = baselineMode
      setMode(baselineMode)
    }
  }, [baselineMode])

  useEffect(() => {
    if (prevUrlRef.current !== baselineUrl) {
      prevUrlRef.current = baselineUrl
      setUrl(baselineUrl)
    }
  }, [baselineUrl])

  if (typeof bridge.connection.setPluginRegistry !== 'function') return null

  const save = async (nextMode: 'auto' | 'npmmirror' | 'official' | 'custom', nextUrl?: string): Promise<void> => {
    if (busy || typeof bridge.connection.setPluginRegistry !== 'function') return
    setBusy(true)
    setNote(null)
    try {
      const res = await bridge.connection.setPluginRegistry({ mode: nextMode, ...nextUrl !== undefined && { url: nextUrl } })
      if (!res.saved) throw new Error(res.error ?? 'Failed to save plugin registry')
      setNote({ text: t('set.registry.saved'), isError: false })
      await onRefreshStatus()
    } catch (error) {
      setMode(baselineMode)
      setUrl(baselineUrl)
      setNote({ text: error instanceof Error ? error.message : String(error), isError: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="dsh_wb_sectionDivider" />
      <div className="dsh_wb_subhead">{t('set.registry.title')}</div>
      <p className="dsh_wb_caption" style={{ marginBottom: 8 }}>{t('set.registry.hint')}</p>
      <div className="dsh_wb_seg" role="radiogroup" aria-label={t('set.registry.title')}>
        {([
          ['auto', 'set.registry.auto'],
          ['npmmirror', 'set.registry.npmmirror'],
          ['official', 'set.registry.official'],
          ['custom', 'set.registry.custom'],
        ] as const).map(([value, labelKey]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value ? 'true' : 'false'}
            className={`dsh_wb_segBtn ${mode === value ? 'is-selected' : ''}`}
            disabled={busy}
            onClick={() => {
              setMode(value)
              if (value !== 'custom') void save(value)
            }}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>
      {mode === 'custom' && (
        <div className="dsh_wb_fieldRow" style={{ marginTop: 10 }}>
          <input
            type="text"
            spellCheck={false}
            className="dsh_wb_input"
            value={url}
            placeholder={t('set.registry.customPlaceholder')}
            onChange={(event) => { setUrl(event.target.value) }}
          />
          <button
            type="button"
            className="dsh_wb_btn is-primary"
            disabled={busy}
            onClick={() => { void save('custom', url.trim()) }}
          >
            {t('set.registry.save')}
          </button>
        </div>
      )}
      {note !== null && (
        <p className={`dsh_wb_caption ${note.isError ? 'is-err' : ''}`} style={{ marginTop: 8 }} role="status">
          {note.text}
        </p>
      )}
    </>
  )
}

export function EnterpriseClientSettingsTab({
  useWorkbench,
  t,
  isChinese,
  onAction,
  onRefreshStatus,
  actionBusy,
  bridge,
}: EnterpriseClientSettingsTabProps) {
  const status = useWorkbench(s => s.status)
  const update = useWorkbench(s => s.update)
  const [updateBusy, setUpdateBusy] = useState(false)
  const chinese = isChinese()

  if (status === null) {
    return <div className="dsh_wb_settingsInner"><div className="dsh_wb_empty">Loading…</div></div>
  }

  const ent = status.enterprise
  const updateText = updateSummaryText(update, t)
  const canInstallUpdate = update?.phase === 'available' || update?.phase === 'downloaded'

  return (
    <div className="dsh_wb_settingsInner">
      <p className="dsh_wb_cardDesc">{t('set.client.subtitle')}</p>

      {ent?.personalAllowed === true && (
        <div className="dsh_wb_group">
          <h3 className="dsh_wb_groupTitle">{t('wb.overview.actionsCard')}</h3>
          <div className="dsh_wb_groupCard">
            <div className="dsh_wb_groupRow">
              <div className="dsh_wb_groupMain">
                <div className="dsh_wb_groupLabel">{t('wb.account.personalTitle')}</div>
                <div className="dsh_wb_groupHint">{t('wb.account.personalHint')}</div>
              </div>
              <div className="dsh_wb_groupControl">
                <button
                  type="button"
                  className="dsh_wb_btn"
                  disabled={actionBusy}
                  onClick={() => { void onAction('use-personal') }}
                >
                  {t('wb.overview.usePersonal')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <NetworkProxySection status={status} t={t} bridge={bridge} onRefreshStatus={onRefreshStatus} />

      <AgentRuntimeSection
        agentRuntime={status.agentRuntime}
        connectionMode={status.mode}
        chinese={chinese}
        t={t}
        bridge={bridge}
        onRefreshStatus={onRefreshStatus}
      />

      <div className="dsh_wb_group">
        <h3 className="dsh_wb_groupTitle">{t('set.update.title')}</h3>
        <div className="dsh_wb_groupCard">
          <div className="dsh_wb_groupRow is-col">
            <div className="dsh_wb_groupRow" style={{ padding: 0, borderBottom: 0 }}>
              <div className="dsh_wb_groupMain">
                <div className="dsh_wb_groupLabel">{t('set.update.current', { ver: update?.currentVersion ?? status.desktopVersion })}</div>
                {ent?.updates?.feedManaged === true && (
                  <div className="dsh_wb_groupHint">{t('set.update.managedNote')}</div>
                )}
                {ent?.updates?.force === true && (
                  <div className="dsh_wb_groupHint">
                    {ent.updates.minVersion
                      ? t('set.update.forceMinNote', { ver: ent.updates.minVersion })
                      : t('set.update.forceNote')}
                  </div>
                )}
              </div>
              <div className="dsh_wb_groupControl">
                <button
                  type="button"
                  className="dsh_wb_btn"
                  disabled={updateBusy || update?.phase === 'checking' || update?.phase === 'downloading'}
                  onClick={() => {
                    setUpdateBusy(true)
                    void bridge.update.check().finally(() => { setUpdateBusy(false) })
                  }}
                >
                  {t('set.update.check')}
                </button>
                {canInstallUpdate && (
                  <button
                    type="button"
                    className="dsh_wb_btn is-primary"
                    disabled={updateBusy}
                    onClick={() => {
                      setUpdateBusy(true)
                      void bridge.update.install().finally(() => { setUpdateBusy(false) })
                    }}
                  >
                    {update?.phase === 'downloaded' ? t('set.update.restartInstall') : t('set.update.install')}
                  </button>
                )}
              </div>
            </div>
            {updateText !== '' && (
              <div className={`dsh_wb_notice ${update?.phase === 'error' ? 'is-err' : ''}`}>{updateText}</div>
            )}
          </div>
        </div>
      </div>

      {ent?.mode === 'server' && (
        <div className="dsh_wb_group">
          <h3 className="dsh_wb_groupTitle">{t('wb.overview.dangerCard')}</h3>
          <div className="dsh_wb_groupCard">
            <div className="dsh_wb_groupRow">
              <div className="dsh_wb_groupMain">
                <div className="dsh_wb_groupLabel">
                  {ent.joined === true ? t('wb.account.leaveTitle') : t('wb.account.signOutTitle')}
                </div>
                <div className="dsh_wb_groupHint">
                  {ent.joined === true ? t('wb.account.leaveHint') : t('wb.account.signOutHint')}
                </div>
              </div>
              <div className="dsh_wb_groupControl">
                <button
                  type="button"
                  className="dsh_wb_btn is-danger"
                  disabled={actionBusy}
                  onClick={() => { void onAction('sign-out') }}
                >
                  {ent.joined === true ? t('wb.overview.leaveOrg') : t('wb.overview.signOut')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function PersonalDesktopPage({
  useWorkbench,
  t,
  isChinese,
  activeTab,
  onSelectTab,
  onRefreshStatus,
  onRepinToSidebar,
  bridge,
}: PersonalDesktopPageProps) {
  const status = useWorkbench(s => s.status)
  const update = useWorkbench(s => s.update)
  const sidebarPinned = useWorkbench(s => s.sidebarPinned)
  const chinese = isChinese()
  const releaseNotes = update?.info?.notes ?? ''
  const releaseNotesMarkup = useMemo(() => ({ __html: renderReleaseNotes(releaseNotes) }), [releaseNotes])

  const baselineMode = status?.selectedMode ?? 'smart'
  const baselineRuntimes = status?.smartRuntimes !== undefined && status.smartRuntimes.length > 0
    ? status.smartRuntimes
    : [...ALL_SMART_RUNTIMES]
  const baselineRuntimesKey = ALL_SMART_RUNTIMES.filter(id => baselineRuntimes.includes(id)).join(',')
  const savedServerUrlProp = status?.savedServerUrl ?? ''
  const savedLocalPortProp = status?.localWebPort ?? 0

  const [draftMode, setDraftMode] = useState<'smart' | 'connect'>(baselineMode)
  const [draftRuntimes, setDraftRuntimes] = useState<SmartRuntimeId[]>(baselineRuntimes)
  const [smartBusy, setSmartBusy] = useState(false)
  const [smartNote, setSmartNote] = useState<{ text: string; isError: boolean } | null>(null)

  const [serverUrl, setServerUrl] = useState(savedServerUrlProp)
  const [serverNote, setServerNote] = useState<{ text: string; isError: boolean } | null>(null)
  const [serverBusy, setServerBusy] = useState(false)

  const [portDraftMode, setPortDraftMode] = useState<'auto' | 'fixed'>(savedLocalPortProp > 0 ? 'fixed' : 'auto')
  const [portInput, setPortInput] = useState(savedLocalPortProp > 0 ? String(savedLocalPortProp) : '')
  const [portNote, setPortNote] = useState<{ text: string; isError: boolean } | null>(null)
  const [portBusy, setPortBusy] = useState(false)

  const [dataModeBusy, setDataModeBusy] = useState(false)
  const [dataModeNote, setDataModeNote] = useState<{ text: string; isError: boolean } | null>(null)

  const [joinUrl, setJoinUrl] = useState('')
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinNote, setJoinNote] = useState<{ text: string; isError: boolean } | null>(null)

  const [marketBusy, setMarketBusy] = useState(false)
  const [marketChanged, setMarketChanged] = useState(false)
  const [marketError, setMarketError] = useState<string | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)

  const prevModeRef = useRef(baselineMode)
  const prevRuntimesKeyRef = useRef(baselineRuntimesKey)
  const prevServerUrlRef = useRef(savedServerUrlProp)
  const prevLocalPortRef = useRef(savedLocalPortProp)

  useEffect(() => {
    if (prevModeRef.current !== baselineMode) {
      prevModeRef.current = baselineMode
      setDraftMode(baselineMode)
    }
  }, [baselineMode])

  useEffect(() => {
    if (prevRuntimesKeyRef.current !== baselineRuntimesKey) {
      prevRuntimesKeyRef.current = baselineRuntimesKey
      const parsed = baselineRuntimesKey === ''
        ? [...ALL_SMART_RUNTIMES]
        : (baselineRuntimesKey.split(',') as SmartRuntimeId[])
      setDraftRuntimes(parsed)
    }
  }, [baselineRuntimesKey])

  useEffect(() => {
    if (prevServerUrlRef.current !== savedServerUrlProp) {
      prevServerUrlRef.current = savedServerUrlProp
      setServerUrl(savedServerUrlProp)
    }
  }, [savedServerUrlProp])

  useEffect(() => {
    if (prevLocalPortRef.current !== savedLocalPortProp) {
      prevLocalPortRef.current = savedLocalPortProp
      setPortDraftMode(savedLocalPortProp > 0 ? 'fixed' : 'auto')
      setPortInput(savedLocalPortProp > 0 ? String(savedLocalPortProp) : '')
    }
  }, [savedLocalPortProp])

  if (status === null) {
    return (
      <div className="dsh_wb_page">
        <div className="dsh_wb_body"><div className="dsh_wb_empty">Loading…</div></div>
      </div>
    )
  }

  const currentTab: 'connection' | 'runtime' | 'enterprise' | 'updates' =
    activeTab === 'runtime' || activeTab === 'enterprise' || activeTab === 'updates'
      ? activeTab
      : 'connection'
  const runtimeAttention = status.agentRuntime !== undefined
    && describeAgentRuntime(status.agentRuntime, chinese).attention

  const ent = status.enterprise
  const offerOrg = ent !== undefined && ent.mode === 'personal' && ent.available !== undefined
  const isolated = status.dshDataMode === 'isolated'
  const sourcesDiffer = ALL_SMART_RUNTIMES.some(id => baselineRuntimes.includes(id) !== draftRuntimes.includes(id))
  const modeDiffersFromSmart = status.selectedMode === 'connect' && draftMode === 'smart'
  const smartDirty = sourcesDiffer || modeDiffersFromSmart

  const updateText = updateSummaryText(update, t)
  const canInstallUpdate = update?.phase === 'available' || update?.phase === 'downloaded'
  const versionLine = t('set.update.versions', {
    desktop: status.desktopVersion,
    bundled: status.dshVersion ?? t('set.update.unavailable'),
  }) + (status.installedDshVersion ? t('set.update.installedDsh', { ver: status.installedDshVersion }) : '')

  const handleSelectModeTab = (next: 'smart' | 'connect'): void => {
    if (!status.canSwitch && next !== status.selectedMode) return
    setDraftMode(next)
    if (next === 'smart') {
      setServerNote(null)
      return
    }
    setSmartNote(null)
    if (serverUrl.trim() === '' && typeof bridge.connection.probeLocal === 'function') {
      void bridge.connection.probeLocal().then((probe) => {
        if (probe.url) {
          setServerUrl(prev => (prev.trim() === '' ? (probe.url ?? '') : prev))
          setServerNote({ text: t('set.conn.probeFound'), isError: false })
        }
      }).catch(() => {})
    }
  }

  const handleToggleDraftRuntime = (id: SmartRuntimeId): void => {
    if (smartBusy || (isolated && id === 'probe')) return
    setSmartNote(null)
    setDraftRuntimes(prev => ALL_SMART_RUNTIMES.filter(entry => (entry === id ? !prev.includes(entry) : prev.includes(entry))))
  }

  const handleUndoSmart = (): void => {
    if (smartBusy) return
    setDraftRuntimes(ALL_SMART_RUNTIMES.filter(id => baselineRuntimes.includes(id)))
    setDraftMode(status.selectedMode)
    setSmartNote(null)
  }

  const handleApplySmart = async (): Promise<void> => {
    if (smartBusy || !smartDirty || draftRuntimes.length === 0) return
    setSmartBusy(true)
    setSmartNote({ text: t('set.conn.applying'), isError: false })
    try {
      if (sourcesDiffer) {
        const res = await bridge.connection.setSmartRuntimes([...draftRuntimes])
        if (!res.saved) throw new Error(res.error ?? 'Save failed')
        const saved = ALL_SMART_RUNTIMES.filter(id => res.smartRuntimes.includes(id))
        setDraftRuntimes(saved)
      }
      if (status.selectedMode === 'connect') {
        const switched = await bridge.connection.switchMode()
        if (!switched.switched) throw new Error(switched.error ?? 'Switch failed')
        setSmartNote({ text: t('set.conn.switchingSmart'), isError: false })
      } else {
        setSmartNote({ text: t('set.conn.applied'), isError: false })
      }
      await onRefreshStatus()
    } catch (err) {
      setSmartNote({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setSmartBusy(false)
    }
  }

  const handleSaveServer = async (): Promise<void> => {
    const trimmed = serverUrl.trim()
    if (trimmed === '') {
      setServerNote({ text: t('set.conn.enterUrl'), isError: true })
      return
    }
    setServerBusy(true)
    setServerNote(null)
    try {
      const res = await bridge.connection.saveServerUrl(trimmed)
      if (!res.saved) throw new Error(res.error ?? 'Failed to save server URL')
      setServerNote({
        text: res.mode === 'smart' ? t('set.conn.urlSavedSmart') : t('set.conn.urlSavedConnecting'),
        isError: false,
      })
      await onRefreshStatus()
    } catch (err) {
      setServerNote({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setServerBusy(false)
    }
  }

  const handleSelectPortAuto = async (): Promise<void> => {
    setPortDraftMode('auto')
    if (savedLocalPortProp <= 0) {
      setPortNote(null)
      return
    }
    setPortBusy(true)
    setPortNote(null)
    try {
      const res = await bridge.connection.setLocalWebPort(0)
      if (!res.saved) throw new Error(res.error ?? 'Failed to reset port')
      setPortNote({
        text: res.applied === true ? t('set.conn.portAutoRestarting') : t('set.conn.portSavedSimple'),
        isError: false,
      })
      await onRefreshStatus()
    } catch (err) {
      setPortNote({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setPortBusy(false)
    }
  }

  const handleSelectPortFixed = (): void => {
    setPortDraftMode('fixed')
    setPortNote(null)
  }

  const handleSavePort = async (): Promise<void> => {
    const trimmed = portInput.trim()
    if (trimmed === '') {
      setPortNote({ text: t('set.conn.portEnter'), isError: true })
      return
    }
    setPortBusy(true)
    setPortNote(null)
    try {
      const res = await bridge.connection.setLocalWebPort(trimmed)
      if (!res.saved) throw new Error(res.error ?? 'Failed to save port')
      setPortNote({
        text: res.applied === true
          ? (res.localWebPort > 0 ? t('set.conn.portPinnedRestarting') : t('set.conn.portAutoRestarting'))
          : t('set.conn.portSavedSimple'),
        isError: false,
      })
      await onRefreshStatus()
    } catch (err) {
      setPortNote({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setPortBusy(false)
    }
  }

  const handleSelectDataMode = async (mode: 'shared' | 'isolated'): Promise<void> => {
    if (status.dshDataModeSelectable === false || dataModeBusy || mode === status.dshDataMode) return
    setDataModeBusy(true)
    setDataModeNote({ text: t('set.data.savingRestart'), isError: false })
    try {
      const res = await bridge.connection.setDshDataMode(mode)
      if (!res.saved) throw new Error(res.error ?? 'Switch failed')
      if (res.applied === true) {
        setDataModeNote({ text: t('set.data.savedRestart'), isError: false })
      } else {
        setDataModeNote(null)
        await onRefreshStatus()
      }
    } catch (err) {
      setDataModeNote({ text: err instanceof Error ? err.message : String(err), isError: true })
      setDataModeBusy(false)
    }
  }

  const handleToggleMarket = async (): Promise<void> => {
    setMarketBusy(true)
    setMarketError(null)
    try {
      const next = !(status.bundledMarketEnabled !== false)
      await bridge.connection.setBundledMarketEnabled(next)
      setMarketChanged(true)
      await onRefreshStatus()
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : String(err))
    } finally {
      setMarketBusy(false)
    }
  }

  const handleJoin = async (): Promise<void> => {
    setJoinBusy(true)
    setJoinNote({ text: t('set.org.joining'), isError: false })
    try {
      const res = await bridge.connection.joinOrganisation(joinUrl)
      if (!res.saved) throw new Error(res.error ?? 'Failed to join')
      setJoinNote(null)
    } catch (err) {
      setJoinNote({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setJoinBusy(false)
    }
  }

  const dataDescription = dataModeNote !== null
    ? dataModeNote.text
    : status.dshDataModeSelectable === false
      ? t('set.data.dshHomeNote')
      : status.dshDataFallbackReason === 'plugin-compatibility'
        ? t('set.data.fallbackNote') + (status.dshDataFallbackPlugins?.length
          ? t('set.data.problemPlugins') + status.dshDataFallbackPlugins.join(chinese ? '、' : ', ')
          : '')
        : status.dshDataMode === 'isolated'
          ? t('set.data.isolatedNote')
          : t('set.data.sharedNote')

  const smartStatusText = draftRuntimes.length === 0
    ? t('set.conn.keepOne')
    : smartNote !== null
      ? smartNote.text
      : smartDirty
        ? t('set.conn.unapplied')
        : ''
  const smartStatusError = draftRuntimes.length === 0 || (smartNote?.isError === true)

  const tabs: Array<{ id: 'connection' | 'runtime' | 'enterprise' | 'updates'; label: string; attention?: boolean }> = [
    { id: 'connection', label: t('set.tab.connection') },
    { id: 'runtime', label: t('set.tab.runtime'), attention: runtimeAttention },
    { id: 'enterprise', label: t('set.tab.enterprise') },
    { id: 'updates', label: t('set.tab.updates') },
  ]

  return (
    <div className="dsh_wb_page">
      <header className="dsh_wb_header">
        <div className="dsh_wb_titleWrap">
          <div className="dsh_wb_logoBox">
            <DesktopMonitorIcon size={20} />
          </div>
          <div>
            <h1 className="dsh_wb_title">{t('nav.settings')}</h1>
            <div className="dsh_wb_meta">
              <span>{t('set.page.subtitle')}</span>
              <span>v{status.desktopVersion}</span>
            </div>
          </div>
        </div>
        <div className="dsh_wb_headerActions">
          {!sidebarPinned && (
            <button
              type="button"
              className="dsh_wb_btn"
              onClick={onRepinToSidebar}
            >
              <PinIcon size={14} />
              <span>{t('wb.pinToSidebar')}</span>
            </button>
          )}
          <button
            type="button"
            className="dsh_wb_btn"
            onClick={() => { void bridge.connection.restart() }}
          >
            {t('set.page.restart')}
          </button>
        </div>
      </header>

      <div className="dsh_wb_tabs" role="tablist">
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={currentTab === tab.id ? 'true' : 'false'}
            className={`dsh_wb_tab ${currentTab === tab.id ? 'is-active' : ''}`}
            onClick={() => { onSelectTab(tab.id) }}
          >
            <span>{tab.label}</span>
            {tab.attention === true && <span className="dsh_wb_tabDot" aria-hidden="true" />}
          </button>
        ))}
      </div>

      <div className="dsh_wb_body">
        <div className="dsh_wb_settingsInner">
          {currentTab === 'connection' && (
            <>
              <div className="dsh_wb_group">
                <h2 className="dsh_wb_groupTitle">{t('set.conn.title')}</h2>
                <div className="dsh_wb_groupCard">
                  <div className="dsh_wb_cardSection">
                    <p className="dsh_wb_connStatus" role="status" aria-live="polite">
                      {formatConnectionStatusLine(status, chinese)}
                    </p>

                    <div className="dsh_wb_seg" role="radiogroup" aria-label={t('set.conn.modeLabel')}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={draftMode === 'smart' ? 'true' : 'false'}
                        className={`dsh_wb_segBtn ${draftMode === 'smart' ? 'is-selected' : ''}`}
                        disabled={!status.canSwitch && status.selectedMode !== 'smart'}
                        onClick={() => { handleSelectModeTab('smart') }}
                      >
                        {t('set.conn.modeSmartShort')}
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={draftMode === 'connect' ? 'true' : 'false'}
                        className={`dsh_wb_segBtn ${draftMode === 'connect' ? 'is-selected' : ''}`}
                        disabled={!status.canSwitch && status.selectedMode !== 'connect'}
                        onClick={() => { handleSelectModeTab('connect') }}
                      >
                        {t('set.conn.modeCustomShort')}
                      </button>
                    </div>

                    {draftMode === 'smart' ? (
                      <>
                        <p className="dsh_wb_caption" style={{ marginTop: 12 }}>{t('set.conn.smartDesc')}</p>
                        <div className="dsh_wb_checks">
                          {ALL_SMART_RUNTIMES.map((id) => {
                            const selected = draftRuntimes.includes(id)
                            const tip = t(`set.conn.tip.${id}`)
                            return (
                              <button
                                key={id}
                                type="button"
                                className={`dsh_wb_check ${selected ? 'is-selected' : ''}`}
                                aria-pressed={selected ? 'true' : 'false'}
                                title={tip}
                                disabled={smartBusy || (isolated && id === 'probe')}
                                onClick={() => { handleToggleDraftRuntime(id) }}
                              >
                                {t(`set.conn.src.${id}`)}
                              </button>
                            )
                          })}
                        </div>

                        {smartStatusText !== '' && (
                          <p
                            className={`dsh_wb_caption ${smartStatusError ? 'is-err' : ''}`}
                            role="status"
                            aria-live="polite"
                          >
                            {smartStatusText}
                          </p>
                        )}

                        <div className="dsh_wb_actionRow">
                          <button
                            type="button"
                            className="dsh_wb_btn"
                            disabled={smartBusy || !smartDirty}
                            onClick={handleUndoSmart}
                          >
                            {t('set.conn.undo')}
                          </button>
                          <button
                            type="button"
                            className="dsh_wb_btn is-primary"
                            disabled={smartBusy || !smartDirty || draftRuntimes.length === 0}
                            onClick={() => { void handleApplySmart() }}
                          >
                            {smartBusy ? t('set.conn.reconnecting') : t('set.conn.applyReconnect')}
                          </button>
                        </div>

                        <div className="dsh_wb_sectionDivider" />

                        <div className="dsh_wb_subhead">{t('set.conn.portTitle')}</div>
                        <div className="dsh_wb_seg" role="radiogroup" aria-label={t('set.conn.portTitle')}>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={portDraftMode === 'auto' ? 'true' : 'false'}
                            className={`dsh_wb_segBtn ${portDraftMode === 'auto' ? 'is-selected' : ''}`}
                            disabled={portBusy}
                            onClick={() => { void handleSelectPortAuto() }}
                          >
                            {t('set.conn.portAuto')}
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={portDraftMode === 'fixed' ? 'true' : 'false'}
                            className={`dsh_wb_segBtn ${portDraftMode === 'fixed' ? 'is-selected' : ''}`}
                            disabled={portBusy}
                            onClick={handleSelectPortFixed}
                          >
                            {t('set.conn.portFixed')}
                          </button>
                        </div>

                        {portDraftMode === 'fixed' && (
                          <div className="dsh_wb_fieldRow">
                            <input
                              type="text"
                              inputMode="numeric"
                              spellCheck={false}
                              className="dsh_wb_input"
                              value={portInput}
                              placeholder={t('set.conn.portPlaceholder')}
                              onChange={(event) => { setPortInput(event.target.value) }}
                            />
                            <button
                              type="button"
                              className="dsh_wb_btn"
                              disabled={portBusy}
                              onClick={() => { void handleSavePort() }}
                            >
                              {t('set.conn.portSaveBtn')}
                            </button>
                          </div>
                        )}

                        <p className={`dsh_wb_caption ${portNote?.isError === true ? 'is-err' : ''}`}>
                          {portNote?.text ?? t('set.conn.portHint')}
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="dsh_wb_fieldRow">
                          <input
                            type="text"
                            spellCheck={false}
                            className="dsh_wb_input"
                            value={serverUrl}
                            placeholder={t('set.conn.customPlaceholder')}
                            onChange={(event) => { setServerUrl(event.target.value) }}
                          />
                          <button
                            type="button"
                            className="dsh_wb_btn is-primary"
                            disabled={serverBusy}
                            onClick={() => { void handleSaveServer() }}
                          >
                            {t('set.conn.saveUrl')}
                          </button>
                        </div>
                        <p className="dsh_wb_caption">{t('set.conn.customDesc')}</p>
                        {serverNote !== null && (
                          <p className={`dsh_wb_caption ${serverNote.isError ? 'is-err' : ''}`} role="status">
                            {serverNote.text}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="dsh_wb_group">
                <h2 className="dsh_wb_groupTitle">
                  {t('set.data.title')}
                  {status.dshDataModeSelectable === false && <span className="dsh_wb_tag">DSH_HOME</span>}
                </h2>
                <div className="dsh_wb_groupCard">
                  <div className="dsh_wb_cardSection">
                    <div className="dsh_wb_seg" role="radiogroup" aria-label={t('set.data.modeLabel')}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={status.dshDataMode !== 'isolated' ? 'true' : 'false'}
                        className={`dsh_wb_segBtn ${status.dshDataMode !== 'isolated' ? 'is-selected' : ''}`}
                        disabled={status.dshDataModeSelectable === false || dataModeBusy}
                        onClick={() => { void handleSelectDataMode('shared') }}
                      >
                        {t('set.data.sharedShort')}
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={status.dshDataMode === 'isolated' ? 'true' : 'false'}
                        className={`dsh_wb_segBtn ${status.dshDataMode === 'isolated' ? 'is-selected' : ''}`}
                        disabled={status.dshDataModeSelectable === false || dataModeBusy}
                        onClick={() => { void handleSelectDataMode('isolated') }}
                      >
                        {t('set.data.isolatedShort')}
                      </button>
                    </div>

                    {status.dshDataHome !== undefined && (
                      <div className="dsh_wb_mono" style={{ marginTop: 10 }}>{status.dshDataHome}</div>
                    )}
                    <p className={`dsh_wb_caption ${dataModeNote?.isError === true ? 'is-err' : ''}`} aria-live="polite">
                      {dataDescription}
                    </p>

                    <div className="dsh_wb_sectionDivider" />

                    <div className="dsh_wb_subhead">{t('set.market.sectionTitle')}</div>
                    <div className="dsh_wb_flatRow">
                      <div className="dsh_wb_groupMain">
                        <div id="dsh_wb_market_label" className="dsh_wb_groupLabel">{t('set.market.label')}</div>
                        <div className="dsh_wb_groupHint" aria-live="polite">
                          {formatMarketInstallationStatus(status, chinese)}
                        </div>
                      </div>
                      <div className="dsh_wb_groupControl">
                        {marketChanged && status.marketRestartAvailable === true && (
                          <button
                            type="button"
                            className="dsh_wb_btn is-primary"
                            onClick={() => { void bridge.connection.restart() }}
                          >
                            {t('set.market.restartShort')}
                          </button>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-labelledby="dsh_wb_market_label"
                          aria-checked={status.bundledMarketEnabled !== false ? 'true' : 'false'}
                          className="dsh_wb_toggle"
                          disabled={marketBusy}
                          onClick={() => { void handleToggleMarket() }}
                        />
                      </div>
                    </div>
                    {(marketError !== null || marketChanged) && (
                      <p className={`dsh_wb_caption ${marketError !== null ? 'is-err' : ''}`} aria-live="polite">
                        {marketError ?? (t('set.market.savedNote') + (status.marketRestartAvailable === true ? t('set.market.savedRestartHint') : ''))}
                      </p>
                    )}

                    <PluginRegistrySection status={status} t={t} bridge={bridge} onRefreshStatus={onRefreshStatus} />
                  </div>
                </div>
              </div>

              <NetworkProxySection status={status} t={t} bridge={bridge} onRefreshStatus={onRefreshStatus} />
            </>
          )}

          {currentTab === 'runtime' && (
            <AgentRuntimeSection
              agentRuntime={status.agentRuntime}
              connectionMode={status.mode}
              chinese={chinese}
              t={t}
              bridge={bridge}
              onRefreshStatus={onRefreshStatus}
            />
          )}

          {currentTab === 'enterprise' && (
            <div className="dsh_wb_group">
              <h2 className="dsh_wb_groupTitle">{t('set.org.title')}</h2>
              <div className="dsh_wb_groupCard">
                {offerOrg ? (
                  <div className="dsh_wb_groupRow">
                    <div className="dsh_wb_groupMain">
                      <div className="dsh_wb_groupLabel">{t('set.org.returnTitle', { org: ent.available ?? '' })}</div>
                      <div className="dsh_wb_groupHint">{t('set.org.joinDesc')}</div>
                    </div>
                    <div className="dsh_wb_groupControl">
                      <button
                        type="button"
                        className="dsh_wb_btn is-primary"
                        onClick={() => { void bridge.connection.enterpriseAction('use-organisation') }}
                      >
                        {t('set.org.returnBtn')}
                      </button>
                      {ent.joined === true && (
                        <button
                          type="button"
                          className="dsh_wb_btn is-danger"
                          onClick={() => { void bridge.connection.enterpriseAction('sign-out') }}
                        >
                          {t('set.org.leaveBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="dsh_wb_groupRow is-col">
                    <div className="dsh_wb_groupMain">
                      <div className="dsh_wb_groupLabel">{t('set.org.title')}</div>
                      <div className="dsh_wb_groupHint">{t('set.org.joinDesc')}</div>
                    </div>
                    <div className="dsh_wb_fieldRow" style={{ maxWidth: '100%', marginTop: 4 }}>
                      <input
                        type="text"
                        spellCheck={false}
                        className="dsh_wb_input"
                        value={joinUrl}
                        placeholder={t('set.org.joinPlaceholder')}
                        onChange={(event) => { setJoinUrl(event.target.value) }}
                      />
                      <button
                        type="button"
                        className="dsh_wb_btn is-primary"
                        disabled={joinBusy}
                        onClick={() => { void handleJoin() }}
                      >
                        {joinBusy ? t('set.org.joining') : t('set.org.joinBtnFull')}
                      </button>
                    </div>
                    {joinNote !== null && (
                      <div className={`dsh_wb_notice ${joinNote.isError ? 'is-err' : ''}`}>{joinNote.text}</div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {currentTab === 'updates' && (
            <div className="dsh_wb_group">
              <h2 className="dsh_wb_groupTitle">{t('set.update.title')}</h2>
              <div className="dsh_wb_groupCard">
                <div className="dsh_wb_groupRow is-col">
                  <div className="dsh_wb_groupRow" style={{ padding: 0, borderBottom: 0 }}>
                    <div className="dsh_wb_groupMain">
                      <div className="dsh_wb_groupLabel">DSH Desktop Pro</div>
                      <div className="dsh_wb_groupHint">{versionLine}</div>
                    </div>
                    <div className="dsh_wb_groupControl">
                      <button
                        type="button"
                        className="dsh_wb_btn"
                        disabled={updateBusy || update?.phase === 'checking' || update?.phase === 'downloading'}
                        onClick={() => {
                          setUpdateBusy(true)
                          void bridge.update.check().finally(() => { setUpdateBusy(false) })
                        }}
                      >
                        {t('set.update.check')}
                      </button>
                      {canInstallUpdate && (
                        <button
                          type="button"
                          className="dsh_wb_btn is-primary"
                          disabled={updateBusy}
                          onClick={() => {
                            setUpdateBusy(true)
                            void bridge.update.install().finally(() => { setUpdateBusy(false) })
                          }}
                        >
                          {update?.phase === 'downloaded' ? t('set.update.restartInstall') : t('set.update.install')}
                        </button>
                      )}
                    </div>
                  </div>
                  {update?.phase === 'downloading' && (
                    <div className="dsh_wb_progressTrack">
                      <div
                        className="dsh_wb_progressFill"
                        style={{ width: `${Math.max(4, Math.min(100, Math.round(update.progress?.percent ?? 0)))}%` }}
                      />
                    </div>
                  )}
                  {updateText !== '' && (
                    <div className={`dsh_wb_notice ${update?.phase === 'error' ? 'is-err' : ''}`}>{updateText}</div>
                  )}
                  {releaseNotesMarkup.__html !== '' && (
                    <section>
                      <h3 className="dsh_wb_groupLabel dsh_wb_updateNotesTitle" id="dsh-wb-update-notes-title">
                        {t('set.update.notes')}
                      </h3>
                      <div
                        className="dsh_wb_updateNotes"
                        role="region"
                        aria-labelledby="dsh-wb-update-notes-title"
                        tabIndex={0}
                        dangerouslySetInnerHTML={releaseNotesMarkup}
                      />
                    </section>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
