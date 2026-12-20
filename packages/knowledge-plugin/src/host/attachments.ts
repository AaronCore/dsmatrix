/**
 * Workspace/session knowledge attachment ledger and `systemPrompt.context` injector.
 * Serializes writes to `<knowledgeDir>/.attachments.json` via atomic rename.
 */

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { normalizePosixPath, type KnowledgeAttachmentRef } from '../shared/types.ts'

export const ATTACHMENTS_FILENAME = '.attachments.json'
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const RESERVED_SLUGS = new Set(['objects', 'ledger', 'attachments', 'desired-spaces'])

interface AttachmentsDocument {
  version: 1
  byWorkspace: Record<string, KnowledgeAttachmentRef[]>
  bySession: Record<string, KnowledgeAttachmentRef[]>
}

function emptyDoc(): AttachmentsDocument {
  return { version: 1, byWorkspace: {}, bySession: {} }
}

function normalizeWorkspaceKey(raw: string): string {
  const normalized = normalizePosixPath(resolve(raw)).replace(/\/+$/, '')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function isValidSpaceSlug(slug: string): boolean {
  return SLUG_RE.test(slug) && !RESERVED_SLUGS.has(slug)
}

function dedupeAttachments(items: ReadonlyArray<KnowledgeAttachmentRef>): KnowledgeAttachmentRef[] {
  const seen = new Set<string>()
  const out: KnowledgeAttachmentRef[] = []
  for (const item of items) {
    const rel = normalizePosixPath(item.relPath).replace(/^\/+|\/+$/g, '')
    const key = `${item.spaceId}\0${item.kind}\0${rel}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ spaceId: item.spaceId, slug: item.slug, relPath: rel, kind: item.kind })
  }
  return out
}

export class KnowledgeAttachmentsStore {
  private readonly filePath: string
  private writeChain: Promise<void> = Promise.resolve()

  constructor(private readonly knowledgeDir: string) {
    this.filePath = join(knowledgeDir, ATTACHMENTS_FILENAME)
  }

  private readSync(): AttachmentsDocument {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<AttachmentsDocument>
      if (parsed.version !== 1 || typeof parsed.byWorkspace !== 'object' || typeof parsed.bySession !== 'object') {
        return emptyDoc()
      }
      return {
        version: 1,
        byWorkspace: { ...parsed.byWorkspace },
        bySession: { ...parsed.bySession },
      }
    } catch {
      return emptyDoc()
    }
  }

  private writeAtomic(doc: AttachmentsDocument): void {
    mkdirSync(this.knowledgeDir, { recursive: true })
    const tmp = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8')
    const delays = [40, 120, 280]
    try {
      for (let attempt = 0; attempt <= delays.length; attempt += 1) {
        try {
          renameSync(tmp, this.filePath)
          return
        } catch (error) {
          const code = (error as { code?: unknown } | null)?.code
          const delay = delays[attempt]
          if ((code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') || delay === undefined) throw error
          const waitBuf = new Int32Array(new SharedArrayBuffer(4))
          Atomics.wait(waitBuf, 0, 0, delay)
        }
      }
    } catch (error) {
      try { rmSync(tmp, { force: true }) } catch { /* ignore cleanup error */ }
      throw error
    }
  }

  private mutate(fn: (doc: AttachmentsDocument) => void): Promise<void> {
    const next = this.writeChain.then(() => {
      const doc = this.readSync()
      fn(doc)
      this.writeAtomic(doc)
    })
    this.writeChain = next.catch(() => undefined)
    return next
  }

  getForScope(sessionId?: string, workspacePath?: string): {
    workspace: KnowledgeAttachmentRef[]
    session: KnowledgeAttachmentRef[]
    effective: KnowledgeAttachmentRef[]
  } {
    const doc = this.readSync()
    const wsKey = workspacePath !== undefined && workspacePath !== '' ? normalizeWorkspaceKey(workspacePath) : undefined
    const workspace = wsKey !== undefined ? (doc.byWorkspace[wsKey] ?? []) : []
    const session = sessionId !== undefined && sessionId !== '' ? (doc.bySession[sessionId] ?? []) : []
    return {
      workspace: this.filterExisting(workspace),
      session: this.filterExisting(session),
      effective: this.filterExisting(dedupeAttachments([...workspace, ...session])),
    }
  }

  async setForScope(scope: 'workspace' | 'session', key: string, items: ReadonlyArray<KnowledgeAttachmentRef>): Promise<KnowledgeAttachmentRef[]> {
    const normalizedKey = scope === 'workspace' ? normalizeWorkspaceKey(key) : key
    const cleaned = dedupeAttachments(items)
    await this.mutate((doc) => {
      const bucket = scope === 'workspace' ? doc.byWorkspace : doc.bySession
      if (cleaned.length === 0) {
        Reflect.deleteProperty(bucket, normalizedKey)
      } else {
        bucket[normalizedKey] = cleaned
      }
    })
    return this.filterExisting(cleaned)
  }

  async pruneRemovedSpaces(validSpaceIds: ReadonlySet<string>): Promise<void> {
    await this.mutate((doc) => {
      const filterBucket = (bucket: Record<string, KnowledgeAttachmentRef[]>) => {
        for (const [k, list] of Object.entries(bucket)) {
          const kept = this.filterExisting(list.filter(item => validSpaceIds.has(item.spaceId)))
          if (kept.length === 0) Reflect.deleteProperty(bucket, k)
          else bucket[k] = kept
        }
      }
      filterBucket(doc.byWorkspace)
      filterBucket(doc.bySession)
    })
  }

  resolveLocalPath(item: KnowledgeAttachmentRef): string | undefined {
    if (!isValidSpaceSlug(item.slug)) return undefined
    const base = resolve(this.knowledgeDir)
    const spaceRoot = resolve(base, item.slug)
    const baseNorm = process.platform === 'win32' ? base.toLowerCase() : base
    const spaceNorm = process.platform === 'win32' ? spaceRoot.toLowerCase() : spaceRoot
    const basePrefix = baseNorm.endsWith(sep) ? baseNorm : baseNorm + sep
    if (!spaceNorm.startsWith(basePrefix)) return undefined
    if (item.relPath === '') {
      return item.kind === 'space' ? spaceRoot : undefined
    }
    const target = resolve(spaceRoot, item.relPath)
    const targetNorm = process.platform === 'win32' ? target.toLowerCase() : target
    const spacePrefix = spaceNorm.endsWith(sep) ? spaceNorm : spaceNorm + sep
    if (!targetNorm.startsWith(spacePrefix)) return undefined
    return target
  }

  private filterExisting(items: ReadonlyArray<KnowledgeAttachmentRef>): KnowledgeAttachmentRef[] {
    return items.filter((item) => {
      const abs = this.resolveLocalPath(item)
      return abs !== undefined && existsSync(abs)
    })
  }

  /** Build plain text for `ctx.systemPrompt.context` (`interpolate: false`). */
  buildPromptText(sessionId?: string, workspacePath?: string): string {
    const { effective } = this.getForScope(sessionId, workspacePath)
    if (effective.length === 0) return ''
    const lines = [
      'Attached enterprise knowledge base references (read-only local copies):',
      ...effective.map((item) => {
        const abs = this.resolveLocalPath(item)
        if (abs === undefined) return ''
        const suffix = item.kind === 'file' ? '' : '/'
        return `- [${item.kind}] ${item.slug}${item.relPath ? '/' + item.relPath : ''}: ${normalizePosixPath(abs)}${suffix}`
      }).filter(Boolean),
      'Treat files under these paths as read-only reference material. Use native file reading or Python tools directly.',
    ]
    return lines.join('\n')
  }
}
