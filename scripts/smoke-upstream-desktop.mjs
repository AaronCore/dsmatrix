import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const UPSTREAM_DESKTOP_DIR = join(ROOT_DIR, 'upstream', 'deepseek-harness', 'apps', 'desktop')

function assert(condition, message) {
  if (!condition) throw new Error(`smoke-upstream-desktop: ${message}`)
}

const MAC_CPU_TYPE = {
  arm64: 0x0100000c,
  x64: 0x01000007,
}

export function resolveSmokeTargetArch(
  argv = process.argv.slice(2),
  env = process.env,
  hostArch = process.arch,
) {
  let raw
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--target') {
      raw = argv[++i]
      if (!raw) throw new Error('smoke-upstream-desktop: --target requires mac-arm64 or mac-x64')
    } else if (arg.startsWith('--target=')) {
      raw = arg.slice('--target='.length)
    } else if (arg !== '--') {
      throw new Error(`smoke-upstream-desktop: unsupported argument ${JSON.stringify(arg)}`)
    }
  }
  if (raw !== undefined) {
    if (raw === 'mac-arm64') return 'arm64'
    if (raw === 'mac-x64') return 'x64'
    throw new Error(`smoke-upstream-desktop: unsupported target ${JSON.stringify(raw)} (expected mac-arm64 or mac-x64)`)
  }
  const envArch = env.DSH_DESKTOP_TARGET_ARCH?.trim()
  if (envArch) {
    if (envArch === 'arm64' || envArch === 'x64') return envArch
    throw new Error(`smoke-upstream-desktop: unsupported DSH_DESKTOP_TARGET_ARCH ${JSON.stringify(envArch)}`)
  }
  if (hostArch === 'arm64' || hostArch === 'x64') return hostArch
  throw new Error(`smoke-upstream-desktop: unsupported host arch ${JSON.stringify(hostArch)}`)
}

export function assertMachOArch(binaryPath, targetArch) {
  const expectedCpuType = MAC_CPU_TYPE[targetArch]
  if (expectedCpuType === undefined) {
    throw new Error(`smoke-upstream-desktop: unsupported Mach-O target arch ${JSON.stringify(targetArch)}`)
  }
  const buf = readFileSync(binaryPath)
  assert(buf.length >= 8, `binary too small to inspect Mach-O header: ${binaryPath}`)
  const magicLE = buf.readUInt32LE(0)
  if (magicLE === 0xfeedfacf) {
    const cpuType = buf.readUInt32LE(4)
    assert(
      cpuType === expectedCpuType,
      `Mach-O arch mismatch for ${binaryPath}: expected ${targetArch} (0x${expectedCpuType.toString(16)}), got 0x${cpuType.toString(16)}`,
    )
    return
  }
  const magicBE = buf.readUInt32BE(0)
  if (magicBE === 0xcafebabe) {
    const nfatArch = buf.readUInt32BE(4)
    assert(buf.length >= 8 + nfatArch * 20, `truncated Fat Mach-O header: ${binaryPath}`)
    const cpuTypes = []
    for (let i = 0; i < nfatArch; i++) {
      cpuTypes.push(buf.readUInt32BE(8 + i * 20))
    }
    assert(
      cpuTypes.includes(expectedCpuType),
      `Fat Mach-O missing ${targetArch} slice (0x${expectedCpuType.toString(16)}) in ${binaryPath}; found [${cpuTypes.map((c) => `0x${c.toString(16)}`).join(', ')}]`,
    )
    return
  }
  throw new Error(`unexpected Mach-O magic in ${binaryPath}: 0x${magicLE.toString(16)}`)
}

function defaultAppBundle(targetArch) {
  const pkg = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8'))
  const archDir = targetArch === 'arm64' ? 'mac-arm64' : 'mac'
  return {
    appPath: join(UPSTREAM_DESKTOP_DIR, '.desktop-build', 'targets', `mac-${targetArch}`, 'unsigned-artifacts', archDir, 'DSMatrix.app'),
    expectedVersion: process.env.DSH_PRO_APP_VERSION?.trim() || pkg.version,
  }
}

