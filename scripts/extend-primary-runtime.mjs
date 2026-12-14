import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const UPSTREAM_DESKTOP_DIR = join(ROOT_DIR, 'upstream', 'deepseek-harness', 'apps', 'desktop')
const AGENT_PACK_DIR = join(ROOT_DIR, 'runtime-packs', 'agent')

const EXTRA_PYTHON_PACKAGES = ['defusedxml', 'pdfplumber', 'reportlab', 'matplotlib']

function resolveTargetName(env = process.env) {
  const platform = env.DSH_DESKTOP_TARGET_PLATFORM ?? process.platform
  const arch = env.DSH_DESKTOP_TARGET_ARCH ?? (platform === 'win32' ? 'x64' : process.arch)
  const os = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : platform
  return `${os}-${arch}`
}

function resolveDefaultRuntimeRoot(env = process.env) {
  const target = resolveTargetName(env)
  return join(UPSTREAM_DESKTOP_DIR, '.desktop-build', 'targets', target, 'runtime', 'primary-runtime')
}

function normalizeDistKey(name) {
  return name.toLowerCase().replace(/[-_.]+/gu, '-')
}

function resolvePythonBin(runtimeRoot, manifest) {
  return manifest.platform === 'win32'
    ? join(runtimeRoot, 'dependencies', 'python', 'python.exe')
    : join(runtimeRoot, 'dependencies', 'python', 'bin', 'python3')
}

