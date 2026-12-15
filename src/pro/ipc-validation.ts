export interface ValidatedSkillSubmission {
  readonly skillId: string
  readonly title: string
  readonly description?: string
  readonly files: Record<string, string>
  readonly note?: string
}

const MAX_SKILL_FILES = 50
const MAX_SKILL_TOTAL_BYTES = 512 * 1024
const SKILL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/u

function isSafeRelativeFilePath(name: string): boolean {
  if (name === '' || name.length > 240) return false
  if (name.startsWith('/') || name.startsWith('\\') || /^[a-zA-Z]:/u.test(name)) return false
  if (name.includes('\0')) return false
  const parts = name.split(/[/\\]/u)
  return parts.every((part) => part !== '' && part !== '.' && part !== '..')
}

export function validateSkillSubmissionPayload(
  payload: unknown,
): { readonly ok: true; readonly value: ValidatedSkillSubmission } | { readonly ok: false; readonly error: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Invalid skill submission' }
  }
  const p = payload as {
    skillId?: unknown
    title?: unknown
    description?: unknown
    files?: unknown
    note?: unknown
  }
  if (typeof p.skillId !== 'string' || !SKILL_ID_RE.test(p.skillId.trim())) {
    return { ok: false, error: 'Invalid skillId' }
  }
  if (typeof p.title !== 'string' || p.title.trim() === '' || p.title.length > 160) {
    return { ok: false, error: 'Invalid skill title' }
  }
  if (p.description !== undefined && (typeof p.description !== 'string' || p.description.length > 2000)) {
    return { ok: false, error: 'Invalid skill description' }
  }
  if (p.note !== undefined && (typeof p.note !== 'string' || p.note.length > 2000)) {
    return { ok: false, error: 'Invalid skill note' }
  }
  if (!p.files || typeof p.files !== 'object' || Array.isArray(p.files)) {
    return { ok: false, error: 'Invalid skill files' }
  }
  const entries = Object.entries(p.files as Record<string, unknown>)
  if (entries.length === 0 || entries.length > MAX_SKILL_FILES) {
    return { ok: false, error: `Skill must contain between 1 and ${String(MAX_SKILL_FILES)} files` }
  }
  const files: Record<string, string> = {}
  let totalBytes = 0
  for (const [key, val] of entries) {
    if (!isSafeRelativeFilePath(key) || typeof val !== 'string') {
      return { ok: false, error: `Invalid skill file entry: ${key}` }
    }
    totalBytes += Buffer.byteLength(val, 'utf8')
    if (totalBytes > MAX_SKILL_TOTAL_BYTES) {
      return { ok: false, error: 'Skill submission exceeds size limit' }
    }
    files[key] = val
  }
  return {
    ok: true,
    value: {
      skillId: p.skillId.trim(),
      title: p.title.trim(),
      ...(typeof p.description === 'string' ? { description: p.description } : {}),
      files,
      ...(typeof p.note === 'string' ? { note: p.note } : {}),
    },
  }
}

export function isAllowedModalSender(options: {
  readonly sender: unknown
  readonly senderFrame: { readonly url?: string } | null | undefined
  readonly expectedWebContents: unknown
  readonly expectedMainFrame: unknown
  readonly allowedUrlPrefix: string
}): boolean {
  if (options.sender !== options.expectedWebContents) return false
  if (options.senderFrame !== options.expectedMainFrame) return false
  const url = options.senderFrame?.url ?? ''
  return url === options.allowedUrlPrefix || url.startsWith(`${options.allowedUrlPrefix}?`) || url.startsWith(`${options.allowedUrlPrefix}#`)
}
