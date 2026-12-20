import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  KNOWLEDGE_PREVIEW_LIMIT_BYTES, sessionFileAddress,
  canMaintainKnowledgePath,
  type KnowledgeEntryItem, type KnowledgeSubmissionView,
} from '../../shared/types.ts'
import { safeGetClientService, type KnowledgeClientStore } from '../store.ts'
import type { DesktopFilesClient, KnowledgeClientContext, TranslateFn } from '../types.ts'

export interface KnowledgePanelProps {
  ctx: KnowledgeClientContext
  store: KnowledgeClientStore
  t: TranslateFn
  sessionId?: string
  useTabInfo?: () => { tab?: { actions?: { openResource?(address: string): void } } } | undefined
}

const CHUNK_BYTES = 256 * 1024
const BASE64_SLICE = 8192

function remoteErrorMessage(error: { code?: string; message?: string }, fallback: string, t: TranslateFn): string {
  return error.code === 'kb_forbidden' ? t('browse.rangeForbidden') : (error.message ?? fallback)
}

function uint8ToBase64(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += BASE64_SLICE) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + BASE64_SLICE))
    parts.push(String.fromCharCode.apply(null, Array.from(slice)))
  }
  return btoa(parts.join(''))
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function KnowledgePanel({ ctx, store, t, sessionId: propSessionId, useTabInfo }: KnowledgePanelProps) {
  const tabInfo = useTabInfo?.()
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null)
  const [prefix, setPrefix] = useState('')
  const [search, setSearch] = useState('')
  const [entries, setEntries] = useState<KnowledgeEntryItem[]>([])
  const [submissions, setSubmissions] = useState<KnowledgeSubmissionView[]>([])
  const [showReviews, setShowReviews] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState('')
  const [fallbackEntry, setFallbackEntry] = useState<KnowledgeEntryItem | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const activeUploadIdRef = useRef<string | null>(null)

  const activeSpace = snap.spaces.find(s => s.id === selectedSpaceId) ?? snap.spaces[0]

  useEffect(() => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || activeSpace === undefined) {
      setEntries([])
      return
    }
    let alive = true
    const run = search.trim() !== ''
      ? remote.searchFiles(search.trim(), 50)
      : remote.listEntries(activeSpace.id, prefix)
    void run.then((res) => {
      if (!alive) return
      if (res.ok) {
        setEntries(res.value)
      } else {
        setEntries([])
        setErrorMsg(remoteErrorMessage(res.error, t('browse.syncFail'), t))
      }
    }).catch((error: unknown) => {
      if (!alive) return
      setEntries([])
      setErrorMsg(error instanceof Error ? error.message : t('browse.syncFail'))
    })
    return () => { alive = false }
  }, [activeSpace, ctx.remote.knowledge, prefix, search, snap.updatedAt, t])

  useEffect(() => () => {
    const uploadId = activeUploadIdRef.current
    if (uploadId !== null) {
      activeUploadIdRef.current = null
      void ctx.remote.knowledge?.abortUpload(uploadId)
    }
  }, [ctx.remote.knowledge])

  const loadReviews = async () => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || activeSpace === undefined) return
    setErrorMsg(null)
    try {
      const res = await remote.listSubmissions(activeSpace.permission === 'maintain' ? activeSpace.id : undefined)
      if (res.ok) setSubmissions(res.value)
      else setErrorMsg(remoteErrorMessage(res.error, t('browse.syncFail'), t))
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.syncFail'))
    }
  }

  const isSpaceDownloadBlocked = (spaceId: string): boolean => {
    const sp = snap.spaces.find(s => s.id === spaceId)
    return sp === undefined || sp.allowDownload === false
  }

  const openExternal = async (entry: KnowledgeEntryItem) => {
    if (isSpaceDownloadBlocked(entry.spaceId)) {
      setErrorMsg(t('browse.downloadDisabled'))
      return
    }
    const desktopFiles = safeGetClientService<DesktopFilesClient>(ctx, 'remote.desktopFiles')
    if (desktopFiles === undefined) {
      setErrorMsg(t('browse.openFail'))
      return
    }
    try {
      const res = await desktopFiles.open({ path: entry.absPath })
      if (!res.ok) setErrorMsg(remoteErrorMessage(res.error, t('browse.openFail'), t))
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.openFail'))
    }
  }

  const copyEntryPath = async (entry: KnowledgeEntryItem) => {
    if (isSpaceDownloadBlocked(entry.spaceId)) {
      setErrorMsg(t('browse.downloadDisabled'))
      return
    }
    try {
      await navigator.clipboard.writeText(entry.absPath)
      setNotice(t('browse.copied'))
    } catch {
      setErrorMsg(t('browse.openFail'))
    }
  }

  const openPreview = async (entry: KnowledgeEntryItem) => {
    if (entry.kind === 'directory') {
      setSearch('')
      setPrefix(entry.relPath)
      setFallbackEntry(null)
      return
    }
    setErrorMsg(null)
    const sidebarRight = safeGetClientService<KnowledgeClientContext['sidebarRight']>(ctx, 'sidebarRight')
    const activeSessionId = propSessionId ?? sidebarRight?.mounted.getSnapshot()
    if (entry.sizeBytes > KNOWLEDGE_PREVIEW_LIMIT_BYTES) {
      setFallbackEntry(entry)
      setNotice(t('browse.largeHint'))
      return
    }
    if (activeSessionId !== undefined) {
      const address = sessionFileAddress(activeSessionId, entry.absPath)
      if (tabInfo?.tab?.actions?.openResource !== undefined) {
        tabInfo.tab.actions.openResource(address)
        setFallbackEntry(null)
        return
      }
      if (sidebarRight !== undefined) {
        sidebarRight.openResource(address)
        setFallbackEntry(null)
        return
      }
    }
    setFallbackEntry(entry)
  }

  const uploadBrowserFile = async (file: File) => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || activeSpace === undefined || uploading) return
    setUploading(true)
    setErrorMsg(null)
    setNotice(null)
    setUploadProgress(`0%`)
    const relPath = prefix ? `${prefix}/${file.name}` : file.name
    let uploadId: string | null = null
    try {
      const started = await remote.beginUpload(activeSpace.id, relPath, file.name, undefined, file.size)
      if (!started.ok) {
        setErrorMsg(remoteErrorMessage(started.error, t('browse.saveFail'), t))
        return
      }
      uploadId = started.value.uploadId
      activeUploadIdRef.current = uploadId
      for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
        const end = Math.min(file.size, offset + CHUNK_BYTES)
        const slice = file.slice(offset, end)
        const chunk = new Uint8Array(await slice.arrayBuffer())
        const appended = await remote.appendUploadChunk(uploadId, uint8ToBase64(chunk))
        if (!appended.ok) {
          await remote.abortUpload(uploadId)
          uploadId = null
          activeUploadIdRef.current = null
          setErrorMsg(remoteErrorMessage(appended.error, t('browse.saveFail'), t))
          return
        }
        setUploadProgress(`${Math.round((end / Math.max(1, file.size)) * 100)}%`)
      }
      const finished = await remote.finishUpload(uploadId)
      uploadId = null
      activeUploadIdRef.current = null
      if (!finished.ok) {
        setErrorMsg(remoteErrorMessage(finished.error, t('browse.saveFail'), t))
        return
      }
      setNotice(file.name)
      const synced = await remote.syncNow()
      if (!synced.ok) setErrorMsg(remoteErrorMessage(synced.error, t('browse.syncFail'), t))
    } catch (error) {
      if (uploadId !== null) {
        await remote.abortUpload(uploadId)
        activeUploadIdRef.current = null
      }
      setErrorMsg(error instanceof Error ? error.message : 'upload failed')
    } finally {
      setUploading(false)
      setUploadProgress('')
      if (fileInputRef.current !== null) fileInputRef.current.value = ''
    }
  }

  const handleSyncNow = async () => {
    setErrorMsg(null)
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    try {
      const res = await remote.syncNow()
      if (!res.ok) setErrorMsg(remoteErrorMessage(res.error, t('browse.syncFail'), t))
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.syncFail'))
    }
  }

  const handleSubscription = async (spaceId: string, nextSubscribed: boolean) => {
    setErrorMsg(null)
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    try {
      const res = await remote.setSubscription(spaceId, nextSubscribed)
      if (!res.ok) setErrorMsg(remoteErrorMessage(res.error, t('browse.syncFail'), t))
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.syncFail'))
    }
  }

  const handleDeleteDocument = async (entry: KnowledgeEntryItem) => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || activeSpace === undefined || entry.id === undefined) return
    setErrorMsg(null)
    try {
      const res = await remote.deleteDocument(activeSpace.id, entry.id)
      if (!res.ok) {
        setErrorMsg(remoteErrorMessage(res.error, t('browse.deleteFail'), t))
        return
      }
      const synced = await remote.syncNow()
      if (!synced.ok) setErrorMsg(remoteErrorMessage(synced.error, t('browse.syncFail'), t))
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.deleteFail'))
    }
  }

  const handleReview = async (submissionId: string, decision: 'approve' | 'reject') => {
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    setErrorMsg(null)
    try {
      const res = await remote.reviewSubmission(submissionId, decision, undefined)
      if (!res.ok) {
        setErrorMsg(remoteErrorMessage(res.error, t('browse.saveFail'), t))
        return
      }
      await loadReviews()
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.saveFail'))
    }
  }

  const uploadProbePath = prefix === '' ? '.upload-probe' : `${prefix}/.upload-probe`
  const canMaintainCurrentFolder = activeSpace !== undefined && canMaintainKnowledgePath(activeSpace, uploadProbePath)
  const canUpload = canMaintainCurrentFolder || (activeSpace?.allowContributions === true)

  return (
    <div className="dsh_kb_panel">
      <div className="dsh_kb_head">
        <h3>{t('panel.title')}</h3>
        <button type="button" className="dsh_kb_btn" disabled={snap.syncing} onClick={() => void handleSyncNow()}>
          {snap.syncing ? t('sync.syncing') : t('sync.now')}
        </button>
      </div>
      {snap.authError && <div className="dsh_kb_badge is-err">{t('sync.authError')}</div>}
      {errorMsg && <div className="dsh_kb_badge is-err">{errorMsg}</div>}
      {notice && <div className="dsh_kb_muted">{notice}</div>}
      {fallbackEntry && (
        <div className="dsh_kb_space_card">
          <div className="dsh_kb_mono">{fallbackEntry.name} ({formatSize(fallbackEntry.sizeBytes)})</div>
          {isSpaceDownloadBlocked(fallbackEntry.spaceId) ? (
            <div className="dsh_kb_muted">{t('browse.downloadDisabled')}</div>
          ) : (
            <>
              <div className="dsh_kb_muted dsh_kb_mono">{fallbackEntry.absPath}</div>
              <div className="dsh_kb_head">
                <button type="button" className="dsh_kb_btn" onClick={() => void openExternal(fallbackEntry)}>{t('browse.openSystem')}</button>
                <button type="button" className="dsh_kb_btn" onClick={() => void copyEntryPath(fallbackEntry)}>{t('browse.copyPath')}</button>
              </div>
            </>
          )}
        </div>
      )}
      {snap.spaces.length === 0 ? (
        <p className="dsh_kb_muted">{t('space.empty')}</p>
      ) : (
        <>
          <div className="dsh_kb_modal_list">
            {snap.spaces.map(space => (
              <div key={space.id} className="dsh_kb_space_card">
                <div className="dsh_kb_head">
                  <button type="button" className="dsh_kb_btn" onClick={() => {
                    setSelectedSpaceId(space.id)
                    setPrefix('')
                    setSearch('')
                    setEntries([])
                    setFallbackEntry(null)
                    setShowReviews(false)
                  }}>
                    {space.name}
                  </button>
                  <span className={`dsh_kb_badge ${space.status === 'synced' ? 'is-ok' : space.status === 'error' || space.status === 'auth_error' ? 'is-err' : ''}`}>
                    {t(`status.${space.status}`)}
                  </span>
                </div>
                <div className="dsh_kb_head dsh_kb_muted">
                  <span className="dsh_kb_mono">{space.slug} · {t(`perm.${space.permission}`)}</span>
                  {space.syncPolicy === 'optional' && (
                    <button type="button" className="dsh_kb_btn" onClick={() => void handleSubscription(space.id, !space.subscribed)}>
                      {space.subscribed ? t('sync.unsubscribe') : t('sync.subscribe')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {activeSpace && (
            <div className="dsh_kb_space_card">
              <div className="dsh_kb_head">
                <input
                  className="dsh_kb_input"
                  value={search}
                  placeholder={t('browse.search')}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {canUpload && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      hidden
                      onChange={(e) => {
                        const file = (e.target as unknown as { files?: FileList | null }).files?.[0]
                        if (file !== undefined) void uploadBrowserFile(file)
                      }}
                    />
                    <button type="button" className="dsh_kb_btn" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
                      {uploading ? `${t('browse.uploading')} ${uploadProgress}` : (canMaintainCurrentFolder ? t('browse.upload') : t('browse.submitUpload'))}
                    </button>
                  </>
                )}
                {activeSpace.permission === 'maintain' && (
                  <button type="button" className="dsh_kb_btn" onClick={() => {
                    const next = !showReviews
                    setShowReviews(next)
                    if (next) void loadReviews()
                  }}>
                    {t('browse.submissions')}
                  </button>
                )}
              </div>
              {prefix !== '' && (
                <button type="button" className="dsh_kb_btn" onClick={() => {
                  const parts = prefix.split('/')
                  parts.pop()
                  setPrefix(parts.join('/'))
                }}>
                  {t('browse.back')} ({prefix})
                </button>
              )}
              {showReviews ? (
                <div className="dsh_kb_modal_list">
                  {submissions.map(sub => (
                    <div key={sub.id} className="dsh_kb_row">
                      <span>{sub.title}</span>
                      <span className="dsh_kb_muted dsh_kb_mono">{sub.relPath}</span>
                      {sub.status === 'pending' && activeSpace.permission === 'maintain' && (
                        <>
                          <button type="button" className="dsh_kb_btn" onClick={() => void handleReview(sub.id, 'approve')}>{t('browse.approve')}</button>
                          <button type="button" className="dsh_kb_btn" onClick={() => void handleReview(sub.id, 'reject')}>{t('browse.reject')}</button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              ) : entries.length === 0 ? (
                <p className="dsh_kb_muted">{t('browse.empty')}</p>
              ) : (
                <div className="dsh_kb_modal_list">
                  {entries.map(entry => (
                    <div key={`${entry.kind}:${entry.spaceId}:${entry.relPath}`} className="dsh_kb_row">
                      <button type="button" className="dsh_kb_btn" onClick={() => void openPreview(entry)}>
                        {entry.kind === 'directory' ? `${entry.name}/` : entry.name}
                      </button>
                      <span className="dsh_kb_muted dsh_kb_mono">{entry.relPath}</span>
                      {entry.kind === 'file' && entry.id !== undefined && canMaintainKnowledgePath(activeSpace, entry.relPath) && (
                        <button type="button" className="dsh_kb_btn" onClick={() => void handleDeleteDocument(entry)}>{t('browse.delete')}</button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
