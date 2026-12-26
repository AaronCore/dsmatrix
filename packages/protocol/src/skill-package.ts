/**
 * Pure ES2022 + Web-API skill package parser, validator, secret scanner,
 * risk analyzer, and zero-dependency ZIP reader/writer.
 *
 * Shared by the server, Electron main process, workbench host plugin, and
 * browser client bundle. Avoid `node:*`, `Buffer`, and module-level
 * `TextEncoder`/`TextDecoder` instances so minimal VM sandboxes can load it.
 */

export const SKILL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
export const SKILL_PATH_RE = /^[\w./ -]{1,200}$/
export const MAX_SKILL_FILES = 200
export const MAX_SKILL_FILE_BYTES = 512 * 1024
export const MAX_SKILL_TOTAL_CHARS = 2_000_000
export const MAX_SKILL_ZIP_BYTES = 4 * 1024 * 1024
export const MAX_SKILL_ZIP_ENTRIES = 500
export const MAX_SKILL_ZIP_DECOMPRESSED_BYTES = 4 * 1024 * 1024

export const IGNORED_DIR_NAMES = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.idea',
  '.vscode',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  '__MACOSX',
])

export const IGNORED_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])
export const IGNORED_FILE_SUFFIXES = ['.pyc', '.pyo']
export const SCRIPT_EXT_RE = /\.(?:py|sh|bash|zsh|ps1|bat|cmd|js|mjs|cjs|ts|rb|pl)$/i

const SENSITIVE_BASENAMES = new Set([
  '.credentials.yaml',
  '.env',
  'id_rsa',
  'id_rsa.pub',
  'id_ed25519',
  'id_ed25519.pub',
  '.npmrc',
  '.netrc',
])
const SENSITIVE_DIR_SEGMENTS = new Set(['.ssh', '.aws', '.gnupg', '.kube'])
const SENSITIVE_SUFFIXES = ['.pem', '.key', '.p12', '.pfx']

const PRIVATE_KEY_RE = /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/
const API_KEY_PATTERNS: readonly RegExp[] = [
  /sk-dsmatrix-[A-Za-z0-9_-]{12,}/,
  /sk-[A-Za-z0-9_-]{24,}/,
  /(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /xox[abprs]-[A-Za-z0-9-]{10,}/,
]

export type SkillSecretReason = 'sensitive_file' | 'private_key' | 'api_key'

export interface SkillSecretFinding {
  readonly path: string
  readonly reason: SkillSecretReason
}

export type SkillRiskSignal = 'network' | 'subprocess' | 'env_access' | 'fs_write'

export interface SkillPackageAnalysis {
  readonly fileCount: number
  readonly totalChars: number
  readonly scriptFiles: string[]
  readonly languages: string[]
  readonly riskSignals: SkillRiskSignal[]
}

export type SkillSkippedReason = 'invalid_path' | 'file_too_large' | 'binary_file' | 'read_failed' | 'too_many_files'

export interface SkillSkippedFile {
  readonly path: string
  readonly reason: SkillSkippedReason
}

export interface SkillPackageEntry {
  readonly relativePath: string
  readonly size: number
  readBytes(): Promise<Uint8Array> | Uint8Array
}

export interface BuiltSkillPackage {
  readonly ok: boolean
  readonly skillId: string
  readonly title: string
  readonly description: string
  readonly files: Record<string, string>
  readonly filePaths: string[]
  readonly scriptFiles: string[]
  readonly totalBytes: number
  readonly totalChars: number
  readonly ignoredCount: number
  readonly ignoredDirs: string[]
  readonly skippedFiles: SkillSkippedFile[]
  readonly secretFindings: SkillSecretFinding[]
  readonly analysis: SkillPackageAnalysis
  readonly errors: string[]
}

export type SkillZipParseResult =
  | (BuiltSkillPackage & { readonly ok: true })
  | (BuiltSkillPackage & { readonly ok: false; readonly fatalError?: string })

function encodeUtf8(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

function decodeUtf8Strict(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

function splitNormalizedPath(relativePath: string): string[] {
  return String(relativePath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .split('/')
    .filter(part => part !== '' && part !== '.')
}

/** Returns the first ignored directory/file segment, or null if the path is kept. */
export function matchedIgnoredSegment(relativePath: string): string | null {
  const parts = splitNormalizedPath(relativePath)
  if (parts.length === 0) return null
  for (let i = 0; i < parts.length - 1; i += 1) {
    const seg = parts[i]
    if (seg !== undefined && IGNORED_DIR_NAMES.has(seg)) return seg
  }
  const base = parts[parts.length - 1]
  if (base === undefined) return null
  if (IGNORED_DIR_NAMES.has(base) || IGNORED_FILE_NAMES.has(base)) return base
  const lower = base.toLowerCase()
  if (IGNORED_FILE_SUFFIXES.some(suffix => lower.endsWith(suffix))) return base
  return null
}

export function isIgnoredSkillPath(relativePath: string): boolean {
  return matchedIgnoredSegment(relativePath) !== null
}

const FORBIDDEN_SKILL_PATH_SEGMENTS = new Set(['.dsmatrix-managed', '__proto__', 'constructor', 'prototype'])

export function isValidSkillRelativePath(relative: string): boolean {
  if (relative === '' || !SKILL_PATH_RE.test(relative)) return false
  return !relative.split('/').some(part => part === '' || part === '.' || part === '..' || FORBIDDEN_SKILL_PATH_SEGMENTS.has(part.toLowerCase()))
}

export function isScriptPath(relPath: string): boolean {
  return relPath.startsWith('scripts/') || SCRIPT_EXT_RE.test(relPath)
}

export function sortSkillFilePaths(paths: readonly string[]): string[] {
  return [...paths].sort((a, b) => (a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b)))
}

function unquoteYamlScalar(raw: string): string {
  const value = raw.trim()
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1).trim()
    }
  }
  return value
}

