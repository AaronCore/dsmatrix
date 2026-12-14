import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { validateDesiredState, type DesiredState } from '@dsh-desktop-pro/protocol'
import { LOCKED_PATCH_IDS } from './reconcile.ts'

export const DESKTOP_PLUGIN_POLICY_ENV = 'DSH_DESKTOP_PLUGIN_POLICY'

export interface PluginPolicySnapshot {
  available: boolean
  blocked: ReadonlySet<string>
  required: ReadonlySet<string>
  hasManagedMcps: boolean
}

export interface SerializedDesktopPluginPolicy {
  readonly available: boolean
  readonly blocked: readonly string[]
  readonly required: readonly string[]
  readonly lockedIds: readonly string[]
}

export function serializeDesktopPluginPolicy(state: DesiredState | undefined): SerializedDesktopPluginPolicy {
  if (state === undefined) {
    return {
      available: false,
      blocked: [],
      required: [],
      lockedIds: [...LOCKED_PATCH_IDS],
    }
  }
  const lockedIds = [...LOCKED_PATCH_IDS]
  if ((state.mcp?.length ?? 0) > 0 && !lockedIds.includes('mcp-manager')) {
    lockedIds.push('mcp-manager')
  }
  return {
    available: true,
    blocked: [...(state.plugins?.blocked ?? [])],
    required: (state.plugins?.required ?? []).map(plugin => plugin.name),
    lockedIds,
  }
}

export function writeDesktopPluginPolicyFile(policyFilePath: string, policy: SerializedDesktopPluginPolicy): string {
  mkdirSync(dirname(policyFilePath), { recursive: true })
  const temporary = `${policyFilePath}.${String(process.pid)}.tmp`
  writeFileSync(temporary, `${JSON.stringify(policy, null, 2)}\n`, { mode: 0o600 })
  try {
    renameSync(temporary, policyFilePath)
  } catch {
    try {
      rmSync(policyFilePath, { force: true })
      renameSync(temporary, policyFilePath)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
  }
  return policyFilePath
}

export function createPluginPolicyReader(statePath: string): () => PluginPolicySnapshot {
  let fingerprint: string | undefined
  let snapshot: PluginPolicySnapshot = { available: false, blocked: new Set(), required: new Set(), hasManagedMcps: false }
  return () => {
    try {
      const { ino, mtimeNs, size } = statSync(statePath, { bigint: true })
      const current = [ino, mtimeNs, size].join(':')
      if (fingerprint === current) return snapshot
      const cached = JSON.parse(readFileSync(statePath, 'utf8')) as { state?: unknown } | null
      const state = validateDesiredState(cached?.state)
      if (state.ok) {
        snapshot = {
          available: true,
          blocked: new Set(state.value.plugins?.blocked),
          required: new Set(state.value.plugins?.required?.map(plugin => plugin.name)),
          hasManagedMcps: (state.value.mcp?.length ?? 0) > 0,
        }
        fingerprint = current
        return snapshot
      }
    } catch {
      // Keep last known snapshot while sync recovers.
    }
    fingerprint = undefined
    snapshot = { ...snapshot, available: false }
    return snapshot
  }
}
