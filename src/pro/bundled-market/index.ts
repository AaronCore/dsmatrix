import { randomUUID } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { DEFAULT_SCHEMA, load, Type } from 'js-yaml'
import gt from 'semver/functions/gt.js'
import parseVersion from 'semver/functions/parse.js'
import satisfies from 'semver/functions/satisfies.js'
import valid from 'semver/functions/valid.js'

export const BUNDLED_PLUGIN_NAME = 'dsh-market-pro'
export const PRESET_INDEX_URL = 'https://dsh-market-pro.com/index.json'
export const PLUGIN_MARKET_BUNDLE = '@deepseek-ai/dsh-experimental-plugin-market-bundle'
export const PRESET_RECORD_FILE = '.dsmatrix-preset.json'

const MARKET_ROW_ID = 'plugin-market'
const MARKET_ROW_NAME = '@deepseek-ai/dsh-plugin-market'
const SEAT_MARKER = '.dsmatrix-seat.json'
const SEAT_OWNER = 'dsmatrix'
const SEAT_STATE_FILE = '.dsmatrix-market.json'

interface ProfileManifest {
  version?: string
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  dsh?: { profile?: { bundles?: string[] } }
}

interface PackageManifest {
  name: string
  version: string
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
}

export const PATCH_SCHEMA = DEFAULT_SCHEMA.extend([
  new Type('!js', { kind: 'scalar', construct: (data: unknown) => String(data) }),
  new Type('!js', { kind: 'mapping', construct: (data: unknown) => data }),
  new Type('!js', { kind: 'sequence', construct: (data: unknown) => data }),
  new Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (data: unknown) => String(data) }),
  new Type('tag:yaml.org,2002:js', { kind: 'mapping', construct: (data: unknown) => data }),
  new Type('tag:yaml.org,2002:js', { kind: 'sequence', construct: (data: unknown) => data }),
])

export type PresetOutcome =
  | 'offered'
  | 'already-offered'
  | 'user-configured'
  | 'unsupported-profile'
  | 'no-profile'

export interface BundledMarketOutcome {
  readonly seated: boolean
  readonly added: boolean
  readonly owned: boolean
  readonly presetOutcome?: PresetOutcome
  readonly error?: string
}

export interface BundledMarketInstallation {
  readonly state: 'unknown' | 'missing' | 'incomplete' | 'registered' | 'unregistered'
  readonly version?: string
  readonly owned: boolean
  readonly uninstalled?: boolean
  readonly disabledInProfile?: boolean
}

export function inspectBundledMarketInstallation(options: {
  dshHome: string
  profileName?: string
}): BundledMarketInstallation {
  const profileName = options.profileName ?? 'desktop'
  const dir = profileDir(options.dshHome, profileName)
  const manifest = readManifest(join(dir, 'package.json'))
  const bundles = manifest?.dsh?.profile?.bundles ?? []
  const inBundles = bundles.includes(BUNDLED_PLUGIN_NAME)
  const hasDependency = manifest !== undefined && declaresMarketDependency(manifest)
  const registered = inBundles
  const seatDir = join(dir, 'node_modules', BUNDLED_PLUGIN_NAME)
  const seatExists = existsSync(seatDir)
  let owned = false
  if (seatExists) {
    try {
      owned = !lstatSync(seatDir).isSymbolicLink() && readSeatMarker(seatDir) !== undefined
    } catch {
      owned = false
    }
  }
  const disabledInProfile = !inBundles && (hasDependency || owned)
  const uninstalled = hasSeededRecord(dir) && !inBundles && !hasDependency && !seatExists
  if (!seatExists) {
    return { state: 'missing', owned: false, uninstalled, disabledInProfile }
  }
  const pkg = readManifest(join(realpathSync(seatDir), 'package.json')) as PackageManifest | undefined
  if (!pkg || typeof pkg.version !== 'string') {
    return { state: 'incomplete', owned, uninstalled, disabledInProfile }
  }
  return {
    state: registered ? 'registered' : 'unregistered',
    version: pkg.version,
    owned,
    uninstalled,
    disabledInProfile,
  }
}