function foldBlockScalar(lines: readonly string[], style: string): string {
  let minIndent = Number.POSITIVE_INFINITY
  for (const line of lines) {
    if (line.trim() === '') continue
    const match = line.match(/^[ \t]*/)
    const indent = match ? match[0].length : 0
    if (indent < minIndent) minIndent = indent
  }
  const stripped = Number.isFinite(minIndent)
    ? lines.map(line => (line.trim() === '' ? '' : line.slice(minIndent)))
    : lines.map(() => '')
  if (style === '|') return stripped.join('\n').trim()
  const paragraphs: string[] = []
  let current: string[] = []
  for (const line of stripped) {
    if (line === '') {
      if (current.length > 0) {
        paragraphs.push(current.join(' '))
        current = []
      }
      continue
    }
    current.push(line)
  }
  if (current.length > 0) paragraphs.push(current.join(' '))
  return paragraphs.join('\n\n').trim()
}

/** Extracts frontmatter metadata and the first markdown heading from SKILL.md. */
export function parseSkillFrontmatter(content: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>
  const text = String(content ?? '')
  const block = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (block !== null && block[1] !== undefined) {
    const lines = block[1].split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? ''
      const pair = line.match(/^(\w[\w-]*):\s*(.*)$/)
      if (pair === null || pair[1] === undefined) continue
      const key = pair[1]
      const rawVal = pair[2] ?? ''
      const blockMatch = rawVal.trim().match(/^([|>])(?:[+-])?$/)
      if (blockMatch !== null && blockMatch[1] !== undefined) {
        const collected: string[] = []
        while (index + 1 < lines.length) {
          const nextLine = lines[index + 1] ?? ''
          if (nextLine.trim() !== '' && !/^[ \t]+/.test(nextLine)) break
          collected.push(nextLine)
          index += 1
        }
        out[key] = foldBlockScalar(collected, blockMatch[1])
      } else {
        out[key] = unquoteYamlScalar(rawVal)
      }
    }
  }
  const body = block !== null ? text.slice(block[0].length) : text
  const heading = body.match(/^#\s+(.+)$/m)
  if (heading !== null && heading[1] !== undefined) out['heading'] = heading[1].trim()
  return out
}

export function normalizeSkillId(raw: string): string {
  const normalized = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-._]+$/g, '')
    .slice(0, 64)
  return SKILL_ID_RE.test(normalized) ? normalized : ''
}

export function deriveSkillId(frontmatterName: string | undefined, folderName: string | undefined): string {
  if (typeof frontmatterName === 'string' && SKILL_ID_RE.test(frontmatterName.trim())) {
    return frontmatterName.trim()
  }
  return normalizeSkillId(folderName ?? '')
}

