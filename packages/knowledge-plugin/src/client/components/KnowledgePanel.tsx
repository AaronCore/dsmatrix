import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import {
  canMaintainKnowledgePath,
  canUploadToKnowledgePrefix,
  defaultKnowledgeUploadPrefix,
  isSafeDirectOpenExtension,
  KNOWLEDGE_PREVIEW_LIMIT_BYTES,
  sessionFileAddress,
  type KnowledgeAttachmentRef,
  type KnowledgeDocumentPreview,
  type KnowledgeEntryItem,
  type KnowledgeSpaceState,
  type KnowledgeSubmissionView,
} from '../../shared/types.ts'
import { depthStyle, formatRemoteError, formatSize, formatText, parentDirOf } from '../format.ts'
import {
  BookIcon,
  ChevronRightIcon,
  CloseIcon,
  EyeIcon,
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  InboxIcon,
  PinIcon,
  RefreshIcon,
  SearchIcon,
  SlidersIcon,
  TrashIcon,
  UploadIcon,
} from '../icons.tsx'
import {
  getNodeCheckState,
  nodeStorageKey,
  normalizeRelPath,
  toAttachmentMap,
} from '../selection.ts'
import {
  resolveSessionWorkspace,
  safeGetClientService,
  toggleQuickAttachment,
  type KnowledgeClientStore,
} from '../store.ts'
import type { DesktopFilesClient, KnowledgeClientContext, TranslateFn } from '../types.ts'
import { Tooltip } from './Tooltip.tsx'

export function KnowledgeTabTitle({ t }: { t: TranslateFn }) {
  return (
    <span className="dsh_kb_tabTitle">
      <BookIcon size={15} className="dsh_kb_tabTitleIcon" />
      <span>{t('panel.title')}</span>
    </span>
  )
}

export interface KnowledgePanelProps {
  ctx: KnowledgeClientContext
  store: KnowledgeClientStore
  t: TranslateFn
  sessionId?: string
  useTabInfo?: () => { tab?: { actions?: { openResource?(address: string): void } } } | undefined
}

const CHUNK_BYTES = 256 * 1024
const BASE64_SLICE = 8192
const SEARCH_DEBOUNCE_MS = 150
const NOOP_UNSUB = () => {}

function remoteErrorMessage(error: { code?: string; message?: string }, fallback: string, t: TranslateFn): string {
  return formatRemoteError(error, fallback, t)
}

function uint8ToBase64(bytes: Uint8Array): string {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += BASE64_SLICE) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + BASE64_SLICE))
    parts.push(String.fromCharCode.apply(null, Array.from(slice)))
  }
  return btoa(parts.join(''))
}

function normalizePrefixKey(input: string): string {
  return normalizeRelPath(input).replace(/^\/+|\/+$/g, '').toLowerCase()
}