function profileDir(dshHome: string, profileName = 'desktop'): string {
  return join(dshHome, 'profiles', profileName)
}

function writeAtomic(file: string, content: string): void {
  const temporary = `${file}.${String(process.pid)}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(temporary, content, { mode: 0o600 })
  try {
    renameSync(temporary, file)
  } catch {
    try {
      rmSync(file, { force: true })
      renameSync(temporary, file)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
  }
}

export function compatibleMarketPeer(version: string, range: string): boolean {
  if (satisfies(version, range)) return true
  const parsed = parseVersion(version)
  if (parsed === null) return false
  if (
    satisfies(version, range, { includePrerelease: true })
    && satisfies(`${parsed.major}.${parsed.minor}.${parsed.patch}`, range, { includePrerelease: true })
  ) {
    return true
  }
  // Temporary bridge until dsh-market-pro publishes a 0.3.x-compatible peer range.
  return parsed.major === 0 && parsed.minor === 3 && range.includes('>=0.2.2-rc.1 <0.3.0')
}

function packageManifest(anchor: string, name: string): PackageManifest | undefined {
  for (const base of createRequire(anchor).resolve.paths(name) ?? []) {
    const file = join(base, name, 'package.json')
    if (existsSync(file)) {
      return JSON.parse(readFileSync(file, 'utf8')) as PackageManifest
    }
  }
  return undefined
}

function readSeatMarker(dir: string): { owner?: unknown; version?: unknown } | undefined {
  const file = join(dir, SEAT_MARKER)
  if (!existsSync(file)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { owner?: unknown; version?: unknown }
    return parsed?.owner === SEAT_OWNER ? parsed : undefined
  } catch {
    return undefined
  }
}

function hasSeededRecord(dir: string): boolean {
  const file = join(dir, SEAT_STATE_FILE)
  if (!existsSync(file)) return false
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { owner?: unknown; seeded?: unknown }
    return parsed?.owner === SEAT_OWNER && parsed?.seeded === true
  } catch {
    return false
  }
}

function copyMarketSeat(pluginDir: string, targetDir: string, version: string): void {
  const staging = `${targetDir}.staging-${String(process.pid)}`
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(dirname(targetDir), { recursive: true })
  cpSync(pluginDir, staging, { recursive: true, dereference: true })
  writeFileSync(
    join(staging, SEAT_MARKER),
    `${JSON.stringify({ owner: SEAT_OWNER, version }, null, 2)}\n`,
    { mode: 0o600 },
  )
  rmSync(targetDir, { recursive: true, force: true })
  renameSync(staging, targetDir)
}

function readManifest(manifestPath: string): ProfileManifest | undefined {
  if (!existsSync(manifestPath)) return undefined
  try {
    return JSON.parse(readFileSync(manifestPath, 'utf8')) as ProfileManifest
  } catch {
    return undefined
  }
}

function declaresMarketDependency(manifest: ProfileManifest): boolean {
  return (['dependencies', 'optionalDependencies', 'devDependencies', 'peerDependencies'] as const)
    .some((section) => Object.hasOwn(manifest[section] ?? {}, BUNDLED_PLUGIN_NAME))
}

export function clearBundledMarketUninstallRecord(dshHome: string, profileName = 'desktop'): void {
  rmSync(join(profileDir(dshHome, profileName), SEAT_STATE_FILE), { force: true })
}

export function withdrawBundledPlugin(dshHome: string, profileName = 'desktop'): boolean {
  const dir = profileDir(dshHome, profileName)
  const manifestPath = join(dir, 'package.json')
  const manifest = readManifest(manifestPath)
  const seatDir = join(dir, 'node_modules', BUNDLED_PLUGIN_NAME)
  const seatExists = existsSync(seatDir)
  const ownedSeat = seatExists && readSeatMarker(seatDir) !== undefined
  const userManaged = (manifest !== undefined && declaresMarketDependency(manifest)) || (seatExists && !ownedSeat)
  if (userManaged) return false

  let changed = false
  if (manifest?.dsh?.profile?.bundles?.includes(BUNDLED_PLUGIN_NAME)) {
    manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.filter((name) => name !== BUNDLED_PLUGIN_NAME)
    writeAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    changed = true
  }
  if (ownedSeat) {
    rmSync(seatDir, { recursive: true, force: true })
    changed = true
  }
  return changed
}

export function parsePatch(source: string): unknown {
  return load(source, { schema: PATCH_SCHEMA }) ?? []
}

function patchConfiguresMarket(entries: readonly unknown[]): boolean {
  return entries.some((entry) => {
    if (entry === null || typeof entry !== 'object') return false
    const record = entry as { id?: unknown; insert?: unknown }
    if (record.id === MARKET_ROW_ID) return true
    return Array.isArray(record.insert) && patchConfiguresMarket(record.insert)
  })
}

export function patchWithMarketRow(source: string, url: string): string | undefined {
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(/\r?\n/u)
  const content = lines
    .map((line, index) => ({ index, line, text: line.trim() }))
    .filter(({ text }) => text !== '' && !text.startsWith('#'))
  const block = [
    '# Added once by DSMatrix: the curated plugin index for the Discover page.',
    '# Remove the index in Plugins → Discover → Manage sources; it will not be added again.',
    `- id: ${MARKET_ROW_ID}`,
    `  name: "${MARKET_ROW_NAME}"`,
    '  config:',
    '    indexes:',
    `      - ${url}`,
  ].join(eol) + eol

  const first = content[0]
  let next: string
  if (first === undefined) {
    next = source + (source === '' || source.endsWith('\n') ? '' : eol) + block
  } else if (content.length === 1 && /^\[\s*\](?:\s+#.*)?$/u.test(first.text)) {
    const replaced = [...lines]
    replaced.splice(first.index, 1, block.slice(0, -eol.length))
    next = replaced.join(eol)
    if (!next.endsWith(eol)) next += eol
  } else if (/^-(?:\s|$)/u.test(first.line)) {
    next = source + (source.endsWith('\n') ? '' : eol) + block
  } else {
    return undefined
  }
  try {
    const parsed = parsePatch(next)
    if (!Array.isArray(parsed) || !patchConfiguresMarket(parsed)) return undefined
  } catch {
    return undefined
  }
  return next
}

export function offerPresetSubscription(
  dshHome: string,
  bundleAvailable: boolean,
  url = PRESET_INDEX_URL,
  profileName = 'desktop',
): PresetOutcome {
  const recordFile = join(dshHome, PRESET_RECORD_FILE)
  let offered: string[] = []
  try {
    const parsed = JSON.parse(readFileSync(recordFile, 'utf8')) as { offered?: unknown } | null
    if (Array.isArray(parsed?.offered)) {
      offered = parsed.offered.filter((item): item is string => typeof item === 'string')
    }
  } catch {
    offered = []
  }
  if (offered.includes(url)) return 'already-offered'

  const dir = profileDir(dshHome, profileName)
  const manifest = readManifest(join(dir, 'package.json'))
  if (!manifest) return 'no-profile'
  if (!bundleAvailable) return 'unsupported-profile'

  const bundles = manifest.dsh?.profile?.bundles
  if (!Array.isArray(bundles)) return 'unsupported-profile'

  const patchFile = join(dir, 'cordis.patch.yml')
  let patchSource = ''
  try {
    patchSource = readFileSync(patchFile, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return 'unsupported-profile'
  }
  let entries: unknown
  try {
    entries = parsePatch(patchSource)
  } catch {
    return 'unsupported-profile'
  }
  if (!Array.isArray(entries)) return 'unsupported-profile'

  const recordOffer = (): void => {
    if (!offered.includes(url)) {
      writeAtomic(recordFile, `${JSON.stringify({ offered: [...offered, url] }, null, 2)}\n`)
    }
  }

  if (patchConfiguresMarket(entries)) {
    recordOffer()
    return 'user-configured'
  }

  const nextPatch = patchWithMarketRow(patchSource, url)
  if (nextPatch === undefined) return 'unsupported-profile'

  if (!bundles.includes(PLUGIN_MARKET_BUNDLE)) {
    manifest.dsh = { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles: [...bundles, PLUGIN_MARKET_BUNDLE] } }
    writeAtomic(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  }
  writeAtomic(patchFile, nextPatch)
  recordOffer()
  return 'offered'
}

export function seatBundledMarketForDesktop(options: {
  dshHome: string
  pluginDir?: string
  runtimeAnchor: string
  disabled?: boolean
  profileName?: string
}): BundledMarketOutcome {
  const profileName = options.profileName ?? 'desktop'
  if (options.disabled || !options.pluginDir || !existsSync(join(options.pluginDir, 'package.json'))) {
    withdrawBundledPlugin(options.dshHome, profileName)
    return { seated: false, added: false, owned: false }
  }

  const dir = profileDir(options.dshHome, profileName)
  const manifestPath = join(dir, 'package.json')
  const manifest = readManifest(manifestPath)
  if (!manifest) {
    return { seated: false, added: false, owned: false, error: 'missing desktop profile manifest' }
  }

  const market = JSON.parse(readFileSync(join(options.pluginDir, 'package.json'), 'utf8')) as PackageManifest
  if (market.name !== BUNDLED_PLUGIN_NAME || !valid(market.version)) {
    return { seated: false, added: false, owned: false, error: 'invalid bundled market manifest' }
  }

  for (const [peer, range] of Object.entries(market.peerDependencies ?? {})) {
    const dep = packageManifest(options.runtimeAnchor, peer)
    if (dep === undefined && market.peerDependenciesMeta?.[peer]?.optional === true) continue
    if (dep === undefined || !compatibleMarketPeer(dep.version, range)) {
      return {
        seated: false,
        added: false,
        owned: false,
        error: `incompatible market peer ${peer}@${range} (resolved ${dep?.version ?? 'missing'})`,
      }
    }
  }

  const bundles = manifest.dsh?.profile?.bundles ?? []
  const seatDir = join(dir, 'node_modules', BUNDLED_PLUGIN_NAME)
  const seatExists = existsSync(seatDir)
  let ownedSeat = false
  if (seatExists) {
    try {
      ownedSeat = !lstatSync(seatDir).isSymbolicLink() && readSeatMarker(seatDir) !== undefined
    } catch {
      ownedSeat = false
    }
  }

  if (declaresMarketDependency(manifest) || (seatExists && !ownedSeat)) {
    const installedVersion = seatExists
      ? readManifest(join(realpathSync(seatDir), 'package.json'))?.version
      : undefined
    if (installedVersion && valid(installedVersion) && gt(installedVersion, market.version)) {
      return { seated: true, added: false, owned: false }
    }
    if (!ownedSeat && seatExists) {
      return { seated: true, added: false, owned: false }
    }
    if (declaresMarketDependency(manifest)) {
      return { seated: false, added: false, owned: false }
    }
  }

  if (hasSeededRecord(dir) && !bundles.includes(BUNDLED_PLUGIN_NAME) && !declaresMarketDependency(manifest)) {
    if (ownedSeat && readSeatMarker(seatDir)?.version !== market.version) {
      copyMarketSeat(options.pluginDir, seatDir, market.version)
    }
    return { seated: false, added: false, owned: ownedSeat }
  }

  const marker = ownedSeat ? readSeatMarker(seatDir) : undefined
  if (!ownedSeat || marker?.version !== market.version) {
    copyMarketSeat(options.pluginDir, seatDir, market.version)
  }

  let added = false
  if (!bundles.includes(BUNDLED_PLUGIN_NAME)) {
    manifest.dsh = { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles: [...bundles, BUNDLED_PLUGIN_NAME] } }
    writeAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    added = true
  }

  writeAtomic(join(dir, SEAT_STATE_FILE), `${JSON.stringify({ owner: SEAT_OWNER, seeded: true }, null, 2)}\n`)
  const marketBundleAvailable = packageManifest(options.runtimeAnchor, PLUGIN_MARKET_BUNDLE) !== undefined
  const presetOutcome = offerPresetSubscription(options.dshHome, marketBundleAvailable, PRESET_INDEX_URL, profileName)
  return { seated: true, added, owned: true, presetOutcome }
}