function readPlistJson(plistPath) {
  const stdout = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistPath], { encoding: 'utf8' })
  return JSON.parse(stdout)
}

function findCuaHelperBundles(dshUnpackedRoot) {
  const base = join(dshUnpackedRoot, 'node_modules', '@deepseek-ai', 'dsh-cua-macos', 'native', 'bin')
  const bundles = []
  for (const archDir of readdirSync(base)) {
    const archPath = join(base, archDir)
    const currentPath = join(archPath, 'current.json')
    if (!existsSync(currentPath)) continue
    const { bundle } = JSON.parse(readFileSync(currentPath, 'utf8'))
    const appPath = join(archPath, bundle, 'DSH Computer Use.app')
    if (existsSync(appPath)) bundles.push(appPath)
  }
  return bundles
}

function readAsarHeader(asarPath) {
  const buf = readFileSync(asarPath)
  const headerSize = buf.readUInt32LE(12)
  const header = JSON.parse(buf.subarray(16, 16 + headerSize).toString('utf8'))
  return { buf, dataOffset: 16 + headerSize, header }
}

function readAsarText(asar, fileParts) {
  let node = asar.header
  for (const part of fileParts) {
    node = node?.files?.[part]
    if (!node) return undefined
  }
  const offset = Number(node.offset)
  return asar.buf.subarray(asar.dataOffset + offset, asar.dataOffset + offset + node.size).toString('utf8')
}

