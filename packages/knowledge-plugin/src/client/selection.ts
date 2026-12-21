import { normalizePosixPath, type KnowledgeAttachmentRef, type KnowledgeEntryItem } from '../shared/types.ts'

export type NodeCheckState = 'checked' | 'indeterminate' | 'unchecked'

export interface DirCoord {
  spaceId: string
  relPath: string
}

export function normalizeRelPath(relPath: string): string {
  return normalizePosixPath(relPath).replace(/^\/+|\/+$/g, '')
}

export function attachmentKey(ref: Pick<KnowledgeAttachmentRef, 'spaceId' | 'kind' | 'relPath'>): string {
  return `${ref.spaceId}\0${ref.kind}\0${normalizeRelPath(ref.relPath)}`
}

export function nodeStorageKey(spaceId: string, relPath: string): string {
  return `${spaceId}:${normalizeRelPath(relPath)}`
}

export function toAttachmentMap(items: readonly KnowledgeAttachmentRef[]): Map<string, KnowledgeAttachmentRef> {
  const next = new Map<string, KnowledgeAttachmentRef>()
  for (const item of items) {
    const normalized: KnowledgeAttachmentRef = {
      spaceId: item.spaceId,
      slug: item.slug,
      relPath: normalizeRelPath(item.relPath),
      kind: item.kind,
    }
    next.set(attachmentKey(normalized), normalized)
  }
  return next
}

export function isAncestorRef(ancestor: KnowledgeAttachmentRef, target: KnowledgeAttachmentRef): boolean {
  if (ancestor.spaceId !== target.spaceId) return false
  if (ancestor.kind === 'space') return target.kind !== 'space'
  if (ancestor.kind === 'directory') {
    if (target.kind === 'space') return false
    const aPath = normalizeRelPath(ancestor.relPath)
    const tPath = normalizeRelPath(target.relPath)
    if (aPath === '') return tPath !== ''
    return tPath.startsWith(`${aPath}/`)
  }
  return false
}

export function getNodeCheckState(
  ref: KnowledgeAttachmentRef,
  selected: ReadonlyMap<string, KnowledgeAttachmentRef>,
): NodeCheckState {
  if (selected.has(attachmentKey(ref))) return 'checked'
  for (const item of selected.values()) {
    if (isAncestorRef(item, ref)) return 'checked'
  }
  if (ref.kind !== 'file') {
    for (const item of selected.values()) {
      if (isAncestorRef(ref, item)) return 'indeterminate'
    }
  }
  return 'unchecked'
}

export function getAncestorDirPaths(items: Iterable<KnowledgeAttachmentRef>): DirCoord[] {
  const seen = new Set<string>()
  const out: DirCoord[] = []
  for (const item of items) {
    if (item.kind === 'space') continue
    const rel = normalizeRelPath(item.relPath)
    if (rel === '') continue
    const parts = rel.split('/')
    const limit = item.kind === 'file' ? parts.length - 1 : parts.length
    for (let i = 1; i <= limit; i += 1) {
      const ancestorRel = parts.slice(0, i).join('/')
      const key = nodeStorageKey(item.spaceId, ancestorRel)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ spaceId: item.spaceId, relPath: ancestorRel })
    }
  }
  return out.sort((a, b) => {
    const da = a.relPath.split('/').length
    const db = b.relPath.split('/').length
    if (da !== db) return da - db
    return a.relPath.localeCompare(b.relPath)
  })
}

function parentRelPathOf(relPath: string): string | null {
  const normalized = normalizeRelPath(relPath)
  if (normalized === '') return null
  const idx = normalized.lastIndexOf('/')
  return idx < 0 ? '' : normalized.slice(0, idx)
}

function findCoveringAncestor(
  target: KnowledgeAttachmentRef,
  selected: ReadonlyMap<string, KnowledgeAttachmentRef>,
): KnowledgeAttachmentRef | undefined {
  let best: KnowledgeAttachmentRef | undefined
  let bestDepth = -1
  for (const item of selected.values()) {
    if (!isAncestorRef(item, target)) continue
    const depth = item.kind === 'space' ? 0 : normalizeRelPath(item.relPath).split('/').length
    if (depth > bestDepth) {
      bestDepth = depth
      best = item
    }
  }
  return best
}

