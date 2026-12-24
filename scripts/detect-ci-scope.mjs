import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const ZERO_SHA = '0000000000000000000000000000000000000000'

const DOCS_FILES = new Set([
  'AGENTS.md',
  'README.md',
  'README_EN.md',
  'CHANGELOG.md',
  'apps/console/CHANGELOG.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'LICENSE.zh.md',
  '.gitattributes',
])

const SERVER_CONSOLE_ONLY_FILES = new Set([
  '.dockerignore',
  '.github/workflows/release-console.yml',
  'scripts/write-console-release-notes.mjs',
  'scripts/sync-preset-skills.mjs',
  'scripts/check-server.mjs',
  'scripts/check-gateway.mjs',
  'scripts/check-mcp-gateway.mjs',
  'scripts/check-market.mjs',
  'scripts/check-office-catalog.mjs',
  'scripts/check-preset-catalog.mjs',
  'scripts/check-oidc.mjs',
  'scripts/check-directory.mjs',
  'scripts/check-console-logic.mjs',
  'scripts/check-console-select.mjs',
  'scripts/check-console-login.mjs',
  'scripts/check-console-skills-batch.mjs',
  'scripts/check-knowledge-server.mjs',
  'scripts/check-knowledge-console.mjs',
])

const DESKTOP_PACKAGE_FILES = new Set([
  'upstream/deepseek-harness',
  '.gitmodules',
  'NOTICE',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'src/pro/pro-overlay.patch.yml',
  'src/pro/preload-addon.ts',
  'src/pro/shell-preload.ts',
  'scripts/build-pro.mjs',
  'scripts/build-workbench-plugin.mjs',
  'scripts/build-knowledge-plugin.mjs',
  'scripts/prepare-upstream-host.mjs',
  'scripts/lib/verify-sandboxed-preload.mjs',
  'scripts/package-desktop.mjs',
  'scripts/pro-builder-overlay.mjs',
  'scripts/extend-primary-runtime.mjs',
  'scripts/stage-bundled-market.mjs',
  'scripts/stage-macos-cua-helper.mjs',
  'scripts/sign-mac.mjs',
  'scripts/check-mac-signature.mjs',
  'scripts/smoke-upstream-desktop.mjs',
  'scripts/mac-signing-cert.sha1',
  'scripts/prepare-pro-windows-installer.ps1',
])

function normalizePath(filePath) {
  return filePath.replace(/\\/gu, '/').replace(/^\.\//u, '').trim()
}

function isDocsFile(p) {
  return p.startsWith('docs/') || DOCS_FILES.has(p)
}

function isServerOrConsoleOnlyFile(p) {
  return (
    p.startsWith('apps/server/') ||
    p.startsWith('apps/console/') ||
    p.startsWith('deploy/') ||
    p.startsWith('data/') ||
    SERVER_CONSOLE_ONLY_FILES.has(p)
  )
}

function isUpstreamLintTrigger(p) {
  return (
    p === 'upstream/deepseek-harness' ||
    p === '.gitmodules' ||
    p.startsWith('upstream-patches/') ||
    p === 'scripts/lint-upstream-patched.mjs'
  )
}

function isDesktopPackageTrigger(p) {
  return (
    p.startsWith('upstream-patches/') ||
    p.startsWith('runtime-packs/') ||
    p.startsWith('resources/') ||
    DESKTOP_PACKAGE_FILES.has(p)
  )
}

export function classifyChangedFiles(files, { forceFull = false } = {}) {
  const normalized = files.map(normalizePath).filter(Boolean)
  if (forceFull || normalized.length === 0) {
    return {
      docs_only: false,
      run_server: true,
      run_client_contracts: true,
      run_upstream_lint: true,
      run_desktop_package: true,
      changed_count: normalized.length,
    }
  }

  const nonDocFiles = normalized.filter((p) => !isDocsFile(p))
  const docsOnly = nonDocFiles.length === 0
  const serverOnly = !docsOnly && nonDocFiles.every(isServerOrConsoleOnlyFile)

  return {
    docs_only: docsOnly,
    run_server: !docsOnly,
    run_client_contracts: !docsOnly && !serverOnly,
    run_upstream_lint: !docsOnly && nonDocFiles.some(isUpstreamLintTrigger),
    run_desktop_package: !docsOnly && nonDocFiles.some(isDesktopPackageTrigger),
    changed_count: normalized.length,
  }
}

function runGit(args) {
  return spawnSync('git', args, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function verifyCommit(ref) {
  if (!ref || ref === ZERO_SHA) return false
  return runGit(['rev-parse', '--verify', `${ref}^{commit}`]).status === 0
}

function readChangedFiles({ base, head, event }) {
  if (event === 'workflow_dispatch') return { files: [], forceFull: true }
  const resolvedHead = head || 'HEAD'
  if (verifyCommit(base) && verifyCommit(resolvedHead)) {
    const diff = runGit(['diff', '--name-only', base, resolvedHead])
    if (diff.status === 0) {
      return {
        files: diff.stdout.split(/\r?\n/u).filter(Boolean),
        forceFull: false,
      }
    }
  }
  if (verifyCommit(resolvedHead)) {
    const tree = runGit(['diff-tree', '--no-commit-id', '--name-only', '-r', resolvedHead])
    if (tree.status === 0 && tree.stdout.trim()) {
      return {
        files: tree.stdout.split(/\r?\n/u).filter(Boolean),
        forceFull: false,
      }
    }
  }
  return { files: [], forceFull: true }
}

function parseCliArgs(argv) {
  const options = {
    base: '',
    head: 'HEAD',
    event: process.env.GITHUB_EVENT_NAME || 'push',
    forceFull: undefined,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--base') {
      options.base = argv[++i] ?? ''
    } else if (arg.startsWith('--base=')) {
      options.base = arg.slice('--base='.length)
    } else if (arg === '--head') {
      options.head = argv[++i] ?? 'HEAD'
    } else if (arg.startsWith('--head=')) {
      options.head = arg.slice('--head='.length)
    } else if (arg === '--event') {
      options.event = argv[++i] ?? options.event
    } else if (arg.startsWith('--event=')) {
      options.event = arg.slice('--event='.length)
    } else if (arg === '--force-full') {
      options.forceFull = true
    } else if (arg.startsWith('--force-full=')) {
      options.forceFull = arg.slice('--force-full='.length) === 'true'
    } else {
      throw new Error(`detect-ci-scope: unknown argument ${JSON.stringify(arg)}`)
    }
  }
  return options
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const options = parseCliArgs(process.argv.slice(2))
  const resolved = options.forceFull === true
    ? { files: [], forceFull: true }
    : readChangedFiles(options)
  const scope = classifyChangedFiles(resolved.files, {
    forceFull: options.forceFull === true || resolved.forceFull,
  })
  if (process.env.GITHUB_OUTPUT) {
    const lines = [
      `docs_only=${scope.docs_only}`,
      `run_server=${scope.run_server}`,
      `run_client_contracts=${scope.run_client_contracts}`,
      `run_upstream_lint=${scope.run_upstream_lint}`,
      `run_desktop_package=${scope.run_desktop_package}`,
    ]
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8')
  }
  console.log(JSON.stringify({ ...scope, force_full: options.forceFull === true || resolved.forceFull }))
}
