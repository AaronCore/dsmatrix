import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const TSC_BIN = join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc')
const OXLINT_BIN = join(ROOT_DIR, 'node_modules', 'oxlint', 'bin', 'oxlint')

const ALLOWED_SUITES = new Set(['static', 'client', 'server', 'all', 'postgres'])

function nodeTask(name, relScript, args = [], extraEnv = {}) {
  return {
    name,
    command: process.execPath,
    args: [join(ROOT_DIR, relScript), ...args],
    env: extraEnv,
  }
}

function toolTask(name, binPath, args) {
  return {
    name,
    command: process.execPath,
    args: [binPath, ...args],
    env: {},
  }
}

const STATIC_TASKS = [
  toolTask('typecheck:root', TSC_BIN, ['-p', 'tsconfig.json', '--noEmit']),
  toolTask('typecheck:workbench-plugin', TSC_BIN, ['-p', 'tsconfig.workbench-plugin.json', '--noEmit']),
  toolTask('typecheck:knowledge-plugin', TSC_BIN, ['-p', 'tsconfig.knowledge-plugin.json', '--noEmit']),
  toolTask('lint:own', OXLINT_BIN, ['-c', '.oxlintrc.json', 'src', 'scripts', 'packages', 'apps']),
  nodeTask('check:identity', 'scripts/check-identity.mjs'),
  nodeTask('check:architecture', 'scripts/check-architecture-boundaries.mjs'),
  nodeTask('check:empty-catch', 'scripts/check-empty-catch.mjs'),
  nodeTask('check:no-unknown-casts', 'scripts/check-no-unknown-casts.mjs'),
  nodeTask('check:console-tokens', 'scripts/check-console-tokens.mjs'),
  nodeTask('check:ci-tooling', 'scripts/check-ci-tooling.mjs'),
]

const CLIENT_TASKS = [
  nodeTask('check:pro', 'scripts/check-pro-extensions.mjs'),
  nodeTask('check:diagnostics', 'scripts/check-diagnostics.mjs'),
  nodeTask('check:legacy-import', 'scripts/check-legacy-import.mjs'),
  nodeTask('check:legacy-update-feed', 'scripts/check-legacy-update-feed.mjs'),
  nodeTask('check:web-to-desktop-migration', 'scripts/check-web-to-desktop-migration.mjs'),
  nodeTask('check:workbench-plugin', 'scripts/check-workbench-plugin.mjs'),
  nodeTask('check:workbench-security', 'scripts/check-workbench-security.mjs'),
  nodeTask('check:runtime-network', 'scripts/check-runtime-network.mjs'),
  nodeTask('check:mac-folder-access', 'scripts/check-mac-folder-access.mjs'),
  nodeTask('check:protocol', 'scripts/check-protocol.mjs'),
  nodeTask('check:enterprise', 'scripts/check-enterprise-reconcile.mjs'),
  nodeTask('check:role-workflows', 'scripts/check-role-workflows.mjs'),
  nodeTask('check:security-policy', 'scripts/check-security-policy.mjs'),
  nodeTask('check:security', 'scripts/check-security-controls.mjs'),
  nodeTask('check:knowledge-plugin', 'scripts/check-knowledge-plugin.mjs'),
]

const SERVER_TASKS = [
  nodeTask('check:protocol', 'scripts/check-protocol.mjs'),
  nodeTask('check:server', 'scripts/check-server.mjs'),
  nodeTask('check:scale-guards', 'scripts/check-scale-guards.mjs'),
  nodeTask('check:gateway', 'scripts/check-gateway.mjs'),
  nodeTask('check:gateway-dlp', 'scripts/check-gateway-dlp.mjs'),
  nodeTask('check:mcp-gateway', 'scripts/check-mcp-gateway.mjs'),
  nodeTask('check:market', 'scripts/check-market.mjs'),
  nodeTask('check:skill-submissions', 'scripts/check-skill-submissions.mjs'),
  nodeTask('check:office-catalog', 'scripts/check-office-catalog.mjs'),
  nodeTask('check:preset-catalog', 'scripts/check-preset-catalog.mjs'),
  nodeTask('check:oidc', 'scripts/check-oidc.mjs'),
  nodeTask('check:directory', 'scripts/check-directory.mjs'),
  nodeTask('check:knowledge-server', 'scripts/check-knowledge-server.mjs'),
  nodeTask('check:console-logic', 'scripts/check-console-logic.mjs'),
  nodeTask('check:console-select', 'scripts/check-console-select.mjs'),
  nodeTask('check:console-login', 'scripts/check-console-login.mjs'),
  nodeTask('check:console-skills-batch', 'scripts/check-console-skills-batch.mjs'),
  nodeTask('check:console-security', 'scripts/check-console-security.mjs'),
  nodeTask('check:knowledge-console', 'scripts/check-knowledge-console.mjs'),
]