export function isSensitiveSkillPath(relPath: string): boolean {
  const normalized = String(relPath ?? '').replace(/\\/g, '/').toLowerCase()
  const parts = normalized.split('/').filter(Boolean)
  const base = parts[parts.length - 1] ?? ''
  if (base === '') return false
  if (SENSITIVE_BASENAMES.has(base) || base.startsWith('.env.')) return true
  if (SENSITIVE_SUFFIXES.some(suffix => base.endsWith(suffix))) return true
  if (parts.some(seg => SENSITIVE_DIR_SEGMENTS.has(seg))) return true
  if (normalized.endsWith('/.git/config') || normalized === '.git/config') return true
  return false
}

/** Never returns raw secret values, only path and reason category. */
export function detectSecretFindings(files: Readonly<Record<string, string>>): SkillSecretFinding[] {
  const findings: SkillSecretFinding[] = []
  for (const path of Object.keys(files).sort()) {
    if (isSensitiveSkillPath(path)) {
      findings.push({ path, reason: 'sensitive_file' })
      continue
    }
    const content = files[path] ?? ''
    if (PRIVATE_KEY_RE.test(content)) {
      findings.push({ path, reason: 'private_key' })
      continue
    }
    if (API_KEY_PATTERNS.some(pattern => pattern.test(content))) {
      findings.push({ path, reason: 'api_key' })
    }
  }
  return findings
}

function detectScriptLanguage(path: string, content: string): string | undefined {
  const lower = path.toLowerCase()
  if (lower.endsWith('.py')) return 'python'
  if (lower.endsWith('.sh') || lower.endsWith('.bash') || lower.endsWith('.zsh')) return 'shell'
  if (lower.endsWith('.ps1')) return 'powershell'
  if (lower.endsWith('.bat') || lower.endsWith('.cmd')) return 'batch'
  if (lower.endsWith('.ts')) return 'typescript'
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript'
  if (lower.endsWith('.rb')) return 'ruby'
  if (lower.endsWith('.pl')) return 'perl'
  if (content.startsWith('#!')) {
    const firstLine = (content.split(/\r?\n/, 1)[0] ?? '').toLowerCase()
    if (firstLine.includes('python')) return 'python'
    if (firstLine.includes('node')) return 'javascript'
    if (firstLine.includes('bash') || firstLine.includes('sh')) return 'shell'
    if (firstLine.includes('pwsh') || firstLine.includes('powershell')) return 'powershell'
  }
  return undefined
}

