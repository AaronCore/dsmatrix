import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { SearchIcon } from '../icons.tsx'
import type {
  TranslateFn,
  WorkbenchKnowledgeActions,
  WorkbenchKnowledgeDocument,
  WorkbenchKnowledgePreview,
  WorkbenchKnowledgeSpace,
} from '../types.ts'
import { filterTabbableElements } from './ConfirmModal.tsx'

export interface WorkbenchKbTreeNode {
  path: string
  name: string
  depth: number
  children: WorkbenchKbTreeNode[]
  directDocs: WorkbenchKnowledgeDocument[]
  totalDocCount: number
}

export function buildWorkbenchKbTree(docs: readonly WorkbenchKnowledgeDocument[]): {
  root: WorkbenchKbTreeNode
  nodesByPath: Map<string, WorkbenchKbTreeNode>
  ancestorPaths: (rawPath: string) => string[]
} {
  const nodesByPath = new Map<string, WorkbenchKbTreeNode>()
  const makeNode = (path: string, name: string, depth: number): WorkbenchKbTreeNode => ({
    path,
    name,
    depth,
    children: [],
    directDocs: [],
    totalDocCount: 0,
  })
  const root = makeNode('', '', 0)
  nodesByPath.set('', root)

  const ensureFolder = (folderPath: string): WorkbenchKbTreeNode => {
    const clean = folderPath.split('/').map(s => s.trim()).filter(Boolean).join('/')
    if (clean === '') return root
    const parts = clean.split('/')
    let parent = root
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]
      if (part === undefined) continue
      const currentPath = parts.slice(0, i + 1).join('/')
      let node = nodesByPath.get(currentPath)
      if (node === undefined) {
        node = makeNode(currentPath, part, i + 1)
        nodesByPath.set(currentPath, node)
        parent.children.push(node)
      }
      parent = node
    }
    return parent
  }

  for (const doc of docs) {
    const parts = doc.relPath.split('/').map(s => s.trim()).filter(Boolean)
    const parentPath = parts.length > 1 ? parts.slice(0, -1).join('/') : ''
    ensureFolder(parentPath).directDocs.push(doc)
  }

  const finalize = (node: WorkbenchKbTreeNode): number => {
    node.children.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    node.directDocs.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    let count = node.directDocs.length
    for (const child of node.children) {
      count += finalize(child)
    }
    node.totalDocCount = count
    return count
  }
  finalize(root)

  const ancestorPaths = (rawPath: string): string[] => {
    const parts = rawPath.split('/').map(s => s.trim()).filter(Boolean)
    const out: string[] = []
    for (let i = 1; i < parts.length; i += 1) {
      out.push(parts.slice(0, i).join('/'))
    }
    return out
  }

  return { root, nodesByPath, ancestorPaths }
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

const CSV_PREVIEW_MAX_ROWS = 500
const CSV_PREVIEW_MAX_COLS = 50
const CSV_PREVIEW_MAX_CELLS = 10_000
const MARKDOWN_PREVIEW_MAX_LINES = 1_500
const TEXT_PREVIEW_MAX_LINES = 2_000
const LIST_PAGE_SIZE = 200
const MODAL_FOCUSABLE_SELECTOR = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function parseCsvRows(rawText: string, delimiter: string): { rows: string[][]; truncated: boolean; colsTruncated: boolean } {
  const text = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let truncated = false
  let colsTruncated = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"' && cell === '') { inQuotes = true; continue }
    if (ch === delimiter) {
      if (row.length < CSV_PREVIEW_MAX_COLS) row.push(cell)
      else colsTruncated = true
      cell = ''
      continue
    }
    if (ch === '\r') continue
    if (ch === '\n') {
      if (row.length < CSV_PREVIEW_MAX_COLS) row.push(cell)
      else colsTruncated = true
      rows.push(row)
      row = []
      cell = ''
      if (rows.length > CSV_PREVIEW_MAX_ROWS + 1) {
        truncated = true
        break
      }
      continue
    }
    cell += ch
  }
  if (!truncated && (cell !== '' || row.length > 0)) {
    if (rows.length > CSV_PREVIEW_MAX_ROWS) {
      truncated = true
    } else {
      if (row.length < CSV_PREVIEW_MAX_COLS) row.push(cell)
      else colsTruncated = true
      rows.push(row)
    }
  }
  if (rows.length > CSV_PREVIEW_MAX_ROWS + 1) {
    truncated = true
    rows.length = CSV_PREVIEW_MAX_ROWS + 1
  }
  return { rows, truncated, colsTruncated }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const fromBase64 = (Uint8Array as unknown as { fromBase64?: (input: string) => Uint8Array<ArrayBuffer> }).fromBase64
  if (typeof fromBase64 === 'function') {
    return new Blob([fromBase64(base64)], { type: mimeType || 'application/octet-stream' })
  }
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i)
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' })
}

