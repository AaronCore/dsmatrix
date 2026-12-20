import { useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { KnowledgeAttachmentRef, KnowledgeEntryItem } from '../../shared/types.ts'
import { resolveSessionWorkspace, type KnowledgeClientStore } from '../store.ts'
import type { KnowledgeClientContext, TranslateFn } from '../types.ts'

export interface AttachPickerProps {
  sessionId: string
  ctx: KnowledgeClientContext
  store: KnowledgeClientStore
  t: TranslateFn
}

function keyOf(item: KnowledgeAttachmentRef): string {
  return `${item.spaceId}\0${item.kind}\0${item.relPath}`
}

function toMap(items: readonly KnowledgeAttachmentRef[]): Map<string, KnowledgeAttachmentRef> {
  const next = new Map<string, KnowledgeAttachmentRef>()
  for (const item of items) next.set(keyOf(item), item)
  return next
}

export function AttachPicker({ sessionId, ctx, store, t }: AttachPickerProps) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState<'workspace' | 'session'>('workspace')
  const [workspacePath, setWorkspacePath] = useState<string | undefined>(undefined)
  const [selectedByScope, setSelectedByScope] = useState<{
    workspace: Map<string, KnowledgeAttachmentRef>
    session: Map<string, KnowledgeAttachmentRef>
  }>({ workspace: new Map(), session: new Map() })
  const [entriesByNode, setEntriesByNode] = useState<Record<string, KnowledgeEntryItem[]>>({})
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set())
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const syncedSpaces = snap.spaces.filter(s => s.syncPolicy === 'auto' || s.subscribed)
  const activeSelected = selectedByScope[scope]

  const openModal = async () => {
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    setErrorMsg(null)
    const ws = resolveSessionWorkspace(ctx, sessionId)
    setWorkspacePath(ws)
    const initialScope = ws !== undefined ? 'workspace' : 'session'
    setScope(initialScope)
    const current = await remote.getAttachments(sessionId, ws)
    setSelectedByScope({
      workspace: current.ok ? toMap(current.value.workspace) : new Map(),
      session: current.ok ? toMap(current.value.session) : new Map(),
    })
    const loaded: Record<string, KnowledgeEntryItem[]> = {}
    for (const space of syncedSpaces) {
      const res = await remote.listEntries(space.id, '')
      if (res.ok) loaded[`${space.id}:`] = res.value
    }
    setEntriesByNode(loaded)
    setExpandedDirs(new Set())
    setOpen(true)
  }

  const toggle = (item: KnowledgeAttachmentRef) => {
    setSelectedByScope((prev) => {
      const nextBucket = new Map(prev[scope])
      const k = keyOf(item)
      if (nextBucket.has(k)) nextBucket.delete(k)
      else nextBucket.set(k, item)
      return { ...prev, [scope]: nextBucket }
    })
  }

  const toggleExpandDir = async (spaceId: string, relPath: string) => {
    const nodeKey = `${spaceId}:${relPath}`
    if (expandedDirs.has(nodeKey)) {
      setExpandedDirs((prev) => {
        const next = new Set(prev)
        next.delete(nodeKey)
        return next
      })
      return
    }
    const remote = ctx.remote.knowledge
    if (remote !== undefined && entriesByNode[nodeKey] === undefined) {
      const res = await remote.listEntries(spaceId, relPath)
      if (res.ok) {
        setEntriesByNode((prev) => ({ ...prev, [nodeKey]: res.value }))
      }
    }
    setExpandedDirs((prev) => {
      const next = new Set(prev)
      next.add(nodeKey)
      return next
    })
  }

  const save = async () => {
    const remote = ctx.remote.knowledge
    if (remote === undefined || saving) return
    setSaving(true)
    setErrorMsg(null)
    try {
      const targetScope = scope === 'workspace' && workspacePath !== undefined ? 'workspace' : 'session'
      const key = targetScope === 'workspace' ? (workspacePath ?? sessionId) : sessionId
      const res = await remote.setAttachments(targetScope, key, [...selectedByScope[targetScope].values()])
      if (!res.ok) {
        setErrorMsg(res.error.message ?? t('browse.saveFail'))
        return
      }
      store.notifyAttachmentsChanged()
      setOpen(false)
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('browse.saveFail'))
    } finally {
      setSaving(false)
    }
  }

  const renderNodes = (spaceId: string, slug: string, prefix: string, depth: number) => {
    const entries = entriesByNode[`${spaceId}:${prefix}`] ?? []
    return entries.map((entry) => {
      const ref: KnowledgeAttachmentRef = { spaceId, slug, relPath: entry.relPath, kind: entry.kind }
      const nodeKey = `${spaceId}:${entry.relPath}`
      const isExpanded = expandedDirs.has(nodeKey)
      return (
        <div key={`${entry.kind}:${entry.relPath}`} style={{ paddingLeft: `${depth * 14}px` }}>
          <div className="dsh_kb_row">
            {entry.kind === 'directory' && (
              <button type="button" className="dsh_kb_btn" onClick={() => void toggleExpandDir(spaceId, entry.relPath)}>
                {isExpanded ? '▾' : '▸'}
              </button>
            )}
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
              <input type="checkbox" checked={activeSelected.has(keyOf(ref))} onChange={() => toggle(ref)} />
              <span>{entry.kind === 'directory' ? `${entry.name}/` : entry.name}</span>
              <span className="dsh_kb_muted dsh_kb_mono">{entry.relPath}</span>
            </label>
          </div>
          {entry.kind === 'directory' && isExpanded && renderNodes(spaceId, slug, entry.relPath, depth + 1)}
        </div>
      )
    })
  }

  if (syncedSpaces.length === 0) return null

  const modal = open && typeof document !== 'undefined'
    ? createPortal(
      <div className="dsh_kb_modal_backdrop" onClick={() => setOpen(false)}>
        <div className="dsh_kb_modal" onClick={(e) => e.stopPropagation()}>
          <div className="dsh_kb_head">
            <h3>{t('attach.title')}</h3>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value === 'session' || workspacePath === undefined ? 'session' : 'workspace')}
              className="dsh_kb_input"
            >
              <option value="workspace" disabled={workspacePath === undefined}>{t('attach.scope.workspace')}</option>
              <option value="session">{t('attach.scope.session')}</option>
            </select>
          </div>
          {errorMsg && <div className="dsh_kb_badge is-err">{errorMsg}</div>}
          <div className="dsh_kb_modal_list">
            {syncedSpaces.map((space) => {
              const spaceRef: KnowledgeAttachmentRef = { spaceId: space.id, slug: space.slug, relPath: '', kind: 'space' }
              return (
                <div key={space.id} className="dsh_kb_space_card">
                  <label className="dsh_kb_row">
                    <input type="checkbox" checked={activeSelected.has(keyOf(spaceRef))} onChange={() => toggle(spaceRef)} />
                    <span>{space.name}</span>
                    <span className="dsh_kb_muted dsh_kb_mono">{space.slug}</span>
                  </label>
                  {renderNodes(space.id, space.slug, '', 1)}
                </div>
              )
            })}
          </div>
          <div className="dsh_kb_modal_actions">
            <button type="button" className="dsh_kb_btn" onClick={() => setOpen(false)}>{t('attach.cancel')}</button>
            <button type="button" className="dsh_kb_btn" disabled={saving} onClick={() => void save()}>{t('attach.save')}</button>
          </div>
        </div>
      </div>,
      document.body,
    )
    : null

  return (
    <>
      <button type="button" className="dsh_kb_btn" onClick={() => void openModal()}>{t('attach.btn')}</button>
      {modal}
    </>
  )
}
