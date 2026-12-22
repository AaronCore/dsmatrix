import type { CSSProperties } from 'react'
import { normalizeRelPath } from './selection.ts'
import type { TranslateFn } from './types.ts'

export function formatText(t: TranslateFn, key: string, params?: Record<string, string | number>): string {
  const raw = t(key, params)
  if (!params) return raw
  return raw.replace(/\{(\w+)\}/g, (match, name: string) => (
    name in params ? String(params[name]) : match
  ))
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function parentDirOf(relPath: string): string {
  const norm = normalizeRelPath(relPath)
  const idx = norm.lastIndexOf('/')
  return idx < 0 ? '' : norm.slice(0, idx)
}

export function depthStyle(depth: number): CSSProperties {
  return { '--kb-depth': depth } as CSSProperties
}

export function formatRemoteError(
  error: { code?: string; message?: string } | undefined,
  fallback: string,
  t: TranslateFn,
): string {
  const code = error?.code ?? ''
  const message = error?.message ?? ''
  if (code === 'kb_forbidden') return t('browse.rangeForbidden')
  if (
    code === 'gateway/carrier-lost'
    || (code === 'gateway/internal' && /failed to fetch|no longer mounted|client api:/i.test(message))
    || /failed to fetch/i.test(message)
  ) {
    return t('sync.connectionError')
  }
  if (code === 'unauthorized' || /\b401\b|knowledge credential missing|unauthorized/i.test(message)) {
    return t('sync.authError')
  }
  return message !== '' ? message : fallback
}
