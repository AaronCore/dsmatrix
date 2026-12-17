/**
 * Host entry for the DSMatrix Workbench plugin.
 * Phase 1 acts as the Loader anchor so ClientModuleRegistry serves `./client`
 * over `/plugins/` without touching the user's profile manifest.
 * @module dsmatrix/workbench-plugin
 */

import { applyEnterprisePolicy, type PolicyConfig, type PolicyContext } from '../pro/enterprise/policy-plugin.ts'

export const name = 'dsmatrix-workbench'

export function apply(ctx?: PolicyContext, config?: PolicyConfig): void {
  if (ctx === undefined) return
  applyEnterprisePolicy(ctx, config)
}
