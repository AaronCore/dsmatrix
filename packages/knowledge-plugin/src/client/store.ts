import type { KnowledgeSnapshot } from '../shared/types.ts'
import type { KnowledgeClientContext } from './types.ts'

export function safeGetClientService<T>(ctx: KnowledgeClientContext, name: string): T | undefined {
  if (typeof ctx.get === 'function') return ctx.get(name) as T | undefined
  let current: unknown = ctx
  for (const part of name.split('.')) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current as T | undefined
}

function createCarrierLostError(message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string }
  err.code = 'gateway/carrier-lost'
  return err
}

export class KnowledgeClientStore {
  private snapshot: KnowledgeSnapshot = {
    enabled: false,
    knowledgeDir: '',
    syncing: false,
    spaces: [],
    updatedAt: 0,
  }
  private attachmentsVersion = 0
  private listeners = new Set<() => void>()
  private streamDispose: (() => Promise<void> | void) | undefined
  private stopped = false
  private started = false

  constructor(private readonly ctx: KnowledgeClientContext) {}

  getSnapshot = (): KnowledgeSnapshot => this.snapshot

  getAttachmentsVersion = (): number => this.attachmentsVersion

  notifyAttachmentsChanged(): void {
    this.attachmentsVersion += 1
    for (const listener of this.listeners) listener()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private setSnapshot(next: KnowledgeSnapshot): void {
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.stopped = false
    const remote = this.ctx.remote.knowledge
    if (remote === undefined) {
      this.started = false
      return
    }
    try {
      const initial = await remote.getSnapshot()
      if (this.stopped) return
      if (initial.ok) this.setSnapshot(initial.value)
    } catch {
      if (this.stopped) return
    }
    if (this.stopped) return
    const stream = this.ctx.remote.$stream({
      name: 'knowledge-watch',
      open: (signal) => remote.watch(signal),
      ended: () => createCarrierLostError('knowledge stream ended'),
    })
    this.streamDispose = () => stream.dispose()
    void (async () => {
      try {
        for await (const item of stream) {
          if (this.stopped) break
          item.accept()
          this.setSnapshot(item.value)
        }
      } catch {
        // Stream terminated during unload or reconnect.
      }
    })()
  }

  async dispose(): Promise<void> {
    this.stopped = true
    this.started = false
    const disposeStream = this.streamDispose
    this.streamDispose = undefined
    await disposeStream?.()
    this.listeners.clear()
  }
}

export function resolveSessionWorkspace(ctx: KnowledgeClientContext, sessionId: string): string | undefined {
  const sessions = safeGetClientService<KnowledgeClientContext['sessions']>(ctx, 'sessions')
  const wd = sessions?.binding?.(sessionId)?.session?.projections?.faceOf?.('workingDirectory')?.getSnapshot()
  if (typeof wd === 'string' && wd !== '') return wd
  const list = sessions?.list?.getSnapshot()
  if (list === undefined || typeof list !== 'object' || Array.isArray(list)) return undefined
  const projected = list.projectionsBySession?.[sessionId]?.values?.workingDirectory
  if (typeof projected === 'string' && projected !== '') return projected
  const summaryWd = list.byId?.[sessionId]?.projectionValues?.workingDirectory
  if (typeof summaryWd === 'string' && summaryWd !== '') return summaryWd
  return undefined
}
