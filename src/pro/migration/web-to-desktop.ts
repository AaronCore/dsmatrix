import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parsePatch } from '../bundled-market/index.ts'

export type WebToDesktopMigrationMode = 'personal-shared' | 'personal-isolated' | 'enterprise'

export interface WebToDesktopMigrationResult {
  readonly migrated: boolean
  readonly reason: 'migrated' | 'no-web-profile' | 'already-migrated'
  readonly copiedEntries: readonly string[]
  readonly mergedDependencies: readonly string[]
}

const MARKER_FILE = '.dsh-desktop-migrated-from-web.json'
const SKIPPED_ENTRIES = new Set([
  'package.json',
  'node_modules',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
  'lock',
  '.pnpm-store',
  '.DS_Store',
])

interface ProfilePackageJson {
  name?: string
  private?: boolean
  version?: string
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  dsh?: {
    profile?: {
      bundles?: string[]
    }
  }
  [key: string]: unknown
}

function writeAtomicJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 })
  const temporary = `${filePath}.${String(process.pid)}.tmp`
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  try {
    renameSync(temporary, filePath)
  } catch {
    try {
      rmSync(filePath, { force: true })
      renameSync(temporary, filePath)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
  }
}

function readJsonObject(filePath: string): ProfilePackageJson | undefined {
  if (!existsSync(filePath)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as ProfilePackageJson)
      : undefined
  } catch {
    return undefined
  }
}

function isEmptyPatchContent(source: string): boolean {
  const meaningful = source
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && !line.startsWith('#'))
  return meaningful.length === 0 || (meaningful.length === 1 && /^\[\s*\](?:\s+#.*)?$/.test(meaningful[0] ?? ''))
}

function isEmptyPatchTemplate(filePath: string): boolean {
  try {
    return isEmptyPatchContent(readFileSync(filePath, 'utf8'))
  } catch {
    return false
  }
}

function isValidPatchList(source: string): boolean {
  try {
    return Array.isArray(parsePatch(source))
  } catch {
    return false
  }
}

export function migrateWebProfileToDesktop(options: {
  readonly dshHome: string
  readonly mode: WebToDesktopMigrationMode
}): WebToDesktopMigrationResult {
  const webDir = join(options.dshHome, 'profiles', 'web')
  const desktopDir = join(options.dshHome, 'profiles', 'desktop')
  const markerPath = join(desktopDir, MARKER_FILE)

  if (!existsSync(webDir)) {
    return { migrated: false, reason: 'no-web-profile', copiedEntries: [], mergedDependencies: [] }
  }
  if (existsSync(markerPath)) {
    return { migrated: false, reason: 'already-migrated', copiedEntries: [], mergedDependencies: [] }
  }

  mkdirSync(desktopDir, { recursive: true, mode: 0o700 })
  const copiedEntries: string[] = []
  for (const entry of readdirSync(webDir, { withFileTypes: true })) {
    if (SKIPPED_ENTRIES.has(entry.name)) continue
    const sourcePath = join(webDir, entry.name)
    const target = join(desktopDir, entry.name)
    if (entry.name === 'cordis.patch.yml') {
      if (existsSync(target) && !isEmptyPatchTemplate(target)) continue
      try {
        const rawPatch = readFileSync(sourcePath, 'utf8')
        if (isEmptyPatchContent(rawPatch) || !isValidPatchList(rawPatch)) continue
        mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
        const temporary = `${target}.${String(process.pid)}.tmp`
        writeFileSync(temporary, rawPatch, { mode: 0o600 })
        try {
          renameSync(temporary, target)
        } catch {
          rmSync(target, { force: true })
          renameSync(temporary, target)
        }
        copiedEntries.push(entry.name)
      } catch {
        // Leave target intact when the legacy patch file cannot be read or migrated.
      }
      continue
    }
    if (existsSync(target)) continue
    cpSync(sourcePath, target, { recursive: true, errorOnExist: false })
    copiedEntries.push(entry.name)
  }

  const webPkg = readJsonObject(join(webDir, 'package.json'))
  const desktopPkgPath = join(desktopDir, 'package.json')
  const desktopPkg: ProfilePackageJson = readJsonObject(desktopPkgPath) ?? {
    name: 'dsh-desktop-profile',
    private: true,
    version: '0.0.0',
    dsh: { profile: { bundles: [] } },
  }

  const mergedDependencies: string[] = []
  if (webPkg?.dependencies) {
    const nextDeps: Record<string, string> = { ...(desktopPkg.dependencies ?? {}) }
    for (const [pkgName, spec] of Object.entries(webPkg.dependencies)) {
      if (pkgName.startsWith('@deepseek-ai/')) continue
      if (typeof spec === 'string' && !Object.hasOwn(nextDeps, pkgName)) {
        nextDeps[pkgName] = spec
        mergedDependencies.push(pkgName)
      }
    }
    if (Object.keys(nextDeps).length > 0) {
      desktopPkg.dependencies = nextDeps
    }
  }

  const webBundles = webPkg?.dsh?.profile?.bundles ?? []
  if (webBundles.length > 0) {
    const existingBundles = desktopPkg.dsh?.profile?.bundles ?? []
    const combined = [...existingBundles]
    for (const bundle of webBundles) {
      if (!bundle.startsWith('@deepseek-ai/') && !combined.includes(bundle)) {
        combined.push(bundle)
      }
    }
    desktopPkg.dsh = { ...desktopPkg.dsh, profile: { ...desktopPkg.dsh?.profile, bundles: combined } }
  }

  writeAtomicJson(desktopPkgPath, desktopPkg)
  writeAtomicJson(markerPath, {
    version: 1,
    mode: options.mode,
    migratedAt: new Date().toISOString(),
    copiedEntries,
    mergedDependencies,
  })

  return { migrated: true, reason: 'migrated', copiedEntries, mergedDependencies }
}
