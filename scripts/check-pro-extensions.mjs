import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const scratch = mkdtempSync(join(tmpdir(), 'dsh-pro-ext-'))

async function bundleAndImport(relPath, outName) {
  const out = join(scratch, `${outName}.mjs`)
  await build({
    entryPoints: [join(ROOT_DIR, relPath)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['electron'],
    outfile: out,
    logLevel: 'silent',
  })
  return import(pathToFileURL(out).href)
}

try {
  const [dataHomeMod, settingsMod, networkMod, runtimeMod, marketMod, shellMod, reconcileMod, policyCacheMod] = await Promise.all([
    bundleAndImport('src/pro/data-home.ts', 'data-home'),
    bundleAndImport('src/pro/client-settings.ts', 'client-settings'),
    bundleAndImport('src/pro/network/index.ts', 'network'),
    bundleAndImport('src/pro/agent-runtime/index.ts', 'agent-runtime'),
    bundleAndImport('src/pro/bundled-market/index.ts', 'bundled-market'),
    bundleAndImport('src/pro/shell-pages/index.ts', 'shell-pages'),
    bundleAndImport('src/pro/enterprise/reconcile.ts', 'enterprise-reconcile'),
    bundleAndImport('src/pro/enterprise/plugin-policy-cache.ts', 'enterprise-policy-cache'),
  ])

  assert.equal(dataHomeMod.dshHomeForMode('shared', '/u/me', '/u/me/.dsh-desktop'), '/u/me/.dsh')
  assert.equal(dataHomeMod.dshHomeForMode('isolated', '/u/me', '/u/me/.dsh-desktop'), '/u/me/.dsh-desktop/dsh')

  const clientHome = join(scratch, 'client-home')
  mkdirSync(clientHome, { recursive: true })
  writeFileSync(
    join(clientHome, 'settings.json'),
    JSON.stringify({
      connectionMode: 'connect',
      smartRuntimes: ['bundled', 'probe'],
      serverUrl: 'http://127.0.0.1:3080',
      localWebPort: 3080,
      dshDataMode: 'isolated',
      trayIconEnabled: false,
      networkProxyMode: 'custom',
      networkProxyUrl: 'http://127.0.0.1:7890',
    }),
    'utf8',
  )
  const store = settingsMod.createClientSettingsStore(clientHome)
  const loaded = store.loadWithLegacyCheck()
  assert.equal(loaded.migratedFromLegacyConnect, true)
  assert.equal(loaded.settings.dshDataMode, 'isolated')
  assert.equal(loaded.settings.trayIconEnabled, false)
  const cleanedRaw = JSON.parse(readFileSync(join(clientHome, 'settings.json'), 'utf8'))
  assert.equal('connectionMode' in cleanedRaw, false)
  assert.equal('smartRuntimes' in cleanedRaw, false)
  assert.equal('localWebPort' in cleanedRaw, false)

  const overlayCfg = networkMod.buildPluginManagerOverlayConfig({
    enterpriseActive: false,
    chinese: true,
    registryMode: 'auto',
    userNpmRegistry: 'https://registry.npmjs.org/',
  })
  assert.equal(overlayCfg.registry, networkMod.NPMMIRROR_REGISTRY)
  const overlayFile = networkMod.writeRuntimeNetworkOverlayPatch(clientHome, overlayCfg)
  assert.ok(readFileSync(overlayFile, 'utf8').includes('id: plugin-manager'))

  const legacyDir = join(clientHome, 'runtimes', 'agent')
  mkdirSync(legacyDir, { recursive: true })
  writeFileSync(join(legacyDir, 'marker'), 'old', 'utf8')
  const bundledRuntime = join(scratch, 'primary-runtime')
  mkdirSync(join(bundledRuntime, 'dependencies', 'python', 'bin'), { recursive: true })
  writeFileSync(join(bundledRuntime, 'dependencies', 'python', 'bin', 'python3'), '#!/bin/sh\n', 'utf8')
  writeFileSync(
    join(bundledRuntime, 'runtime.json'),
    JSON.stringify({ desktopVersion: '0.13.1', platform: process.platform, arch: process.arch, python: '3.12.16', pythonPackages: { pdfplumber: '0.11.0' } }),
    'utf8',
  )
  const rtState = runtimeMod.resolveEffectiveAgentRuntime({ clientHome, bundledPrimaryRuntime: bundledRuntime })
  assert.equal(rtState.legacyCleanup.present, true)
  assert.equal(runtimeMod.cleanupLegacyAgentRuntime(clientHome), true)
  assert.equal(existsSync(legacyDir), false)

  const runtimeDir = join(scratch, 'dsh-runtime')
  const runtimeDshDir = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh')
  mkdirSync(runtimeDshDir, { recursive: true })
  const runtimeAnchor = join(runtimeDshDir, 'package.json')
  writeFileSync(runtimeAnchor, JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.2' }), 'utf8')

  const pluginFixtureDir = join(scratch, 'dsh-market-pro-src')
  mkdirSync(pluginFixtureDir, { recursive: true })
  writeFileSync(
    join(pluginFixtureDir, 'package.json'),
    JSON.stringify({ name: 'dsh-market-pro', version: '0.4.3', peerDependencies: { '@deepseek-ai/dsh': '>=0.2.2-rc.1 <0.3.0' } }),
    'utf8',
  )
  writeFileSync(join(pluginFixtureDir, 'index.js'), 'export const name = "dsh-market-pro";\n', 'utf8')

  const dshHome = join(scratch, 'dsh-home')
  const desktopProfile = join(dshHome, 'profiles', 'desktop')
  mkdirSync(desktopProfile, { recursive: true })
  writeFileSync(
    join(desktopProfile, 'package.json'),
    JSON.stringify({ name: '@deepseek-ai/dsh-desktop-runtime', version: '0.0.0', dsh: { profile: { bundles: [] } } }),
    'utf8',
  )
  const seated = marketMod.seatBundledMarketForDesktop({
    dshHome,
    profileName: 'desktop',
    pluginDir: pluginFixtureDir,
    runtimeAnchor,
  })
  assert.equal(seated.seated, true, seated.error ?? 'expected seated === true')
  const inspected = marketMod.inspectBundledMarketInstallation({ dshHome, profileName: 'desktop' })
  assert.equal(inspected.state, 'registered')
  assert.equal(inspected.owned, true)

  assert.ok(shellMod.renderOnboardingHtml({ chinese: true, dark: false }).includes('pro-shell:onboarding-choose'))
  assert.ok(shellMod.renderErrorHtml({ chinese: true, dark: true, message: 'boom' }).includes('pro-shell:error-action'))

  assert.ok(reconcileMod.LOCKED_PATCH_IDS.has('ui-cua'))
  assert.ok(reconcileMod.LOCKED_PATCH_IDS.has('cua-runtime'))
  const entHome = join(scratch, 'ent-dsh-home')
  mkdirSync(join(entHome, 'profiles', 'desktop'), { recursive: true })
  const entState = {
    schema: 'dsh-enterprise-desired-state',
    version: 1,
    revision: 7,
    issuedAt: '2026-01-01T00:00:00Z',
    organization: { id: 'acme', name: 'Acme' },
    plugins: { blocked: ['bad-plugin'], required: [{ name: 'corp-plugin', spec: 'corp-plugin@1.0.0' }] },
    cua: { disabled: true },
  }
  const applied = reconcileMod.applyDesiredState(entState, { dshHome: entHome })
  assert.equal(applied.changed, true)
  const homePatch = readFileSync(join(entHome, 'cordis.patch.yml'), 'utf8')
  assert.ok(homePatch.includes('id: ui-cua') && homePatch.includes('disabled: true'))
  assert.ok(homePatch.includes('id: cua-runtime') && homePatch.includes('disabled: true'))
  const serializedPolicy = policyCacheMod.serializeDesktopPluginPolicy(entState)
  const policyOutFile = policyCacheMod.writeDesktopPluginPolicyFile(join(scratch, 'plugin-policy.json'), serializedPolicy)
  const parsedPolicy = JSON.parse(readFileSync(policyOutFile, 'utf8'))
  assert.equal(parsedPolicy.available, true)
  assert.ok(parsedPolicy.lockedIds.includes('ui-cua'))
  assert.deepEqual(parsedPolicy.blocked, ['bad-plugin'])

  console.log('✓ check-pro-extensions ok')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
