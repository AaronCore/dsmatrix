import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { validateDesiredState, type DesiredState } from '@dsmatrix/protocol'
import { PLUGIN_MARKET_BUNDLE } from '../bundled-market/index.ts'
import { LOCKED_PATCH_IDS } from './reconcile.ts'

export const DESKTOP_PLUGIN_POLICY_ENV = 'DSH_DESKTOP_PLUGIN_POLICY'
export const DESKTOP_PLUGIN_POLICY_KEY_ENV = 'DSH_DESKTOP_PLUGIN_POLICY_KEY'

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
  readonly hmac?: string
}

export function createDesktopPluginPolicyKey(): string {
  return randomBytes(32).toString('hex')
}

export function computeDesktopPluginPolicyHmac(
  policy: Omit<SerializedDesktopPluginPolicy, 'hmac'>,
  keyHex: string,
): string {
  const canonical = JSON.stringify({
    available: policy.available === true,
    blocked: [...policy.blocked],
    required: [...policy.required],
    lockedIds: [...policy.lockedIds],
  })
  return createHmac('sha256', Buffer.from(keyHex, 'hex')).update(canonical).digest('hex')
}

export function verifyDesktopPluginPolicyHmac(
  policy: SerializedDesktopPluginPolicy,
  keyHex: string,
): boolean {
  if (typeof policy.hmac !== 'string' || !/^[0-9a-f]{64}$/iu.test(policy.hmac)) return false
  const expected = computeDesktopPluginPolicyHmac(policy, keyHex)
  const actualBuf = Buffer.from(policy.hmac.toLowerCase(), 'hex')
  const expectedBuf = Buffer.from(expected, 'hex')
  return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf)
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
  const required = (state.plugins?.required ?? [])
    .filter(plugin => plugin.policy === undefined || plugin.policy === 'exact' || plugin.policy === 'min')
    .map(plugin => plugin.name)
  if ((state.plugins?.indexes?.length ?? 0) > 0 && !required.includes(PLUGIN_MARKET_BUNDLE)) {
    required.push(PLUGIN_MARKET_BUNDLE)
  }
  return {
    available: true,
    blocked: [...(state.plugins?.blocked ?? [])],
    required,
    lockedIds,
  }
}

export function writeDesktopPluginPolicyFile(
  policyFilePath: string,
  policy: SerializedDesktopPluginPolicy,
  hmacKeyHex?: string,
): string {
  mkdirSync(dirname(policyFilePath), { recursive: true })
  const payload: SerializedDesktopPluginPolicy = hmacKeyHex
    ? { ...policy, hmac: computeDesktopPluginPolicyHmac(policy, hmacKeyHex) }
    : policy
  const temporary = `${policyFilePath}.${String(process.pid)}.tmp`
  writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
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
        const required = new Set(
          (state.value.plugins?.required ?? [])
            .filter(plugin => plugin.policy === undefined || plugin.policy === 'exact' || plugin.policy === 'min')
            .map(plugin => plugin.name),
        )
        if ((state.value.plugins?.indexes?.length ?? 0) > 0) {
          required.add(PLUGIN_MARKET_BUNDLE)
        }
        snapshot = {
          available: true,
          blocked: new Set(state.value.plugins?.blocked),
          required,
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
