import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { describeAgentRuntime } from '../shared/agent-runtime-copy.ts'
import { formatMarketInstallationStatus } from '../shared/market-status-copy.ts'
import { renderReleaseNotes } from '../shared/release-notes.ts'
import type { WorkbenchTabId } from '../bridge.ts'
import { PinIcon, type UseWorkbenchHook } from '../icons.tsx'
import type { ConnectionStatus, DesktopBridge, TranslateFn, UpdateState } from '../types.ts'
import { AgentRuntimeSection } from './AgentRuntimeSection.tsx'
import { ConfirmModal } from './ConfirmModal.tsx'
import { DiagnosticsSection } from './DiagnosticsSection.tsx'
import { SecurityGuardrailsSection } from './SecurityGuardrailsSection.tsx'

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
  onAction: (action: 'use-personal' | 'sign-out' | 'sign-out-confirmed') => Promise<void>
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

function formatConnectionStatusLine(status: ConnectionStatus, chinese: boolean): string {
  const modeLabel = status.mode === 'enterprise'
    ? (chinese ? '官方内置运行时（企业托管）' : 'Official bundled runtime (organisation managed)')
    : (chinese ? '官方内置运行时' : 'Official bundled runtime')
  const versionSuffix = status.installedDshVersion ? ` v${status.installedDshVersion}` : ''
  const target = status.targetUrl.replace(/[?#].*$/, '') || (chinese ? '（未就绪）' : '(not ready)')
  const pid = status.childPid ? ` · PID ${status.childPid}` : ''
  const err = status.lastError ? ` · ${status.lastError}` : ''
  return `${modeLabel}${versionSuffix} → ${target}${pid}${err}`
}

function TrayIconRow({
  status,
  t,
  bridge,
  onRefreshStatus,
  spaced = false,
}: {
  status: ConnectionStatus
  t: TranslateFn
  bridge: DesktopBridge
  onRefreshStatus: () => Promise<void>
  spaced?: boolean
}) {
  const [busy, setBusy] = useState(false)
  if (typeof bridge.connection.setTrayIconEnabled !== 'function') return null
  const enabled = status.trayIconEnabled !== false

  const toggle = async (): Promise<void> => {
    if (busy || typeof bridge.connection.setTrayIconEnabled !== 'function') return
    setBusy(true)
    try {
      await bridge.connection.setTrayIconEnabled(!enabled)
      await onRefreshStatus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dsh_wb_flatRow" style={spaced ? { marginTop: 12 } : undefined}>
      <div className="dsh_wb_groupMain">
        <div id="dsh_wb_tray_label" className="dsh_wb_groupLabel">{t('set.tray.label')}</div>
        <div className="dsh_wb_groupHint">{t('set.tray.hint')}</div>
      </div>
      <div className="dsh_wb_groupControl">
        <button
          type="button"
          role="switch"
          aria-labelledby="dsh_wb_tray_label"
          aria-checked={enabled ? 'true' : 'false'}
          className="dsh_wb_toggle"
          disabled={busy}
          onClick={() => { void toggle() }}
        />
      </div>
    </div>
  )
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
      setNote({ text: res.restartRequired === true ? t('set.proxy.savedRestart') : t('set.proxy.saved'), isError: false })
      await onRefreshStatus()
    } catch (error) {
      setMode(prevModeRef.current ?? baselineMode)
      setUrl(prevUrlRef.current ?? baselineUrl)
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
          <p className="dsh_wb_caption dsh_wb_captionLead">{t('set.proxy.hint')}</p>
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
            <p className="dsh_wb_caption">
              {status.resolvedSystemProxy !== undefined && status.resolvedSystemProxy !== ''
                ? t('set.proxy.systemDetected', { url: status.resolvedSystemProxy })
                : t('set.proxy.systemDirect')}
            </p>
          )}
          {mode === 'custom' && (
            <div className="dsh_wb_fieldRow">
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
          {note !== null && (note.isError || status.networkProxyRestartRequired !== true) && (
            <p className={`dsh_wb_caption ${note.isError ? 'is-err' : ''}`} role="status">
              {note.text}
            </p>
          )}
          {status.networkProxyRestartRequired === true && (
            <div className="dsh_wb_fieldRow">
              <span className="dsh_wb_caption">{t('set.proxy.savedRestart')}</span>
              <button
                type="button"
                className="dsh_wb_btn"
                disabled={busy}
                onClick={() => { void bridge.connection.restart() }}
              >
                {t('set.restartNow')}
              </button>
            </div>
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
      setNote({ text: res.restartRequired === true ? t('set.registry.savedRestart') : t('set.registry.saved'), isError: false })
      await onRefreshStatus()
    } catch (error) {
      setMode(prevModeRef.current ?? baselineMode)
      setUrl(prevUrlRef.current ?? baselineUrl)
      setNote({ text: error instanceof Error ? error.message : String(error), isError: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="dsh_wb_sectionDivider" />
      <div className="dsh_wb_subhead">{t('set.registry.title')}</div>
      <p className="dsh_wb_caption dsh_wb_captionLeadSm">{t('set.registry.hint')}</p>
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
        <div className="dsh_wb_fieldRow">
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
      {note !== null && (note.isError || status.pluginRegistryRestartRequired !== true) && (
        <p className={`dsh_wb_caption ${note.isError ? 'is-err' : ''}`} role="status">
          {note.text}
        </p>
      )}
      {status.pluginRegistryRestartRequired === true && (
        <div className="dsh_wb_fieldRow">
          <span className="dsh_wb_caption">{t('set.registry.savedRestart')}</span>
          <button
            type="button"
            className="dsh_wb_btn"
            disabled={busy}
            onClick={() => { void bridge.connection.restart() }}
          >
            {t('set.restartNow')}
          </button>
        </div>
      )}
    </>
  )
}

const ABOUT_LINKS = [
  { url: 'https://dsmatrix.app', title: 'set.about.siteTitle', label: 'set.about.siteLink' },
  { url: 'https://github.com/bruc3van/dsmatrix', title: 'set.about.repoTitle', label: 'set.about.repoLink' },
]

function AboutProSection({ t }: { t: TranslateFn }) {
  return (
    <div className="dsh_wb_group">
      <h2 className="dsh_wb_groupTitle">{t('set.about.title')}</h2>
      <div className="dsh_wb_groupCard">
        <div className="dsh_wb_groupRow is-col">
          <div className="dsh_wb_groupMain">
            <div className="dsh_wb_groupLabel">DSMatrix</div>
            <div className="dsh_wb_groupHint">{t('set.about.summary')}</div>
          </div>
        </div>
        <div className="dsh_wb_groupRow is-col">
          <div className="dsh_wb_groupMain">
            <div className="dsh_wb_groupLabel">{t('set.about.licenseTitle')}</div>
            <div className="dsh_wb_groupHint">{t('set.about.licenseHint')}</div>
          </div>
        </div>
        {ABOUT_LINKS.map(({ url, title, label }) => (
          <div key={url} className="dsh_wb_groupRow">
            <div className="dsh_wb_groupMain">
              <div className="dsh_wb_groupLabel">{t(title)}</div>
              <div className="dsh_wb_groupHint">{url}</div>
            </div>
            <div className="dsh_wb_groupControl">
              <button
                type="button"
                className="dsh_wb_btn"
                onClick={() => { window.open(url, '_blank', 'noopener,noreferrer') }}
              >
                {t(label)}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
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
  const [signOutModalOpen, setSignOutModalOpen] = useState(false)
  const [section, setSection] = useState<'all' | 'general' | 'runtime' | 'updates'>('all')
  const chinese = isChinese()
  const releaseNotes = update?.info?.notes ?? ''
  const releaseNotesMarkup = useMemo(() => ({ __html: renderReleaseNotes(releaseNotes) }), [releaseNotes])
  const handleCancelSignOut = useCallback(() => {
    setSignOutModalOpen(false)
  }, [])
  const handleConfirmSignOut = useCallback(() => {
    setSignOutModalOpen(false)
    void onAction('sign-out-confirmed')
  }, [onAction])

  if (status === null) {
    return <div className="dsh_wb_settingsInner"><div className="dsh_wb_empty">Loading…</div></div>
  }

  const ent = status.enterprise
  const updateText = updateSummaryText(update, t)
  const canInstallUpdate = update?.phase === 'available'
    || update?.phase === 'downloaded'
    || (update?.phase === 'error' && update.info !== null)
  const updateActionLabel = update?.phase === 'downloaded'
    ? t('set.update.restartInstall')
    : update?.phase === 'error' && update.failure === 'install'
      ? t('set.update.retryInstall')
      : update?.mandatory === true
        ? t('set.update.install')
        : t('set.update.download')
  const showGeneral = section === 'all' || section === 'general'
  const showRuntime = section === 'all' || section === 'runtime'
  const showUpdates = section === 'all' || section === 'updates'

  return (
    <div className="dsh_wb_settingsInner">
      <p className="dsh_wb_cardDesc">{t('set.client.subtitle')}</p>

      <div className="dsh_wb_seg" role="radiogroup" aria-label={t('set.client.sectionNav')}>
        {([
          ['all', 'set.client.sectionAll'],
          ['general', 'set.client.sectionGeneral'],
          ['runtime', 'set.client.sectionRuntime'],
          ['updates', 'set.client.sectionUpdates'],
        ] as const).map(([value, labelKey]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={section === value ? 'true' : 'false'}
            className={`dsh_wb_segBtn ${section === value ? 'is-selected' : ''}`}
            onClick={() => { setSection(value) }}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>

      <div className="dsh_wb_settingsSection" hidden={!showGeneral}>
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

        <SecurityGuardrailsSection mode="enterprise" chinese={chinese} t={t} bridge={bridge} />

        <DiagnosticsSection mode={status.mode} t={t} bridge={bridge} />

        <div className="dsh_wb_group">
          <div className="dsh_wb_groupCard">
            <div className="dsh_wb_cardSection">
              <TrayIconRow status={status} t={t} bridge={bridge} onRefreshStatus={onRefreshStatus} />
            </div>
          </div>
        </div>

        {(ent?.mode === 'file' || ent?.mode === 'server') && (
          <LegacyDataImportSection status={status} t={t} bridge={bridge} onRefreshStatus={onRefreshStatus} />
        )}
      </div>

      <div className="dsh_wb_settingsSection" hidden={!showRuntime}>
        <AgentRuntimeSection
          agentRuntime={status.agentRuntime}
          connectionMode={status.mode}
          legacyRuntimePresent={status.legacyAgentRuntimePresent}
          legacyRuntimeDir={status.legacyAgentRuntimeDir}
          chinese={chinese}
          t={t}
          bridge={bridge}
          onRefreshStatus={onRefreshStatus}
        />
      </div>

      <div className="dsh_wb_settingsSection" hidden={!showUpdates}>
        <div className="dsh_wb_group">
          <h3 className="dsh_wb_groupTitle">{t('set.update.title')}</h3>
          <div className="dsh_wb_groupCard">
            <div className="dsh_wb_groupRow is-col">
              <div className="dsh_wb_groupRowInner">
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
                    disabled={updateBusy || update?.phase === 'checking' || update?.phase === 'downloading' || update?.phase === 'installing'}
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
                      disabled={updateBusy || update?.phase === 'downloading' || update?.phase === 'installing'}
                      onClick={() => {
                        setUpdateBusy(true)
                        void bridge.update.install().finally(() => { setUpdateBusy(false) })
                      }}
                    >
                      {updateActionLabel}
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

        <AboutProSection t={t} />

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
                    onClick={() => { setSignOutModalOpen(true) }}
                  >
                    {ent.joined === true ? t('wb.overview.leaveOrg') : t('wb.overview.signOut')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {ent?.mode === 'server' && (
        <ConfirmModal
          open={signOutModalOpen}
          tone="danger"
          eyebrow={ent.joined === true ? t('modal.leave.eyebrow') : t('modal.signOut.eyebrow')}
          title={ent.joined === true
            ? t('modal.leave.title', { org: ent.organization ?? ent.available ?? '' })
            : t('modal.signOut.title', { org: ent.organization ?? ent.available ?? '' })}
          detail={ent.joined === true ? t('modal.leave.detail') : t('modal.signOut.detail')}
          confirmLabel={ent.joined === true ? t('modal.leave.confirm') : t('modal.signOut.confirm')}
          cancelLabel={t('modal.cancel')}
          busy={actionBusy}
          onCancel={handleCancelSignOut}
          onConfirm={handleConfirmSignOut}
        />
      )}
    </div>
  )
}

function formatLegacyBytes(bytes: number): string {
  if (bytes <= 0) return '0 B'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

type LegacyInfo = Awaited<ReturnType<NonNullable<DesktopBridge['connection']['getLegacyImportInfo']>>>

function LegacyDataImportSection({ status, t, bridge, onRefreshStatus }: {
  status: ConnectionStatus
  t: TranslateFn
  bridge: DesktopBridge
  onRefreshStatus: () => Promise<void>
}) {
  const [info, setInfo] = useState<LegacyInfo | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const enterprise = status.mode === 'enterprise'
  useEffect(() => {
    let cancelled = false
    void bridge.connection.getLegacyImportInfo?.().then(result => {
      if (!cancelled) setInfo(result)
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [bridge, enterprise])

  const handleCancelLegacy = useCallback(() => {
    setOpen(false)
  }, [])
  const handleConfirmLegacy = useCallback(() => {
    if (busy || !bridge.connection.requestLegacyImport) return
    setBusy(true)
    void bridge.connection.requestLegacyImport({ sourceDataDir: selected }).then(
      (result) => {
        if (!result.started) {
          setBusy(false)
          setOpen(false)
          setError(result.error ?? t('set.legacy.error'))
        }
      },
      (err: unknown) => {
        setBusy(false)
        setOpen(false)
        setError(err instanceof Error ? err.message : String(err))
      },
    )
  }, [bridge, busy, selected, t])

  const detection = info ? info.detection : status.legacyImport
  const backups = info?.backupDirs ?? status.legacyBackupDirs ?? []
  const removed = status.legacyImportRemovedPluginDetails ?? info?.removedPlugins
    ?? status.legacyImportRemovedPlugins?.map(name => ({ name, reason: 'install_failed' as const })) ?? []
  const pendingPlugins = status.legacyImportPendingPlugins ?? []
  if (!detection && !backups.length && !removed.length && !pendingPlugins.length) return null

  const dismiss = async (): Promise<void> => {
    await bridge.connection.dismissRemovedPlugins?.()
    setInfo(prev => prev && { ...prev, removedPlugins: [] })
    await onRefreshStatus()
  }

  const content = (
    <>
      {detection && (
        <>
          <div className="dsh_wb_flatRow">
            <div className="dsh_wb_groupMain">
              <div className="dsh_wb_groupLabel">{t('set.legacy.title')}</div>
              <div className="dsh_wb_groupHint">{t(enterprise ? 'set.legacy.enterprise' : detection.settingsOnly ? 'set.legacy.settings' : 'set.legacy.desc')}</div>
            </div>
            <div className="dsh_wb_groupControl">
              <button type="button" className="dsh_wb_btn" disabled={busy} onClick={() => {
                setError('')
                setSelected(detection.sourceDataDir ?? undefined)
                setOpen(true)
              }}>{t('set.legacy.btn')}</button>
            </div>
          </div>
          {error && <p className="dsh_wb_caption is-err" role="alert">{error}</p>}
          <ConfirmModal
            open={open}
            eyebrow={t('modal.legacy.eyebrow')}
            title={t(enterprise ? 'modal.legacy.enterpriseTitle' : 'modal.legacy.title')}
            detail={t(detection.settingsOnly ? 'modal.legacy.settings' : enterprise ? 'modal.legacy.enterprise' : 'modal.legacy.detail')}
            confirmLabel={t('modal.legacy.confirm')}
            cancelLabel={t('modal.cancel')}
            busy={busy}
            onCancel={handleCancelLegacy}
            onConfirm={handleConfirmLegacy}
          >
            {detection.settingsOnly && <div className="dsh_wb_mono">{detection.settingsPath}</div>}
            {detection.candidates.length === 1 && (
              <div>
                <div className="dsh_wb_groupLabel">{t('modal.legacy.' + detection.sourceMode)} · {formatLegacyBytes(detection.estimatedBytes)}</div>
                <div className="dsh_wb_mono">{detection.sourceDataDir}</div>
              </div>
            )}
            {detection.candidates.length > 1 && (
              <div className="dsh_wb_legacySources" role="radiogroup" aria-label={t('modal.legacy.choose')}>
                <div className="dsh_wb_groupLabel">{t('modal.legacy.choose')}</div>
                {detection.candidates.map(source => (
                  <label key={source.sourceDataDir}>
                    <input type="radio" name="legacySource" value={source.sourceDataDir} checked={selected === source.sourceDataDir}
                      disabled={busy} onChange={() => setSelected(source.sourceDataDir)} />
                    <span className="dsh_wb_groupLabel">
                      {t('modal.legacy.' + source.kind)} · {formatLegacyBytes(source.estimatedBytes)}
                      <span className="dsh_wb_mono">{source.sourceDataDir}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
            {busy && <p role="status" className="dsh_wb_caption">{t('set.legacy.restarting')}</p>}
          </ConfirmModal>
        </>
      )}
      {backups.length > 0 && (
        <>
          {detection && <div className="dsh_wb_sectionDivider" />}
          <div className="dsh_wb_subhead">{t('set.legacy.backupsTitle')}</div>
          {backups.map(dir => <div key={dir} className="dsh_wb_mono dsh_wb_monoItem">{dir}</div>)}
        </>
      )}
      {removed.length > 0 && (
        <>
          {(detection || backups.length > 0) && <div className="dsh_wb_sectionDivider" />}
          <div className="dsh_wb_flatRow">
            <div className="dsh_wb_groupMain">
              <div className="dsh_wb_groupLabel">{t('set.legacy.removedTitle')}</div>
              {removed.map(entry => (
                <div key={entry.name} className="dsh_wb_groupHint">{entry.name} · {t('set.legacy.' + entry.reason)}</div>
              ))}
            </div>
            <button type="button" className="dsh_wb_btn" onClick={() => { void dismiss() }}>{t('set.legacy.dismissBtn')}</button>
          </div>
        </>
      )}
      {pendingPlugins.length > 0 && (
        <>
          {(detection || backups.length > 0 || removed.length > 0) && <div className="dsh_wb_sectionDivider" />}
          <div className="dsh_wb_flatRow">
            <div className="dsh_wb_groupMain">
              <div className="dsh_wb_groupLabel">{t('set.legacy.pendingTitle')}</div>
              <div className="dsh_wb_groupHint">{t('set.legacy.pendingHint')}</div>
              <div className="dsh_wb_mono dsh_wb_monoItem">{pendingPlugins.join(', ')}</div>
            </div>
          </div>
        </>
      )}
    </>
  )
  if (!enterprise) return <><div className="dsh_wb_sectionDivider" />{content}</>
  return (
    <div className="dsh_wb_group">
      <div className="dsh_wb_groupCard"><div className="dsh_wb_cardSection">{content}</div></div>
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

  const [joinUrl, setJoinUrl] = useState('')
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinNote, setJoinNote] = useState<{ text: string; isError: boolean } | null>(null)
  const [joinPreview, setJoinPreview] = useState<{
    input: string
    organization: string
    server: string
    check: { checked: boolean; plainHttp: boolean }
    confirmationToken?: string
  } | null>(null)
  const [leaveOrgModalOpen, setLeaveOrgModalOpen] = useState(false)
  const [leaveBusy, setLeaveBusy] = useState(false)

  const [marketBusy, setMarketBusy] = useState(false)
  const [marketChanged, setMarketChanged] = useState(false)
  const [marketError, setMarketError] = useState<string | null>(null)
  const [updateBusy, setUpdateBusy] = useState(false)

  const completeJoin = useCallback(async (targetInput: string, confirmed: boolean, confirmationToken?: string): Promise<void> => {
    setJoinBusy(true)
    setJoinNote({ text: t('set.org.joining'), isError: false })
    try {
      const res = await bridge.connection.joinOrganisation(
        targetInput,
        confirmed
          ? { confirmed: true, ...(confirmationToken !== undefined ? { confirmationToken } : {}) }
          : undefined,
      )
      if (!res.saved) {
        if (res.cancelled === true) {
          setJoinNote(null)
          return
        }
        throw new Error(res.error ?? 'Failed to join')
      }
      setJoinNote(null)
    } catch (err) {
      setJoinNote({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      setJoinBusy(false)
    }
  }, [bridge, t])

  const handleCancelJoin = useCallback(() => {
    setJoinPreview(null)
  }, [])
  const handleConfirmJoin = useCallback(() => {
    if (joinPreview === null) return
    const targetInput = joinPreview.input
    const token = joinPreview.confirmationToken
    setJoinPreview(null)
    void completeJoin(targetInput, true, token)
  }, [completeJoin, joinPreview])
  const handleCancelLeaveOrg = useCallback(() => {
    setLeaveOrgModalOpen(false)
  }, [])
  const handleConfirmLeaveOrg = useCallback(() => {
    setLeaveBusy(true)
    void bridge.connection.enterpriseAction('sign-out-confirmed').then(
      (res) => {
        if (!res.ok) {
          setJoinNote({ text: res.error ?? 'Operation failed', isError: true })
        }
      },
      (err: unknown) => {
        setJoinNote({ text: err instanceof Error ? err.message : String(err), isError: true })
      },
    ).finally(() => {
      setLeaveBusy(false)
      setLeaveOrgModalOpen(false)
    })
  }, [bridge])

  if (status === null) {
    return (
      <div className="dsh_wb_page">
        <div className="dsh_wb_scroll">
          <div className="dsh_wb_container">
            <div className="dsh_wb_content">
              <div className="dsh_wb_empty">Loading…</div>
            </div>
          </div>
        </div>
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

  const updateText = updateSummaryText(update, t)
  const canInstallUpdate = update?.phase === 'available'
    || update?.phase === 'downloaded'
    || (update?.phase === 'error' && update.info !== null)
  const updateActionLabel = update?.phase === 'downloaded'
    ? t('set.update.restartInstall')
    : update?.phase === 'error' && update.failure === 'install'
      ? t('set.update.retryInstall')
      : update?.mandatory === true
        ? t('set.update.install')
        : t('set.update.download')
  const versionLine = t('set.update.versions', {
    desktop: status.desktopVersion,
    bundled: status.dshVersion ?? t('set.update.unavailable'),
  }) + (status.installedDshVersion && status.installedDshVersion !== status.dshVersion
    ? t('set.update.installedDsh', { ver: status.installedDshVersion })
    : '')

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
    if (typeof bridge.connection.previewJoinOrganisation !== 'function') {
      await completeJoin(joinUrl, false)
      return
    }
    const submittedUrl = joinUrl
    setJoinBusy(true)
    setJoinNote(null)
    try {
      const preview = await bridge.connection.previewJoinOrganisation(submittedUrl)
      if (!preview.ok || preview.organization === undefined || preview.server === undefined || preview.check === undefined) {
        throw new Error(preview.error ?? 'Failed to join')
      }
      setJoinPreview({
        input: submittedUrl,
        organization: preview.organization.name,
        server: preview.server,
        check: preview.check,
        ...(preview.confirmationToken !== undefined ? { confirmationToken: preview.confirmationToken } : {}),
      })
      setJoinBusy(false)
    } catch (err) {
      setJoinNote({ text: err instanceof Error ? err.message : String(err), isError: true })
      setJoinBusy(false)
    }
  }

  const dataDescription = status.dshHomeOverridden === true
    ? t('set.data.dshHomeNote')
    : t('set.data.isolatedNote')

  const tabs: Array<{ id: 'connection' | 'runtime' | 'enterprise' | 'updates'; label: string; attention?: boolean }> = [
    { id: 'connection', label: t('set.tab.connection') },
    { id: 'runtime', label: t('set.tab.runtime'), attention: runtimeAttention },
    { id: 'enterprise', label: t('set.tab.enterprise') },
    { id: 'updates', label: t('set.tab.updates') },
  ]

  return (
    <div className="dsh_wb_page">
      <div className="dsh_wb_scroll">
        <div className="dsh_wb_container">
          <header className="dsh_wb_header" data-window-drag>
            <div className="dsh_wb_heading">
              <h1 className="dsh_wb_title">{t('nav.settings')}</h1>
              <div className="dsh_wb_meta">
                <span>{t('set.page.subtitle')}</span>
                <span className="dsh_wb_metaSep" aria-hidden="true">·</span>
                <span>v{status.desktopVersion}</span>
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

          <div className="dsh_wb_tabsRow">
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
          </div>

          <div className="dsh_wb_content">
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
                        <TrayIconRow status={status} t={t} bridge={bridge} onRefreshStatus={onRefreshStatus} spaced />
                      </div>
                    </div>
                  </div>

              <div className="dsh_wb_group">
                <h2 className="dsh_wb_groupTitle">
                  {t('set.data.title')}
                  {status.dshHomeOverridden === true && <span className="dsh_wb_tag">DSH_HOME</span>}
                </h2>
                <div className="dsh_wb_groupCard">
                  <div className="dsh_wb_cardSection">
                    {status.dshDataHome !== undefined && (
                      <div className="dsh_wb_mono">{status.dshDataHome}</div>
                    )}
                    <p className={`dsh_wb_caption ${status.dshDataHome === undefined ? 'dsh_wb_captionFlat' : ''}`} aria-live="polite">
                      {dataDescription}
                    </p>

                    <LegacyDataImportSection status={status} t={t} bridge={bridge} onRefreshStatus={onRefreshStatus} />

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

              <SecurityGuardrailsSection mode="personal" chinese={chinese} t={t} bridge={bridge} />

              <DiagnosticsSection mode={status.mode} t={t} bridge={bridge} />
            </>
          )}

          {currentTab === 'runtime' && (
            <AgentRuntimeSection
              agentRuntime={status.agentRuntime}
              connectionMode={status.mode}
              legacyRuntimePresent={status.legacyAgentRuntimePresent}
              legacyRuntimeDir={status.legacyAgentRuntimeDir}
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
                  <div className="dsh_wb_groupRow is-col">
                    <div className="dsh_wb_groupRowInner">
                      <div className="dsh_wb_groupMain">
                        <div className="dsh_wb_groupLabel">{t('set.org.returnTitle', { org: ent.available ?? '' })}</div>
                        <div className="dsh_wb_groupHint">{t('set.org.joinDesc')}</div>
                      </div>
                      <div className="dsh_wb_groupControl">
                        <button
                          type="button"
                          className="dsh_wb_btn is-primary"
                          disabled={leaveBusy}
                          onClick={() => { void bridge.connection.enterpriseAction('use-organisation') }}
                        >
                          {t('set.org.returnBtn')}
                        </button>
                        {ent.joined === true && (
                          <button
                            type="button"
                            className="dsh_wb_btn is-danger"
                            disabled={leaveBusy}
                            onClick={() => { setLeaveOrgModalOpen(true) }}
                          >
                            {t('set.org.leaveBtn')}
                          </button>
                        )}
                      </div>
                    </div>
                    {joinNote !== null && (
                      <div className={`dsh_wb_notice ${joinNote.isError ? 'is-err' : ''}`} role={joinNote.isError ? 'alert' : 'status'}>
                        {joinNote.text}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="dsh_wb_groupRow is-col">
                    <div className="dsh_wb_groupMain">
                      <div className="dsh_wb_groupLabel">{t('set.org.title')}</div>
                      <div className="dsh_wb_groupHint">{t('set.org.joinDesc')}</div>
                    </div>
                    <div className="dsh_wb_fieldRow dsh_wb_fieldRowFull">
                      <input
                        type="text"
                        spellCheck={false}
                        className="dsh_wb_input"
                        value={joinUrl}
                        disabled={joinBusy || joinPreview !== null}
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
            <>
              <div className="dsh_wb_group">
                <h2 className="dsh_wb_groupTitle">{t('set.update.title')}</h2>
                <div className="dsh_wb_groupCard">
                  <div className="dsh_wb_groupRow is-col">
                    <div className="dsh_wb_groupRowInner">
                      <div className="dsh_wb_groupMain">
                        <div className="dsh_wb_groupLabel">DSMatrix</div>
                        <div className="dsh_wb_groupHint">{versionLine}</div>
                      </div>
                      <div className="dsh_wb_groupControl">
                        <button
                          type="button"
                          className="dsh_wb_btn"
                          disabled={updateBusy || update?.phase === 'checking' || update?.phase === 'downloading' || update?.phase === 'installing'}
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
                            disabled={updateBusy || update?.phase === 'downloading' || update?.phase === 'installing'}
                            onClick={() => {
                              setUpdateBusy(true)
                              void bridge.update.install().finally(() => { setUpdateBusy(false) })
                            }}
                          >
                            {updateActionLabel}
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

              <AboutProSection t={t} />
            </>
          )}
            </div>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={joinPreview !== null}
        eyebrow={t('modal.join.eyebrow')}
        title={t('modal.join.title', { org: joinPreview?.organization ?? '' })}
        badge={joinPreview?.server}
        detail={joinPreview === null
          ? ''
          : t('modal.join.detail', {
            server: joinPreview.server,
            security: !joinPreview.check.checked
              ? t('modal.join.secUnchecked')
              : joinPreview.check.plainHttp
                ? t('modal.join.secPlainHttp')
                : t('modal.join.secHttps'),
          })}
        confirmLabel={t('modal.join.confirm')}
        cancelLabel={t('modal.cancel')}
        busy={joinBusy}
        onCancel={handleCancelJoin}
        onConfirm={handleConfirmJoin}
      />

      <ConfirmModal
        open={leaveOrgModalOpen}
        tone="danger"
        eyebrow={t('modal.leave.eyebrow')}
        title={t('modal.leave.title', { org: ent?.available ?? '' })}
        detail={t('modal.leave.detail')}
        confirmLabel={t('modal.leave.confirm')}
        cancelLabel={t('modal.cancel')}
        busy={leaveBusy}
        onCancel={handleCancelLeaveOrg}
        onConfirm={handleConfirmLeaveOrg}
      />


    </div>
  )
}