const RISK_NETWORK_RE = /\b(?:fetch|urllib|requests|httpx|axios|curl|wget|http\.request|https\.request|Invoke-WebRequest|Invoke-RestMethod|socket\.socket)\b/
const RISK_SUBPROCESS_RE = /\b(?:subprocess|os\.system|os\.popen|child_process|execSync|spawnSync|execFile|Popen|Start-Process|eval\(|exec\()\b/
const RISK_ENV_RE = /\b(?:process\.env|os\.environ|os\.getenv|getenv\(|\$env:)\b/
const RISK_FS_WRITE_RE = /\b(?:writeFile|writeFileSync|appendFile|rmSync|unlink|shutil\.rmtree|os\.remove|open\([^)]*['"][wa+]|Set-Content|Out-File|Remove-Item)\b/

export function analyzeSkillPackage(files: Readonly<Record<string, string>>): SkillPackageAnalysis {
  const filePaths = sortSkillFilePaths(Object.keys(files))
  const scriptFiles: string[] = []
  const langSet = new Set<string>()
  const signalSet = new Set<SkillRiskSignal>()
  let totalChars = 0

  for (const path of filePaths) {
    const content = files[path] ?? ''
    totalChars += content.length
    const isScript = isScriptPath(path) || content.startsWith('#!')
    if (!isScript) continue
    scriptFiles.push(path)
    const lang = detectScriptLanguage(path, content)
    if (lang !== undefined) langSet.add(lang)
    if (RISK_NETWORK_RE.test(content)) signalSet.add('network')
    if (RISK_SUBPROCESS_RE.test(content)) signalSet.add('subprocess')
    if (RISK_ENV_RE.test(content)) signalSet.add('env_access')
    if (RISK_FS_WRITE_RE.test(content)) signalSet.add('fs_write')
  }

  return {
    fileCount: filePaths.length,
    totalChars,
    scriptFiles,
    languages: [...langSet].sort(),
    riskSignals: [...signalSet],
  }
}

function emptyBuiltPackage(errors: string[], ignoredCount = 0, ignoredDirs: string[] = []): BuiltSkillPackage {
  return {
    ok: false,
    skillId: '',
    title: '',
    description: '',
    files: {},
    filePaths: [],
    scriptFiles: [],
    totalBytes: 0,
    totalChars: 0,
    ignoredCount,
    ignoredDirs,
    skippedFiles: [],
    secretFindings: [],
    analysis: { fileCount: 0, totalChars: 0, scriptFiles: [], languages: [], riskSignals: [] },
    errors,
  }
}

/**
 * Normalizes a flat or single-root-wrapped list of entries into a validated skill package.
 */
export async function buildSkillPackageFromEntries(
  entries: readonly SkillPackageEntry[],
  options: { fallbackName?: string } = {},
): Promise<BuiltSkillPackage> {
  const ignoredNames = new Set<string>()
  let ignoredCount = 0
  const normalizedEntries: Array<{ parts: string[]; size: number; readBytes: SkillPackageEntry['readBytes'] }> = []

  for (const entry of entries) {
    const parts = splitNormalizedPath(entry.relativePath)
    if (parts.length === 0) continue
    const relJoined = parts.join('/')
    const ignored = matchedIgnoredSegment(relJoined)
    if (ignored !== null) {
      ignoredCount += 1
      ignoredNames.add(ignored)
      continue
    }
    normalizedEntries.push({
      parts,
      size: Number.isFinite(entry.size) && entry.size >= 0 ? entry.size : 0,
      readBytes: () => entry.readBytes(),
    })
  }

  if (normalizedEntries.length === 0) {
    return emptyBuiltPackage(['missing_skill_md'], ignoredCount, [...ignoredNames].sort())
  }

  // Strip a shared top-level wrapper folder when SKILL.md is absent at the root.
  const hasRootSkillMd = normalizedEntries.some(item => item.parts.length === 1 && item.parts[0] === 'SKILL.md')
  let strippedRoot = ''
  const firstPart = normalizedEntries[0]?.parts[0]
  if (!hasRootSkillMd && firstPart !== undefined) {
    const allShareRoot = normalizedEntries.every(item => item.parts.length >= 2 && item.parts[0] === firstPart)
    const rootHasSkillMd = normalizedEntries.some(item => item.parts.length === 2 && item.parts[0] === firstPart && item.parts[1] === 'SKILL.md')
    if (allShareRoot && rootHasSkillMd) {
      strippedRoot = firstPart
    }
  }

  const files: Record<string, string> = Object.create(null) as Record<string, string>
  const skippedFiles: SkillSkippedFile[] = []
  const secretFindings: SkillSecretFinding[] = []
  let totalBytes = 0
  let totalChars = 0

  const sorted = [...normalizedEntries].sort((a, b) => {
    const pa = (strippedRoot !== '' ? a.parts.slice(1) : a.parts).join('/')
    const pb = (strippedRoot !== '' ? b.parts.slice(1) : b.parts).join('/')
    return pa.localeCompare(pb)
  })

  for (const item of sorted) {
    const relPath = (strippedRoot !== '' ? item.parts.slice(1) : item.parts).join('/')
    if (relPath === '') continue
    if (isSensitiveSkillPath(relPath)) {
      secretFindings.push({ path: relPath, reason: 'sensitive_file' })
      continue
    }
    if (!isValidSkillRelativePath(relPath)) {
      skippedFiles.push({ path: relPath, reason: 'invalid_path' })
      continue
    }
    if (Object.keys(files).length >= MAX_SKILL_FILES) {
      skippedFiles.push({ path: relPath, reason: 'too_many_files' })
      continue
    }
    if (item.size > MAX_SKILL_FILE_BYTES) {
      skippedFiles.push({ path: relPath, reason: 'file_too_large' })
      continue
    }
    let bytes: Uint8Array
    try {
      bytes = await item.readBytes()
    } catch (err) {
      if (err instanceof Error && err.message === 'zip_bomb_detected') {
        throw err
      }
      if (err instanceof Error && err.message === 'file_too_large') {
        skippedFiles.push({ path: relPath, reason: 'file_too_large' })
        continue
      }
      skippedFiles.push({ path: relPath, reason: 'read_failed' })
      continue
    }
    if (bytes.byteLength > MAX_SKILL_FILE_BYTES) {
      skippedFiles.push({ path: relPath, reason: 'file_too_large' })
      continue
    }
    const text = decodeUtf8Strict(bytes)
    if (text === undefined || text.includes('\0')) {
      skippedFiles.push({ path: relPath, reason: 'binary_file' })
      continue
    }
    files[relPath] = text
    totalBytes += bytes.byteLength
    totalChars += text.length
  }

  for (const finding of detectSecretFindings(files)) {
    if (!secretFindings.some(existing => existing.path === finding.path && existing.reason === finding.reason)) {
      secretFindings.push(finding)
    }
  }

  const errors: string[] = []
  const skillMd = Object.hasOwn(files, 'SKILL.md') ? files['SKILL.md'] : undefined
  if (skillMd === undefined) errors.push('missing_skill_md')
  if (skippedFiles.some(item => item.reason === 'too_many_files')) errors.push('too_many_files')
  if (totalChars > MAX_SKILL_TOTAL_CHARS) errors.push('skill_too_large')
  if (secretFindings.length > 0) errors.push('sensitive_skill_file')

  const meta = parseSkillFrontmatter(skillMd ?? '')
  const fallbackFolder = strippedRoot !== '' ? strippedRoot : (options.fallbackName ?? '')
  const skillId = deriveSkillId(meta['name'], fallbackFolder)
  if (skillMd !== undefined && skillId === '') errors.push('invalid_id')

  const rawTitle = meta['title'] || meta['heading'] || meta['name'] || fallbackFolder || skillId
  const title = String(rawTitle ?? '').trim().slice(0, 120)
  const description = typeof meta['description'] === 'string' ? meta['description'].trim().slice(0, 500) : ''

  const filePaths = sortSkillFilePaths(Object.keys(files))
  const analysis = analyzeSkillPackage(files)

  return {
    ok: errors.length === 0,
    skillId,
    title,
    description,
    files: { ...files },
    filePaths,
    scriptFiles: analysis.scriptFiles,
    totalBytes,
    totalChars,
    ignoredCount,
    ignoredDirs: [...ignoredNames].sort(),
    skippedFiles,
    secretFindings,
    analysis,
    errors,
  }
}

const ZIP_EOCD_SIG = 0x06054b50
const ZIP_CD_SIG = 0x02014b50
const ZIP_LFH_SIG = 0x04034b50
const ZIP_FLAG_ENCRYPTED = 0x0001
const ZIP_MODE_SYMLINK = 0o120000
const ZIP_MODE_MASK = 0o170000

function isZipPathTraversal(rawName: string): boolean {
  if (rawName === '' || rawName.includes('\0')) return true
  if (rawName.startsWith('/') || rawName.startsWith('\\') || /^[A-Za-z]:/.test(rawName)) return true
  const parts = rawName.replace(/\\/g, '/').split('/')
  return parts.some(part => part === '..')
}

export async function parseSkillZip(
  zipBytes: Uint8Array,
  inflateRaw: (compressed: Uint8Array) => Promise<Uint8Array> | Uint8Array,
  options: { fallbackName?: string } = {},
): Promise<SkillZipParseResult> {
  const failZip = (fatalError: string): SkillZipParseResult => ({
    ...emptyBuiltPackage([fatalError]),
    ok: false,
    fatalError,
  })

  if (zipBytes.byteLength === 0) return failZip('zip_invalid')
  if (zipBytes.byteLength > MAX_SKILL_ZIP_BYTES) return failZip('zip_too_large')

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength)
  const minEocdOffset = Math.max(0, zipBytes.byteLength - 65_557)
  let eocdOffset = -1
  for (let i = zipBytes.byteLength - 22; i >= minEocdOffset; i -= 1) {
    if (view.getUint32(i, true) === ZIP_EOCD_SIG) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) return failZip('zip_invalid')

  const diskNo = view.getUint16(eocdOffset + 4, true)
  const cdDiskNo = view.getUint16(eocdOffset + 6, true)
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true)
  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const cdSize = view.getUint32(eocdOffset + 12, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)

  if (diskNo !== 0 || cdDiskNo !== 0 || entriesOnDisk !== totalEntries) {
    return failZip('zip_unsupported_multidisk')
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return failZip('zip_unsupported_zip64')
  }
  if (totalEntries > MAX_SKILL_ZIP_ENTRIES) {
    return failZip('zip_too_many_entries')
  }
  if (cdOffset + cdSize > eocdOffset) {
    return failZip('zip_invalid')
  }

  let cursor = cdOffset
  let totalDecompressed = 0
  const entries: SkillPackageEntry[] = []

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > cdOffset + cdSize || view.getUint32(cursor, true) !== ZIP_CD_SIG) {
      return failZip('zip_invalid')
    }
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const uncompressedSize = view.getUint32(cursor + 24, true)
    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const externalAttrs = view.getUint32(cursor + 38, true)
    const localOffset = view.getUint32(cursor + 42, true)

    const recordEnd = cursor + 46 + nameLen + extraLen + commentLen
    if (recordEnd > cdOffset + cdSize) return failZip('zip_invalid')

    const nameBytes = zipBytes.subarray(cursor + 46, cursor + 46 + nameLen)
    const rawName = decodeUtf8Strict(nameBytes) ?? ''
    cursor = recordEnd

    if (rawName === '') return failZip('zip_invalid')
    if (isZipPathTraversal(rawName)) return failZip('zip_path_traversal')

    const mode = (externalAttrs >>> 16) & ZIP_MODE_MASK
    if (mode === ZIP_MODE_SYMLINK) return failZip('zip_symlink_not_allowed')

    if ((flags & ZIP_FLAG_ENCRYPTED) !== 0) return failZip('zip_encrypted_not_allowed')
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      return failZip('zip_unsupported_zip64')
    }

    const normalizedName = rawName.replace(/\\/g, '/')
    if (normalizedName.endsWith('/')) continue

    if (method !== 0 && method !== 8) return failZip('zip_unsupported_method')

    totalDecompressed += uncompressedSize
    if (totalDecompressed > MAX_SKILL_ZIP_DECOMPRESSED_BYTES) {
      return failZip('zip_bomb_detected')
    }
    if (localOffset + 30 > cdOffset || view.getUint32(localOffset, true) !== ZIP_LFH_SIG) {
      return failZip('zip_invalid')
    }
    const localNameLen = view.getUint16(localOffset + 26, true)
    const localExtraLen = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > cdOffset) return failZip('zip_invalid')

    const compressedSlice = zipBytes.subarray(dataStart, dataEnd)
    const entryIgnored = isIgnoredSkillPath(normalizedName)
    if (!entryIgnored && uncompressedSize > MAX_SKILL_FILE_BYTES) {
      entries.push({
        relativePath: normalizedName,
        size: uncompressedSize,
        readBytes: () => { throw new Error('file_too_large') },
      })
      continue
    }

    entries.push({
      relativePath: normalizedName,
      size: uncompressedSize,
      readBytes: async () => {
        if (method === 0) {
          if (compressedSlice.byteLength > MAX_SKILL_FILE_BYTES) throw new Error('zip_bomb_detected')
          return compressedSlice.slice()
        }
        let inflated: Uint8Array
        try {
          inflated = await inflateRaw(compressedSlice)
        } catch (err) {
          if (err instanceof Error && (err.message === 'file_too_large' || err.message === 'zip_bomb_detected')) {
            // Central directory declared <= MAX_SKILL_FILE_BYTES, yet deflate expanded past the cap.
            throw new Error('zip_bomb_detected')
          }
          throw err
        }
        if (inflated.byteLength > MAX_SKILL_FILE_BYTES) throw new Error('zip_bomb_detected')
        return inflated
      },
    })
  }

  let actualDecompressed = 0
  const boundedEntries: SkillPackageEntry[] = entries.map(entry => ({
    relativePath: entry.relativePath,
    size: entry.size,
    readBytes: async () => {
      const data = await entry.readBytes()
      actualDecompressed += data.byteLength
      if (actualDecompressed > MAX_SKILL_ZIP_DECOMPRESSED_BYTES) {
        throw new Error('zip_bomb_detected')
      }
      return data
    },
  }))

  try {
    const built = await buildSkillPackageFromEntries(boundedEntries, options)
    return built.ok ? { ...built, ok: true } : { ...built, ok: false }
  } catch (err) {
    if (err instanceof Error && err.message === 'zip_bomb_detected') {
      return failZip('zip_bomb_detected')
    }
    return failZip('zip_invalid')
  }
}