function dedupeTasks(tasks) {
  const seen = new Set()
  return tasks.filter((task) => {
    if (seen.has(task.name)) return false
    seen.add(task.name)
    return true
  })
}

function buildPostgresTasks(pgBaseUrl) {
  const base = pgBaseUrl.replace(/\/+$/u, '')
  return [
    nodeTask('pg:server', 'scripts/check-server.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_server`,
      DSMATRIX_CHECK_MIGRATE_DATABASE_URL: `${base}/check_server_migrate`,
    }),
    nodeTask('pg:gateway', 'scripts/check-gateway.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_gateway`,
    }),
    nodeTask('pg:gateway-dlp', 'scripts/check-gateway-dlp.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_gateway_dlp`,
    }),
    nodeTask('pg:mcp-gateway', 'scripts/check-mcp-gateway.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_mcp_gateway`,
    }),
    nodeTask('pg:market', 'scripts/check-market.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_market`,
    }),
    nodeTask('pg:office-catalog', 'scripts/check-office-catalog.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_office_catalog`,
    }),
    nodeTask('pg:preset-catalog', 'scripts/check-preset-catalog.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_preset_catalog`,
    }),
    nodeTask('pg:oidc', 'scripts/check-oidc.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_oidc`,
    }),
    nodeTask('pg:directory', 'scripts/check-directory.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_directory`,
    }),
    nodeTask('pg:knowledge-server', 'scripts/check-knowledge-server.mjs', [], {
      DSMATRIX_CHECK_DATABASE_URL: `${base}/check_knowledge`,
    }),
  ]
}