function dataUrlToBlobUrl(dataUrl: string): string | null {
  try {
    const comma = dataUrl.indexOf(',')
    if (comma < 0) return null
    const header = dataUrl.slice(0, comma)
    const mimeMatch = /^data:([^;]+)/i.exec(header)
    const mime = mimeMatch?.[1] ?? 'application/octet-stream'
    const base64 = dataUrl.slice(comma + 1)
    return URL.createObjectURL(base64ToBlob(base64, mime))
  } catch {
    return null
  }
}

function triggerBrowserDownload(fileName: string, base64: string, mimeType: string): void {
  const blob = base64ToBlob(base64, mimeType)
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.hidden = true
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => { URL.revokeObjectURL(url) }, 1_000)
}

function renderInlineMarkdown(line: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/g
  let last = 0
  let idx = 0
  for (const match of line.matchAll(re)) {
    const start = match.index ?? 0
    if (start > last) out.push(line.slice(last, start))
    const token = match[0]
    if (token.startsWith('`')) out.push(<code key={`${keyPrefix}-c-${idx}`}>{token.slice(1, -1)}</code>)
    else out.push(<strong key={`${keyPrefix}-b-${idx}`}>{token.slice(2, -2)}</strong>)
    last = start + token.length
    idx += 1
  }
  if (last < line.length) out.push(line.slice(last))
  return out
}

function MarkdownPreview({ text, truncatedNotice }: { text: string; truncatedNotice?: string }) {
  const blocks: ReactNode[] = []
  const allLines = text.replace(/\r\n/g, '\n').split('\n')
  const truncated = allLines.length > MARKDOWN_PREVIEW_MAX_LINES
  const lines = truncated ? allLines.slice(0, MARKDOWN_PREVIEW_MAX_LINES) : allLines
  let inCode = false
  let codeLines: string[] = []
  let listItems: ReactNode[] = []

  const flushList = (key: string) => {
    if (listItems.length > 0) {
      blocks.push(<ul key={key}>{listItems}</ul>)
      listItems = []
    }
  }

  lines.forEach((line, index) => {
    if (line.trimStart().startsWith('```')) {
      flushList(`ul-${index}`)
      if (inCode) {
        blocks.push(<pre key={`pre-${index}`} className="dsh_wb_kb_code"><code>{codeLines.join('\n')}</code></pre>)
        codeLines = []
        inCode = false
      } else {
        inCode = true
      }
      return
    }
    if (inCode) {
      codeLines.push(line)
      return
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading !== null) {
      flushList(`ul-${index}`)
      const level = (heading[1] ?? '').length
      const content = renderInlineMarkdown(heading[2] ?? '', `h-${index}`)
      if (level === 1) blocks.push(<h2 key={`h-${index}`}>{content}</h2>)
      else if (level === 2) blocks.push(<h3 key={`h-${index}`}>{content}</h3>)
      else blocks.push(<h4 key={`h-${index}`}>{content}</h4>)
      return
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (bullet !== null) {
      listItems.push(<li key={`li-${index}`}>{renderInlineMarkdown(bullet[1] ?? '', `li-${index}`)}</li>)
      return
    }
    if (line.trim() === '') {
      flushList(`ul-${index}`)
      return
    }
    flushList(`ul-${index}`)
    blocks.push(<p key={`p-${index}`}>{renderInlineMarkdown(line, `p-${index}`)}</p>)
  })
  flushList('ul-end')
  if (inCode && codeLines.length > 0) {
    blocks.push(<pre key="pre-end" className="dsh_wb_kb_code"><code>{codeLines.join('\n')}</code></pre>)
  }
  return (
    <div className="dsh_wb_kb_markdown">
      {blocks}
      {truncated && truncatedNotice !== undefined && (
        <div className="dsh_wb_kb_csvNote">{truncatedNotice}</div>
      )}
    </div>
  )
}

function FolderGlyph({ open }: { open?: boolean }) {
  return (
    <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {open
        ? <>
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3z" />
            <path d="M3 10h18l-1.5 8a2 2 0 0 1-2 1.6H6.5a2 2 0 0 1-2-1.6z" />
          </>
        : <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />}
    </svg>
  )
}

function FileGlyph() {
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </svg>
  )
}

