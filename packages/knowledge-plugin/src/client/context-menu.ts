import { normalizePosixPath } from '../shared/types.ts'
import { resolveSessionWorkspace, safeGetClientService, type KnowledgeClientStore } from './store.ts'
import type { KnowledgeClientContext, TranslateFn } from './types.ts'

function collapsePosixSegments(input: string): string {
  const isDrive = /^[A-Za-z]:\//.test(input)
  const isAbsolute = input.startsWith('/') || isDrive
  const prefix = isDrive ? input.slice(0, 3) : (isAbsolute ? '/' : '')
  const body = isDrive ? input.slice(3) : (isAbsolute ? input.slice(1) : input)
  const out: string[] = []
  for (const part of body.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length > 0 && out.at(-1) !== '..') out.pop()
      else if (!isAbsolute) out.push('..')
      continue
    }
    out.push(part)
  }
  return prefix + out.join('/')
}

export function isInsideKnowledgeDir(filePath: string, knowledgeDir: string): boolean {
  if (!filePath || !knowledgeDir) return false
  const rawTarget = normalizePosixPath(filePath)
  const rawBase = normalizePosixPath(knowledgeDir).replace(/\/+$/, '')
  const target = collapsePosixSegments(rawTarget)
  const base = collapsePosixSegments(rawBase)
  const foldCase = /^[A-Za-z]:\//.test(base) || /^[A-Za-z]:\//.test(target)
  const t = foldCase ? target.toLowerCase() : target
  const b = foldCase ? base.toLowerCase() : base
  return t === b || t.startsWith(b + '/')
}

export function registerShareContextMenu(
  ctx: KnowledgeClientContext,
  store: KnowledgeClientStore,
  t: TranslateFn,
): () => void {
  const contextMenus = safeGetClientService<KnowledgeClientContext['contextMenus']>(ctx, 'contextMenus')
  if (contextMenus === undefined) return () => {}
  return contextMenus.register({
    id: 'dsmatrix-knowledge.share',
    target: 'file',
    order: 250,
    resolve(target: { sessionId: string; path: string }) {
      const snap = store.getSnapshot()
      const rawPath = normalizePosixPath(target.path)
      const isAbs = rawPath.startsWith('/') || /^[A-Za-z]:\//.test(rawPath)
      const ws = !isAbs ? resolveSessionWorkspace(ctx, target.sessionId) : undefined
      const resolvedPath = !isAbs && ws !== undefined ? `${normalizePosixPath(ws).replace(/\/+$/, '')}/${rawPath}` : rawPath
      if (isInsideKnowledgeDir(resolvedPath, snap.knowledgeDir)) return []
      const writableSpaces = snap.spaces.filter(s => s.permission === 'maintain' || (s.permission === 'read' && s.allowContributions === true))
      if (writableSpaces.length === 0) return []
      const fileName = rawPath.split('/').at(-1) ?? 'shared-file'
      return writableSpaces.map(space => ({
        id: `share:${space.id}`,
        label: `${t('menu.share')} → ${space.name}`,
        failureLabel: t('menu.shareFail'),
        run: async () => {
          const remote = ctx.remote.knowledge
          if (remote === undefined) return
          const res = await remote.submitDocumentFromSession(
            target.sessionId,
            target.path,
            space.id,
            `shared/${fileName}`,
            fileName,
            undefined,
          )
          if (!res.ok) {
            contextMenus.notify?.(res.error.message ?? t('menu.shareFail'), false)
            return
          }
          contextMenus.notify?.(t('menu.shareOk'), true)
        },
      }))
    },
  })
}
