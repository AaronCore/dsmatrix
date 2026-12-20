import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyUpstreamPatches } from './upstream-apply.mjs'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const UPSTREAM_DIR = join(ROOT_DIR, 'upstream', 'deepseek-harness')
const LINT_EXT = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u

function collectPatchedSourceFiles() {
  const diff = spawnSync('git', ['-C', UPSTREAM_DIR, 'diff', '--name-only'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (diff.status !== 0) {
    const detail = (diff.stderr || diff.stdout || '').trim()
    throw new Error(`lint-upstream-patched: git diff failed: ${detail}`)
  }
  return diff.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((file) => file && LINT_EXT.test(file) && existsSync(join(UPSTREAM_DIR, file)))
}

export function lintUpstreamPatched() {
  applyUpstreamPatches()
  const files = collectPatchedSourceFiles()
  if (files.length === 0) {
    console.log('lint-upstream-patched: no patched JS/TS files found')
    return { files: [] }
  }
  const result = spawnSync(
    'corepack',
    ['pnpm', 'exec', 'tsx', 'scripts/run-oxlint.ts', ...files],
    {
      cwd: UPSTREAM_DIR,
      env: {
        ...process.env,
        COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
      },
      shell: process.platform === 'win32',
      stdio: 'inherit',
    },
  )
  if (result.status !== 0) {
    throw new Error(`lint-upstream-patched exited with status ${String(result.status)}`)
  }
  return { files }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  lintUpstreamPatched()
}
