/**
 * Pure Node atomic file writer and safe symlink/junction removal helpers
 * shared by desktop-host overlay helpers and Electron shell modules.
 * Must never import `electron`.
 */

import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { lstat, rmdir, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'

const WIN_RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const WIN_SYMLINK_DIR_CODES = new Set(['EPERM', 'EISDIR', 'EACCES', 'ERR_FS_EISDIR'])
const RENAME_RETRY_DELAYS_MS = [10, 20, 40, 80] as const

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function createExclusiveTempFile(filePath: string, content: string | Uint8Array): string {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const temporary = `${filePath}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`
    try {
      writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 })
      return temporary
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST' && attempt < 7) continue
      throw error
    }
  }
  throw new Error(`Failed to create unique temporary file for ${filePath}`)
}

function renameWithRetry(source: string, destination: string): void {
  let lastError: unknown
  for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      renameSync(source, destination)
      return
    } catch (error) {
      lastError = error
      const code = (error as NodeJS.ErrnoException).code
      if (process.platform !== 'win32' || code === undefined || !WIN_RENAME_RETRY_CODES.has(code)) {
        throw error
      }
      const delay = RENAME_RETRY_DELAYS_MS[attempt]
      if (delay === undefined) break
      sleepSync(delay)
    }
  }
  throw lastError
}

export function writeAtomicFile(filePath: string, content: string | Uint8Array): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const temporary = createExclusiveTempFile(filePath, content)
  try {
    renameWithRetry(temporary, filePath)
  } catch (renameError) {
    const code = (renameError as NodeJS.ErrnoException).code
    const canFallback = process.platform === 'win32' && code !== undefined && WIN_RENAME_RETRY_CODES.has(code)
    let existing: ReturnType<typeof lstatSync>
    try {
      existing = canFallback ? lstatSync(filePath, { throwIfNoEntry: false }) : undefined
    } catch (_statErr) {
      // Best-effort cleanup of exclusive temp file before rethrowing the original rename failure.
      try {
        rmSync(temporary, { force: true })
      } catch (_cleanupErr) {
        // Best-effort cleanup of exclusive temp file after rename failure.
      }
      throw renameError
    }
    if (!canFallback || existing === undefined || existing.isDirectory()) {
      try {
        rmSync(temporary, { force: true })
      } catch (_cleanupErr) {
        // Best-effort cleanup of exclusive temp file after rename failure.
      }
      throw renameError
    }
    const backup = `${filePath}.${String(process.pid)}.${randomBytes(6).toString('hex')}.bak`
    let backedUp = false
    try {
      renameWithRetry(filePath, backup)
      backedUp = true
      renameWithRetry(temporary, filePath)
    } catch (fallbackError) {
      if (backedUp && lstatSync(filePath, { throwIfNoEntry: false }) === undefined) {
        try {
          renameWithRetry(backup, filePath)
        } catch (_rollbackErr) {
          // Best-effort rollback of prior file after failed replacement.
        }
      }
      try {
        rmSync(temporary, { force: true })
      } catch (_cleanupErr) {
        // Best-effort cleanup of exclusive temp file after failed replacement.
      }
      throw fallbackError
    }
    try {
      rmSync(backup, { force: true })
    } catch (_backupCleanupErr) {
      // Best-effort cleanup of temporary backup file after successful replacement.
    }
  }
}

export function removeSymlinkOnlySync(targetPath: string): void {
  const info = lstatSync(targetPath, { throwIfNoEntry: false })
  if (info === undefined || !info.isSymbolicLink()) return
  try {
    unlinkSync(targetPath)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return
    if (process.platform === 'win32' && code !== undefined && WIN_SYMLINK_DIR_CODES.has(code)) {
      rmdirSync(targetPath)
      return
    }
    throw error
  }
}

export function removePathOrLinkSync(targetPath: string): void {
  const info = lstatSync(targetPath, { throwIfNoEntry: false })
  if (info === undefined) return
  if (info.isSymbolicLink()) {
    removeSymlinkOnlySync(targetPath)
    return
  }
  rmSync(targetPath, { recursive: true, force: true })
}

export async function removeSymlinkOnly(targetPath: string): Promise<void> {
  let info: Awaited<ReturnType<typeof lstat>>
  try {
    info = await lstat(targetPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if (!info.isSymbolicLink()) return
  try {
    await unlink(targetPath)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return
    if (process.platform === 'win32' && code !== undefined && WIN_SYMLINK_DIR_CODES.has(code)) {
      await rmdir(targetPath)
      return
    }
    throw error
  }
}
