import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const UPSTREAM_DIR = join(ROOT_DIR, 'upstream', 'deepseek-harness')
const PATCHES_DIR = join(ROOT_DIR, 'upstream-patches')
const CONTRACT_FILE = join(PATCHES_DIR, 'desktop-ipc-contract.json')

const PRESERVED_UNTRACKED_PATHS = new Set([
  'node_modules',
  '.desktop-build',
])

function runGit(args, input) {
  const result = spawnSync('git', ['-C', UPSTREAM_DIR, ...args], {
    encoding: 'utf8',
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  })
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim()
    throw new Error(`git ${args.join(' ')} failed: ${detail}`)
  }
  return result.stdout.trim()
}

function readContract() {
  return JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'))
}

function listPatches() {
  if (!existsSync(PATCHES_DIR)) return []
  return readdirSync(PATCHES_DIR)
    .filter((file) => file.endsWith('.patch'))
    .sort((a, b) => a.localeCompare(b))
    .map((file) => join(PATCHES_DIR, file))
}

function cleanStagedOrTrackedArtifacts() {
  runGit(['checkout', '--', '.'])
  const statusOutput = runGit(['status', '--porcelain', '--ignored=no'])
  for (const line of statusOutput.split('\n')) {
    if (!line.startsWith('?? ')) continue
    const relPath = line.slice(3).trim()
    const topSegment = relPath.split('/')[0]
    if (PRESERVED_UNTRACKED_PATHS.has(topSegment)) continue
    if (relPath.endsWith('/lib') || relPath.includes('/lib/')) continue
    if (relPath.includes('/native/bin')) continue
    if (relPath.endsWith('/cua-helper.json')) continue
    runGit(['clean', '-fd', '--', relPath])
  }
}

export function applyUpstreamPatches({ verifyCommit = true } = {}) {
  if (!existsSync(join(UPSTREAM_DIR, '.git'))) {
    throw new Error(`missing upstream submodule at ${UPSTREAM_DIR}; run git submodule update --init`)
  }
  const contract = readContract()
  const head = runGit(['rev-parse', 'HEAD'])
  if (verifyCommit && head !== contract.commit) {
    throw new Error(
      `upstream HEAD mismatch: expected ${contract.commit} (${contract.tag}), got ${head}`,
    )
  }

  cleanStagedOrTrackedArtifacts()
  const patches = listPatches()
  for (const patchPath of patches) {
    const normalizedPatch = readFileSync(patchPath, 'utf8').replace(/\r\n/g, '\n')
    runGit(['apply', '--check', '-'], normalizedPatch)
    runGit(['apply', '-'], normalizedPatch)
  }
  return { commit: head, applied: patches }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const verifyCommit = !process.argv.includes('--allow-any-commit')
  const result = applyUpstreamPatches({ verifyCommit })
  console.log(
    `upstream:apply ok (commit=${result.commit.slice(0, 10)}, patches=${result.applied.length})`,
  )
}
