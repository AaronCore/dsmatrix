/**
 * The curated preset starter skills vendored into the management server.
 *
 * The files are pinned snapshots from official open-source IM CLI skills
 * (Feishu `larksuite/cli`, DingTalk `DingTalk-Real-AI/dingtalk-workspace-cli`,
 * WeCom `WecomTeam/wecom-cli`) and curated `skills.sh` canonical GitHub repositories
 * (`MIT` / `Apache-2.0`). They are read from the repository image rather than fetched
 * at runtime so intranet deployments work offline and server upgrades never silently
 * mutate instructions.
 * @module @dsmatrix/server/preset-skills-catalog
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonicalJson, validateProfileSpec } from '@dsmatrix/protocol'
import { sha256 } from './crypto.ts'
import type { SkillDistribution } from './market.ts'

const ROOT = fileURLToPath(new URL('../preset-skills/', import.meta.url))
const utf8 = new TextDecoder('utf-8', { fatal: true })

export type PresetSkillSourceKind = 'lark-official' | 'dingtalk-official' | 'wecom-official' | 'skills-sh'

export interface PresetSkillUpstream {
  label: string
  url: string
  commit?: string
  path?: string
}

interface ManifestSkillEntry {
  id: string
  title: string
  titleEn: string
  description: string
  descriptionEn: string
  category: string
  defaultDistribution: SkillDistribution
  source: PresetSkillSourceKind
  license: string
  author: string
  upstream: PresetSkillUpstream
  files: Record<string, string>
}

interface PresetManifest {
  schema: string
  version: number
  catalogVersion: string
  sources: Record<string, unknown>
  skills: Record<string, ManifestSkillEntry>
}

export interface PresetStarterSkill {
  id: string
  title: string
  titleEn: string
  description: string
  descriptionEn: string
  category: string
  defaultDistribution: SkillDistribution
  source: PresetSkillSourceKind
  license: string
  author: string
  upstream: PresetSkillUpstream
  files: Record<string, string>
}

export type PresetSkillSeedStatus = 'missing' | 'installed' | 'customized'

export interface PresetSkillCatalogEntry {
  id: string
  title: string
  titleEn: string
  description: string
  descriptionEn: string
  category: string
  defaultDistribution: SkillDistribution
  source: PresetSkillSourceKind
  license: string
  author: string
  upstream: PresetSkillUpstream
  fileCount: number
  status: PresetSkillSeedStatus
  currentDistribution?: string
  installedVersion?: number
}

function collectFiles(dir: string, base: string = dir, out: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) {
      collectFiles(file, base, out)
      continue
    }
    if (!entry.isFile()) throw new Error('preset skill snapshot contains a non-regular file: ' + file)
    const path = relative(base, file).split(sep).join('/')
    out[path] = utf8.decode(readFileSync(file))
  }
  return out
}

function loadManifest(): PresetManifest {
  const raw = utf8.decode(readFileSync(join(ROOT, 'manifest.json')))
  const parsed = JSON.parse(raw) as PresetManifest
  if (parsed.schema !== 'dsmatrix/preset-skill-snapshot' || parsed.version !== 1) {
    throw new Error('invalid preset-skills manifest schema or version')
  }
  return parsed
}

const MANIFEST = loadManifest()

export const PRESET_SKILLS_CATALOG_VERSION = MANIFEST.catalogVersion
export const PRESET_SKILLS_SOURCES = MANIFEST.sources

export const PRESET_SKILLS: readonly PresetStarterSkill[] = Object.values(MANIFEST.skills).map((meta) => {
  if (typeof meta.category !== 'string' || meta.category.trim() === '') {
    throw new Error('vendored preset skill ' + meta.id + ' is missing category')
  }
  const files = collectFiles(join(ROOT, meta.id))
  const checked = validateProfileSpec({ skills: [{ name: meta.id, files }] })
  if (!checked.ok) {
    throw new Error('vendored preset skill ' + meta.id + ' is invalid at ' + checked.path + ': ' + checked.reason)
  }
  return {
    id: meta.id,
    title: meta.title,
    titleEn: meta.titleEn,
    description: meta.description,
    descriptionEn: meta.descriptionEn,
    category: meta.category,
    defaultDistribution: meta.defaultDistribution,
    source: meta.source,
    license: meta.license,
    author: meta.author,
    upstream: meta.upstream,
    files: checked.value.skills?.[0]?.files ?? {},
  }
})

export const PRESET_SKILLS_BY_ID: ReadonlyMap<string, PresetStarterSkill> = new Map(
  PRESET_SKILLS.map(item => [item.id, item]),
)

function sameFiles(a: Record<string, string>, b: Record<string, string>): boolean {
  const aKeys = Object.keys(a).sort()
  const bKeys = Object.keys(b).sort()
  return aKeys.length === bKeys.length && aKeys.every((key, index) => key === bKeys[index] && a[key] === b[key])
}

const PRESET_SKILL_SHA256 = new Map(
  PRESET_SKILLS.map(item => [item.id, sha256(canonicalJson(item.files))]),
)

/** Catalog entries plus what already exists in the tenant's skill library. No file contents are exposed here. */
export function presetCatalogEntries(
  existing: ReadonlyArray<{ id: string; title: string; description: string | null; distribution: string; version: number; files?: Record<string, string>; filesSha256?: string }>,
): PresetSkillCatalogEntry[] {
  const byId = new Map(existing.map(item => [item.id, item]))
  return PRESET_SKILLS.map((item) => {
    const found = byId.get(item.id)
    const filesMatch = found === undefined
      ? false
      : found.filesSha256 !== undefined
        ? found.filesSha256 === PRESET_SKILL_SHA256.get(item.id)
        : found.files !== undefined && sameFiles(found.files, item.files)
    const unchanged = found !== undefined
      && filesMatch
      && found.title === item.title
      && found.description === item.description
    return {
      id: item.id,
      title: item.title,
      titleEn: item.titleEn,
      description: item.description,
      descriptionEn: item.descriptionEn,
      category: item.category,
      defaultDistribution: item.defaultDistribution,
      source: item.source,
      license: item.license,
      author: item.author,
      upstream: item.upstream,
      fileCount: Object.keys(item.files).length,
      status: found === undefined ? 'missing' : unchanged ? 'installed' : 'customized',
      ...found !== undefined && { currentDistribution: found.distribution, installedVersion: found.version },
    }
  })
}
