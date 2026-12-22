/**
 * The office starter skills vendored into the management server.
 *
 * The files are a snapshot of Anthropic's official skills at one pinned
 * upstream commit. They are read from the repository image rather than fetched when a
 * tenant server starts, so intranet deployments do not depend on GitHub and a
 * server upgrade can never silently pull new instructions.
 * @module @dsmatrix/server/office-catalog
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonicalJson, validateProfileSpec } from '@dsmatrix/protocol'
import { sha256 } from './crypto.ts'

export const OFFICE_SKILLS_SOURCE = {
  repository: 'https://github.com/anthropics/skills',
  commit: 'e4bb5d960d87126ff3b3a8af1a104b7db67560ba',
  license: 'Apache-2.0',
} as const

/** Catalog revisions change only when a person deliberately updates the vendored snapshot. */
export const OFFICE_SKILLS_CATALOG_VERSION = 'office-core-1+anthropics-e4bb5d96'

const ROOT = fileURLToPath(new URL('../office-skills/', import.meta.url))
const utf8 = new TextDecoder('utf-8', { fatal: true })

export interface OfficeStarterSkill {
  id: string
  title: string
  description: string
  distribution: 'everyone'
  sourcePath: string
  files: Record<string, string>
}

function collectFiles(dir: string, base: string = dir, out: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) {
      collectFiles(file, base, out)
      continue
    }
    if (!entry.isFile()) throw new Error('office skill snapshot contains a non-regular file: ' + file)
    const path = relative(base, file).split(sep).join('/')
    out[path] = utf8.decode(readFileSync(file))
  }
  return out
}

function loadSkill(id: string, title: string, description: string): OfficeStarterSkill {
  const sourcePath = 'skills/' + id
  const files = collectFiles(join(ROOT, id))
  const checked = validateProfileSpec({ skills: [{ name: id, files }] })
  if (!checked.ok) throw new Error('vendored office skill ' + id + ' is invalid at ' + checked.path + ': ' + checked.reason)
  return { id, title, description, distribution: 'everyone', sourcePath, files: checked.value.skills?.[0]?.files ?? {} }
}

/** The safe core: document skills with no SaaS credential, upstream account, or server-side write access. */
export const OFFICE_STARTER_SKILLS: readonly OfficeStarterSkill[] = [
  loadSkill(
    'docx',
    'Word 文档',
    '创建、读取、排版与批注编辑 Word 文档。Create, read, format, and annotate Word documents.',
  ),
  loadSkill(
    'xlsx',
    'Excel 表格',
    '读取、构建和清洗电子表格，编写公式、格式化并生成图表。Read, build, and clean spreadsheets with formulas, formatting, and charts.',
  ),
  loadSkill(
    'pptx',
    'PowerPoint 演示文稿',
    '创建、编辑、美化与解析 PowerPoint 演示文稿。Create, edit, polish, and inspect PowerPoint presentations.',
  ),
  loadSkill(
    'pdf',
    'PDF 文档',
    '提取文本与表格、合并拆分页面、填写表单并生成 PDF。Extract text and tables, merge or split pages, fill forms, and create PDFs.',
  ),
]

export type OfficeSkillSeedStatus = 'missing' | 'installed' | 'customized'

export interface OfficeSkillCatalogEntry {
  id: string
  title: string
  description: string
  distribution: 'everyone'
  sourcePath: string
  fileCount: number
  status: OfficeSkillSeedStatus
  currentDistribution?: string
  installedVersion?: number
}

function sameFiles(a: Record<string, string>, b: Record<string, string>): boolean {
  const aKeys = Object.keys(a).sort()
  const bKeys = Object.keys(b).sort()
  return aKeys.length === bKeys.length && aKeys.every((key, index) => key === bKeys[index] && a[key] === b[key])
}

const OFFICE_SKILL_SHA256 = new Map(
  OFFICE_STARTER_SKILLS.map(item => [item.id, sha256(canonicalJson(item.files))]),
)

/** Catalog entries plus what already exists in the tenant's skill library. No file contents are exposed here. */
export function officeCatalogEntries(existing: ReadonlyArray<{ id: string; title: string; description: string | null; distribution: string; version: number; files?: Record<string, string>; filesSha256?: string }>): OfficeSkillCatalogEntry[] {
  const byId = new Map(existing.map(item => [item.id, item]))
  return OFFICE_STARTER_SKILLS.map((item) => {
    const found = byId.get(item.id)
    const filesMatch = found === undefined
      ? false
      : found.filesSha256 !== undefined
        ? found.filesSha256 === OFFICE_SKILL_SHA256.get(item.id)
        : found.files !== undefined && sameFiles(found.files, item.files)
    const unchanged = found !== undefined
      && filesMatch
      && found.distribution === item.distribution
      && found.title === item.title
      && found.description === item.description
    return {
      id: item.id,
      title: item.title,
      description: item.description,
      distribution: item.distribution,
      sourcePath: item.sourcePath,
      fileCount: Object.keys(item.files).length,
      status: found === undefined ? 'missing' : unchanged ? 'installed' : 'customized',
      ...found !== undefined && { currentDistribution: found.distribution, installedVersion: found.version },
    }
  })
}
