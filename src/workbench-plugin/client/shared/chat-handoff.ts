/**
 * Stage a `/company-skill` authoring & submission prompt in the current or
 * most recent workspace without overwriting an existing user draft.
 */

export interface WorkspaceLikeItem {
  readonly workspaceId: unknown
  readonly sessionIds: readonly string[]
  readonly createdAt?: string
}

export interface SessionSummaryLike {
  readonly id: string
  readonly updatedAt?: number
  readonly retainedBy?: { readonly mainView?: number }
}

export interface ChatHandoffServices {
  readonly sessions?: {
    readonly list?: { getSnapshot(): { readonly phase?: string; readonly byId?: Readonly<Record<string, SessionSummaryLike>> } }
    binding?(sessionId: string): unknown
    scope?(sessionId: string): unknown
  }
  readonly workspaces?: {
    readonly list?: { getSnapshot(): { readonly phase?: string; readonly items?: readonly WorkspaceLikeItem[] } }
    initializeDefault?(signal?: AbortSignal): Promise<{ readonly workspaceId?: unknown } | undefined>
  }
  readonly uiWorkspace?: {
    openWorkspace?(workspaceId: unknown, onSession?: (sessionId: string) => void): Promise<unknown>
  }
  readonly conversation?: {
    readonly input?: {
      requestDraftInitialization?(binding: unknown, options: { prompt: string; whenDraftExists: 'keep' }): string
      for?(scope: unknown): {
        readonly state?: { getSnapshot(): { readonly draft?: string; readonly attachmentIds?: readonly unknown[]; readonly phase?: string } }
        setDraft(prompt: string): void
      }
    }
  }
}

export type ChatHandoffOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'unavailable' | 'draft-exists' | 'cancelled' | 'failed'; readonly message?: string }

function findTargetWorkspace(
  items: readonly WorkspaceLikeItem[],
  byId: Readonly<Record<string, SessionSummaryLike>>,
): unknown {
  const activeSession = Object.values(byId).find(item => (item.retainedBy?.mainView ?? 0) > 0)?.id
  if (activeSession !== undefined) {
    const owner = items.find(item => item.sessionIds.includes(activeSession))
    if (owner !== undefined) return owner.workspaceId
  }
  let best: unknown
  let bestTime = Number.NEGATIVE_INFINITY
  for (const ws of items) {
    let latest = Number.NEGATIVE_INFINITY
    for (const sid of ws.sessionIds) {
      const t = byId[sid]?.updatedAt
      if (typeof t === 'number') latest = Math.max(latest, t)
    }
    if (latest === Number.NEGATIVE_INFINITY && typeof ws.createdAt === 'string') {
      const parsed = Date.parse(ws.createdAt)
      if (Number.isFinite(parsed)) latest = parsed
    }
    if (best === undefined || latest > bestTime) {
      best = ws.workspaceId
      bestTime = latest
    }
  }
  return best
}

export async function stageCompanySkillPrompt(
  services: ChatHandoffServices | undefined,
  prompt: string,
): Promise<ChatHandoffOutcome> {
  const uiWorkspace = services?.uiWorkspace
  const input = services?.conversation?.input
  const sessions = services?.sessions
  if (typeof uiWorkspace?.openWorkspace !== 'function' || input === undefined || sessions === undefined) {
    return { ok: false, reason: 'unavailable' }
  }
  const byId = sessions.list?.getSnapshot().byId ?? {}
  let items: readonly WorkspaceLikeItem[] = services?.workspaces?.list?.getSnapshot().items ?? []
  let workspaceId = findTargetWorkspace(items, byId)
  if (workspaceId === undefined && typeof services?.workspaces?.initializeDefault === 'function') {
    try {
      const initialized = await services.workspaces.initializeDefault()
      if (initialized?.workspaceId !== undefined) {
        workspaceId = initialized.workspaceId
      } else {
        items = services.workspaces.list?.getSnapshot().items ?? []
        workspaceId = findTargetWorkspace(items, byId)
      }
    } catch {
      workspaceId = undefined
    }
  }
  if (workspaceId === undefined) {
    return { ok: false, reason: 'unavailable' }
  }

  let staged = false
  const draftExists = new Error('draft_exists')
  try {
    await uiWorkspace.openWorkspace(workspaceId, (sessionId) => {
      if (typeof input.requestDraftInitialization === 'function' && typeof sessions.binding === 'function') {
        const binding = sessions.binding(sessionId)
        if (binding === undefined) throw new Error('the session did not open')
        const result = input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'keep' })
        if (result === 'preserved') throw draftExists
        if (result === 'blocked') throw new Error('the session is busy')
        staged = true
        return
      }
      if (typeof input.for === 'function' && typeof sessions.scope === 'function') {
        const scope = sessions.scope(sessionId)
        if (scope === undefined) throw new Error('the session did not open')
        const target = input.for(scope)
        const snap = target.state?.getSnapshot()
        if (snap === undefined || !Array.isArray(snap.attachmentIds)) {
          throw new Error('could not inspect draft state')
        }
        if ((snap.draft ?? '') !== '' || snap.attachmentIds.length !== 0) throw draftExists
        if (snap.phase !== 'plain') throw new Error('the session is busy')
        target.setDraft(prompt)
        staged = true
      }
    })
    return staged ? { ok: true } : { ok: false, reason: 'cancelled' }
  } catch (error) {
    if (error === draftExists) return { ok: false, reason: 'draft-exists' }
    return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) }
  }
}
