import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { SecurityEventRecord } from '@dsmatrix/security-policy'

export const SECURITY_AUDIT_DIRNAME = 'security-audit'
const MAX_DAILY_LOG_BYTES = 2 * 1024 * 1024
const RETENTION_DAYS = 30
const MAX_ENTERPRISE_QUEUE_LINES = 500
const KEEP_ENTERPRISE_QUEUE_LINES = 400

function todayKey(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${String(y)}-${m}-${d}`
}

function pruneOldAuditFiles(auditDir: string, nowMs = Date.now()): void {
  try {
    const cutoff = nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000
    for (const entry of readdirSync(auditDir)) {
      if (!entry.endsWith('.jsonl')) continue
      const full = join(auditDir, entry)
      try {
        if (statSync(full).mtimeMs < cutoff) rmSync(full, { force: true })
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

function trimLocalDailyFileIfNeeded(filePath: string): void {
  try {
    const size = statSync(filePath).size
    if (size < MAX_DAILY_LOG_BYTES) return
    const raw = readFileSync(filePath, 'utf8')
    const lines = raw.split('\n').filter(Boolean)
    const kept = lines.slice(-1_000).join('\n') + '\n'
    const tmp = `${filePath}.${String(process.pid)}.tmp`
    writeFileSync(tmp, kept, { mode: 0o600 })
    renameSync(tmp, filePath)
  } catch { /* ignore */ }
}

export function appendEnterpriseQueueEvent(
  queueFilePath: string,
  entry: {
    at: string
    action: 'security.blocked' | 'security.redacted' | 'security.prompted'
    target: string
    detail: Record<string, string | number | boolean>
  },
): void {
  try {
    let lines: string[] = []
    if (existsSync(queueFilePath)) {
      lines = readFileSync(queueFilePath, 'utf8').split('\n').filter(Boolean)
    }
    if (lines.length >= MAX_ENTERPRISE_QUEUE_LINES) {
      const dropCount = lines.length - KEEP_ENTERPRISE_QUEUE_LINES + 1
      const dropped = lines.slice(0, dropCount)
      const kept = lines.slice(dropCount)
      let firstDroppedAt = entry.at
      let lastDroppedAt = entry.at
      let existingDroppedCount = 0
      const parsedKept: string[] = []

      for (const line of dropped) {
        try {
          const obj = JSON.parse(line) as { at?: unknown; action?: unknown; detail?: { droppedCount?: unknown; firstDroppedAt?: unknown } }
          if (obj.action === 'security.queue_dropped' && typeof obj.detail?.droppedCount === 'number') {
            existingDroppedCount += obj.detail.droppedCount
            if (typeof obj.detail.firstDroppedAt === 'string') firstDroppedAt = obj.detail.firstDroppedAt
          } else {
            existingDroppedCount += 1
            if (typeof obj.at === 'string') {
              if (firstDroppedAt === entry.at) firstDroppedAt = obj.at
              lastDroppedAt = obj.at
            }
          }
        } catch {
          existingDroppedCount += 1
        }
      }
      for (const line of kept) parsedKept.push(line)

      const summaryLine = JSON.stringify({
        at: new Date().toISOString(),
        action: 'security.queue_dropped',
        target: 'client-security-queue',
        detail: {
          droppedCount: existingDroppedCount,
          firstDroppedAt,
          lastDroppedAt,
        },
      })
      const nextContent = [summaryLine, ...parsedKept, JSON.stringify(entry)].join('\n') + '\n'
      const tmp = `${queueFilePath}.${String(process.pid)}.tmp`
      writeFileSync(tmp, nextContent, { mode: 0o600 })
      renameSync(tmp, queueFilePath)
      return
    }
    appendFileSync(queueFilePath, JSON.stringify(entry) + '\n', { mode: 0o600 })
  } catch { /* never fail tool guard if disk log is unavailable */ }
}

export function readRecentLocalSecurityEvents(clientHome: string, limit = 50): SecurityEventRecord[] {
  const auditDir = join(clientHome, SECURITY_AUDIT_DIRNAME)
  if (!existsSync(auditDir)) return []
  try {
    const files = readdirSync(auditDir)
      .filter(f => f.endsWith('.jsonl'))
      .sort((a, b) => b.localeCompare(a))
    const out: SecurityEventRecord[] = []
    for (const file of files) {
      if (out.length >= limit) break
      const raw = readFileSync(join(auditDir, file), 'utf8')
      const lines = raw.split('\n').filter(Boolean).reverse()
      for (const line of lines) {
        if (out.length >= limit) break
        try {
          const parsed = JSON.parse(line) as SecurityEventRecord
          if (typeof parsed.eventId === 'string' && typeof parsed.ruleId === 'string') {
            out.push(parsed)
          }
        } catch { /* skip malformed line */ }
      }
    }
    return out
  } catch {
    return []
  }
}

export function clearLocalSecurityAuditLogs(clientHome: string): number {
  const auditDir = join(clientHome, SECURITY_AUDIT_DIRNAME)
  if (!existsSync(auditDir)) return 0
  let removed = 0
  try {
    for (const entry of readdirSync(auditDir)) {
      if (!entry.endsWith('.jsonl')) continue
      try {
        rmSync(join(auditDir, entry), { force: true })
        removed += 1
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return removed
}

export interface LocalSecurityAuditLogger {
  record(event: SecurityEventRecord): void
  recent(limit?: number): SecurityEventRecord[]
}

export function createLocalSecurityAuditLogger(options: {
  clientHome: string
  enterpriseLogPath?: string
}): LocalSecurityAuditLogger {
  const auditDir = join(options.clientHome, SECURITY_AUDIT_DIRNAME)
  const ring: SecurityEventRecord[] = []
  let lastPruneDay = ''

  return {
    record(event: SecurityEventRecord): void {
      ring.unshift(event)
      if (ring.length > 100) ring.length = 100

      try {
        mkdirSync(auditDir, { recursive: true })
        const day = todayKey()
        if (day !== lastPruneDay) {
          lastPruneDay = day
          pruneOldAuditFiles(auditDir)
        }
        const dailyFile = join(auditDir, `${day}.jsonl`)
        trimLocalDailyFileIfNeeded(dailyFile)
        appendFileSync(dailyFile, JSON.stringify(event) + '\n', { mode: 0o600 })
      } catch { /* keep tool execution non-blocking on local log errors */ }

      if (
        options.enterpriseLogPath !== undefined
        && options.enterpriseLogPath !== ''
        && (event.action === 'security.blocked' || event.action === 'security.redacted' || event.action === 'security.prompted')
      ) {
        const detail: Record<string, string | number | boolean> = {
          eventId: event.eventId,
          ruleId: event.ruleId,
          category: event.category,
          source: event.source,
          ...(event.tool !== undefined ? { tool: event.tool.slice(0, 120) } : {}),
          ...(event.targetType !== undefined ? { targetType: event.targetType.slice(0, 80) } : {}),
          ...(event.matchCount !== undefined ? { matchCount: event.matchCount } : {}),
          ...(event.hmacFingerprint !== undefined ? { hmacFingerprint: event.hmacFingerprint } : {}),
        }
        appendEnterpriseQueueEvent(options.enterpriseLogPath, {
          at: event.at,
          action: event.action,
          target: (event.tool ?? event.ruleId).slice(0, 120),
          detail,
        })
      }
    },
    recent(limit = 50): SecurityEventRecord[] {
      return ring.slice(0, limit)
    },
  }
}
