import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { requiredPlatformKeys } from './release-artifacts.mjs'

export const DEFAULT_LEGACY_FEED_VERSION = '2.0.0'
export const DEFAULT_LEGACY_PUB_DATE = '2026-12-17T17:25:50Z'
export const DEFAULT_REPO = 'bruc3van/dsmatrix'

export function extractChangelogSection(changelogText, targetVersion) {
  const lines = changelogText.replace(/\r\n/g, '\n').split('\n')
  const escaped = targetVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const heading = new RegExp('^##\\s+\\[?' + escaped + '\\]?(?:\\s+-\\s+.*|\\s*（.*）)?\\s*$')
  const start = lines.findIndex(line => heading.test(line.trim()))
  if (start < 0) throw new Error('CHANGELOG has no section for version ' + targetVersion)
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/.test(lines[index] ?? '')) {
      end = index
      break
    }
  }
  const section = lines.slice(start + 1, end).join('\n').trim()
  if (section === '') throw new Error('CHANGELOG section is empty for version ' + targetVersion)
  return section
}

export function buildLegacyMigrationNotes(changelogSection, releasesUrl) {
  return [
    '> **重要：请前往 GitHub 手动下载新版安装**',
    '> 自 `2.0.0` 起产品升级为 **DSMatrix**，采用独立应用标识与独立数据目录（`~/.dsmatrix`），旧版 `0.13.1` 无法通过应用内覆盖升级。',
    '',
    '1. 点击打开 [GitHub Releases 下载 DSMatrix 最新版](' + releasesUrl + ') 并手动安装对应平台安装包。',
    '2. 请勿点击下方「下载并安装 / 下载新版本」按钮（旧版会因缺少自动安装校验而拒绝执行）。',
    '3. 安装并启动 DSMatrix 后，可在「桌面设置 → 连接与数据 → 个人数据」导入旧版会话、技能、插件与设置；企业模式需配合服务端 `2.0.0`（`console-v2.0.0`）升级。',
    '',
    '---',
    '',
    '### 2.0.0 正式版更新内容',
    '',
    changelogSection,
  ].join('\n')
}

export function buildLegacyUpdateFeed({ version, pubDate, repo, changelogSection }) {
  const releasesUrl = 'https://github.com/' + repo + '/releases/latest'
  const platforms = {}
  // Omit sha256 so 0.13.1 opens the prompt without running the incompatible in-app installer.
  for (const key of requiredPlatformKeys()) {
    platforms[key] = { url: releasesUrl }
  }
  return {
    version,
    pubDate,
    platforms,
    notes: buildLegacyMigrationNotes(changelogSection, releasesUrl),
  }
}

function parseArgs(argv) {
  const parsed = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? ''
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      parsed[key] = '1'
      continue
    }
    parsed[key] = value
    index += 1
  }
  return parsed
}

function runCli(argv) {
  const args = parseArgs(argv)
  const out = args.out
  if (out === undefined || out === '') {
    throw new Error('usage: write-legacy-update-feed.mjs --out <file> [--changelog CHANGELOG.md] [--version 2.0.0] [--repo owner/name] [--pub-date iso]')
  }
  const changelogPath = args.changelog ?? 'CHANGELOG.md'
  const version = (args.version ?? DEFAULT_LEGACY_FEED_VERSION).replace(/^v/i, '')
  const repo = args.repo ?? DEFAULT_REPO
  const pubDate = args['pub-date'] ?? DEFAULT_LEGACY_PUB_DATE
  const changelogSection = extractChangelogSection(readFileSync(changelogPath, 'utf8'), version)
  const feed = buildLegacyUpdateFeed({ version, pubDate, repo, changelogSection })
  writeFileSync(out, JSON.stringify(feed, null, 2) + '\n')
  console.log('wrote ' + out + ' (legacy ' + version + ', ' + Object.keys(feed.platforms).join(', ') + ')')
}

const invokedPath = process.argv[1]
if (invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href) {
  runCli(process.argv.slice(2))
}