function chainDirsBetween(ancestor: KnowledgeAttachmentRef, target: KnowledgeAttachmentRef): string[] {
  const targetRel = normalizeRelPath(target.relPath)
  const targetParent = parentRelPathOf(targetRel)
  if (targetParent === null) return []
  const startRel = ancestor.kind === 'space' ? '' : normalizeRelPath(ancestor.relPath)
  const dirs: string[] = [startRel]
  if (targetParent === startRel) return dirs
  const rest = startRel === '' ? targetParent : targetParent.slice(startRel.length + 1)
  if (rest === '') return dirs
  let current = startRel
  for (const part of rest.split('/')) {
    current = current === '' ? part : `${current}/${part}`
    dirs.push(current)
  }
  return dirs
}

export function getMissingAncestorDirsForSplit(
  target: KnowledgeAttachmentRef,
  selected: ReadonlyMap<string, KnowledgeAttachmentRef>,
  entriesByNode: Readonly<Record<string, KnowledgeEntryItem[]>>,
): DirCoord[] {
  if (selected.has(attachmentKey(target))) return []
  const ancestor = findCoveringAncestor(target, selected)
  if (ancestor === undefined) return []
  const missing: DirCoord[] = []
  for (const dirRel of chainDirsBetween(ancestor, target)) {
    const key = nodeStorageKey(target.spaceId, dirRel)
    if (entriesByNode[key] === undefined) {
      missing.push({ spaceId: target.spaceId, relPath: dirRel })
    }
  }
  return missing
}

function entryToRef(entry: KnowledgeEntryItem): KnowledgeAttachmentRef {
  return {
    spaceId: entry.spaceId,
    slug: entry.slug,
    relPath: normalizeRelPath(entry.relPath),
    kind: entry.kind,
  }
}

function removeDescendants(map: Map<string, KnowledgeAttachmentRef>, ref: KnowledgeAttachmentRef): void {
  for (const [k, item] of map.entries()) {
    if (isAncestorRef(ref, item)) map.delete(k)
  }
}

function rollUpAncestors(
  map: Map<string, KnowledgeAttachmentRef>,
  fromRef: KnowledgeAttachmentRef,
  spaceMeta: { id: string; slug: string },
  entriesByNode: Readonly<Record<string, KnowledgeEntryItem[]>>,
): void {
  let current: KnowledgeAttachmentRef = fromRef
  while (current.kind !== 'space') {
    const parentRel = parentRelPathOf(current.relPath)
    if (parentRel === null) break
    const parentEntries = entriesByNode[nodeStorageKey(spaceMeta.id, parentRel)]
    if (parentEntries === undefined || parentEntries.length === 0) break
    const allChecked = parentEntries.every((entry) => getNodeCheckState(entryToRef(entry), map) === 'checked')
    if (!allChecked) break
    const parentRef: KnowledgeAttachmentRef = parentRel === ''
      ? { spaceId: spaceMeta.id, slug: spaceMeta.slug, relPath: '', kind: 'space' }
      : { spaceId: spaceMeta.id, slug: spaceMeta.slug, relPath: parentRel, kind: 'directory' }
    removeDescendants(map, parentRef)
    map.set(attachmentKey(parentRef), parentRef)
    current = parentRef
  }
}

