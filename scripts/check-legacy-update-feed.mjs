import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { requiredPlatformKeys } from './release-artifacts.mjs'
import { extractChangelogSection } from './write-legacy-update-feed.mjs'

const ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SCRIPT_PATH = join(ROOT_DIR, 'scripts', 'write-legacy-update-feed.mjs')
const CHANGELOG_PATH = join(ROOT_DIR, 'CHANGELOG.md')
const MAX_PROMPT_NOTES_LENGTH = 32_000

const scratchDir = mkdtempSync(join(tmpdir(), 'dsmatrix-legacy-feed-'))
try {
  const defaultOut = join(scratchDir, 'latest.json')
  execFileSync(process.execPath, [SCRIPT_PATH, '--changelog', CHANGELOG_PATH, '--out', defaultOut], {
    stdio: 'pipe',
  })
  const feed = JSON.parse(readFileSync(defaultOut, 'utf8'))
  assert.equal(feed.version, '2.0.0')
  assert.ok(typeof feed.pubDate === 'string' && !Number.isNaN(Date.parse(feed.pubDate)))

  const expectedKeys = requiredPlatformKeys().sort()
  const actualKeys = Object.keys(feed.platforms).sort()
  assert.deepEqual(actualKeys, expectedKeys)

  const expectedUrl = 'https://github.com/bruc3van/dsmatrix/releases/latest'
  for (const key of expectedKeys) {
    const entry = feed.platforms[key]
    assert.deepEqual(Object.keys(entry), ['url'])
    assert.equal(entry.url, expectedUrl)
    assert.equal(Object.hasOwn(entry, 'sha256'), false)
  }

  assert.equal(typeof feed.notes, 'string')
  assert.ok(feed.notes.includes('[GitHub Releases 下载 DSMatrix 最新版](' + expectedUrl + ')'))
  assert.ok(feed.notes.includes('品牌升级、矩阵鲸鱼 Logo 与独立数据空间'))
  assert.ok(feed.notes.length < MAX_PROMPT_NOTES_LENGTH)

  const customChangelog = join(scratchDir, 'custom-changelog.md')
  writeFileSync(customChangelog, '# Changelog\n\n## [2.1.0] - 2027-01-01\n\n- Custom milestone note.\n')
  const customOut = join(scratchDir, 'custom-latest.json')
  execFileSync(process.execPath, [
    SCRIPT_PATH,
    '--changelog', customChangelog,
    '--version', 'v2.1.0',
    '--repo', 'example/custom-repo',
    '--pub-date', '2027-01-01T00:00:00Z',
    '--out', customOut,
  ], { stdio: 'pipe' })
  const customFeed = JSON.parse(readFileSync(customOut, 'utf8'))
  assert.equal(customFeed.version, '2.1.0')
  assert.equal(customFeed.pubDate, '2027-01-01T00:00:00Z')
  const customUrl = 'https://github.com/example/custom-repo/releases/latest'
  for (const key of expectedKeys) {
    assert.deepEqual(customFeed.platforms[key], { url: customUrl })
  }
  assert.ok(customFeed.notes.includes(customUrl))
  assert.ok(customFeed.notes.includes('Custom milestone note.'))

  assert.throws(() => extractChangelogSection('# Changelog\n\n## [2.0.0] - 2026-12-18\n\n- body\n', '9.9.9'))

  console.log('✓ legacy update feed: ' + feed.version + ' (' + expectedKeys.length + ' platforms, ' + String(feed.notes.length) + ' chars)')
} finally {
  rmSync(scratchDir, { recursive: true, force: true })
}