let crc32Table: Uint32Array | undefined

function getCrc32Table(): Uint32Array {
  if (crc32Table !== undefined) return crc32Table
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  crc32Table = table
  return table
}

function crc32(data: Uint8Array): number {
  const table = getCrc32Table()
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i += 1) {
    const byte = data[i] ?? 0
    const entry = table[(crc ^ byte) & 0xff] ?? 0
    crc = entry ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Pure JS Stored ZIP writer with UTF-8 filename flag (0x0800) and Unix external attributes. */
export function createStoredZip(files: Readonly<Record<string, string>>): Uint8Array {
  const names = sortSkillFilePaths(Object.keys(files))
  const localParts: Uint8Array[] = []
  const cdParts: Uint8Array[] = []
  let offset = 0
  let cdSize = 0

  for (const name of names) {
    const nameBytes = encodeUtf8(name)
    const contentBytes = encodeUtf8(files[name] ?? '')
    const checksum = crc32(contentBytes)

    const lfh = new Uint8Array(30 + nameBytes.length)
    const lfhView = new DataView(lfh.buffer)
    lfhView.setUint32(0, ZIP_LFH_SIG, true)
    lfhView.setUint16(4, 20, true)
    lfhView.setUint16(6, 0x0800, true)
    lfhView.setUint16(8, 0, true)
    lfhView.setUint16(10, 0, true)
    lfhView.setUint16(12, 0, true)
    lfhView.setUint32(14, checksum, true)
    lfhView.setUint32(18, contentBytes.length, true)
    lfhView.setUint32(22, contentBytes.length, true)
    lfhView.setUint16(26, nameBytes.length, true)
    lfhView.setUint16(28, 0, true)
    lfh.set(nameBytes, 30)

    const cdh = new Uint8Array(46 + nameBytes.length)
    const cdhView = new DataView(cdh.buffer)
    cdhView.setUint32(0, ZIP_CD_SIG, true)
    cdhView.setUint16(4, 0x0314, true)
    cdhView.setUint16(6, 20, true)
    cdhView.setUint16(8, 0x0800, true)
    cdhView.setUint16(10, 0, true)
    cdhView.setUint16(12, 0, true)
    cdhView.setUint16(14, 0, true)
    cdhView.setUint32(16, checksum, true)
    cdhView.setUint32(20, contentBytes.length, true)
    cdhView.setUint32(24, contentBytes.length, true)
    cdhView.setUint16(28, nameBytes.length, true)
    cdhView.setUint16(30, 0, true)
    cdhView.setUint16(32, 0, true)
    cdhView.setUint16(34, 0, true)
    cdhView.setUint16(36, 0, true)
    const unixMode = isScriptPath(name) ? 0o100755 : 0o100644
    cdhView.setUint32(38, (unixMode << 16) >>> 0, true)
    cdhView.setUint32(42, offset, true)
    cdh.set(nameBytes, 46)

    localParts.push(lfh, contentBytes)
    cdParts.push(cdh)
    offset += lfh.length + contentBytes.length
    cdSize += cdh.length
  }

  const eocd = new Uint8Array(22)
  const eocdView = new DataView(eocd.buffer)
  eocdView.setUint32(0, ZIP_EOCD_SIG, true)
  eocdView.setUint16(4, 0, true)
  eocdView.setUint16(6, 0, true)
  eocdView.setUint16(8, names.length, true)
  eocdView.setUint16(10, names.length, true)
  eocdView.setUint32(12, cdSize, true)
  eocdView.setUint32(16, offset, true)
  eocdView.setUint16(20, 0, true)

  const total = offset + cdSize + eocd.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const part of localParts) { out.set(part, pos); pos += part.length }
  for (const part of cdParts) { out.set(part, pos); pos += part.length }
  out.set(eocd, pos)
  return out
}
