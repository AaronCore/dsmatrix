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
  const [dataHomeMod, settingsMod, networkMod, runtimeMod, marketMod, shellMod, reconcileMod, policyCacheMod, secretCodecMod, ipcChannelsMod, updaterMod, runtimeCopyMod] = await Promise.all([
    bundleAndImport('src/pro/data-home.ts', 'data-home'),
    bundleAndImport('src/pro/client-settings.ts', 'client-settings'),
    bundleAndImport('src/pro/network/index.ts', 'network'),
    bundleAndImport('src/pro/agent-runtime/index.ts', 'agent-runtime'),
    bundleAndImport('src/pro/bundled-market/index.ts', 'bundled-market'),
    bundleAndImport('src/pro/shell-pages/index.ts', 'shell-pages'),
    bundleAndImport('src/pro/enterprise/reconcile.ts', 'enterprise-reconcile'),
    bundleAndImport('src/pro/enterprise/plugin-policy-cache.ts', 'enterprise-policy-cache'),
    bundleAndImport('src/pro/security/secret-codec.ts', 'security-secret-codec'),
    bundleAndImport('src/pro/ipc-channels.ts', 'ipc-channels'),
    bundleAndImport('src/pro/updater/feed.ts', 'updater'),
    bundleAndImport('src/workbench-plugin/client/shared/agent-runtime-copy.ts', 'agent-runtime-copy'),
  ])
  const { applyProBuilderOverlay } = await import('./pro-builder-overlay.mjs')

  assert.equal(dataHomeMod.dshHomeForMode('shared', '/u/me', '/u/me/.dsh-desktop'), '/u/me/.dsh')
  assert.equal(dataHomeMod.dshHomeForMode('isolated', '/u/me', '/u/me/.dsh-desktop'), '/u/me/.dsh-desktop/dsh')

  const resolveRoot = join(scratch, 'resolve-home')
  mkdirSync(resolveRoot, { recursive: true })
  assert.equal(
    dataHomeMod.resolveClientHome({ DSH_DESKTOP_HOME: '/custom/pro-home' }, resolveRoot),
    '/custom/pro-home',
  )
  assert.equal(
    dataHomeMod.resolveClientHome({ DSH_DESKTOP_CLIENT_HOME: '/compat/pro-home' }, resolveRoot),
    '/compat/pro-home',
  )
  const legacyClientHome = join(resolveRoot, '.dsh-desktop')
  mkdirSync(legacyClientHome, { recursive: true })
  writeFileSync(join(legacyClientHome, 'settings.json'), JSON.stringify({ connectionMode: 'smart', trayIconEnabled: false }), 'utf8')
  const resolvedDefaultHome = dataHomeMod.resolveClientHome({}, resolveRoot)
  assert.equal(resolvedDefaultHome, join(resolveRoot, '.bruc3van-dsh-desktop'))
  assert.equal(existsSync(join(resolvedDefaultHome, 'settings.json')), true)

  const unavailableCodec = secretCodecMod.createPlatformSecretCodecManager({
    platform: 'darwin',
    isEncryptionAvailable: () => false,
    encryptString: (plain) => Buffer.from(plain),
    decryptString: (buf) => buf.toString(),
    applicationName: 'DSH Desktop Pro',
    chinese: () => true,
    openKeychain: () => { throw new Error('keychain locked') },
  })
  await assert.rejects(() => Promise.resolve(unavailableCodec()), secretCodecMod.MacKeychainAccessError)

  const cancelledCodec = secretCodecMod.createPlatformSecretCodecManager({
    platform: 'darwin',
    isEncryptionAvailable: () => false,
    encryptString: (plain) => Buffer.from(plain),
    decryptString: (buf) => buf.toString(),
    applicationName: 'DSH Desktop Pro',
    chinese: () => false,
    openKeychain: () => ({ silently: (fn) => fn(), needsAuthorization: () => true }),
    confirmAuthorization: async () => 0,
  })
  await assert.rejects(() => Promise.resolve(cancelledCodec()), secretCodecMod.MacKeychainAccessError)

  const deniedSafeStorageCodec = secretCodecMod.createPlatformSecretCodecManager({
    platform: 'darwin',
    isEncryptionAvailable: () => false,
    encryptString: (plain) => Buffer.from(plain),
    decryptString: (buf) => buf.toString(),
    applicationName: 'DSH Desktop Pro',
    chinese: () => false,
    openKeychain: () => ({ silently: (fn) => fn(), needsAuthorization: () => false }),
  })
  await assert.rejects(() => Promise.resolve(deniedSafeStorageCodec()), secretCodecMod.MacKeychainAccessError)
  await assert.rejects(() => Promise.resolve(deniedSafeStorageCodec()), secretCodecMod.MacKeychainAccessError)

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

  const diagnosticsView = runtimeMod.buildAgentRuntimeDiagnosticsView({
    state: rtState,
    enterpriseActive: false,
    enterpriseEnforced: false,
    personalPythonSource: 'bundled',
    autoImportDisabled: false,
  })
  assert.equal(diagnosticsView.python.kind, 'bundled')
  assert.equal(diagnosticsView.python.version, '3.12.16')
  assert.equal(diagnosticsView.officeLibraries, 'ready')
  const runtimeUi = runtimeCopyMod.describeAgentRuntime(diagnosticsView, true)
  assert.ok(runtimeUi.pythonLabel.includes('3.12.16'))
  assert.equal(runtimeUi.officeTone, 'ok')

  const debResDir = join(scratch, 'deb-res')
  mkdirSync(debResDir, { recursive: true })
  writeFileSync(join(debResDir, 'package-type'), 'deb\n', 'utf8')
  assert.equal(updaterMod.platformFeedKey('darwin', 'arm64'), 'mac-arm64')
  assert.equal(updaterMod.platformFeedKey('darwin', 'x64'), 'mac-x64')
  assert.equal(updaterMod.platformFeedKey('win32', 'x64'), 'win-x64')
  assert.equal(updaterMod.platformFeedKey('linux', 'x64'), 'linux-x64')
  assert.equal(updaterMod.platformFeedKey('linux', 'x64', debResDir), 'linux-deb-x64')
  assert.equal(updaterMod.fallbackReleaseAssetName('0.14.0', 'darwin', 'arm64'), 'dsh-desktop-pro-0.14.0-mac-arm64.dmg')
  assert.equal(updaterMod.fallbackReleaseAssetName('0.14.0', 'win32', 'x64'), 'dsh-desktop-pro-0.14.0-win-x64.exe')
  assert.equal(updaterMod.fallbackReleaseAssetName('0.14.0', 'linux', 'x64'), 'dsh-desktop-pro-0.14.0-linux-x86_64.AppImage')
  assert.equal(updaterMod.fallbackReleaseAssetName('0.14.0', 'linux', 'x64', debResDir), 'dsh-desktop-pro-0.14.0-linux-amd64.deb')

  const overlayApplied = applyProBuilderOverlay({ files: ['lib/main.js'], extraResources: [] }, { ...process.env, DSH_DESKTOP_UNSIGNED: '1' })
  const proLibEntry = overlayApplied.files.find((entry) => typeof entry === 'object' && entry.to === 'lib')
  assert.ok(proLibEntry && Array.isArray(proLibEntry.filter), 'pro-builder-overlay must package .build pro artifacts via directory + filter')
  assert.ok(proLibEntry.filter.includes('pro-extension.mjs') && proLibEntry.filter.includes('pro-shell-preload.cjs'))
  assert.ok(overlayApplied.deb.fpm.some((rule) => rule.includes('linux-package-type=/opt/DSH Desktop Pro/resources/package-type')))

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
  assert.equal(inspected.disabledInProfile, false)

  // Simulate user disabling an installed market plugin in Plugins (removed from bundles, kept in dependencies).
  writeFileSync(
    join(desktopProfile, 'package.json'),
    JSON.stringify({
      name: '@deepseek-ai/dsh-desktop-runtime',
      version: '0.0.0',
      dependencies: { 'dsh-market-pro': '1.28.2' },
      dsh: { profile: { bundles: [] } },
    }),
    'utf8',
  )
  const disabledInspected = marketMod.inspectBundledMarketInstallation({ dshHome, profileName: 'desktop' })
  assert.equal(disabledInspected.state, 'unregistered')
  assert.equal(disabledInspected.disabledInProfile, true)
  assert.equal(disabledInspected.uninstalled, false)

  // User-installed market enabled in bundles must NOT be stripped when bundled market is withdrawn/disabled.
  writeFileSync(
    join(desktopProfile, 'package.json'),
    JSON.stringify({
      name: '@deepseek-ai/dsh-desktop-runtime',
      version: '0.0.0',
      dependencies: { 'dsh-market-pro': '1.28.2' },
      dsh: { profile: { bundles: ['dsh-market-pro'] } },
    }),
    'utf8',
  )
  assert.equal(marketMod.withdrawBundledPlugin(dshHome, 'desktop'), false)
  const afterWithdraw = JSON.parse(readFileSync(join(desktopProfile, 'package.json'), 'utf8'))
  assert.ok(afterWithdraw.dsh.profile.bundles.includes('dsh-market-pro'), 'withdrawBundledPlugin must not disable user-installed market')

  const onboardingHtml = shellMod.renderOnboardingHtml({ chinese: true, dark: false })
  const errorHtml = shellMod.renderErrorHtml({ chinese: true, dark: true, message: 'boom' })
  const enterpriseHtml = shellMod.renderEnterpriseLoginHtml({ chinese: true, dark: false })
  const updateHtml = shellMod.renderUpdateDialogHtml({ chinese: true, dark: false, currentVersion: '0.13.1', availableVersion: '0.14.0', phase: 'available' })
  assert.ok(onboardingHtml.includes(ipcChannelsMod.PRO_IPC.shellOnboardingChoose))
  assert.ok(errorHtml.includes(ipcChannelsMod.PRO_IPC.shellErrorAction))
  assert.ok(enterpriseHtml.includes(ipcChannelsMod.PRO_IPC.shellEnterpriseConnect))
  assert.ok(enterpriseHtml.includes(ipcChannelsMod.PRO_IPC.shellEnterpriseSwitchPersonal))
  assert.ok(updateHtml.includes(ipcChannelsMod.PRO_IPC.shellUpdateInstall))
  assert.ok(updateHtml.includes(ipcChannelsMod.PRO_IPC.shellUpdateLater))
  for (const ch of ipcChannelsMod.PRO_SHELL_ALLOWED_CHANNELS) {
    assert.ok(
      onboardingHtml.includes(ch) || errorHtml.includes(ch) || enterpriseHtml.includes(ch) || updateHtml.includes(ch),
      `shell page button must invoke ${ch}`,
    )
  }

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
