import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { formatText } from '../format.ts'
import { BookIcon } from '../icons.tsx'
import { resolveSessionWorkspace, type KnowledgeClientStore } from '../store.ts'
import type { KnowledgeClientContext, TranslateFn } from '../types.ts'

export interface AttachPickerProps {
  sessionId: string
  ctx: KnowledgeClientContext
  store: KnowledgeClientStore
  t: TranslateFn
}

export function AttachPicker({ sessionId, ctx, store, t }: AttachPickerProps) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const attachVersion = useSyncExternalStore(store.subscribe, store.getAttachmentsVersion)
  const modalSessionId = useSyncExternalStore(store.subscribe, store.getAttachModalSessionId)
  const getCount = useCallback(() => store.getEffectiveCount(sessionId), [sessionId, store])
  const effectiveCount = useSyncExternalStore(store.subscribe, getCount)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  const syncedSpaces = useMemo(
    () => snap.spaces.filter(s => s.syncPolicy === 'auto' || s.subscribed),
    [snap.spaces],
  )
  const syncedSpacesKey = useMemo(
    () => syncedSpaces.map(s => s.id).sort().join('\0'),
    [syncedSpaces],
  )

  useEffect(() => {
    const remote = ctx.remote.knowledge
    if (remote === undefined) {
      store.setEffectiveCount(sessionId, 0)
      return
    }
    let alive = true
    const ws = resolveSessionWorkspace(ctx, sessionId)
    void remote.getAttachments(sessionId, ws).then((res) => {
      if (alive && res.ok) store.setEffectiveCount(sessionId, res.value.effective.length)
    }).catch(() => undefined)
    return () => { alive = false }
  }, [attachVersion, ctx, sessionId, store, syncedSpacesKey])

  if (syncedSpaces.length === 0 || effectiveCount === 0) return null

  return (
    <button
      ref={triggerRef}
      type="button"
      className="dsh_kb_activeChip"
      aria-label={formatText(t, 'attach.btnAria')}
      aria-haspopup="dialog"
      aria-expanded={modalSessionId === sessionId}
      onClick={() => store.openAttachModal(sessionId, triggerRef.current)}
    >
      <span className="dsh_kb_activeChipIcon" aria-hidden="true">
        <BookIcon size={14} />
      </span>
      <span className="dsh_kb_activeChipLabel">{formatText(t, 'attach.btn')}</span>
      <span className="dsh_kb_activeChipCount" data-kb-count={effectiveCount}>{effectiveCount}</span>
    </button>
  )
}
