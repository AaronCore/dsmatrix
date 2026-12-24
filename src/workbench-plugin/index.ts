/**
 * Host entry for the DSMatrix Workbench plugin.
 * Phase 1 acts as the Loader anchor so ClientModuleRegistry serves `./client`
 * over `/plugins/` without touching the user's profile manifest.
 * @module dsmatrix/workbench-plugin
 */

import { applyEnterprisePolicy, type PolicyConfig, type PolicyContext } from '../pro/enterprise/policy-plugin.ts'
import { applySecurityGuard, type SecurityGuardContext } from './host/security/guard-plugin.ts'
import { registerCompanySkillAssistant, type SkillSubmitConfig } from './host/skill-assistant.ts'

export const name = 'dsmatrix-workbench'

function parseSkillSubmitConfig(raw: unknown): SkillSubmitConfig | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as { serverUrl?: unknown; credential?: unknown; dshHome?: unknown }
  if (typeof obj.serverUrl !== 'string' || obj.serverUrl.trim() === '') return undefined
  if (typeof obj.credential !== 'string' || obj.credential.trim() === '') return undefined
  return {
    serverUrl: obj.serverUrl.trim(),
    credential: obj.credential.trim(),
    ...(typeof obj.dshHome === 'string' && obj.dshHome.trim() !== '' ? { dshHome: obj.dshHome.trim() } : {}),
  }
}

type WorkbenchHostContext = PolicyContext & SecurityGuardContext

export function apply(ctx?: WorkbenchHostContext, config?: PolicyConfig): void {
  if (ctx === undefined) return
  const securityGuardOwnsTools = typeof config?.clientHome === 'string' && config.clientHome.trim() !== ''
  applyEnterprisePolicy(ctx, config, { skipToolsPolicy: securityGuardOwnsTools })
  applySecurityGuard(ctx, config)
  if (config?.enterprise === true) {
    const skillSubmit = parseSkillSubmitConfig(config.skillSubmit)
    if (skillSubmit !== undefined) {
      registerCompanySkillAssistant(ctx as Parameters<typeof registerCompanySkillAssistant>[0], skillSubmit)
    }
  }
}