export function toggleSelectionNode(
  selected: ReadonlyMap<string, KnowledgeAttachmentRef>,
  target: KnowledgeAttachmentRef,
  spaceMeta: { id: string; slug: string },
  entriesByNode: Readonly<Record<string, KnowledgeEntryItem[]>>,
): Map<string, KnowledgeAttachmentRef> {
  const normalizedTarget: KnowledgeAttachmentRef = {
    spaceId: target.spaceId,
    slug: target.slug,
    relPath: normalizeRelPath(target.relPath),
    kind: target.kind,
  }
  const targetKey = attachmentKey(normalizedTarget)
  const state = getNodeCheckState(normalizedTarget, selected)
  const next = new Map(selected)

  if (state !== 'checked') {
    removeDescendants(next, normalizedTarget)
    next.set(targetKey, normalizedTarget)
    rollUpAncestors(next, normalizedTarget, spaceMeta, entriesByNode)
    return next
  }

  if (next.has(targetKey)) {
    next.delete(targetKey)
    removeDescendants(next, normalizedTarget)
    return next
  }

  const ancestor = findCoveringAncestor(normalizedTarget, next)
  if (ancestor === undefined) return next
  next.delete(attachmentKey(ancestor))

  const chainDirs = chainDirsBetween(ancestor, normalizedTarget)
  for (let i = 0; i < chainDirs.length; i += 1) {
    const dirRel = chainDirs[i]
    if (dirRel === undefined) continue
    const nextBranchRel = i < chainDirs.length - 1 ? chainDirs[i + 1] : normalizedTarget.relPath
    const entries = entriesByNode[nodeStorageKey(normalizedTarget.spaceId, dirRel)] ?? []
    for (const entry of entries) {
      const entryRel = normalizeRelPath(entry.relPath)
      if (entryRel === nextBranchRel) continue
      const sibling = entryToRef(entry)
      next.set(attachmentKey(sibling), sibling)
    }
  }
  return next
}

export function detachNodeFromBucket(
  selected: ReadonlyMap<string, KnowledgeAttachmentRef>,
  target: KnowledgeAttachmentRef,
  spaceMeta: { id: string; slug: string },
  entriesByNode: Readonly<Record<string, KnowledgeEntryItem[]>>,
): Map<string, KnowledgeAttachmentRef> {
  const normalizedTarget: KnowledgeAttachmentRef = {
    spaceId: target.spaceId,
    slug: target.slug,
    relPath: normalizeRelPath(target.relPath),
    kind: target.kind,
  }
  const state = getNodeCheckState(normalizedTarget, selected)
  if (state === 'checked') {
    return toggleSelectionNode(selected, normalizedTarget, spaceMeta, entriesByNode)
  }
  if (state === 'indeterminate') {
    const next = new Map(selected)
    removeDescendants(next, normalizedTarget)
    return next
  }
  return new Map(selected)
}

export function summarizeSpaceSelection(
  spaceId: string,
  selected: ReadonlyMap<string, KnowledgeAttachmentRef>,
): { wholeSpace: boolean; count: number } {
  let wholeSpace = false
  let count = 0
  for (const item of selected.values()) {
    if (item.spaceId !== spaceId) continue
    if (item.kind === 'space') {
      wholeSpace = true
    } else {
      count += 1
    }
  }
  return { wholeSpace, count }
}

export function summarizeDirSelection(
  spaceId: string,
  relPath: string,
  selected: ReadonlyMap<string, KnowledgeAttachmentRef>,
): { wholeDir: boolean; count: number } {
  const dirRef: KnowledgeAttachmentRef = {
    spaceId,
    slug: '',
    relPath: normalizeRelPath(relPath),
    kind: 'directory',
  }
  let wholeDir = false
  let count = 0
  for (const item of selected.values()) {
    if (item.spaceId !== spaceId) continue
    if (item.kind === 'space' || (item.kind === 'directory' && normalizeRelPath(item.relPath) === dirRef.relPath)) {
      wholeDir = true
      continue
    }
    if (isAncestorRef(item, dirRef)) {
      wholeDir = true
      continue
    }
    if (isAncestorRef(dirRef, item)) {
      count += 1
    }
  }
  return { wholeDir, count }
}

export function areAttachmentMapsEqual(
  a: ReadonlyMap<string, KnowledgeAttachmentRef>,
  b: ReadonlyMap<string, KnowledgeAttachmentRef>,
): boolean {
  if (a.size !== b.size) return false
  for (const key of a.keys()) {
    if (!b.has(key)) return false
  }
  return true
}
