import { homedir } from 'node:os'
import { join } from 'node:path'

export function resolveClientHome(env: Record<string, string | undefined> = process.env, userHome = homedir()): string {
  const configured = env.DSMATRIX_HOME?.trim()
  if (configured) return configured
  return join(userHome, '.dsmatrix')
}