function ChevronGlyph({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={expanded ? 'dsh_wb_kb_chev is-open' : 'dsh_wb_kb_chev'}
      aria-hidden="true"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

function CloseGlyph() {
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

export interface KnowledgeTabProps {
  available: boolean
  syncing: boolean
  authError: string | null
  spaces: WorkbenchKnowledgeSpace[]
  actions?: WorkbenchKnowledgeActions
  onRefreshEnterprise?: () => Promise<{ ok: boolean; error?: string }>
  t: TranslateFn
}

interface FocusTargetLike {
  focus?: () => void
  getAttribute?: (name: string) => string | null
}

interface ContainerLike {
  focus?: () => void
  querySelectorAll?: (selector: string) => ArrayLike<FocusTargetLike>
}

export function KnowledgeTab({ available, syncing, authError, spaces, actions, onRefreshEnterprise, t }: KnowledgeTabProps) {
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null)
  const [docs, setDocs] = useState<WorkbenchKnowledgeDocument[]>([])
  const [docsLoading, setDocsLoading] = useState(false)
  const [docsError, setDocsError] = useState<string | null>(null)
  const [selectedFolder, setSelectedFolder] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['']))
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [visibleCount, setVisibleCount] = useState(LIST_PAGE_SIZE)
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null)
  const [busyDownloadPath, setBusyDownloadPath] = useState<string | null>(null)
  const [busySubSpaceId, setBusySubSpaceId] = useState<string | null>(null)
  const [syncEpoch, setSyncEpoch] = useState(0)

  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewData, setPreviewData] = useState<WorkbenchKnowledgePreview | null>(null)
  const [previewSpaceId, setPreviewSpaceId] = useState<string | null>(null)
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null)
  const [syncBusy, setSyncBusy] = useState(false)

  const mountedRef = useRef(true)
  const previewRequestIdRef = useRef(0)
  const prevActiveSpaceIdRef = useRef<string | null>(null)
  const loadedSpaceKeyRef = useRef<string>('')
  const pdfBlobUrlRef = useRef<string | null>(null)
  const shouldInitExpandRef = useRef(true)
  const modalRef = useRef<HTMLDivElement | null>(null)
  const treeRef = useRef<HTMLDivElement | null>(null)

  const revokePdfBlob = () => {
    if (pdfBlobUrlRef.current !== null) {
      URL.revokeObjectURL(pdfBlobUrlRef.current)
      pdfBlobUrlRef.current = null
    }
    setPdfBlobUrl(null)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      previewRequestIdRef.current = (previewRequestIdRef.current ?? 0) + 1
      if (pdfBlobUrlRef.current !== null) {
        URL.revokeObjectURL(pdfBlobUrlRef.current)
        pdfBlobUrlRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(searchInput) }, 200)
    return () => { clearTimeout(timer) }
  }, [searchInput])

  const activeSpace = spaces.find(s => s.id === selectedSpaceId) ?? spaces[0] ?? null
  const activeSpaceId = activeSpace?.id ?? null
  const activeSpaceStatus = activeSpace?.status ?? null
  const hasAuthError = authError !== null || activeSpaceStatus === 'auth_error'
  const activeSpaceContentKey = activeSpace === null || hasAuthError || activeSpace.status === 'syncing'
    ? ''
    : `${String(activeSpace.manifestRevision ?? '')}|${activeSpace.manifestHash ?? ''}|${String(activeSpace.fileCount ?? 0)}`

  const closePreview = () => {
    previewRequestIdRef.current = (previewRequestIdRef.current ?? 0) + 1
    revokePdfBlob()
    setPreviewOpen(false)
    setPreviewLoading(false)
    setPreviewError(null)
    setPreviewData(null)
    setPreviewSpaceId(null)
  }

  useEffect(() => {
    if (prevActiveSpaceIdRef.current !== null && prevActiveSpaceIdRef.current !== activeSpaceId) {
      loadedSpaceKeyRef.current = ''
      setDocs([])
      setDocsError(null)
      setDocsLoading(false)
      setSelectedFolder('')
      setSearchInput('')
      setSearch('')
      setVisibleCount(LIST_PAGE_SIZE)
      shouldInitExpandRef.current = true
      closePreview()
    }
    prevActiveSpaceIdRef.current = activeSpaceId
  }, [activeSpaceId])

  useEffect(() => {
    setVisibleCount(LIST_PAGE_SIZE)
  }, [activeSpaceId, selectedFolder, search])

  useEffect(() => {
    if (activeSpaceId === null || actions === undefined) {
      loadedSpaceKeyRef.current = ''
      setDocs([])
      setDocsError(null)
      setDocsLoading(false)
      return
    }
    if (activeSpaceContentKey === '') {
      // Skip refetching while syncing or unauthenticated; clear stale errors in auth_error state.
      if (hasAuthError) {
        loadedSpaceKeyRef.current = ''
        setDocs([])
        setDocsError(null)
      }
      setDocsLoading(false)
      return
    }
    const fetchKey = `${activeSpaceId}|${activeSpaceContentKey}|${String(syncEpoch)}`
    if (loadedSpaceKeyRef.current === fetchKey) return
    let alive = true
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const connectionErrorText = t('wb.kb.connectionError')
    const isTransientConnectionError = (msg: string): boolean => (
      msg === connectionErrorText
      || /failed to fetch|gateway\/carrier-lost|no longer mounted|client api:/i.test(msg)
    )
    setDocsLoading(true)
    setDocsError(null)
    const runLoad = (attempt: number): void => {
      void actions.listSpaceDocuments(activeSpaceId).then((res) => {
        if (!alive) return
        if (res.ok) {
          loadedSpaceKeyRef.current = fetchKey
          shouldInitExpandRef.current = true
          setDocs(res.documents ?? [])
          setDocsLoading(false)
          return
        }
        const message = res.error ?? t('wb.kb.loadDocsFail')
        if (attempt === 0 && isTransientConnectionError(message)) {
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            if (alive) runLoad(1)
          }, 400)
          return
        }
        loadedSpaceKeyRef.current = ''
        setDocs([])
        setDocsError(isTransientConnectionError(message) ? connectionErrorText : message)
        setDocsLoading(false)
      }).catch((err: unknown) => {
        if (!alive) return
        const message = err instanceof Error ? err.message : String(err)
        if (attempt === 0 && isTransientConnectionError(message)) {
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            if (alive) runLoad(1)
          }, 400)
          return
        }
        loadedSpaceKeyRef.current = ''
        setDocs([])
        setDocsError(isTransientConnectionError(message) ? connectionErrorText : message)
        setDocsLoading(false)
      })
    }
    runLoad(0)
    return () => {
      alive = false
      if (retryTimer !== undefined) clearTimeout(retryTimer)
    }
  }, [activeSpaceId, hasAuthError, activeSpaceContentKey, syncEpoch, actions, t])

  useEffect(() => {
    if (previewData?.kind === 'pdf' && previewData.dataUrl !== undefined) {
      const url = dataUrlToBlobUrl(previewData.dataUrl)
      if (url === null) {
        revokePdfBlob()
        setPreviewError(t('wb.kb.previewFail'))
        return
      }
      if (pdfBlobUrlRef.current !== null) URL.revokeObjectURL(pdfBlobUrlRef.current)
      pdfBlobUrlRef.current = url
      setPdfBlobUrl(url)
      setPreviewData(prev => (prev !== null && prev.kind === 'pdf' && prev.dataUrl !== undefined ? { ...prev, dataUrl: undefined } : prev))
    } else if (previewData?.kind !== 'pdf') {
      revokePdfBlob()
    }
  }, [previewData, t])

  useEffect(() => {
    if (!previewOpen || typeof document === 'undefined') return undefined
    const previousFocus = document.activeElement as unknown as FocusTargetLike | null
    const container = modalRef.current as unknown as ContainerLike | null
    if (container !== null && typeof container.focus === 'function') {
      container.focus()
    }
    return () => {
      if (previousFocus !== null && typeof previousFocus.focus === 'function') {
        previousFocus.focus()
      }
    }
  }, [previewOpen])

  useEffect(() => {
    if (!previewOpen || typeof window === 'undefined') return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closePreview()
        return
      }
      if (event.key !== 'Tab' || typeof document === 'undefined') return
      const container = modalRef.current as unknown as ContainerLike | null
      if (container === null || typeof container.querySelectorAll !== 'function') return
      const focusables = filterTabbableElements(Array.from(container.querySelectorAll(MODAL_FOCUSABLE_SELECTOR)))
      if (focusables.length === 0) {
        event.preventDefault()
        container.focus?.()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement as unknown as FocusTargetLike | null
      if (event.shiftKey) {
        if (active === first || !focusables.includes(active as never)) {
          event.preventDefault()
          last?.focus?.()
        }
        return
      }
      if (active === last || !focusables.includes(active as never)) {
        event.preventDefault()
        first?.focus?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [previewOpen])

  const tree = useMemo(() => buildWorkbenchKbTree(docs), [docs])

  useEffect(() => {
    if (!shouldInitExpandRef.current) return
    shouldInitExpandRef.current = false
    const initExpanded = new Set<string>([''])
    if (tree.nodesByPath.size <= 30) {
      for (const child of tree.root.children) initExpanded.add(child.path)
    }
    setExpanded(initExpanded)
  }, [tree])

  useEffect(() => {
    if (!docsLoading && selectedFolder !== '' && !tree.nodesByPath.has(selectedFolder)) {
      setSelectedFolder('')
    }
  }, [docsLoading, selectedFolder, tree])

  const currentNode = tree.nodesByPath.get(selectedFolder) ?? tree.root

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (q !== '') {
      const matched = docs.filter((doc) => {
        if (selectedFolder !== '' && !doc.relPath.startsWith(selectedFolder + '/')) return false
        return doc.title.toLowerCase().includes(q) || doc.relPath.toLowerCase().includes(q)
      })
      return { folders: [] as WorkbenchKbTreeNode[], files: matched }
    }
    return { folders: currentNode.children, files: currentNode.directDocs }
  }, [currentNode, docs, search, selectedFolder])

  const breadcrumbs = useMemo(() => {
    const clean = selectedFolder.split('/').filter(Boolean)
    return [
      { path: '', label: t('wb.kb.root') },
      ...clean.map((name, i) => ({ path: clean.slice(0, i + 1).join('/'), label: name })),
    ]
  }, [selectedFolder, t])

  const selectFolder = (path: string, shouldExpand = false) => {
    setSelectedFolder(path)
    setExpanded((prev) => {
      const next = new Set(prev)
      next.add('')
      for (const anc of tree.ancestorPaths(path)) next.add(anc)
      if (shouldExpand && path !== '') next.add(path)
      return next
    })
  }

  const toggleExpand = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const handleSync = async () => {
    if (actions === undefined || syncBusy) return
    setSyncBusy(true)
    setFeedback(null)
    try {
      if (hasAuthError && onRefreshEnterprise !== undefined) {
        const entRes = await onRefreshEnterprise().catch((err: unknown) => ({
          ok: false as const,
          error: err instanceof Error ? err.message : String(err),
        }))
        if (!mountedRef.current) return
        if (!entRes.ok) {
          setFeedback({ text: entRes.error ?? t('wb.kb.syncFail'), isError: true })
          return
        }
      }
      const res = await actions.syncNow()
      if (!mountedRef.current) return
      if (!res.ok) setFeedback({ text: res.error ?? t('wb.kb.syncFail'), isError: true })
      else {
        setSyncEpoch(n => n + 1)
        setFeedback({ text: t('wb.kb.syncDone'), isError: false })
      }
    } finally {
      if (mountedRef.current) setSyncBusy(false)
    }
  }

  const handleToggleSubscription = async (space: WorkbenchKnowledgeSpace) => {
    if (actions === undefined || busySubSpaceId !== null) return
    setBusySubSpaceId(space.id)
    setFeedback(null)
    try {
      const res = await actions.setSubscription(space.id, !space.subscribed)
      if (mountedRef.current && !res.ok) setFeedback({ text: res.error ?? t('wb.kb.syncFail'), isError: true })
    } finally {
      if (mountedRef.current) setBusySubSpaceId(null)
    }
  }

  const handleOpenPreview = async (spaceId: string, doc: WorkbenchKnowledgeDocument) => {
    if (actions === undefined) return
    const reqId = (previewRequestIdRef.current ?? 0) + 1
    previewRequestIdRef.current = reqId
    setPreviewOpen(true)
    setPreviewLoading(true)
    setPreviewError(null)
    setPreviewData(null)
    setPreviewSpaceId(spaceId)
    try {
      const res = await actions.previewDocument(spaceId, doc.relPath)
      if (!mountedRef.current || reqId !== previewRequestIdRef.current) return
      if (!res.ok || res.preview === undefined) {
        setPreviewError(res.error ?? t('wb.kb.previewFail'))
      } else {
        setPreviewData(res.preview)
      }
    } catch (err) {
      if (!mountedRef.current || reqId !== previewRequestIdRef.current) return
      setPreviewError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mountedRef.current && reqId === previewRequestIdRef.current) setPreviewLoading(false)
    }
  }

  const handleDownload = async (spaceId: string, relPath: string) => {
    if (actions === undefined || busyDownloadPath !== null) return
    setBusyDownloadPath(relPath)
    setFeedback(null)
    try {
      const res = await actions.downloadDocument(spaceId, relPath)
      if (!mountedRef.current) return
      if (!res.ok || res.file === undefined) {
        setFeedback({ text: res.error ?? t('wb.kb.downloadFail'), isError: true })
        return
      }
      triggerBrowserDownload(res.file.fileName, res.file.base64, res.file.mimeType)
    } catch (err) {
      if (!mountedRef.current) return
      setFeedback({ text: err instanceof Error ? err.message : String(err), isError: true })
    } finally {
      if (mountedRef.current) setBusyDownloadPath(null)
    }
  }

  const focusTreeItem = (el: FocusTargetLike | null, delta: number) => {
    const container = treeRef.current as unknown as ContainerLike | null
    if (container === null || typeof container.querySelectorAll !== 'function') return
    const items = Array.from(container.querySelectorAll('[role="treeitem"]'))
    const idx = items.indexOf(el as FocusTargetLike)
    if (idx < 0) return
    const next = items[idx + delta]
    next?.focus?.()
  }

  const renderTreeRows = (node: WorkbenchKbTreeNode): ReactNode[] => {
    const isExpanded = expanded.has(node.path)
    const isActive = selectedFolder === node.path
    const hasChildren = node.children.length > 0
    const label = node.path === '' ? t('wb.kb.root') : node.name
    const rows: ReactNode[] = [
      <div
        key={`dir:${node.path}`}
        role="treeitem"
        aria-selected={isActive ? 'true' : 'false'}
        aria-expanded={hasChildren ? (isExpanded ? 'true' : 'false') : undefined}
        className={`dsh_wb_kb_treeRow ${isActive ? 'is-active' : ''}`}
        tabIndex={0}
        onClick={() => { selectFolder(node.path, false) }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            selectFolder(node.path, false)
            return
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            focusTreeItem(e.currentTarget as unknown as FocusTargetLike, 1)
            return
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            focusTreeItem(e.currentTarget as unknown as FocusTargetLike, -1)
            return
          }
          if (e.key === 'ArrowRight' && hasChildren) {
            e.preventDefault()
            if (!isExpanded) toggleExpand(node.path)
            else focusTreeItem(e.currentTarget as unknown as FocusTargetLike, 1)
            return
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault()
            if (hasChildren && isExpanded) {
              toggleExpand(node.path)
            } else if (node.path !== '') {
              const parentPath = node.path.split('/').slice(0, -1).join('/')
              selectFolder(parentPath, false)
            }
          }
        }}
      >
        {node.depth > 0 && (
          <span className="dsh_wb_kb_guides" aria-hidden="true">
            {Array.from({ length: node.depth }, (_, i) => <span key={i} className="dsh_wb_kb_guide" />)}
          </span>
        )}
        {hasChildren ? (
          <span
            className="dsh_wb_kb_toggle"
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation()
              toggleExpand(node.path)
            }}
          >
            <ChevronGlyph expanded={isExpanded} />
          </span>
        ) : <span className="dsh_wb_kb_toggleGap" />}
        <FolderGlyph open={hasChildren && isExpanded} />
        <span className="dsh_wb_kb_treeLabel" title={node.path || label}>{label}</span>
        <span className="dsh_wb_kb_treeCount">{node.totalDocCount}</span>
      </div>,
    ]
    if (hasChildren && isExpanded) {
      for (const child of node.children) {
        rows.push(...renderTreeRows(child))
      }
    }
    return rows
  }

  if (!available) {
    return (
      <div className="dsh_wb_empty">
        <p>{t('wb.kb.unavailable')}</p>
      </div>
    )
  }

  const statusNotices = (
    <>
      {hasAuthError && (
        <div className="dsh_wb_notice is-err dsh_wb_restartNotice" role="alert">
          <span>{t('wb.kb.authError')}</span>
          <button
            type="button"
            className="dsh_wb_btn"
            disabled={syncing || syncBusy}
            onClick={() => { void handleSync() }}
          >
            {syncing || syncBusy ? t('wb.syncing') : t('wb.kb.syncNow')}
          </button>
        </div>
      )}
      {feedback !== null && (
        <div className={`dsh_wb_notice ${feedback.isError ? 'is-err' : 'is-ok'}`} role={feedback.isError ? 'alert' : 'status'}>
          {feedback.text}
        </div>
      )}
    </>
  )

  if (spaces.length === 0) {
    return (
      <div className="dsh_wb_kb_wrap">
        {statusNotices}
        <div className="dsh_wb_empty">
          <p>{t('wb.kb.emptySpaces')}</p>
          <button type="button" className="dsh_wb_btn" disabled={syncing || syncBusy} onClick={() => { void handleSync() }}>
            {syncing || syncBusy ? t('wb.syncing') : t('wb.kb.syncNow')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="dsh_wb_kb_wrap">
      {statusNotices}

      <div className="dsh_wb_kb_browser">
        <aside className="dsh_wb_kb_sidebar">
          <div className="dsh_wb_kb_sideHead">
            <span className="dsh_wb_kb_sideTitle">{t('wb.kb.spaces')}</span>
            <button type="button" className="dsh_wb_btn" disabled={syncing || syncBusy} onClick={() => { void handleSync() }}>
              {syncing || syncBusy ? t('wb.syncing') : t('wb.kb.syncNow')}
            </button>
          </div>

          <div className="dsh_wb_kb_spaceList">
            {spaces.map((space) => {
              const selected = activeSpace?.id === space.id
              return (
                <div key={space.id} className={`dsh_wb_kb_spaceItem ${selected ? 'is-active' : ''}`}>
                  <button
                    type="button"
                    className="dsh_wb_kb_spaceSelect"
                    aria-pressed={selected ? 'true' : 'false'}
                    onClick={() => {
                      if (activeSpace?.id !== space.id) {
                        setSelectedSpaceId(space.id)
                        setSelectedFolder('')
                        setSearch('')
                        closePreview()
                      }
                    }}
                  >
                    <div className="dsh_wb_kb_spaceTop">
                      <span className="dsh_wb_kb_spaceName">{space.name}</span>
                    </div>
                    <div className="dsh_wb_kb_spaceMeta">
                      <span className="dsh_wb_mono">{space.slug}</span>
                      <span>{t(`wb.kb.status.${space.status}`)}</span>
                    </div>
                  </button>
                  {space.syncPolicy === 'optional' && (
                    <div className="dsh_wb_kb_spaceFoot">
                      <button
                        type="button"
                        className="dsh_wb_kb_linkBtn"
                        disabled={busySubSpaceId === space.id}
                        onClick={() => { void handleToggleSubscription(space) }}
                      >
                        {space.subscribed ? t('wb.kb.unsubscribe') : t('wb.kb.subscribe')}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="dsh_wb_kb_treeWrap">
            <div className="dsh_wb_kb_treeTitle">{t('wb.kb.folderTree')}</div>
            <div ref={treeRef} className="dsh_wb_kb_tree" role="tree" aria-label={t('wb.kb.folderTree')}>
              {renderTreeRows(tree.root)}
            </div>
          </div>
        </aside>

        <section className="dsh_wb_kb_main">
          <div className="dsh_wb_kb_toolbar">
            <nav className="dsh_wb_kb_crumbs" aria-label={t('wb.kb.currentFolder')}>
              {breadcrumbs.map((crumb, idx) => (
                <span key={crumb.path || 'root'} className="dsh_wb_kb_crumbSeg">
                  {idx > 0 && <span className="dsh_wb_kb_crumbSep">/</span>}
                  {idx === breadcrumbs.length - 1
                    ? <span className="dsh_wb_kb_crumbCurrent">{crumb.label}</span>
                    : (
                      <button type="button" className="dsh_wb_kb_crumbBtn" onClick={() => { selectFolder(crumb.path, false) }}>
                        {crumb.label}
                      </button>
                    )}
                </span>
              ))}
            </nav>
            <div className="dsh_wb_searchWrap dsh_wb_kb_search">
              <span className="dsh_wb_searchIcon"><SearchIcon size={14} /></span>
              <input
                type="search"
                className="dsh_wb_input has-icon"
                value={searchInput}
                placeholder={t('wb.kb.searchPlaceholder')}
                aria-label={t('wb.kb.searchPlaceholder')}
                onChange={(e) => { setSearchInput(e.target.value) }}
              />
            </div>
          </div>

          {docsError !== null && (
            <div className="dsh_wb_notice is-err dsh_wb_restartNotice" role="alert">
              <span>{docsError}</span>
              <button
                type="button"
                className="dsh_wb_btn"
                onClick={() => {
                  loadedSpaceKeyRef.current = ''
                  setSyncEpoch(n => n + 1)
                }}
              >
                {t('wb.kb.retry')}
              </button>
            </div>
          )}

          {docsLoading ? (
            <div className="dsh_wb_empty">{t('wb.kpi.loading')}</div>
          ) : visibleEntries.folders.length === 0 && visibleEntries.files.length === 0 ? (
            <div className="dsh_wb_empty">{search.trim() !== '' ? t('wb.kb.noSearchMatch') : t('wb.kb.emptyFolder')}</div>
          ) : (
            <div className="dsh_wb_kb_list">
              {visibleEntries.folders.map(folder => (
                <div key={`row-dir:${folder.path}`} className="dsh_wb_kb_row">
                  <button
                    type="button"
                    className="dsh_wb_kb_rowMainBtn"
                    onClick={() => { selectFolder(folder.path, true) }}
                  >
                    <span className="dsh_wb_kb_rowIcon"><FolderGlyph /></span>
                    <div className="dsh_wb_kb_rowMain">
                      <span className="dsh_wb_kb_rowTitle">{folder.name}</span>
                      <span className="dsh_wb_kb_rowSub">{t('wb.kb.fileCount', { n: folder.totalDocCount })}</span>
                    </div>
                    <ChevronGlyph expanded={false} />
                  </button>
                </div>
              ))}
              {visibleEntries.files.slice(0, visibleCount).map(doc => (
                <div key={`row-doc:${doc.id}:${doc.relPath}`} className="dsh_wb_kb_row">
                  <button
                    type="button"
                    className="dsh_wb_kb_rowMainBtn"
                    onClick={() => { if (activeSpace !== null) void handleOpenPreview(activeSpace.id, doc) }}
                  >
                    <span className="dsh_wb_kb_rowIcon"><FileGlyph /></span>
                    <div className="dsh_wb_kb_rowMain">
                      <span className="dsh_wb_kb_rowTitle">{doc.title}</span>
                      <span className="dsh_wb_kb_rowSub dsh_wb_mono">
                        {search.trim() !== '' ? doc.relPath : doc.name} · v{doc.version} · {formatBytes(doc.sizeBytes)}
                      </span>
                    </div>
                  </button>
                  <div className="dsh_wb_kb_rowActions">
                    <button
                      type="button"
                      className="dsh_wb_btn"
                      onClick={() => { if (activeSpace !== null) void handleOpenPreview(activeSpace.id, doc) }}
                    >
                      {t('wb.kb.view')}
                    </button>
                    <button
                      type="button"
                      className="dsh_wb_btn"
                      disabled={busyDownloadPath === doc.relPath}
                      onClick={() => { if (activeSpace !== null) void handleDownload(activeSpace.id, doc.relPath) }}
                    >
                      {busyDownloadPath === doc.relPath ? t('wb.kb.downloading') : t('wb.kb.download')}
                    </button>
                  </div>
                </div>
              ))}
              {visibleEntries.files.length > visibleCount && (
                <div className="dsh_wb_kb_row">
                  <button
                    type="button"
                    className="dsh_wb_btn"
                    onClick={() => { setVisibleCount(prev => prev + LIST_PAGE_SIZE) }}
                  >
                    {t('wb.kb.showMore', { shown: visibleCount, total: visibleEntries.files.length })}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {previewOpen && (
        <div
          className="dsh_wb_modalBackdrop"
          role="presentation"
          onClick={closePreview}
        >
          <div
            ref={modalRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dsh-wb-kb-preview-title"
            className="dsh_wb_modalCard dsh_wb_kb_modal"
            onClick={(e) => { e.stopPropagation() }}
          >
            <div className="dsh_wb_modalHeader dsh_wb_kb_modalHead">
              <div className="dsh_wb_kb_modalTitleWrap">
                <h3 id="dsh-wb-kb-preview-title" className="dsh_wb_modalTitle">{previewData?.fileName ?? t('wb.kb.previewTitle')}</h3>
                {previewData !== null && (
                  <span className="dsh_wb_kb_modalSub dsh_wb_mono">
                    {previewData.relPath} · {formatBytes(previewData.sizeBytes)}
                  </span>
                )}
              </div>
              <button type="button" className="dsh_wb_kb_iconClose" aria-label={t('wb.kb.close')} onClick={closePreview}>
                <CloseGlyph />
              </button>
            </div>
            <div className="dsh_wb_modalBody dsh_wb_kb_modalBody">
              {previewLoading && <div className="dsh_wb_empty">{t('wb.kpi.loading')}</div>}
              {!previewLoading && previewError !== null && (
                <div className="dsh_wb_notice is-err" role="alert">{previewError}</div>
              )}
              {!previewLoading && previewData !== null && previewData.kind === 'markdown' && (
                <MarkdownPreview
                  text={previewData.text ?? ''}
                  truncatedNotice={t('wb.kb.textTruncated', { max: MARKDOWN_PREVIEW_MAX_LINES })}
                />
              )}
              {!previewLoading && previewData !== null && previewData.kind === 'csv' && (() => {
                const { rows, truncated, colsTruncated } = parseCsvRows(previewData.text ?? '', previewData.relPath.toLowerCase().endsWith('.tsv') ? '\t' : ',')
                const header = rows[0] ?? []
                const rawBody = rows.slice(1, CSV_PREVIEW_MAX_ROWS + 1)
                const colCount = Math.min(CSV_PREVIEW_MAX_COLS, Math.max(header.length, ...rawBody.map(r => r.length), 0))
                const maxBodyRows = colCount > 0 ? Math.max(1, Math.floor(CSV_PREVIEW_MAX_CELLS / colCount)) : CSV_PREVIEW_MAX_ROWS
                const body = rawBody.slice(0, maxBodyRows)
                const cellsTruncated = colsTruncated || rawBody.length > maxBodyRows
                return (
                  <>
                    <div className="dsh_wb_kb_tableWrap">
                      <table className="dsh_wb_kb_table">
                        <thead>
                          <tr>{Array.from({ length: colCount }, (_, i) => <th key={i}>{header[i] ?? ''}</th>)}</tr>
                        </thead>
                        <tbody>
                          {body.map((r, ri) => (
                            <tr key={ri}>{Array.from({ length: colCount }, (_, ci) => <td key={ci}>{r[ci] ?? ''}</td>)}</tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {cellsTruncated ? (
                      <div className="dsh_wb_kb_csvNote">{t('wb.kb.csvColsTruncated', { maxCols: CSV_PREVIEW_MAX_COLS, maxCells: CSV_PREVIEW_MAX_CELLS })}</div>
                    ) : truncated ? (
                      <div className="dsh_wb_kb_csvNote">{t('wb.kb.csvTruncated', { max: CSV_PREVIEW_MAX_ROWS })}</div>
                    ) : null}
                  </>
                )
              })()}
              {!previewLoading && previewData !== null && previewData.kind === 'text' && (() => {
                const allLines = (previewData.text ?? '').replace(/\r\n/g, '\n').split('\n')
                const truncated = allLines.length > TEXT_PREVIEW_MAX_LINES
                const shownLines = truncated ? allLines.slice(0, TEXT_PREVIEW_MAX_LINES) : allLines
                return (
                  <>
                    <div className="dsh_wb_kb_sourceWrap">
                      <pre className="dsh_wb_kb_sourceLines">
                        {shownLines.map((_, i) => String(i + 1)).join('\n')}
                      </pre>
                      <pre className="dsh_wb_kb_sourceCode">{shownLines.join('\n')}</pre>
                    </div>
                    {truncated && (
                      <div className="dsh_wb_kb_csvNote">{t('wb.kb.textTruncated', { max: TEXT_PREVIEW_MAX_LINES })}</div>
                    )}
                  </>
                )
              })()}
              {!previewLoading && previewData !== null && previewData.kind === 'image' && previewData.dataUrl !== undefined && (
                <div className="dsh_wb_kb_imageWrap">
                  <img
                    className="dsh_wb_kb_image"
                    src={previewData.dataUrl}
                    alt={previewData.fileName}
                  />
                </div>
              )}
              {!previewLoading && previewData !== null && previewData.kind === 'pdf' && pdfBlobUrl !== null && (
                <iframe
                  className="dsh_wb_kb_pdf"
                  title={previewData.fileName}
                  src={pdfBlobUrl}
                />
              )}
              {!previewLoading && previewData !== null && previewData.kind === 'unsupported' && (
                <div className="dsh_wb_empty">
                  <p>{previewData.reason === 'too_large' ? t('wb.kb.previewTooLarge') : t('wb.kb.previewUnsupported')}</p>
                  <p className="dsh_wb_mono">{previewData.mimeType} · {formatBytes(previewData.sizeBytes)}</p>
                </div>
              )}
            </div>
            <div className="dsh_wb_modalActions">
              {previewData !== null && previewSpaceId !== null && (
                <button
                  type="button"
                  className="dsh_wb_btn is-primary"
                  disabled={busyDownloadPath === previewData.relPath}
                  onClick={() => { void handleDownload(previewSpaceId, previewData.relPath) }}
                >
                  {busyDownloadPath === previewData.relPath ? t('wb.kb.downloading') : t('wb.kb.download')}
                </button>
              )}
              <button type="button" className="dsh_wb_btn" onClick={closePreview}>
                {t('wb.kb.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
