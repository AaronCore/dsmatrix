import { accessSync, constants, readFileSync } from 'node:fs'
import { validateDesiredState } from '@dsh-desktop-pro/protocol'
import { applyDesiredState } from './reconcile.ts'

export const MANAGED_STATE_VARIABLE = 'DSH_DESKTOP_MANAGED_STATE'

export interface ManagedBootRequest {
  home: string
  statePath: string
  policyPluginPath?: string
}

export function prepareManagedDesktopProfile(request: ManagedBootRequest): { changed: boolean; problems: string[] } {
  if (request.policyPluginPath === undefined) {
    throw new Error('安装包缺少企业策略插件 / The installation is missing the organisation policy plugin')
  }
  accessSync(request.policyPluginPath, constants.R_OK)
  const cached = JSON.parse(readFileSync(request.statePath, 'utf8')) as { state?: unknown }
  const state = validateDesiredState(cached.state)
  if (!state.ok) throw new Error('cached desired state ' + state.path + ' ' + state.reason)
  return applyDesiredState(state.value, {
    dshHome: request.home,
    policyPluginPath: request.policyPluginPath,
  })
}
