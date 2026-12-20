import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sanitizedElectronEnv } from './electron-env.mjs'

const ALLOWED_SANDBOXED_PRELOAD_REQUIRES = new Set(['electron', 'events', 'timers', 'url'])
const PROBE_TIMEOUT_MS = 30_000

const PROBE_MAIN_SOURCE = `
import { app, BrowserWindow, protocol } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const preloadPath = join(import.meta.dirname, 'preload-app.cjs')
const userDataDir = join(import.meta.dirname, 'user-data')
const resultPath = join(import.meta.dirname, 'probe-result.json')

app.setPath('userData', userDataDir)
protocol.registerSchemesAsPrivileged([
  { scheme: 'dsh-app', privileges: { standard: true, secure: true } },
])

async function run() {
  await app.whenReady()
  protocol.handle('dsh-app', () => new Response(
    '<!doctype html><html><head><meta charset="utf-8"></head><body>ok</body></html>',
    { headers: { 'content-type': 'text/html; charset=utf-8' } },
  ))

  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
    },
  })

  let preloadFailed = false
  win.webContents.on('preload-error', (_event, path, error) => {
    preloadFailed = true
    console.error('preload-error:', path, error)
  })

  await win.loadURL('dsh-app://app/index.html')
  if (preloadFailed) {
    app.exit(1)
    return
  }

  const result = await win.webContents.executeJavaScript(\`({
    hasDesktopGetStatus: typeof window.desktop?.connection?.getStatus === 'function',
    hasWorkbenchNotify: typeof window.desktop?.workbench?.notifyMounted === 'function',
    hasOpenSettings: typeof window.desktop?.openConnectionSettings === 'function',
    hasDshDesktopUpdates: typeof window.dshDesktop?.updates?.status === 'function',
    hasUpstreamChannels: window.dshDesktop?.updates?.channels !== undefined,
    hasDshPlatform: window.dshPlatform !== undefined,
  })\`)

  writeFileSync(resultPath, JSON.stringify(result), 'utf8')
  app.exit(0)
}

run().catch((error) => {
  console.error(error)
  app.exit(1)
})
`

async function runElectronProbe(probeMainPath, scratchDir) {
  const { default: electron } = await import('electron')
  return new Promise((resolveProbe, rejectProbe) => {
    const headlessLinux = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
    const electronArgs = headlessLinux ? ['--ozone-platform=headless', probeMainPath] : [probeMainPath]
    const child = spawn(electron, electronArgs, {
      cwd: scratchDir,
      env: sanitizedElectronEnv({ HOME: scratchDir, USERPROFILE: scratchDir }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      rejectProbe(new Error(`sandboxed preload probe timed out after ${PROBE_TIMEOUT_MS}ms\nstderr=${stderr}`))
    }, PROBE_TIMEOUT_MS)

    child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
    child.once('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectProbe(error)
    })
    child.once('close', (code, signal) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveProbe({ code, signal, stdout, stderr })
    })
  })
}

export async function verifySandboxedPreloadBundle(preloadCode, { label = 'preload-app.cjs' } = {}) {
  assert.equal(typeof preloadCode, 'string', `${label}: preload bundle must be a string`)
  assert.ok(preloadCode.includes('pro:connection:get-status'), `${label}: missing inlined pro:connection:get-status`)
  assert.match(preloadCode, /exposeInMainWorld\(\s*['"]desktop['"]/, `${label}: missing exposeInMainWorld('desktop', ...)`)
  assert.equal(
    preloadCode.includes('./pro-preload.cjs'),
    false,
    `${label}: must inline ./pro-preload.cjs statically instead of keeping a runtime reference`,
  )

  const disallowedRequires = new Set()
  for (const match of preloadCode.matchAll(/\b(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)/gu)) {
    if (!ALLOWED_SANDBOXED_PRELOAD_REQUIRES.has(match[1])) {
      disallowedRequires.add(match[1])
    }
  }
  assert.deepEqual(
    [...disallowedRequires],
    [],
    `${label}: contains unsupported sandboxed preload require() specifiers`,
  )

  const scratch = mkdtempSync(join(tmpdir(), 'dsmatrix-preload-smoke-'))
  try {
    writeFileSync(join(scratch, 'preload-app.cjs'), preloadCode, 'utf8')
    const probeMainPath = join(scratch, 'probe-main.mjs')
    writeFileSync(probeMainPath, PROBE_MAIN_SOURCE, 'utf8')

    const { code, signal, stdout, stderr } = await runElectronProbe(probeMainPath, scratch)
    assert.equal(
      code,
      0,
      `${label}: sandboxed Electron preload probe exited with ${String(code ?? signal)}\nstdout=${stdout}\nstderr=${stderr}`,
    )

    const probeResultPath = join(scratch, 'probe-result.json')
    assert.ok(
      existsSync(probeResultPath),
      `${label}: missing probe-result.json\nstdout=${stdout}\nstderr=${stderr}`,
    )

    const probe = JSON.parse(readFileSync(probeResultPath, 'utf8'))
    assert.equal(probe.hasDesktopGetStatus, true, `${label}: window.desktop.connection.getStatus must be a function`)
    assert.equal(probe.hasWorkbenchNotify, true, `${label}: window.desktop.workbench.notifyMounted must be a function`)
    assert.equal(probe.hasOpenSettings, true, `${label}: window.desktop.openConnectionSettings must be a function`)
    assert.equal(probe.hasDshDesktopUpdates, true, `${label}: window.dshDesktop.updates.status must be a function`)
    assert.equal(probe.hasUpstreamChannels, false, `${label}: window.dshDesktop.updates.channels must be undefined`)
    assert.equal(probe.hasDshPlatform, false, `${label}: window.dshPlatform must be undefined`)
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