function runTask(task) {
  const startedAt = performance.now()
  return new Promise((resolveTask) => {
    const child = spawn(task.command, task.args, {
      cwd: ROOT_DIR,
      env: { ...process.env, ...task.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
    child.once('error', (error) => {
      resolveTask({
        name: task.name,
        ok: false,
        seconds: (performance.now() - startedAt) / 1000,
        stdout,
        stderr: `${stderr}\n${error.message}`.trim(),
        status: null,
      })
    })
    child.once('close', (code, signal) => {
      resolveTask({
        name: task.name,
        ok: code === 0,
        seconds: (performance.now() - startedAt) / 1000,
        stdout,
        stderr,
        status: code ?? signal,
      })
    })
  })
}

async function runPool(label, tasks, concurrency) {
  const startedAt = performance.now()
  const results = new Array(tasks.length)
  let nextIndex = 0
  const workerCount = Math.max(1, Math.min(concurrency, tasks.length))

  async function worker() {
    while (nextIndex < tasks.length) {
      const idx = nextIndex++
      const result = await runTask(tasks[idx])
      results[idx] = result
      if (result.ok) {
        console.log(`✓ ${result.name} (${result.seconds.toFixed(2)}s)`)
      } else {
        console.error(`✗ ${result.name} (${result.seconds.toFixed(2)}s, exit=${String(result.status)})`)
        if (result.stdout.trim()) console.error(result.stdout.trimEnd())
        if (result.stderr.trim()) console.error(result.stderr.trimEnd())
      }
    }
  }

  console.log(`[run-ci-checks] ${label}: ${tasks.length} task(s), concurrency=${workerCount}`)
  await Promise.all(Array.from({ length: workerCount }, () => worker()))

  const wallSeconds = (performance.now() - startedAt) / 1000
  const cpuSeconds = results.reduce((sum, item) => sum + item.seconds, 0)
  const failed = results.filter((item) => !item.ok)
  console.log(
    `[run-ci-checks] ${label} done: passed=${results.length - failed.length}/${results.length}, wall=${wallSeconds.toFixed(2)}s, cumulative=${cpuSeconds.toFixed(2)}s`,
  )
  return { failed, wallSeconds, cpuSeconds }
}

function hasServerBuildArtifact() {
  return existsSync(join(ROOT_DIR, '.build', 'pro-extension.mjs'))
}

function parseCliArgs(argv) {
  const options = {
    suite: '',
    concurrency: Math.min(4, availableParallelism()),
    pgBaseUrl: process.env.DSMATRIX_PG_BASE_URL ?? 'postgres://dsmatrix:dsmatrix@127.0.0.1:5432',
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--suite') {
      options.suite = argv[++i] ?? ''
    } else if (arg.startsWith('--suite=')) {
      options.suite = arg.slice('--suite='.length)
    } else if (arg === '--concurrency') {
      options.concurrency = Number.parseInt(argv[++i] ?? '', 10)
    } else if (arg.startsWith('--concurrency=')) {
      options.concurrency = Number.parseInt(arg.slice('--concurrency='.length), 10)
    } else if (arg === '--pg-base-url') {
      options.pgBaseUrl = argv[++i] ?? ''
    } else if (arg.startsWith('--pg-base-url=')) {
      options.pgBaseUrl = arg.slice('--pg-base-url='.length)
    } else {
      throw new Error(`run-ci-checks: unknown argument ${JSON.stringify(arg)}`)
    }
  }
  if (!ALLOWED_SUITES.has(options.suite)) {
    throw new Error(`run-ci-checks: --suite must be one of ${[...ALLOWED_SUITES].join(', ')}`)
  }
  if (!Number.isSafeInteger(options.concurrency) || options.concurrency < 1) {
    throw new Error(`run-ci-checks: invalid --concurrency ${String(options.concurrency)}`)
  }
  return options
}

async function ensureBuild() {
  const buildOutcome = await runPool('build-pro', [nodeTask('build:pro', 'scripts/build-pro.mjs')], 1)
  return buildOutcome.failed.length === 0
}

// electron/index.js downloads its binary lazily on first require; parallel Electron checks would race on the same file (ETXTBSY).
async function ensureElectronBinary() {
  const task = {
    name: 'prepare:electron-binary',
    command: process.execPath,
    args: ['-e', "require('electron')"],
    env: {},
  }
  const outcome = await runPool('prepare', [task], 1)
  return outcome.failed.length === 0
}

async function main() {
  const { suite, concurrency, pgBaseUrl } = parseCliArgs(process.argv.slice(2))
  const totalFailed = []

  if (suite === 'static' || suite === 'all') {
    const built = await ensureBuild()
    if (!built) {
      process.exitCode = 1
      return
    }
    const staticOutcome = await runPool('static', STATIC_TASKS, concurrency)
    totalFailed.push(...staticOutcome.failed)
    if (staticOutcome.failed.length > 0 && suite === 'all') {
      process.exitCode = 1
      return
    }
  }

  if ((suite === 'client' || suite === 'server' || suite === 'all') && !(await ensureElectronBinary())) {
    process.exitCode = 1
    return
  }

  if (suite === 'client' || suite === 'server') {
    if (suite === 'client' || !hasServerBuildArtifact()) {
      const built = await ensureBuild()
      if (!built) {
        process.exitCode = 1
        return
      }
    }
    const tasks = suite === 'client' ? CLIENT_TASKS : SERVER_TASKS
    const outcome = await runPool(suite, tasks, concurrency)
    totalFailed.push(...outcome.failed)
  } else if (suite === 'all') {
    const combined = dedupeTasks([...CLIENT_TASKS, ...SERVER_TASKS])
    const outcome = await runPool('contracts', combined, concurrency)
    totalFailed.push(...outcome.failed)
  } else if (suite === 'postgres') {
    const outcome = await runPool('postgres', buildPostgresTasks(pgBaseUrl), concurrency)
    totalFailed.push(...outcome.failed)
  }

  if (totalFailed.length > 0) {
    console.error(`[run-ci-checks] failed tasks: ${totalFailed.map((item) => item.name).join(', ')}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await main()
}
