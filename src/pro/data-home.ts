import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export function resolveClientHome(env: Record<string, string | undefined> = process.env, userHome = homedir()): string {
  const configured = env.DSMATRIX_HOME?.trim()
  if (configured) return resolve(configured)
  return join(userHome, '.dsmatrix')
}

export function resolveEffectiveDshHome(options: {
  clientHome: string
  enterpriseActive: boolean
  enterpriseDshHome: string
  env?: Record<string, string | undefined>
  isPackaged: boolean
}): { dshHome: string; overridden: boolean } {
  if (options.enterpriseActive) {
    return { dshHome: options.enterpriseDshHome, overridden: false }
  }
  const env = options.env ?? process.env
  if (!options.isPackaged) {
    const raw = env.DSH_HOME?.trim()
    if (raw) return { dshHome: resolve(raw), overridden: true }
  }
  return { dshHome: join(options.clientHome, 'dsh'), overridden: false }
}
