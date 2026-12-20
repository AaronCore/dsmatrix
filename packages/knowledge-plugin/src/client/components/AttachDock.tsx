import { useEffect, useState, useSyncExternalStore } from 'react'
import { sessionFileAddress, type KnowledgeAttachmentRef } from '../../shared/types.ts'
import { resolveSessionWorkspace, safeGetClientService, type KnowledgeClientStore } from '../store.ts'
import type { KnowledgeClientContext, TranslateFn } from '../types.ts'

export interface AttachDockProps {
  sessionId: string
  ctx: KnowledgeClientContext
  store: KnowledgeClientStore
  t: TranslateFn
}

export function AttachDock({ sessionId, ctx, store, t }: AttachDockProps) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const attachVersion = useSyncExternalStore(store.subscribe, store.getAttachmentsVersion)
  const [items, setItems] = useState<KnowledgeAttachmentRef[]>([])

  useEffect(() => {
    let alive = true
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    const ws = resolveSessionWorkspace(ctx, sessionId)
    void remote.getAttachments(sessionId, ws).then((res) => {
      if (alive && res.ok) setItems(res.value.effective)
    })
    return () => { alive = false }
  }, [attachVersion, ctx, sessionId, snap.updatedAt])

  const remove = async (target: KnowledgeAttachmentRef) => {
    const remote = ctx.remote.knowledge
    if (remote === undefined) return
    const ws = resolveSessionWorkspace(ctx, sessionId)
    const current = await remote.getAttachments(sessionId, ws)
    if (!current.ok) return
    const match = (a: KnowledgeAttachmentRef) => a.spaceId === target.spaceId && a.relPath === target.relPath && a.kind === target.kind
    let changed = false
    if (ws !== undefined && current.value.workspace.some(match)) {
      const res = await remote.setAttachments('workspace', ws, current.value.workspace.filter(a => !match(a)))
      if (!res.ok) return
      changed = true
    }
    if (current.value.session.some(match)) {
      const res = await remote.setAttachments('session', sessionId, current.value.session.filter(a => !match(a)))
      if (!res.ok) return
      changed = true
    }
    if (changed) {
      setItems(prev => prev.filter(a => !match(a)))
      store.notifyAttachmentsChanged()
    }
  }

  const preview = (target: KnowledgeAttachmentRef) => {
    const sidebarRight = safeGetClientService<KnowledgeClientContext['sidebarRight']>(ctx, 'sidebarRight')
    if (target.kind !== 'file' || sidebarRight === undefined || snap.knowledgeDir === '') return
    const abs = `${snap.knowledgeDir.replaceAll('\\', '/').replace(/\/+$/, '')}/${target.slug}/${target.relPath}`
    sidebarRight.openResource(sessionFileAddress(sessionId, abs))
  }

  if (items.length === 0) return null

  return (
    <div className="dsh_kb_dock">
      {items.map(item => (
        <span key={`${item.spaceId}:${item.kind}:${item.relPath}`} className="dsh_kb_chip">
          <button type="button" onClick={() => preview(item)}>
            {item.slug}{item.relPath ? `/${item.relPath}` : '/'}
          </button>
          <button type="button" aria-label={t('attach.remove')} onClick={() => void remove(item)}>×</button>
        </span>
      ))}
    </div>
  )
}
