import type { ManagedMcpServer } from '@dsmatrix/protocol'
import { HttpError } from './http.ts'

export const MCP_SECRET_MASK = '••••••'

export function hasMaskedMcpSecrets(config: ManagedMcpServer): boolean {
  return Object.values(config.env ?? {}).includes(MCP_SECRET_MASK) || Object.values(config.headers ?? {}).includes(MCP_SECRET_MASK)
}

export function redactMcpConfig(config: ManagedMcpServer): ManagedMcpServer {
  return {
    ...config,
    ...config.env !== undefined && { env: Object.fromEntries(Object.keys(config.env).map(key => [key, MCP_SECRET_MASK])) },
    ...config.headers !== undefined && { headers: Object.fromEntries(Object.keys(config.headers).map(key => [key, MCP_SECRET_MASK])) },
  }
}

function normalizedArgs(raw: unknown): readonly string[] | undefined {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return undefined
  if (!raw.every(item => typeof item === 'string')) return undefined
  return raw
}

function sameStringArray(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === undefined || b === undefined || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function restoreMaskedMcpSecrets(
  raw: unknown,
  current: ManagedMcpServer | undefined,
  allowTargetChange = false,
  options?: { currentProxy?: boolean; nextProxy?: boolean },
): void {
  if (current === undefined || raw === null || typeof raw !== 'object' || Array.isArray(raw)) return
  const config = raw as Record<string, unknown>
  const sameTarget = config['transport'] === current.transport && (
    current.transport === 'stdio'
      ? config['command'] === current.command && sameStringArray(normalizedArgs(config['args']), current.args ?? [])
      : config['url'] === current.url
  )
  const proxyDowngraded = options?.currentProxy === true && options?.nextProxy === false
  for (const field of ['env', 'headers'] as const) {
    const values = config[field]
    const existing = current[field]
    if (values === null || typeof values !== 'object' || Array.isArray(values)) continue
    const mutable = values as Record<string, unknown>
    for (const [key, value] of Object.entries(mutable)) {
      if (value !== MCP_SECRET_MASK) continue
      if (proxyDowngraded) throw new HttpError(400, 'mcp_credentials_changed_target')
      if (existing === undefined || !Object.hasOwn(existing, key)) continue
      if (!sameTarget && !allowTargetChange) throw new HttpError(400, 'mcp_credentials_changed_target')
      mutable[key] = existing[key]
    }
  }
}