function resolveNodeBins(runtimeRoot, manifest) {
  const win = manifest.platform === 'win32'
  return {
    node: join(runtimeRoot, 'dependencies', 'node', 'bin', win ? 'node.exe' : 'node'),
    pnpm: join(runtimeRoot, 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'),
    nodeModules: join(runtimeRoot, 'dependencies', 'node', 'node_modules'),
  }
}

function readInstalledPythonDistributions(pythonBin) {
  const script = [
    'import importlib.metadata as m, json',
    'out = {}',
    'for d in m.distributions():',
    '  name = d.metadata.get("Name")',
    '  if name: out[name] = d.version',
    'print(json.dumps(out))',
  ].join('\n')
  const stdout = execFileSync(pythonBin, ['-I', '-B', '-c', script], { encoding: 'utf8' })
  return JSON.parse(stdout)
}

function mergePythonPackages(existing, installed) {
  const merged = { ...existing }
  const seenNormalized = new Map(Object.keys(merged).map((k) => [normalizeDistKey(k), k]))
  for (const [name, version] of Object.entries(installed)) {
    const norm = normalizeDistKey(name)
    if (norm === 'pip' || norm === 'setuptools' || norm === 'wheel') continue
    const existingKey = seenNormalized.get(norm)
    if (existingKey !== undefined) {
      merged[existingKey] = version
    } else {
      seenNormalized.set(norm, name)
      merged[name] = version
    }
  }
  return merged
}

function installExtraPythonPackages(runtimeRoot, manifest) {
  const pythonBin = resolvePythonBin(runtimeRoot, manifest)
  if (!existsSync(pythonBin)) {
    throw new Error(`extend-primary-runtime: missing Python executable at ${pythonBin}`)
  }
  const stageDir = mkdtempSync(join(tmpdir(), 'dsh-py-extend-'))
  try {
    const constraintsPath = join(stageDir, 'constraints.txt')
    const constraints = Object.entries(manifest.pythonPackages ?? {})
      .map(([name, version]) => `${name}==${version}`)
      .join('\n')
    writeFileSync(constraintsPath, `${constraints}\n`, 'utf8')

    const uvBin = process.env.UV_BIN || 'uv'
    const env = { ...process.env }
    if (env.http_proxy || env.https_proxy) env.NODE_USE_ENV_PROXY = '1'
    execFileSync(
      uvBin,
      ['pip', 'install', '--python', pythonBin, '--constraint', constraintsPath, ...EXTRA_PYTHON_PACKAGES],
      { stdio: 'inherit', env },
    )
    execFileSync(pythonBin, ['-I', '-B', '-m', 'pip', 'check'], { stdio: 'inherit' })
    execFileSync(
      pythonBin,
      [
        '-I',
        '-B',
        '-c',
        'import defusedxml, pdfplumber, reportlab, matplotlib, numpy, pandas, docx, pptx, openpyxl, PIL, lxml, xlsxwriter, pypdf',
      ],
      { stdio: 'inherit' },
    )
    return readInstalledPythonDistributions(pythonBin)
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }
}

function installOfficeNodePackages(runtimeRoot, manifest) {
  const { node, pnpm, nodeModules } = resolveNodeBins(runtimeRoot, manifest)
  if (!existsSync(node) || !existsSync(pnpm)) {
    throw new Error(`extend-primary-runtime: missing Node/pnpm in ${runtimeRoot}`)
  }
  const packManifest = JSON.parse(readFileSync(join(AGENT_PACK_DIR, 'package.json'), 'utf8'))
  const stageDir = mkdtempSync(join(tmpdir(), 'dsh-node-extend-'))
  try {
    writeFileSync(
      join(stageDir, 'package.json'),
      JSON.stringify({ name: packManifest.name, version: packManifest.version, private: true, dependencies: packManifest.dependencies }, null, 2),
      'utf8',
    )
    const userConfig = join(stageDir, 'npmrc')
    writeFileSync(userConfig, 'node-linker=hoisted\nshamefully-hoist=true\n', 'utf8')
    const env = {
      ...process.env,
      npm_config_userconfig: userConfig,
      npm_config_ignore_scripts: 'false',
    }
    execFileSync(
      node,
      [
        '--expose-internals',
        pnpm,
        'install',
        '--prod',
        '--no-lockfile',
        '--config.node-linker=hoisted',
        `--config.userconfig=${userConfig}`,
      ],
      { cwd: stageDir, stdio: 'inherit', env },
    )
    rmSync(nodeModules, { recursive: true, force: true })
    mkdirSync(nodeModules, { recursive: true })
    cpSync(join(stageDir, 'node_modules'), nodeModules, { recursive: true, dereference: true })
    rmSync(join(nodeModules, '.bin'), { recursive: true, force: true })
    rmSync(join(nodeModules, '.pnpm'), { recursive: true, force: true })
    rmSync(join(nodeModules, '.modules.yaml'), { force: true })

    const requiredModules = Object.keys(packManifest.dependencies)
    const verifyCode = `const { createRequire } = require('node:module'); const req = createRequire(${JSON.stringify(join(nodeModules, '_probe.js'))}); for (const name of ${JSON.stringify(requiredModules)}) { req.resolve(name); }`
    execFileSync(node, ['-e', verifyCode], { stdio: 'inherit' })
    return requiredModules
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }
}

export function extendPrimaryRuntime(runtimeRoot) {
  const runtimeJsonPath = join(runtimeRoot, 'runtime.json')
  if (!existsSync(runtimeJsonPath)) {
    throw new Error(`extend-primary-runtime: missing ${runtimeJsonPath}`)
  }
  const manifest = JSON.parse(readFileSync(runtimeJsonPath, 'utf8'))
  if (manifest.platform !== process.platform || manifest.arch !== process.arch) {
    return { skipped: true, reason: `cross-target ${manifest.platform}/${manifest.arch}` }
  }

  const installedPython = installExtraPythonPackages(runtimeRoot, manifest)
  const mergedPackages = mergePythonPackages(manifest.pythonPackages ?? {}, installedPython)
  const updatedManifest = { ...manifest, pythonPackages: mergedPackages }
  writeFileSync(runtimeJsonPath, `${JSON.stringify(updatedManifest, null, 2)}\n`, 'utf8')

  const installedNode = installOfficeNodePackages(runtimeRoot, manifest)
  return {
    skipped: false,
    pythonCount: Object.keys(mergedPackages).length,
    nodeModules: installedNode,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const rootArgIndex = process.argv.indexOf('--root')
  const runtimeRoot = rootArgIndex !== -1 && process.argv[rootArgIndex + 1]
    ? resolve(process.argv[rootArgIndex + 1])
    : resolveDefaultRuntimeRoot()
  const result = extendPrimaryRuntime(runtimeRoot)
  console.log('extend-primary-runtime ok:', JSON.stringify(result))
}
