/** Verify outbound proxy parsing, env injection, .npmrc detection, and plugin-manager overlay composition. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { load } from 'js-yaml'

const root = fileURLToPath(new URL('..', import.meta.url))
const runtimeBoot = join(root, '.runtime', 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'lib', 'index.js')
const appBootPath = existsSync(runtimeBoot)
  ? runtimeBoot
  : createRequire(join(root, 'upstream', 'deepseek-harness', 'apps', 'desktop', 'package.json')).resolve('@deepseek-ai/dsh-app-boot')
const { composeEntries, loadOverlayPatches } = await import(pathToFileURL(appBootPath).href)

const temp = mkdtempSync(join(tmpdir(), 'dsh-runtime-network-'))
try {
  const outfile = join(temp, 'runtime-network.mjs')
  await build({
    entryPoints: ['src/pro/network/index.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
  })
  const mod = await import(pathToFileURL(outfile).href)

  assert.equal(mod.parseElectronProxyResult('DIRECT'), undefined)
  assert.equal(mod.parseElectronProxyResult('SOCKS5 127.0.0.1:1080'), undefined)
  assert.equal(mod.parseElectronProxyResult('PROXY 127.0.0.1:7890; DIRECT'), 'http://127.0.0.1:7890')
  assert.equal(mod.parseElectronProxyResult('SOCKS5 127.0.0.1:1080; HTTPS proxy.corp:8443'), 'https://proxy.corp:8443')

  assert.equal(mod.redactProxyUrlForDisplay('http://alice:secret@127.0.0.1:7890/'), 'http://127.0.0.1:7890')
  assert.equal(mod.redactPluginRegistryUrlForDisplay('https://bob:token@npm.corp.local/registry?auth=123#frag'), 'https://npm.corp.local/registry/')
  assert.equal(mod.normalizeDesktopProxyUrl('socks5://127.0.0.1:1080'), undefined)
  assert.equal(mod.normalizePluginRegistryUrl('https://npm.corp.local/registry'), 'https://npm.corp.local/registry/')

  const sysEnv = mod.runtimeNetworkEnv({
    proxyMode: 'system',
    systemProxy: 'http://127.0.0.1:7890',
    baseEnv: {},
  })
  assert.equal(sysEnv.HTTP_PROXY, 'http://127.0.0.1:7890')
  assert.equal(sysEnv.HTTPS_PROXY, 'http://127.0.0.1:7890')
  assert.equal(sysEnv.npm_config_fetch_timeout, '30000')
  assert.equal(sysEnv.npm_config_fetch_retries, '1')
  assert.match(sysEnv.NO_PROXY, /localhost,127\.0\.0\.1,::1,\[::1\]/)

  const explicitEnv = mod.runtimeNetworkEnv({
    proxyMode: 'system',
    systemProxy: 'http://127.0.0.1:7890',
    baseEnv: { https_proxy: 'http://10.0.0.2:8080', npm_config_fetch_timeout: '60000' },
  })
  assert.equal(explicitEnv.HTTPS_PROXY, undefined, 'explicit proxy env must not be overwritten in system mode')
  assert.equal(explicitEnv.npm_config_fetch_timeout, undefined, 'explicit pnpm timeout must be preserved')

  const directEnv = mod.runtimeNetworkEnv({
    proxyMode: 'direct',
    systemProxy: 'http://127.0.0.1:7890',
    baseEnv: { HTTP_PROXY: 'http://127.0.0.1:7890', Http_Proxy: 'http://127.0.0.1:7890', All_Proxy: 'socks5://127.0.0.1:1080' },
  })
  assert.equal('HTTP_PROXY' in directEnv && directEnv.HTTP_PROXY === undefined, true)
  assert.equal('Http_Proxy' in directEnv && directEnv.Http_Proxy === undefined, true)
  assert.equal('All_Proxy' in directEnv && directEnv.All_Proxy === undefined, true)
  assert.equal('all_proxy' in directEnv && directEnv.all_proxy === undefined, true)

  const customEnv = mod.runtimeNetworkEnv({
    proxyMode: 'custom',
    proxyUrl: 'http://127.0.0.1:8888',
    baseEnv: {
      ALL_PROXY: 'socks5://127.0.0.1:1080',
      All_Proxy: 'socks5://127.0.0.1:1080',
      Http_Proxy: 'http://127.0.0.1:7890',
      No_Proxy: 'corp.local',
    },
  })
  assert.equal(customEnv.HTTP_PROXY, 'http://127.0.0.1:8888')
  assert.equal('Http_Proxy' in customEnv && customEnv.Http_Proxy === undefined, true)
  assert.equal('ALL_PROXY' in customEnv && customEnv.ALL_PROXY === undefined, true)
  assert.equal('All_Proxy' in customEnv && customEnv.All_Proxy === undefined, true)
  assert.equal('all_proxy' in customEnv && customEnv.all_proxy === undefined, true)
  assert.equal('No_Proxy' in customEnv && customEnv.No_Proxy === undefined, true)
  assert.match(customEnv.NO_PROXY, /^corp\.local,localhost,127\.0\.0\.1/)

  const home = join(temp, 'home')
  const dshHome = join(temp, 'dsh')
  const profileDir = join(dshHome, 'profiles', 'web')
  const clientHome = join(temp, 'client')
  mkdirSync(home, { recursive: true })
  mkdirSync(profileDir, { recursive: true })

  writeFileSync(join(home, '.npmrc'), '# comment\nregistry=https://registry.npm.taobao.org/\n')
  const detectedTaobao = mod.readUserNpmRegistry(home, profileDir)
  assert.equal(detectedTaobao, 'https://registry.npm.taobao.org/')
  assert.equal(mod.isDeprecatedTaobaoRegistry(detectedTaobao), true)
  assert.equal(
    mod.readUserNpmRegistry(home, profileDir, { npm_config_registry: 'https://npm.internal.corp/' }),
    'https://npm.internal.corp/',
  )

  writeFileSync(join(profileDir, 'cordis.patch.yml'), '- id: plugin-manager\n  config:\n    versionListLimit: 40\n    registry: https://profile.example/\n')
  writeFileSync(join(dshHome, 'cordis.patch.yml'), '- id: plugin-manager\n  config:\n    versionListLimit: 60\n    registry: https://dshhome.example/\n')
  const existingConfig = mod.readExistingPluginManagerPatchConfig(profileDir, dshHome)
  assert.deepEqual(existingConfig, { versionListLimit: 60, registry: 'https://dshhome.example/' })

  const overlayConfig = mod.buildPluginManagerOverlayConfig({
    enterpriseActive: false,
    chinese: false,
    registryMode: 'auto',
    userNpmRegistry: detectedTaobao,
    existingConfig: { versionListLimit: 40 },
  })
  assert.equal(overlayConfig.versionListLimit, 40)
  assert.equal(overlayConfig.githubConnectionTimeoutMs, 15_000)
  assert.equal(overlayConfig.gitTransportTimeoutMs, 15_000)
  assert.equal(overlayConfig.registry, mod.NPMMIRROR_REGISTRY)
  assert.deepEqual(overlayConfig.fallbackRegistries, [mod.OFFICIAL_NPM_REGISTRY])

  const dshHomePreserved = mod.buildPluginManagerOverlayConfig({
    enterpriseActive: false,
    chinese: true,
    registryMode: 'auto',
    existingConfig,
  })
  assert.equal(dshHomePreserved.versionListLimit, 60)
  assert.equal(dshHomePreserved.registry, 'https://dshhome.example/')

  assert.equal(
    mod.buildPluginManagerOverlayConfig({
      enterpriseActive: true,
      chinese: true,
      registryMode: 'npmmirror',
    }),
    undefined,
  )

  const privateOverlay = mod.buildPluginManagerOverlayConfig({
    enterpriseActive: false,
    chinese: true,
    registryMode: 'auto',
    userNpmRegistry: 'https://npm.internal.corp/',
    existingConfig: {},
  })
  assert.equal(privateOverlay.registry, undefined, 'private .npmrc registry must not be overridden in auto mode')
  assert.equal(privateOverlay.githubConnectionTimeoutMs, 15_000)

  const overlayPath = mod.writeRuntimeNetworkOverlayPatch(clientHome, overlayConfig)
  const parsedYaml = load(readFileSync(overlayPath, 'utf8'))
  assert.equal(Array.isArray(parsedYaml), true)

  const composed = composeEntries([
    [{ insert: [{ id: 'plugin-manager', name: '@deepseek-ai/dsh-plugin-manager', config: { registry: 'https://registry.npmjs.org/' } }] }],
    loadOverlayPatches('dsh', overlayPath),
  ])
  const pmRow = composed.find(row => row.id === 'plugin-manager')
  assert.equal(pmRow?.config?.versionListLimit, 40)
  assert.equal(pmRow?.config?.githubConnectionTimeoutMs, 15_000)
  assert.equal(pmRow?.config?.registry, mod.NPMMIRROR_REGISTRY)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
console.log('runtime-network: PASS (proxy parsing, env injection, .npmrc detection, and plugin-manager overlay compose)')