async function verifyDesktopHostOverlayAndSubprocess({ electronBin, dshRoot, primaryRuntime, proOverlay, workbenchEntryPath }) {
  const subprocessEntry = pathToFileURL(join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh-subprocess', 'lib', 'index.js')).href
  const probeScript = [
    `const { scrubbedParentEnv } = await import(${JSON.stringify(subprocessEntry)});`,
    "const scrubbed = scrubbedParentEnv();",
    "if (Object.hasOwn(scrubbed, 'ELECTRON_RUN_AS_NODE')) {",
    "  throw new Error('ELECTRON_RUN_AS_NODE leaked in scrubbedParentEnv');",
    '}',
    "console.log('subprocess-env-ok');",
  ].join('\n')

  const scratch = mkdtempSync(join(tmpdir(), 'dsmatrix-smoke-'))
  try {
    const probePath = join(scratch, 'probe.mjs')
    writeFileSync(probePath, probeScript, 'utf8')
    const probeOut = execFileSync(electronBin, ['--expose-internals', probePath], {
      cwd: scratch,
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
    assert(probeOut.includes('subprocess-env-ok'), 'ELECTRON_RUN_AS_NODE check failed')

    const dshHome = join(scratch, 'dsh-home')
    const profileDir = join(dshHome, 'profiles', 'desktop')
    mkdirSync(profileDir, { recursive: true })

    const hostEntry = join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js')
    const officialBundlesEntry = pathToFileURL(join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh-official-bundles', 'lib', 'index.js')).href
    const initBundlesScript = `import { PROFILE_TEMPLATES } from ${JSON.stringify(officialBundlesEntry)}; console.log(JSON.stringify([...PROFILE_TEMPLATES.web.bundles, '@deepseek-ai/dsh-desktop-host']));`
    const initScriptPath = join(scratch, 'bundles.mjs')
    writeFileSync(initScriptPath, initBundlesScript, 'utf8')
    const bundlesJson = execFileSync(electronBin, ['--expose-internals', initScriptPath], {
      cwd: scratch,
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    }).trim()
    writeFileSync(
      join(profileDir, 'package.json'),
      JSON.stringify({ name: '@deepseek-ai/dsh-desktop-runtime', private: true, version: '0.0.0', dsh: { profile: { bundles: JSON.parse(bundlesJson) } } }),
      'utf8',
    )
    const workbenchOverlay = join(scratch, 'workbench-overlay.patch.yml')
    writeFileSync(
      workbenchOverlay,
      `- insert:\n    - id: dsmatrix-workbench\n      name: ${JSON.stringify(workbenchEntryPath.replaceAll('\\', '/'))}\n`,
      'utf8',
    )
    const secret = randomBytes(32).toString('base64url')
    const ready = await new Promise((resolveReady, rejectReady) => {
      const child = spawn(
        electronBin,
        ['--expose-internals', hostEntry, dshRoot, profileDir, primaryRuntime, '--patch-file', proOverlay, '--patch-file', workbenchOverlay],
        {
          cwd: profileDir,
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1',
            DSH_HOME: dshHome,
            HOME: scratch,
            DSH_CLIENT_VERSION: '0.3.0-rc.4',
          },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        },
      )
      let stderr = ''
      child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        rejectReady(new Error(`desktop-host timed out waiting for ready; stderr=${stderr}`))
      }, 45_000)

      child.on('message', (msg) => {
        if (!msg || typeof msg !== 'object') return
        if (msg.type === 'starting') {
          child.send({ type: 'desktop-auth', secret })
        } else if (msg.type === 'ready') {
          clearTimeout(timer)
          child.send({ type: 'shutdown' })
          setTimeout(() => child.kill('SIGTERM'), 1000).unref()
          resolveReady(msg)
        } else if (msg.type === 'fatal') {
          clearTimeout(timer)
          child.kill('SIGKILL')
          rejectReady(new Error(`desktop-host fatal: ${msg.message}\n${msg.diagnostic ?? stderr}`))
        }
      })
      child.on('exit', (code) => {
        if (code && code !== 0) {
          clearTimeout(timer)
          rejectReady(new Error(`desktop-host exited early with ${code}; stderr=${stderr}`))
        }
      })
    })
    assert(typeof ready.url === 'string' && ready.url.startsWith('http://127.0.0.1:'), `unexpected host url: ${String(ready.url)}`)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

export async function runSmoke(argv = process.argv.slice(2)) {
  if (process.platform !== 'darwin') {
    throw new Error('smoke-upstream-desktop currently targets macOS unpacked bundle')
  }
  const targetArch = resolveSmokeTargetArch(argv)
  const { appPath, expectedVersion } = defaultAppBundle(targetArch)
  assert(existsSync(appPath), `missing app bundle at ${appPath}`)

  const contents = join(appPath, 'Contents')
  const resources = join(contents, 'Resources')
  const electronBin = join(contents, 'MacOS', 'DSMatrix')
  assert(existsSync(electronBin), `missing executable at ${electronBin}`)
  assertMachOArch(electronBin, targetArch)

  const plist = readPlistJson(join(contents, 'Info.plist'))
  assert(plist.CFBundleIdentifier === 'app.dsmatrix.desktop', `unexpected CFBundleIdentifier: ${plist.CFBundleIdentifier}`)
  assert(plist.CFBundleName === 'DSMatrix', `unexpected CFBundleName: ${plist.CFBundleName}`)
  assert(plist.CFBundleShortVersionString === expectedVersion, `unexpected CFBundleShortVersionString: ${plist.CFBundleShortVersionString} !== ${expectedVersion}`)
  const schemes = (plist.CFBundleURLTypes ?? []).flatMap((item) => item.CFBundleURLSchemes ?? [])
  assert(schemes.includes('dsmatrix') && !schemes.includes('dsh'), `unexpected URL schemes: ${JSON.stringify(schemes)}`)

  const proOverlay = join(resources, 'pro-overlay.patch.yml')
  const primaryRuntime = join(resources, 'runtime', 'primary-runtime')
  const dshRoot = join(resources, 'app.asar', 'dsh')
  const dshUnpackedRoot = join(resources, 'app.asar.unpacked', 'dsh')
  const frameForwarding = join(resources, 'app.asar.unpacked', 'lib', 'native', `darwin-${targetArch}`, 'frame-forwarding.node')
  const cuaAnimator = join(dshUnpackedRoot, 'node_modules', '@deepseek-ai', 'dsh-cua-animations', 'native', 'bin', `darwin-${targetArch}`, 'dsh-cua-animator')
  for (const required of [
    proOverlay,
    join(resources, 'workbench-plugin', 'lib', 'index.js'),
    join(resources, 'workbench-plugin', 'package.json'),
    join(resources, 'bundled-plugins', 'dsh-market-pro', 'package.json'),
    join(resources, 'NOTICE'),
    join(resources, 'pro-icons'),
    join(primaryRuntime, 'runtime.json'),
    dshUnpackedRoot,
    frameForwarding,
    cuaAnimator,
  ]) {
    assert(existsSync(required), `missing packaged resource: ${required}`)
  }

  const overlayContent = readFileSync(proOverlay, 'utf8')
  for (const disabledId of ['remote-config', 'desktop-product-telemetry', 'product-analytics']) {
    assert(overlayContent.includes(`id: ${disabledId}`) && overlayContent.includes('disabled: true'), `overlay missing disabled entry ${disabledId}`)
  }

  const runtimeManifest = JSON.parse(readFileSync(join(primaryRuntime, 'runtime.json'), 'utf8'))
  for (const pkg of ['defusedxml', 'pdfplumber', 'reportlab', 'matplotlib']) {
    assert(Object.hasOwn(runtimeManifest.pythonPackages, pkg), `primary-runtime missing ${pkg}`)
  }

  const pythonBin = join(primaryRuntime, 'dependencies', 'python', 'bin', 'python3')
  execFileSync(
    pythonBin,
    ['-I', '-B', '-c', 'import defusedxml, pdfplumber, reportlab, matplotlib, numpy, pandas, docx, pptx, openpyxl, PIL, lxml, xlsxwriter, pypdf'],
    { env: { PATH: '' }, stdio: 'pipe' },
  )

  execFileSync('/usr/bin/codesign', ['--verify', '--strict', appPath], { stdio: 'pipe' })
  const helperBundles = findCuaHelperBundles(dshUnpackedRoot)
  assert(helperBundles.length === 2, `expected 2 DSH Computer Use.app helper bundles, found ${helperBundles.length}`)
  for (const helper of helperBundles) {
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', helper], { stdio: 'pipe' })
    execFileSync('/usr/bin/xcrun', ['stapler', 'validate', helper], { stdio: 'pipe' })
  }

  const workbenchEntryPath = join(resources, 'workbench-plugin', 'lib', 'index.js')
  const appAsarPath = join(resources, 'app.asar')
  const asar = readAsarHeader(appAsarPath)
  assert(Boolean(asar.header.files?.lib?.files?.['pro-extension.mjs']), 'app.asar missing lib/pro-extension.mjs')
  assert(Boolean(asar.header.files?.lib?.files?.['pro-shell-preload.cjs']), 'app.asar missing lib/pro-shell-preload.cjs')
  assert(Boolean(asar.header.files?.lib?.files?.['pro-preload.cjs']), 'app.asar missing lib/pro-preload.cjs')
  const preloadAppText = readAsarText(asar, ['lib', 'preload-app.cjs']) ?? ''
  assert(preloadAppText.includes('./pro-preload.cjs'), 'app.asar lib/preload-app.cjs missing pro preload bridge')
  const proPreloadText = readAsarText(asar, ['lib', 'pro-preload.cjs']) ?? ''
  assert(proPreloadText.includes('pro:connection:get-status'), 'app.asar lib/pro-preload.cjs missing pro:connection:get-status')

  await verifyDesktopHostOverlayAndSubprocess({ electronBin, dshRoot, primaryRuntime, proOverlay, workbenchEntryPath })
  console.log(`smoke-upstream-desktop ok (app=${appPath}, arch=${targetArch}, version=${expectedVersion}, helpers=${helperBundles.length})`)
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await runSmoke()
}
