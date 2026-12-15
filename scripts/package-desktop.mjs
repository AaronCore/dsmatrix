import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildProArtifacts } from './build-pro.mjs'
import { stageBundledMarket } from './stage-bundled-market.mjs'
import { stageMacOSCuaHelper } from './stage-macos-cua-helper.mjs'
import { applyUpstreamPatches } from './upstream-apply.mjs'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const UPSTREAM_DESKTOP_DIR = join(ROOT_DIR, 'upstream', 'deepseek-harness', 'apps', 'desktop')

function resolveDefaultTarget() {
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
  if (process.platform === 'win32') return 'win-x64'
  return 'linux-x64'
}

function readProVersion() {
  const pkg = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8'))
  return process.env.DSH_PRO_APP_VERSION?.trim() || pkg.version
}

export async function packageDesktop(argv = process.argv.slice(2)) {
  const dirOnly = argv.includes('--dir')
  const checkOnly = argv.includes('--check')
  const releaseMode = argv.includes('--release') || process.env.DSH_PRO_RELEASE === '1'
  const target = argv.find((arg) => !arg.startsWith('-')) ?? resolveDefaultTarget()

  applyUpstreamPatches()
  await buildProArtifacts()
  await stageBundledMarket()
  if (target.startsWith('mac-')) {
    await stageMacOSCuaHelper()
  }

  const proVersion = readProVersion()
  const env = {
    ...process.env,
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    DSH_PRO_ROOT: ROOT_DIR,
    DSH_PRO_APP_VERSION: proVersion,
    DSH_PRO_PRODUCT_NAME: 'DSH Desktop Pro',
    DSH_PRO_LINUX_EXECUTABLE: 'dsh-desktop',
    ...(releaseMode ? { DSH_PRO_RELEASE: '1' } : {}),
  }
  if (env.http_proxy || env.https_proxy || env.HTTP_PROXY || env.HTTPS_PROXY) {
    env.NODE_USE_ENV_PROXY = '1'
    env.ELECTRON_GET_USE_PROXY = '1'
  }

  const args = [
    'pnpm',
    'exec',
    'tsx',
    'scripts/package-target.ts',
    target,
    '--unsigned',
    ...(dirOnly ? ['--dir'] : []),
    ...(checkOnly ? ['--check'] : []),
  ]
  const res = spawnSync('corepack', args, {
    cwd: UPSTREAM_DESKTOP_DIR,
    env,
    shell: process.platform === 'win32',
    stdio: 'inherit',
  })
  if (res.status !== 0) {
    throw new Error(`package-desktop failed with status ${String(res.status)}`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await packageDesktop()
}