export function KnowledgePanel({ ctx, store, t, sessionId: propSessionId, useTabInfo }: KnowledgePanelProps) {
  const tabInfo = useTabInfo?.()
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const attachVersion = useSyncExternalStore(store.subscribe, store.getAttachmentsVersion)
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null)
  const [entriesByNode, setEntriesByNode] = useState<Record<string, KnowledgeEntryItem[]>>({})
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set())
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set())
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState<KnowledgeEntryItem[]>([])
  const [searching, setSearching] = useState(false)
  const [effectiveMap, setEffectiveMap] = useState<Map<string, KnowledgeAttachmentRef>>(new Map())
  const [submissions, setSubmissions] = useState<KnowledgeSubmissionView[]>([])
  const [showReviews, setShowReviews] = useState(false)
  const [reviewScope, setReviewScope] = useState<'pending' | 'mine'>('pending')
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})
  const [previewingSubId, setPreviewingSubId] = useState<string | null>(null)
  const [subPreview, setSubPreview] = useState<KnowledgeDocumentPreview | null>(null)
  const [subPreviewLoading, setSubPreviewLoading] = useState(false)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderPath, setNewFolderPath] = useState('')
  const [folderBusy, setFolderBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState('')
  const [pendingDeleteKey, setPendingDeleteKey] = useState<string | null>(null)
  const [fallbackEntry, setFallbackEntry] = useState<KnowledgeEntryItem | null>(null)
  const [dropTargetPrefix, setDropTargetPrefix] = useState<string | null>(null)
  const [panelDragActive, setPanelDragActive] = useState(false)
  const [knownFilePathsBySpace, setKnownFilePathsBySpace] = useState<Record<string, ReadonlySet<string>>>({})

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const activeUploadIdRef = useRef<string | null>(null)
  const uploadTargetPrefixRef = useRef<string>('')
  const searchSeqRef = useRef(0)
  const panelDragDepthRef = useRef(0)
  const reviewsSeqRef = useRef(0)
  const previewSubSeqRef = useRef(0)
  const mountedRef = useRef(true)

  const subscribeMounted = useCallback((listener: () => void) => {
    if (propSessionId !== undefined && propSessionId !== '') return NOOP_UNSUB
    const sidebarRightSvc = safeGetClientService<KnowledgeClientContext['sidebarRight']>(ctx, 'sidebarRight')
    return sidebarRightSvc?.mounted.subscribe?.(listener) ?? NOOP_UNSUB
  }, [ctx, propSessionId])
  const getMountedSession = useCallback(() => {
    if (propSessionId !== undefined && propSessionId !== '') return propSessionId
    const sidebarRightSvc = safeGetClientService<KnowledgeClientContext['sidebarRight']>(ctx, 'sidebarRight')
    return sidebarRightSvc?.mounted.getSnapshot()
  }, [ctx, propSessionId])
  const activeSessionId = useSyncExternalStore(subscribeMounted, getMountedSession)

  const activeSpace: KnowledgeSpaceState | undefined = snap.spaces.find(s => s.id === selectedSpaceId) ?? snap.spaces[0]
  const activeSpaceSynced = activeSpace !== undefined && (activeSpace.syncPolicy === 'auto' || activeSpace.subscribed)
  const syncedSpacesKey = useMemo(
    () => snap.spaces.filter(s => s.syncPolicy === 'auto' || s.subscribed).map(s => s.id).sort().join('\0'),
    [snap.spaces],
  )

  useEffect(() => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || activeSessionId === undefined) {
      setEffectiveMap(new Map())
      return
    }
    let alive = true
    const ws = resolveSessionWorkspace(ctx, activeSessionId)
    void remote.getAttachments(activeSessionId, ws).then((res) => {
      if (!alive || !res.ok) return
      setEffectiveMap(toAttachmentMap(res.value.effective))
      store.setEffectiveCount(activeSessionId, res.value.effective.length)
    }).catch(() => undefined)
    return () => { alive = false }
  }, [activeSessionId, attachVersion, ctx, store, syncedSpacesKey])

  const loadDir = useCallback(async (spaceId: string, relPath: string): Promise<KnowledgeEntryItem[] | undefined> => {
    const remote = ctx.remote.knowledge
    if (remote === undefined) return undefined
    const key = nodeStorageKey(spaceId, relPath)
    setLoadingDirs(prev => new Set(prev).add(key))
    try {
      const res = await remote.listEntries(spaceId, relPath)
      if (res.ok) {
        setEntriesByNode(prev => ({ ...prev, [key]: res.value }))
        return res.value
      }
      setErrorMsg(remoteErrorMessage(res.error, t('browse.syncFail'), t))
      return undefined
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.syncFail'))
      return undefined
    } finally {
      setLoadingDirs((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }, [ctx, t])

  const activeSpaceId = activeSpace?.id
  const activeSpaceHasScopedMaintain = activeSpace !== undefined
    && (activeSpace.maintainPrefixes ?? []).some(p => normalizePrefixKey(p) !== '')
  const activeSpaceContentKey = activeSpace === undefined
    || activeSpace.status === 'syncing'
    || activeSpace.status === 'auth_error'
    || (typeof snap.authError === 'string' && snap.authError !== '')
    ? ''
    : `${activeSpace.id}|${String(activeSpace.manifestRevision ?? '')}|${activeSpace.manifestHash ?? ''}|${String(activeSpace.syncedFiles)}`

  useEffect(() => {
    const remote = ctx.remote.knowledge
    if (activeSpaceId === undefined || !activeSpaceSynced || !activeSpaceHasScopedMaintain) return
    if (activeSpaceContentKey === '') return
    if (typeof remote?.listSpaceDocuments !== 'function') return
    let alive = true
    void remote.listSpaceDocuments(activeSpaceId).then((res) => {
      if (!alive) return
      if (res.ok) {
        const filePaths = new Set(res.value.map(doc => normalizePrefixKey(doc.relPath)))
        setKnownFilePathsBySpace(prev => ({ ...prev, [activeSpaceId]: filePaths }))
      } else {
        setKnownFilePathsBySpace(prev => (prev[activeSpaceId] !== undefined ? prev : { ...prev, [activeSpaceId]: new Set<string>() }))
      }
    }).catch(() => {
      if (!alive) return
      setKnownFilePathsBySpace(prev => (prev[activeSpaceId] !== undefined ? prev : { ...prev, [activeSpaceId]: new Set<string>() }))
    })
    return () => { alive = false }
  }, [activeSpaceContentKey, activeSpaceHasScopedMaintain, activeSpaceId, activeSpaceSynced, ctx])

  const activeKnownFilePaths = useMemo(() => {
    if (activeSpaceId === undefined) return undefined
    const listed = knownFilePathsBySpace[activeSpaceId]
    const merged = new Set<string>(listed ?? [])
    for (const [key, items] of Object.entries(entriesByNode)) {
      if (!key.startsWith(`${activeSpaceId}:`)) continue
      for (const item of items) {
        if (item.kind === 'file') merged.add(normalizePrefixKey(item.relPath))
      }
    }
    return merged.size > 0 || listed !== undefined ? merged : undefined
  }, [activeSpaceId, entriesByNode, knownFilePathsBySpace])

  const knownFilesReadyForUpload = !activeSpaceHasScopedMaintain
    || typeof ctx.remote.knowledge?.listSpaceDocuments !== 'function'
    || (activeSpaceId !== undefined && knownFilePathsBySpace[activeSpaceId] !== undefined)

  const expandedDirsRef = useRef(expandedDirs)
  expandedDirsRef.current = expandedDirs
  const entriesByNodeRef = useRef(entriesByNode)
  entriesByNodeRef.current = entriesByNode
  const lastSearchKeyRef = useRef<string>('')

  useEffect(() => {
    if (activeSpaceId === undefined || !activeSpaceSynced) return
    if (activeSpaceContentKey === '' && entriesByNodeRef.current[nodeStorageKey(activeSpaceId, '')] !== undefined) return
    void loadDir(activeSpaceId, '')
    for (const dirKey of expandedDirsRef.current) {
      if (dirKey.startsWith(`${activeSpaceId}:`)) {
        const rel = dirKey.slice(activeSpaceId.length + 1)
        if (rel !== '') void loadDir(activeSpaceId, rel)
      }
    }
  }, [activeSpaceContentKey, activeSpaceId, activeSpaceSynced, loadDir])

  useEffect(() => {
    if (!searchOpen) return
    const timer = setTimeout(() => {
      searchInputRef.current?.focus?.()
    }, 0)
    return () => clearTimeout(timer)
  }, [searchOpen])

  useEffect(() => {
    const trimmed = search.trim()
    if (trimmed === '') {
      lastSearchKeyRef.current = ''
      searchSeqRef.current += 1
      setSearchResults([])
      setSearching(false)
      return
    }
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    const searchKey = `${activeSpaceId ?? ''}\0${trimmed}`
    if (activeSpaceContentKey === '' && lastSearchKeyRef.current === searchKey) return
    lastSearchKeyRef.current = searchKey
    const seq = ++searchSeqRef.current
    setSearching(true)
    const timer = setTimeout(() => {
      void remote.searchFiles(trimmed, 50, activeSpaceId).then((res) => {
        if (seq !== searchSeqRef.current) return
        if (res.ok) {
          setSearchResults(res.value)
        } else {
          setSearchResults([])
          setErrorMsg(remoteErrorMessage(res.error, t('browse.syncFail'), t))
        }
        setSearching(false)
      }).catch((error: unknown) => {
        if (seq !== searchSeqRef.current) return
        setSearchResults([])
        setErrorMsg(error instanceof Error ? error.message : t('browse.syncFail'))
        setSearching(false)
      })
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [activeSpaceContentKey, activeSpaceId, ctx, search, t])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      reviewsSeqRef.current += 1
      previewSubSeqRef.current += 1
      const uploadId = activeUploadIdRef.current
      if (uploadId !== null) {
        activeUploadIdRef.current = null
        void ctx.remote.knowledge?.abortUpload(uploadId)
      }
    }
  }, [ctx])

  const loadReviews = async (scopeOverride?: 'pending' | 'mine') => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || activeSpace === undefined) return
    const targetScope = scopeOverride ?? (activeSpace.permission === 'maintain' ? reviewScope : 'mine')
    const seq = ++reviewsSeqRef.current
    setErrorMsg(null)
    try {
      const res = await remote.listSubmissions(targetScope === 'pending' && activeSpace.permission === 'maintain' ? activeSpace.id : undefined)
      if (!mountedRef.current || seq !== reviewsSeqRef.current) return
      if (res.ok) setSubmissions(res.value)
      else setErrorMsg(remoteErrorMessage(res.error, t('browse.syncFail'), t))
    } catch (error) {
      if (!mountedRef.current || seq !== reviewsSeqRef.current) return
      setErrorMsg(error instanceof Error ? error.message : t('browse.syncFail'))
    }
  }

  const handlePreviewSubmission = async (submissionId: string) => {
    if (previewingSubId === submissionId) {
      previewSubSeqRef.current += 1
      setPreviewingSubId(null)
      setSubPreview(null)
      setSubPreviewLoading(false)
      return
    }
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    const seq = ++previewSubSeqRef.current
    setPreviewingSubId(submissionId)
    setSubPreview(null)
    setSubPreviewLoading(true)
    setErrorMsg(null)
    try {
      const res = await remote.previewSubmission(submissionId)
      if (!mountedRef.current || seq !== previewSubSeqRef.current) return
      if (res.ok) setSubPreview(res.value)
      else {
        setPreviewingSubId(null)
        setErrorMsg(remoteErrorMessage(res.error, t('browse.openFail'), t))
      }
    } catch (error) {
      if (!mountedRef.current || seq !== previewSubSeqRef.current) return
      setPreviewingSubId(null)
      setErrorMsg(error instanceof Error ? error.message : t('browse.openFail'))
    } finally {
      if (mountedRef.current && seq === previewSubSeqRef.current) {
        setSubPreviewLoading(false)
      }
    }
  }

  const handleOpenSubmission = async (submissionId: string) => {
    const remote = ctx.remote.knowledge
    const desktopFiles = safeGetClientService<DesktopFilesClient>(ctx, 'remote.desktopFiles')
    if (remote === undefined || desktopFiles === undefined) {
      setErrorMsg(t('browse.openFail'))
      return
    }
    setErrorMsg(null)
    try {
      const staged = await remote.stageSubmissionForOpen(submissionId)
      if (!staged.ok) {
        setErrorMsg(remoteErrorMessage(staged.error, t('browse.openFail'), t))
        return
      }
      const allowDirectOpen = staged.value.safeDirectOpen && isSafeDirectOpenExtension(staged.value.fileName)
      const opened = allowDirectOpen
        ? await desktopFiles.open({ path: staged.value.path })
        : await desktopFiles.open({ path: staged.value.path, action: 'reveal' })
      if (!opened.ok) {
        setErrorMsg(remoteErrorMessage(opened.error, t('browse.openFail'), t))
        return
      }
      if (!allowDirectOpen) {
        setNotice(t('panel.openSubmissionRevealOnly'))
      }
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.openFail'))
    }
  }

  const handleWithdrawSubmission = async (submissionId: string) => {
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    setErrorMsg(null)
    try {
      const res = await remote.withdrawSubmission(submissionId)
      if (!res.ok) {
        setErrorMsg(remoteErrorMessage(res.error, t('browse.saveFail'), t))
        return
      }
      setNotice(t('panel.withdrawnOk'))
      if (previewingSubId === submissionId) {
        setPreviewingSubId(null)
        setSubPreview(null)
      }
      await loadReviews('mine')
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.saveFail'))
    }
  }

  const handleCreateFolder = async () => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || activeSpace === undefined || folderBusy) return
    const cleaned = normalizeRelPath(newFolderPath)
    if (cleaned === '') return
    setFolderBusy(true)
    setErrorMsg(null)
    try {
      const res = await remote.createFolder(activeSpace.id, cleaned)
      if (!res.ok) {
        setErrorMsg(remoteErrorMessage(res.error, t('browse.saveFail'), t))
        return
      }
      setNewFolderPath('')
      setCreatingFolder(false)
      setNotice(formatText(t, 'panel.folderCreated', { path: res.value.path }))
      await loadDir(activeSpace.id, '')
      const parent = parentDirOf(res.value.path)
      if (parent !== '') {
        setExpandedDirs(prev => new Set(prev).add(nodeStorageKey(activeSpace.id, parent)))
        await loadDir(activeSpace.id, parent)
      }
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.saveFail'))
    } finally {
      setFolderBusy(false)
    }
  }

  const openExternal = async (entry: KnowledgeEntryItem) => {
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
    try {
      await navigator.clipboard.writeText(entry.absPath)
      setNotice(t('browse.copied'))
    } catch {
      setErrorMsg(t('browse.openFail'))
    }
  }

  const toggleDirExpand = (spaceId: string, relPath: string) => {
    const key = nodeStorageKey(spaceId, relPath)
    if (expandedDirs.has(key)) {
      const childPrefix = `${key}/`
      setExpandedDirs((prev) => {
        const next = new Set(prev)
        next.delete(key)
        for (const item of prev) {
          if (item.startsWith(childPrefix)) next.delete(item)
        }
        return next
      })
      setEntriesByNode((prev) => {
        const next: Record<string, KnowledgeEntryItem[]> = {}
        for (const [k, v] of Object.entries(prev)) {
          if (k === key || k.startsWith(childPrefix)) continue
          next[k] = v
        }
        return next
      })
      return
    }
    setExpandedDirs(prev => new Set(prev).add(key))
    if (entriesByNode[key] === undefined) {
      void loadDir(spaceId, relPath)
    }
  }

  const openPreview = async (entry: KnowledgeEntryItem) => {
    if (entry.kind === 'directory') {
      toggleDirExpand(entry.spaceId, entry.relPath)
      return
    }
    setErrorMsg(null)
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
      const sidebarRightSvc = safeGetClientService<KnowledgeClientContext['sidebarRight']>(ctx, 'sidebarRight')
      if (sidebarRightSvc !== undefined) {
        sidebarRightSvc.openResource(address)
        setFallbackEntry(null)
        return
      }
    }
    setFallbackEntry(entry)
  }

  const handleToggleAttach = async (ref: KnowledgeAttachmentRef, space: KnowledgeSpaceState) => {
    if (activeSessionId === undefined) return
    setErrorMsg(null)
    const res = await toggleQuickAttachment(
      ctx,
      store,
      activeSessionId,
      ref,
      { id: space.id, slug: space.slug },
      entriesByNode,
    )
    if (!res.ok) {
      setErrorMsg(res.error ?? t('browse.saveFail'))
    }
  }

  const triggerUpload = (targetPrefix: string) => {
    if (uploading) return
    uploadTargetPrefixRef.current = normalizeRelPath(targetPrefix)
    fileInputRef.current?.click()
  }

  const uploadBrowserFiles = async (files: File[], targetPrefix: string) => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || activeSpace === undefined || uploading || files.length === 0) return
    setUploading(true)
    setErrorMsg(null)
    setNotice(null)
    setUploadProgress('0%')
    const normalizedPrefix = normalizeRelPath(targetPrefix)
    let okCount = 0
    let directCount = 0
    const failures: string[] = []
    let uploadId: string | null = null
    try {
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i]
        if (file === undefined) continue
        const relPath = normalizedPrefix !== '' ? `${normalizedPrefix}/${file.name}` : file.name
        const maintained = canMaintainKnowledgePath(activeSpace, relPath, activeKnownFilePaths)
        const filePrefixLabel = files.length > 1 ? `${i + 1}/${files.length} · ` : ''
        try {
          const started = await remote.beginUpload(activeSpace.id, relPath, file.name, undefined, file.size)
          if (!started.ok) {
            failures.push(`${file.name}: ${remoteErrorMessage(started.error, t('browse.saveFail'), t)}`)
            continue
          }
          uploadId = started.value.uploadId
          activeUploadIdRef.current = uploadId
          let chunkFailed = false
          for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
            const end = Math.min(file.size, offset + CHUNK_BYTES)
            const slice = file.slice(offset, end)
            const chunk = new Uint8Array(await slice.arrayBuffer())
            const appended = await remote.appendUploadChunk(uploadId, uint8ToBase64(chunk))
            if (!appended.ok) {
              await remote.abortUpload(uploadId)
              uploadId = null
              activeUploadIdRef.current = null
              failures.push(`${file.name}: ${remoteErrorMessage(appended.error, t('browse.saveFail'), t)}`)
              chunkFailed = true
              break
            }
            setUploadProgress(`${filePrefixLabel}${Math.round((end / Math.max(1, file.size)) * 100)}%`)
          }
          if (chunkFailed) continue
          if (uploadId === null) continue
          const finished = await remote.finishUpload(uploadId)
          uploadId = null
          activeUploadIdRef.current = null
          if (!finished.ok) {
            failures.push(`${file.name}: ${remoteErrorMessage(finished.error, t('browse.saveFail'), t)}`)
            continue
          }
          okCount += 1
          if (maintained) directCount += 1
        } catch (error) {
          if (uploadId !== null) {
            await remote.abortUpload(uploadId)
            uploadId = null
            activeUploadIdRef.current = null
          }
          failures.push(`${file.name}: ${error instanceof Error ? error.message : t('browse.saveFail')}`)
        }
      }
      if (files.length === 1 && okCount === 1) {
        const only = files[0]
        const relPath = normalizedPrefix !== '' ? `${normalizedPrefix}/${only?.name ?? ''}` : (only?.name ?? '')
        setNotice(formatText(t, directCount === 1 ? 'browse.uploaded' : 'browse.submitted', { name: relPath }))
      } else if (failures.length > 0) {
        setErrorMsg(formatText(t, 'browse.batchPartial', { ok: String(okCount), fail: String(failures.length), detail: failures.slice(0, 3).join('; ') }))
      } else if (okCount > 0) {
        setNotice(formatText(t, directCount === okCount ? 'browse.uploadedBatch' : 'browse.submittedBatch', { ok: String(okCount) }))
      }
      if (directCount > 0) {
        const synced = await remote.syncNow()
        if (!synced.ok) setErrorMsg(remoteErrorMessage(synced.error, t('browse.syncFail'), t))
      }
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
    setPendingDeleteKey(null)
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
    const noteText = (reviewNotes[submissionId] ?? '').trim()
    try {
      const res = await remote.reviewSubmission(submissionId, decision, noteText !== '' ? noteText : undefined)
      if (!res.ok) {
        setErrorMsg(remoteErrorMessage(res.error, t('browse.saveFail'), t))
        return
      }
      if (previewingSubId === submissionId) {
        setPreviewingSubId(null)
        setSubPreview(null)
      }
      setReviewNotes((prev) => {
        const next: Record<string, string> = {}
        for (const [k, v] of Object.entries(prev)) {
          if (k !== submissionId) next[k] = v
        }
        return next
      })
      if (decision === 'approve') {
        const synced = await remote.syncNow()
        if (!synced.ok) setErrorMsg(remoteErrorMessage(synced.error, t('browse.syncFail'), t))
      }
      await loadReviews('pending')
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.saveFail'))
    }
  }

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (search !== '') setSearch('')
      else setSearchOpen(false)
    }
  }

  const selectSpace = (spaceId: string) => {
    reviewsSeqRef.current += 1
    previewSubSeqRef.current += 1
    if (spaceId !== selectedSpaceId) {
      setExpandedDirs(new Set())
      setEntriesByNode({})
    }
    setSelectedSpaceId(spaceId)
    setSearch('')
    setSearchResults([])
    setFallbackEntry(null)
    setPendingDeleteKey(null)
    setShowReviews(false)
    setCreatingFolder(false)
    setPreviewingSubId(null)
    setSubPreview(null)
    setSubPreviewLoading(false)
  }

  const defaultUploadPrefix = activeSpaceSynced && knownFilesReadyForUpload
    ? defaultKnowledgeUploadPrefix(activeSpace, activeKnownFilePaths)
    : null
  const canCreateFolder = activeSpace !== undefined
    && activeSpaceSynced
    && defaultUploadPrefix !== null
    && canMaintainKnowledgePath(
      activeSpace,
      defaultUploadPrefix === '' ? '.folder-probe' : `${defaultUploadPrefix}/.folder-probe`,
      activeKnownFilePaths,
    )
  const canOpenSubmissions = activeSpace !== undefined
    && (activeSpace.permission === 'maintain' || activeSpace.allowContributions === true)
  const toolbarUploadLabel = activeSpace !== undefined && defaultUploadPrefix !== null
    ? (canMaintainKnowledgePath(activeSpace, defaultUploadPrefix === '' ? '.upload-probe' : `${defaultUploadPrefix}/.upload-probe`, activeKnownFilePaths)
      ? t('browse.upload')
      : t('browse.submitUpload'))
    : ''
  const hasSyncedSpaces = useMemo(
    () => snap.spaces.some(space => space.syncPolicy === 'auto' || space.subscribed),
    [snap.spaces],
  )
  const spaceCheckState = activeSpace !== undefined
    ? getNodeCheckState({ spaceId: activeSpace.id, slug: activeSpace.slug, relPath: '', kind: 'space' }, effectiveMap)
    : 'unchecked'

  const renderTreeEntries = (space: KnowledgeSpaceState, prefix: string, depth: number) => {
    const key = nodeStorageKey(space.id, prefix)
    const entries = entriesByNode[key]
    if (loadingDirs.has(key) && entries === undefined) {
      return (
        <div className="dsh_kb_skelList">
          <div className="dsh_kb_skelRow" style={depthStyle(depth)}>
            <span className="dsh_kb_skelBar is-icon" />
            <span className="dsh_kb_skelBar is-short" />
          </div>
          <div className="dsh_kb_skelRow" style={depthStyle(depth)}>
            <span className="dsh_kb_skelBar is-icon" />
            <span className="dsh_kb_skelBar is-mid" />
          </div>
        </div>
      )
    }
    if (entries === undefined) return null
    if (entries.length === 0) {
      return (
        <div className="dsh_kb_treeEmpty" style={depthStyle(depth)}>
          {depth === 0 ? t('browse.empty') : t('attach.folderEmpty')}
        </div>
      )
    }

    return entries.map((entry) => {
      const ref: KnowledgeAttachmentRef = {
        spaceId: space.id,
        slug: space.slug,
        relPath: entry.relPath,
        kind: entry.kind,
      }
      const rowKey = `${entry.kind}:${space.id}:${entry.relPath}`
      const dirKey = nodeStorageKey(space.id, entry.relPath)
      const isExpanded = expandedDirs.has(dirKey)
      const checkState = getNodeCheckState(ref, effectiveMap)
      const isAttached = checkState === 'checked'
      const isMixed = checkState === 'indeterminate'
      const canUploadDir = entry.kind === 'directory' && activeSpaceSynced && canUploadToKnowledgePrefix(space, entry.relPath, activeKnownFilePaths)
      const canDelete = entry.kind === 'file' && entry.id !== undefined && canMaintainKnowledgePath(space, entry.relPath, activeKnownFilePaths)
      const confirmingDelete = pendingDeleteKey === rowKey

      if (entry.kind === 'directory') {
        return (
          <div key={rowKey}>
            <div
              className={`dsh_kb_panelRow ${isAttached ? 'is-attached' : isMixed ? 'is-mixed' : ''} ${dropTargetPrefix === entry.relPath ? 'is-dropTarget' : ''}`}
              style={depthStyle(depth)}
              data-kb-panel-node={`dir:${space.id}:${entry.relPath}`}
              onDragOver={canUploadDir ? (e) => {
                e.preventDefault()
                e.stopPropagation()
                setDropTargetPrefix(entry.relPath)
              } : undefined}
              onDragLeave={canUploadDir ? (e) => {
                const container = e.currentTarget as unknown as { contains?(node: unknown): boolean }
                if (e.relatedTarget == null || container.contains?.(e.relatedTarget) !== true) {
                  setDropTargetPrefix(prev => (prev === entry.relPath ? null : prev))
                }
              } : undefined}
              onDrop={canUploadDir ? (e) => {
                e.preventDefault()
                e.stopPropagation()
                panelDragDepthRef.current = 0
                setPanelDragActive(false)
                setDropTargetPrefix(null)
                const dropped = Array.from((e.dataTransfer as unknown as { files?: FileList | null })?.files ?? [])
                if (dropped.length > 0) void uploadBrowserFiles(dropped, entry.relPath)
              } : undefined}
            >
              <button
                type="button"
                className="dsh_kb_panelRowMain"
                aria-expanded={isExpanded}
                onClick={() => toggleDirExpand(space.id, entry.relPath)}
              >
                <span className={`dsh_kb_treeChevron ${isExpanded ? 'is-expanded' : ''}`}>
                  <ChevronRightIcon size={14} />
                </span>
                <span className="dsh_kb_treeIcon">
                  <FolderIcon size={16} open={isExpanded} />
                </span>
                <span className="dsh_kb_treeName" title={entry.relPath}>{entry.name}</span>
              </button>
              {(canUploadDir || activeSessionId !== undefined) && (
                <div className="dsh_kb_panelRowActions">
                  {canUploadDir && (
                    <Tooltip label={t('panel.uploadToFolder')} side="top">
                      <button
                        type="button"
                        className="dsh_kb_rowActBtn"
                        aria-label={`${t('panel.uploadToFolder')}: ${entry.name}`}
                        disabled={uploading}
                        onClick={(e) => {
                          e.stopPropagation()
                          triggerUpload(entry.relPath)
                        }}
                      >
                        <UploadIcon size={13} />
                      </button>
                    </Tooltip>
                  )}
                  {activeSessionId !== undefined && (
                    <Tooltip label={isAttached ? t('panel.detachRow') : t('panel.attachRow')} side="top">
                      <button
                        type="button"
                        className={`dsh_kb_rowActBtn ${isAttached ? 'is-active' : ''}`}
                        aria-label={`${isAttached ? t('panel.detachRow') : t('panel.attachRow')}: ${entry.name}`}
                        aria-pressed={isAttached}
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleToggleAttach(ref, space)
                        }}
                      >
                        <PinIcon size={13} />
                      </button>
                    </Tooltip>
                  )}
                </div>
              )}
            </div>
            {isExpanded && renderTreeEntries(space, entry.relPath, depth + 1)}
          </div>
        )
      }

      return (
        <div
          key={rowKey}
          className={`dsh_kb_panelRow is-file ${isAttached ? 'is-attached' : ''}`}
          style={depthStyle(depth)}
          data-kb-panel-node={`file:${space.id}:${entry.relPath}`}
        >
          <button
            type="button"
            className="dsh_kb_panelRowMain"
            title={entry.relPath}
            onClick={() => void openPreview(entry)}
          >
            <span className="dsh_kb_panelFileSpacer" aria-hidden="true" />
            <span className="dsh_kb_treeIcon">
              <FileIcon size={16} />
            </span>
            <span className="dsh_kb_treeName">{entry.name}</span>
          </button>
          {confirmingDelete ? (
            <div className="dsh_kb_inlineConfirm">
              <button
                type="button"
                className="dsh_kb_confirmBtn is-danger"
                onClick={(e) => {
                  e.stopPropagation()
                  void handleDeleteDocument(entry)
                }}
              >
                {t('panel.confirmDelete')}
              </button>
              <button
                type="button"
                className="dsh_kb_confirmBtn"
                onClick={(e) => {
                  e.stopPropagation()
                  setPendingDeleteKey(null)
                }}
              >
                {t('attach.cancel')}
              </button>
            </div>
          ) : (
            <>
              <span className="dsh_kb_panelRowMeta">
                {isAttached && <span className="dsh_kb_attachDot" title={t('panel.attached')} />}
                {entry.sizeBytes > 0 ? formatSize(entry.sizeBytes) : ''}
              </span>
              <div className="dsh_kb_panelRowActions">
                {activeSessionId !== undefined && (
                  <Tooltip label={isAttached ? t('panel.detachRow') : t('panel.attachRow')} side="top">
                    <button
                      type="button"
                      className={`dsh_kb_rowActBtn ${isAttached ? 'is-active' : ''}`}
                      aria-label={`${isAttached ? t('panel.detachRow') : t('panel.attachRow')}: ${entry.name}`}
                      aria-pressed={isAttached}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleToggleAttach(ref, space)
                      }}
                    >
                      <PinIcon size={13} />
                    </button>
                  </Tooltip>
                )}
                {canDelete && (
                  <Tooltip label={t('browse.delete')} side="top">
                    <button
                      type="button"
                      className="dsh_kb_rowActBtn is-danger"
                      aria-label={`${t('browse.delete')}: ${entry.name}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setPendingDeleteKey(rowKey)
                      }}
                    >
                      <TrashIcon size={13} />
                    </button>
                  </Tooltip>
                )}
              </div>
            </>
          )}
        </div>
      )
    })
  }

  const renderContent = () => {
    if (snap.spaces.length === 0) {
      return <div className="dsh_kb_emptyState">{t('space.empty')}</div>
    }
    if (activeSpace === undefined) return null

    if (showReviews) {
      const effectiveScope: 'pending' | 'mine' = activeSpace.permission === 'maintain' ? reviewScope : 'mine'
      const statusLabel = (st: KnowledgeSubmissionView['status']) => (
        st === 'approved'
          ? t('panel.submissionStatusApproved')
          : st === 'rejected'
            ? t('panel.submissionStatusRejected')
            : t('panel.submissionStatusPending')
      )
      return (
        <>
          {activeSpace.permission === 'maintain' && (
            <div className="dsh_kb_reviewTabs" role="tablist">
              <button
                type="button"
                role="tab"
                className={`dsh_kb_spacePill ${effectiveScope === 'pending' ? 'is-active' : ''}`}
                aria-selected={effectiveScope === 'pending'}
                onClick={() => {
                  setReviewScope('pending')
                  void loadReviews('pending')
                }}
              >
                {t('panel.reviewsPending')}
              </button>
              <button
                type="button"
                role="tab"
                className={`dsh_kb_spacePill ${effectiveScope === 'mine' ? 'is-active' : ''}`}
                aria-selected={effectiveScope === 'mine'}
                onClick={() => {
                  setReviewScope('mine')
                  void loadReviews('mine')
                }}
              >
                {t('panel.reviewsMine')}
              </button>
            </div>
          )}
          {submissions.length === 0 ? (
            <div className="dsh_kb_emptyState">
              {effectiveScope === 'pending' ? t('panel.submissionsEmpty') : t('panel.mySubmissionsEmpty')}
            </div>
          ) : (
            <div className="dsh_kb_subList">
              {submissions.map((sub) => {
                const isPreviewing = previewingSubId === sub.id
                const noteValue = reviewNotes[sub.id] ?? ''
                return (
                  <div key={sub.id} className="dsh_kb_subCard">
                    <div className="dsh_kb_subHead">
                      <span className="dsh_kb_subTitle" title={sub.title}>{sub.title}</span>
                      <span className={`dsh_kb_badge ${sub.status === 'approved' ? 'is-ok' : sub.status === 'rejected' ? 'is-err' : ''}`}>
                        {statusLabel(sub.status)}
                      </span>
                    </div>
                    <div className="dsh_kb_muted dsh_kb_mono" title={sub.relPath}>{sub.relPath}</div>
                    <div className="dsh_kb_muted">
                      {[sub.userName, sub.sizeBytes > 0 ? formatSize(sub.sizeBytes) : ''].filter(Boolean).join(' · ')}
                    </div>
                    {sub.note !== undefined && sub.note !== '' && (
                      <div className="dsh_kb_muted">{sub.note}</div>
                    )}
                    {sub.reviewNote !== undefined && sub.reviewNote !== '' && (
                      <div className="dsh_kb_muted">{sub.reviewNote}</div>
                    )}
                    <div className="dsh_kb_subActions">
                      <button
                        type="button"
                        className="dsh_kb_btn"
                        onClick={() => void handlePreviewSubmission(sub.id)}
                      >
                        <EyeIcon size={13} />
                        <span>{t('panel.previewSubmission')}</span>
                      </button>
                      <button
                        type="button"
                        className="dsh_kb_btn"
                        onClick={() => void handleOpenSubmission(sub.id)}
                      >
                        {isSafeDirectOpenExtension(sub.relPath) ? t('panel.openSubmission') : t('panel.revealSubmission')}
                      </button>
                    </div>
                    {isPreviewing && (
                      <div className="dsh_kb_subPreview">
                        {subPreviewLoading ? (
                          <div className="dsh_kb_muted">{t('panel.submissionPreviewLoading')}</div>
                        ) : subPreview === null ? null : subPreview.kind === 'image' && subPreview.dataUrl !== undefined ? (
                          <img className="dsh_kb_subPreviewImg" src={subPreview.dataUrl} alt={subPreview.fileName} />
                        ) : subPreview.kind === 'pdf' && subPreview.dataUrl !== undefined ? (
                          <object className="dsh_kb_subPreviewPdf" data={subPreview.dataUrl} type="application/pdf">
                            <div className="dsh_kb_muted">{t('panel.submissionUnsupported')}</div>
                          </object>
                        ) : subPreview.kind === 'unsupported' ? (
                          <div className="dsh_kb_muted">{t('panel.submissionUnsupported')}</div>
                        ) : (
                          <pre className="dsh_kb_subPreviewPre">{subPreview.text ?? ''}</pre>
                        )}
                      </div>
                    )}
                    {sub.status === 'pending' && effectiveScope === 'pending' && activeSpace.permission === 'maintain' && (
                      <>
                        <input
                          type="text"
                          className="dsh_kb_reviewInput"
                          value={noteValue}
                          placeholder={t('panel.reviewNotePlaceholder')}
                          aria-label={t('panel.reviewNotePlaceholder')}
                          onChange={(e) => setReviewNotes(prev => ({ ...prev, [sub.id]: e.target.value }))}
                        />
                        <div className="dsh_kb_subActions">
                          <button type="button" className="dsh_kb_btn" onClick={() => void handleReview(sub.id, 'reject')}>
                            {t('browse.reject')}
                          </button>
                          <button type="button" className="dsh_kb_btn is-primary" onClick={() => void handleReview(sub.id, 'approve')}>
                            {t('browse.approve')}
                          </button>
                        </div>
                      </>
                    )}
                    {sub.status === 'pending' && effectiveScope === 'mine' && (
                      <div className="dsh_kb_subActions">
                        <button type="button" className="dsh_kb_btn" onClick={() => void handleWithdrawSubmission(sub.id)}>
                          {t('panel.withdrawSubmission')}
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      )
    }

    if (!activeSpaceSynced) {
      return (
        <div className="dsh_kb_emptyState">
          <span>{t('panel.notSubscribed')}</span>
          <button type="button" className="dsh_kb_btn" onClick={() => void handleSubscription(activeSpace.id, true)}>
            {t('sync.subscribe')}
          </button>
        </div>
      )
    }

    const trimmedSearch = search.trim()
    if (trimmedSearch !== '') {
      if (searching && searchResults.length === 0) {
        return (
          <div className="dsh_kb_skelList" aria-busy="true">
            <div className="dsh_kb_skelRow">
              <span className="dsh_kb_skelBar is-icon" />
              <span className="dsh_kb_skelBar is-long" />
            </div>
            <div className="dsh_kb_skelRow">
              <span className="dsh_kb_skelBar is-icon" />
              <span className="dsh_kb_skelBar is-mid" />
            </div>
          </div>
        )
      }
      if (searchResults.length === 0) {
        return <div className="dsh_kb_emptyState">{t('attach.searchEmpty')}</div>
      }
      return (
        <div className="dsh_kb_treeList">
          {searchResults.map((entry) => {
            const ref: KnowledgeAttachmentRef = {
              spaceId: entry.spaceId,
              slug: entry.slug,
              relPath: entry.relPath,
              kind: 'file',
            }
            const isAttached = getNodeCheckState(ref, effectiveMap) === 'checked'
            const crumb = parentDirOf(entry.relPath)
            const rowKey = `search:${entry.spaceId}:${entry.relPath}`
            const canDelete = entry.id !== undefined && canMaintainKnowledgePath(activeSpace, entry.relPath, activeKnownFilePaths)
            const confirmingDelete = pendingDeleteKey === rowKey
            return (
              <div
                key={rowKey}
                className={`dsh_kb_panelRow is-file ${isAttached ? 'is-attached' : ''}`}
                data-kb-search-node={`${entry.spaceId}:${entry.relPath}`}
              >
                <button
                  type="button"
                  className="dsh_kb_panelRowMain"
                  title={entry.relPath}
                  onClick={() => void openPreview(entry)}
                >
                  <span className="dsh_kb_treeIcon"><FileIcon size={16} /></span>
                  <span className="dsh_kb_searchText">
                    <span className="dsh_kb_treeName">{entry.name}</span>
                    {crumb !== '' && <span className="dsh_kb_treeSub">{crumb}</span>}
                  </span>
                </button>
                {confirmingDelete ? (
                  <div className="dsh_kb_inlineConfirm">
                    <button
                      type="button"
                      className="dsh_kb_confirmBtn is-danger"
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleDeleteDocument(entry)
                      }}
                    >
                      {t('panel.confirmDelete')}
                    </button>
                    <button
                      type="button"
                      className="dsh_kb_confirmBtn"
                      onClick={(e) => {
                        e.stopPropagation()
                        setPendingDeleteKey(null)
                      }}
                    >
                      {t('attach.cancel')}
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="dsh_kb_panelRowMeta">
                      {isAttached && <span className="dsh_kb_attachDot" title={t('panel.attached')} />}
                    </span>
                    {(activeSessionId !== undefined || canDelete) && (
                      <div className="dsh_kb_panelRowActions">
                        {activeSessionId !== undefined && (
                          <Tooltip label={isAttached ? t('panel.detachRow') : t('panel.attachRow')} side="top">
                            <button
                              type="button"
                              className={`dsh_kb_rowActBtn ${isAttached ? 'is-active' : ''}`}
                              aria-label={`${isAttached ? t('panel.detachRow') : t('panel.attachRow')}: ${entry.name}`}
                              aria-pressed={isAttached}
                              onClick={(e) => {
                                e.stopPropagation()
                                void handleToggleAttach(ref, activeSpace)
                              }}
                            >
                              <PinIcon size={13} />
                            </button>
                          </Tooltip>
                        )}
                        {canDelete && (
                          <Tooltip label={t('browse.delete')} side="top">
                            <button
                              type="button"
                              className="dsh_kb_rowActBtn is-danger"
                              aria-label={`${t('browse.delete')}: ${entry.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                setPendingDeleteKey(rowKey)
                              }}
                            >
                              <TrashIcon size={13} />
                            </button>
                          </Tooltip>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )
          })}
        </div>
      )
    }

    return (
      <div className="dsh_kb_treeList">
        {renderTreeEntries(activeSpace, '', 0)}
      </div>
    )
  }

  const headerTitle = snap.spaces.length === 1 && activeSpace !== undefined ? activeSpace.name : t('panel.title')
  const statusKind = activeSpace?.status === 'synced'
    ? 'is-ok'
    : activeSpace?.status === 'error' || activeSpace?.status === 'auth_error'
      ? 'is-err'
      : activeSpace?.status === 'syncing'
        ? 'is-warn'
        : ''

  return (
    <div className="dsh_kb_panel">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from((e.target as unknown as { files?: FileList | null }).files ?? [])
          if (files.length > 0) void uploadBrowserFiles(files, uploadTargetPrefixRef.current)
        }}
      />
      <div className="dsh_kb_panelHeader">
        <div className="dsh_kb_panelTitleWrap">
          <span className="dsh_kb_treeIcon"><BookIcon size={16} /></span>
          <span className="dsh_kb_panelTitle" title={headerTitle}>{headerTitle}</span>
          {activeSpace !== undefined && (
            <span className={`dsh_kb_statusDot ${statusKind}`} title={t(`status.${activeSpace.status}`)} />
          )}
        </div>
        <div className="dsh_kb_panelTools">
          {activeSpaceSynced && (
            <Tooltip label={t('panel.searchToggle')} side="bottom">
              <button
                type="button"
                className={`dsh_kb_iconTool ${searchOpen ? 'is-active' : ''}`}
                aria-label={t('panel.searchToggle')}
                aria-expanded={searchOpen}
                onClick={() => {
                  setShowReviews(false)
                  setSearchOpen((prev) => {
                    if (prev) setSearch('')
                    return !prev
                  })
                }}
              >
                <SearchIcon size={15} />
              </button>
            </Tooltip>
          )}
          {canCreateFolder && (
            <Tooltip label={t('panel.newFolder')} side="bottom">
              <button
                type="button"
                className={`dsh_kb_iconTool ${creatingFolder ? 'is-active' : ''}`}
                aria-label={t('panel.newFolder')}
                aria-expanded={creatingFolder}
                onClick={() => {
                  setShowReviews(false)
                  setCreatingFolder(prev => !prev)
                }}
              >
                <FolderPlusIcon size={15} />
              </button>
            </Tooltip>
          )}
          {defaultUploadPrefix !== null && (
            <Tooltip label={toolbarUploadLabel} side="bottom">
              <button
                type="button"
                className="dsh_kb_iconTool"
                aria-label={toolbarUploadLabel}
                disabled={uploading}
                onClick={() => triggerUpload(defaultUploadPrefix)}
              >
                <UploadIcon size={15} />
              </button>
            </Tooltip>
          )}
          {canOpenSubmissions && (
            <Tooltip label={t('browse.submissions')} side="bottom">
              <button
                type="button"
                className={`dsh_kb_iconTool ${showReviews ? 'is-active' : ''}`}
                aria-label={t('browse.submissions')}
                aria-pressed={showReviews}
                onClick={() => {
                  const next = !showReviews
                  setShowReviews(next)
                  if (next) {
                    const initialScope = activeSpace.permission === 'maintain' ? reviewScope : 'mine'
                    setReviewScope(initialScope)
                    void loadReviews(initialScope)
                  }
                }}
              >
                <InboxIcon size={15} />
              </button>
            </Tooltip>
          )}
          {hasSyncedSpaces && activeSessionId !== undefined && (
            <Tooltip label={t('panel.manageAttach')} side="bottom">
              <button
                type="button"
                className="dsh_kb_iconTool"
                aria-label={t('panel.manageAttach')}
                onClick={(e) => store.openAttachModal(activeSessionId, e.currentTarget as unknown as { focus?: () => void; isConnected?: boolean })}
              >
                <SlidersIcon size={15} />
              </button>
            </Tooltip>
          )}
          <Tooltip label={snap.syncing ? t('sync.syncing') : t('sync.now')} side="bottom">
            <button
              type="button"
              className="dsh_kb_iconTool"
              aria-label={snap.syncing ? t('sync.syncing') : t('sync.now')}
              disabled={snap.syncing}
              onClick={() => void handleSyncNow()}
            >
              <RefreshIcon size={15} className={snap.syncing ? 'dsh_kb_spin' : undefined} />
            </button>
          </Tooltip>
        </div>
      </div>

      {snap.spaces.length > 1 && (
        <div className="dsh_kb_spaceStrip" role="tablist" aria-label={t('panel.title')}>
          {snap.spaces.map((space) => {
            const active = space.id === activeSpace?.id
            return (
              <button
                key={space.id}
                type="button"
                role="tab"
                className={`dsh_kb_spacePill ${active ? 'is-active' : ''}`}
                aria-selected={active}
                onClick={() => selectSpace(space.id)}
              >
                <span className="dsh_kb_spacePillName">{space.name}</span>
                {space.syncPolicy === 'optional' && !space.subscribed && (
                  <span className="dsh_kb_spacePillDot" title={t('status.idle')} />
                )}
              </button>
            )
          })}
        </div>
      )}

      {activeSpace !== undefined && (
        <div className="dsh_kb_spaceMeta">
          <span className="dsh_kb_spaceMetaText">
            {[
              activeSpace.spaceType === 'project' ? t('panel.spaceTypeProject') : t('panel.spaceTypeDepartment'),
              t(`perm.${activeSpace.permission}`),
              formatText(t, 'attach.fileCount', { count: activeSpace.fileCount }),
            ].join(' · ')}
          </span>
          <div className="dsh_kb_spaceMetaActions">
            {activeSpaceSynced && activeSessionId !== undefined && (
              <button
                type="button"
                className={`dsh_kb_miniBtn ${spaceCheckState === 'checked' ? 'is-active' : ''}`}
                onClick={() => void handleToggleAttach(
                  { spaceId: activeSpace.id, slug: activeSpace.slug, relPath: '', kind: 'space' },
                  activeSpace,
                )}
              >
                {spaceCheckState === 'checked' ? t('panel.detachSpace') : t('panel.attachSpace')}
              </button>
            )}
            {activeSpace.syncPolicy === 'optional' && (
              <button
                type="button"
                className="dsh_kb_miniBtn"
                onClick={() => void handleSubscription(activeSpace.id, !activeSpace.subscribed)}
              >
                {activeSpace.subscribed ? t('sync.unsubscribe') : t('sync.subscribe')}
              </button>
            )}
          </div>
        </div>
      )}

      {creatingFolder && !showReviews && activeSpaceSynced && (
        <div className="dsh_kb_folderForm">
          <input
            type="text"
            className="dsh_kb_folderInput"
            value={newFolderPath}
            placeholder={t('panel.newFolderPlaceholder')}
            aria-label={t('panel.newFolder')}
            onChange={(e) => setNewFolderPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateFolder()
              else if (e.key === 'Escape') {
                setCreatingFolder(false)
                setNewFolderPath('')
              }
            }}
          />
          <button
            type="button"
            className="dsh_kb_btn is-primary"
            disabled={folderBusy || newFolderPath.trim() === ''}
            onClick={() => void handleCreateFolder()}
          >
            {t('panel.createFolder')}
          </button>
          <button
            type="button"
            className="dsh_kb_btn"
            onClick={() => {
              setCreatingFolder(false)
              setNewFolderPath('')
            }}
          >
            {t('attach.cancel')}
          </button>
        </div>
      )}

      {searchOpen && !showReviews && activeSpaceSynced && (
        <div className="dsh_kb_panelSearch">
          <div className="dsh_kb_searchWrap">
            <span className="dsh_kb_searchIcon" aria-hidden="true">
              <SearchIcon size={14} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dsh_kb_searchInput"
              value={search}
              placeholder={t('browse.search')}
              aria-label={t('browse.search')}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={onSearchKeyDown}
            />
            {search !== '' && (
              <button
                type="button"
                className="dsh_kb_searchClear"
                aria-label={t('attach.clearSearch')}
                onClick={() => setSearch('')}
              >
                <CloseIcon size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      {uploading && (
        <div className="dsh_kb_noticeBar" role="status">
          <span>{t('browse.uploading')} {uploadProgress}</span>
        </div>
      )}
      {snap.authError && (
        <div className="dsh_kb_panelAlert is-err" role="alert">
          <span>{t('sync.authError')}</span>
        </div>
      )}
      {errorMsg && (
        <div className="dsh_kb_panelAlert is-err" role="alert">
          <span className="dsh_kb_inlineErrorText">{errorMsg}</span>
          <button
            type="button"
            className="dsh_kb_alertClose"
            aria-label={t('panel.dismiss')}
            onClick={() => setErrorMsg(null)}
          >
            <CloseIcon size={12} />
          </button>
        </div>
      )}
      {notice && (
        <div className="dsh_kb_noticeBar" role="status">
          <span className="dsh_kb_inlineErrorText">{notice}</span>
          <button
            type="button"
            className="dsh_kb_alertClose"
            aria-label={t('panel.dismiss')}
            onClick={() => setNotice(null)}
          >
            <CloseIcon size={12} />
          </button>
        </div>
      )}
      {fallbackEntry && (
        <div className="dsh_kb_fallbackCard">
          <div className="dsh_kb_fallbackTitle">{fallbackEntry.name} ({formatSize(fallbackEntry.sizeBytes)})</div>
          <div className="dsh_kb_muted dsh_kb_mono" title={fallbackEntry.absPath}>{fallbackEntry.absPath}</div>
          <div className="dsh_kb_subActions">
            <button type="button" className="dsh_kb_btn" onClick={() => void openExternal(fallbackEntry)}>
              {t('browse.openSystem')}
            </button>
            <button type="button" className="dsh_kb_btn" onClick={() => void copyEntryPath(fallbackEntry)}>
              {t('browse.copyPath')}
            </button>
          </div>
        </div>
      )}

      <div
        className={`dsh_kb_panelBody ${panelDragActive && defaultUploadPrefix !== null ? 'is-dropTarget' : ''}`}
        onDragEnter={defaultUploadPrefix !== null ? (e) => {
          e.preventDefault()
          panelDragDepthRef.current += 1
          setPanelDragActive(true)
        } : undefined}
        onDragOver={defaultUploadPrefix !== null ? (e) => {
          e.preventDefault()
        } : undefined}
        onDragLeave={defaultUploadPrefix !== null ? () => {
          panelDragDepthRef.current = Math.max(0, panelDragDepthRef.current - 1)
          if (panelDragDepthRef.current === 0) {
            setPanelDragActive(false)
            setDropTargetPrefix(null)
          }
        } : undefined}
        onDragEnd={defaultUploadPrefix !== null ? () => {
          panelDragDepthRef.current = 0
          setPanelDragActive(false)
          setDropTargetPrefix(null)
        } : undefined}
        onDrop={defaultUploadPrefix !== null ? (e) => {
          e.preventDefault()
          panelDragDepthRef.current = 0
          setPanelDragActive(false)
          setDropTargetPrefix(null)
          const dropped = Array.from((e.dataTransfer as unknown as { files?: FileList | null })?.files ?? [])
          if (dropped.length > 0) void uploadBrowserFiles(dropped, defaultUploadPrefix)
        } : undefined}
      >
        {renderContent()}
      </div>
    </div>
  )
}
