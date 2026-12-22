/**
 * Host-side skill folder & ZIP scanner with realpath workspace confinement.
 */

import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import {
  buildSkillPackageFromEntries,
  isIgnoredSkillPath,
  MAX_SKILL_FILE_BYTES,
  MAX_SKILL_FILES,
  MAX_SKILL_ZIP_BYTES,
  parseSkillZip,
  type BuiltSkillPackage,
  type SkillPackageEntry,
} from '@dsmatrix/protocol/skill-package'

export interface ScannedSkillPackage extends BuiltSkillPackage {
  readonly sourcePath: string
  readonly sourceKind: 'directory' | 'zip'
  readonly fatalError?: string
}

function isPathInside(root: string, candidate: string): boolean {
  const normRoot = process.platform === 'win32' ? resolve(root).toLowerCase() : resolve(root)
  const normCandidate = process.platform === 'win32' ? resolve(candidate).toLowerCase() : resolve(candidate)
  const rel = relative(normRoot, normCandidate)
  if (rel === '') return true
  if (isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith('..' + sep)
}

function resolveAllowedRoots(options: { cwd?: string; dshHome?: string }): string[] {
  const roots: string[] = []
  for (const candidate of [options.cwd, options.dshHome !== undefined ? join(options.dshHome, 'skills') : undefined]) {
    if (typeof candidate !== 'string' || candidate.trim() === '') continue
    try {
      roots.push(realpathSync(resolve(candidate)))
    } catch {
      // Ignore nonexistent roots.
    }
  }
  return roots
}

function collectDirEntries(rootDir: string): { entries: SkillPackageEntry[]; truncated: boolean } {
  const entries: SkillPackageEntry[] = []
  let truncated = false
  const MAX_SCAN_DEPTH = 12
  const MAX_ENTRIES_PER_DIR = 2_000
  const stack: Array<{ dir: string; depth: number }> = [{ dir: rootDir, depth: 0 }]
  const visitedDirs = new Set<string>([process.platform === 'win32' ? rootDir.toLowerCase() : rootDir])
  const maxWalkEntries = MAX_SKILL_FILES * 4

  while (stack.length > 0) {
    const frame = stack.pop()
    if (frame === undefined) break
    const { dir: current, depth } = frame
    let dirItems
    try {
      dirItems = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    let dirCount = 0
    let walkCapHit = false
    for (const item of dirItems) {
      dirCount += 1
      if (dirCount > MAX_ENTRIES_PER_DIR) {
        truncated = true
        break
      }
      if (item.isSymbolicLink()) continue
      const fullPath = join(current, item.name)
      const rel = relative(rootDir, fullPath).split(sep).join('/')
      if (rel === '' || isIgnoredSkillPath(rel)) continue
      if (item.isDirectory()) {
        if (depth >= MAX_SCAN_DEPTH) {
          truncated = true
          continue
        }
        let realSubDir: string
        try {
          realSubDir = realpathSync(fullPath)
          if (!isPathInside(rootDir, realSubDir)) continue
          const subStat = lstatSync(realSubDir)
          if (subStat.isSymbolicLink() || !subStat.isDirectory()) continue
        } catch {
          continue
        }
        const visitKey = process.platform === 'win32' ? realSubDir.toLowerCase() : realSubDir
        if (visitedDirs.has(visitKey)) continue
        visitedDirs.add(visitKey)
        stack.push({ dir: realSubDir, depth: depth + 1 })
        continue
      }
      if (!item.isFile()) continue
      if (entries.length >= maxWalkEntries) {
        truncated = true
        walkCapHit = true
        break
      }
      let size = 0
      try {
        const realFile = realpathSync(fullPath)
        if (!isPathInside(rootDir, realFile)) continue
        const info = lstatSync(realFile)
        if (info.isSymbolicLink() || !info.isFile()) continue
        size = info.size
      } catch {
        continue
      }
      entries.push({
        relativePath: rel,
        size,
        readBytes: () => {
          const realFile = realpathSync(fullPath)
          if (!isPathInside(rootDir, realFile)) throw new Error('path_outside_workspace')
          const info = lstatSync(realFile)
          if (info.isSymbolicLink() || !info.isFile()) throw new Error('unsupported_source_type')
          if (info.size > MAX_SKILL_FILE_BYTES) throw new Error('file_too_large')
          return new Uint8Array(readFileSync(realFile))
        },
      })
    }
    if (walkCapHit) break
  }

  return { entries, truncated }
}

function failScan(sourcePath: string, sourceKind: 'directory' | 'zip', code: string): ScannedSkillPackage {
  return {
    ok: false,
    sourcePath,
    sourceKind,
    fatalError: code,
    skillId: '',
    title: '',
    description: '',
    files: {},
    filePaths: [],
    scriptFiles: [],
    totalBytes: 0,
    totalChars: 0,
    ignoredCount: 0,
    ignoredDirs: [],
    skippedFiles: [],
    secretFindings: [],
    analysis: { fileCount: 0, totalChars: 0, scriptFiles: [], languages: [], riskSignals: [] },
    errors: [code],
  }
}

export async function scanSkillSourceOnHost(
  sourcePath: string,
  options: { cwd?: string; dshHome?: string },
): Promise<ScannedSkillPackage> {
  const trimmed = sourcePath.trim()
  if (trimmed === '' || trimmed.includes('\0')) {
    return failScan(sourcePath, 'directory', 'invalid_source_path')
  }
  const allowedRoots = resolveAllowedRoots(options)
  if (allowedRoots.length === 0) {
    return failScan(sourcePath, 'directory', 'workspace_unavailable')
  }
  const baseDir = options.cwd !== undefined && options.cwd.trim() !== '' ? options.cwd : allowedRoots[0] ?? ''
  const resolved = isAbsolute(trimmed) ? resolve(trimmed) : resolve(baseDir, trimmed)

  let realTarget: string
  let stat
  try {
    realTarget = realpathSync(resolved)
    stat = lstatSync(realTarget)
  } catch {
    return failScan(resolved, 'directory', 'source_not_found')
  }
  if (!allowedRoots.some(root => isPathInside(root, realTarget))) {
    return failScan(realTarget, stat.isDirectory() ? 'directory' : 'zip', 'path_outside_workspace')
  }

  if (stat.isFile()) {
    if (!realTarget.toLowerCase().endsWith('.zip')) {
      return failScan(realTarget, 'zip', 'unsupported_source_type')
    }
    if (stat.size > MAX_SKILL_ZIP_BYTES) {
      return failScan(realTarget, 'zip', 'zip_too_large')
    }
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(readFileSync(realTarget))
    } catch {
      return failScan(realTarget, 'zip', 'read_failed')
    }
    const fallbackName = basename(realTarget).replace(/\.zip$/i, '')
    const inflateBounded = (compressed: Uint8Array): Uint8Array => {
      try {
        return new Uint8Array(inflateRawSync(compressed, { maxOutputLength: MAX_SKILL_FILE_BYTES + 1 }))
      } catch (err) {
        if ((err as { code?: unknown } | undefined)?.code === 'ERR_BUFFER_TOO_LARGE') {
          throw new Error('file_too_large')
        }
        throw err
      }
    }
    const parsed = await parseSkillZip(bytes, inflateBounded, { fallbackName })
    return {
      ...parsed,
      sourcePath: realTarget,
      sourceKind: 'zip',
      ...(parsed.ok ? {} : parsed.fatalError !== undefined ? { fatalError: parsed.fatalError } : {}),
    }
  }

  if (!stat.isDirectory()) {
    return failScan(realTarget, 'directory', 'unsupported_source_type')
  }

  const { entries, truncated } = collectDirEntries(realTarget)
  const built = await buildSkillPackageFromEntries(entries, { fallbackName: basename(realTarget) })
  const errors = truncated && !built.errors.includes('too_many_files')
    ? [...built.errors, 'too_many_files']
    : built.errors
  return {
    ...built,
    ok: errors.length === 0,
    errors,
    sourcePath: realTarget,
    sourceKind: 'directory',
  }
}
