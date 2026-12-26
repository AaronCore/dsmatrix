import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { promisify } from 'node:util'
import { load } from 'js-yaml'
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const scratch = mkdtempSync(join(tmpdir(), 'dsmatrix-legacy-import-'))

function createLegacyDataTree(rootDir, options = {}) {
  const {
    includeBundledMarket = true,
    includePersonalCred = true,
    includeThirdPartyPlugin = true,
  } = options

  mkdirSync(join(rootDir, 'dsh-runtimes'), { recursive: true })
  writeFileSync(join(rootDir, 'dsh-runtimes', 'bin.txt'), 'runtime-skip', 'utf8')
  mkdirSync(join(rootDir, 'cache'), { recursive: true })
  writeFileSync(join(rootDir, 'cache', 'item.bin'), 'cache-skip', 'utf8')
  mkdirSync(join(rootDir, 'tmp'), { recursive: true })
  writeFileSync(join(rootDir, 'tmp', 'temp.txt'), 'tmp-skip', 'utf8')
  mkdirSync(join(rootDir, 'logs'), { recursive: true })
  writeFileSync(join(rootDir, 'logs', 'app.log'), 'log-skip', 'utf8')
  writeFileSync(join(rootDir, 'lock'), '999999\n', 'utf8')
  writeFileSync(join(rootDir, 'custom.lock'), '999999\n', 'utf8')
  writeFileSync(join(rootDir, '.DS_Store'), 'ds-skip', 'utf8')
  writeFileSync(join(rootDir, '.dsh-desktop-preset.json'), '{"preset":true}\n', 'utf8')

  const credLines = ['refs:']
  if (includePersonalCred) {
    credLines.push('  OPENAI_API_KEY: sk-personal-keep')
  }
  credLines.push('  DSH_ORG_GATEWAY_KEY: sk-org-drop')
  credLines.push('  MANAGED_CORP_TOKEN: tok-drop')
  writeFileSync(join(rootDir, '.credentials.yaml'), credLines.join('\n') + '\n', 'utf8')
  writeFileSync(
    join(rootDir, '.dsh-desktop-pro-managed.json'),
    JSON.stringify({ managed: true, credentials: ['MANAGED_CORP_TOKEN'] }) + '\n',
    'utf8',
  )
  writeFileSync(
    join(rootDir, 'cordis.patch.yml'),
    [
      '# --- dsh-desktop-pro managed models ---',
      'managed: true',
      '# --- end dsh-desktop-pro managed ---',
      '- id: user-top-plugin',
      '  enabled: true',
      `  dataPath: ${rootDir}/top-data`,
      '',
    ].join('\n'),
    'utf8',
  )

  mkdirSync(join(rootDir, 'skills', 'managed-skill'), { recursive: true })
  writeFileSync(join(rootDir, 'skills', 'managed-skill', '.dsh-desktop-pro-managed'), '1\n', 'utf8')
  writeFileSync(join(rootDir, 'skills', 'managed-skill', 'SKILL.md'), '# Managed\n', 'utf8')
  mkdirSync(join(rootDir, 'skills', 'personal-skill'), { recursive: true })
  writeFileSync(join(rootDir, 'skills', 'personal-skill', 'SKILL.md'), '# Personal\n', 'utf8')
  // Non-runtime lockfile inside skills/ must be preserved (S8).
  writeFileSync(join(rootDir, 'skills', 'personal-skill', 'uv.lock'), 'version = 1\n', 'utf8')

  // Stray node_modules directly under profiles/ must also be skipped (S8).
  mkdirSync(join(rootDir, 'profiles', 'node_modules', 'stray'), { recursive: true })
  writeFileSync(join(rootDir, 'profiles', 'node_modules', 'stray', 'index.js'), 'skip-me', 'utf8')

  const desktopProfile = join(rootDir, 'profiles', 'desktop')
  mkdirSync(join(desktopProfile, 'node_modules', 'foo'), { recursive: true })
  writeFileSync(join(desktopProfile, 'node_modules', 'foo', 'index.js'), 'nm-skip', 'utf8')
  mkdirSync(join(desktopProfile, '.pnpm-store'), { recursive: true })
  writeFileSync(join(desktopProfile, '.pnpm-store', 'index.json'), '{}', 'utf8')
  writeFileSync(join(desktopProfile, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8')
  writeFileSync(join(desktopProfile, 'lock'), '999999\n', 'utf8')
  writeFileSync(
    join(desktopProfile, '.dsh-desktop-market.json'),
    JSON.stringify({ owner: 'dsh-desktop', seeded: true, version: 1 }),
    'utf8',
  )
  writeFileSync(
    join(desktopProfile, '.dsh-desktop-migrated-from-web.json'),
    JSON.stringify({ migratedAt: '2026-01-01T00:00:00Z' }),
    'utf8',
  )

  const dependencies = { '@deepseek-ai/dsh-core': '^1.0.0' }
  const optionalDependencies = { 'other-opt': '^1.0.0' }
  const bundles = ['@deepseek-ai/dsh-core']
  if (includeBundledMarket) {
    dependencies['dsh-market-pro'] = '^1.2.0'
    optionalDependencies['dsh-market-pro'] = '^1.2.0'
    bundles.push('dsh-market-pro')
  }
  if (includeThirdPartyPlugin) {
    dependencies['third-party-plugin'] = '^2.0.0'
    dependencies['local-plugin'] = `file:${rootDir}/plugins/local-plugin`
    bundles.push('third-party-plugin')
  }

  writeFileSync(
    join(desktopProfile, 'package.json'),
    JSON.stringify({
      name: 'dsh-desktop-profile',
      dependencies,
      optionalDependencies,
      dsh: {
        profile: {
          bundles,
        },
      },
    }),
    'utf8',
  )
  writeFileSync(
    join(desktopProfile, 'cordis.patch.yml'),
    [
      '# --- dsh-desktop-pro managed plugins ---',
      '- id: managed-entry',
      '# --- end dsh-desktop-pro managed ---',
      '- insert:',
      '    - id: plugin-market',
      '      config:',
      '        indexes:',
      '          - https://bruc3van.com/dsh-plugins/index.json',
      '          - https://custom.example.com/index.json',
      `        localDir: ${rootDir}/market-cache`,
      '        hook: !js "() => true"',
      '  update:',
      '    - id: plugin-market',
      '      config:',
      '        indexes:',
      '          - https://bruc3van.com/dsh-plugins/index.json',
      `        mirrorDir: ${rootDir}/mirror-cache`,
      '',
    ].join('\n'),
    'utf8',
  )

  const cliProfile = join(rootDir, 'profiles', 'cli')
  mkdirSync(cliProfile, { recursive: true })
  writeFileSync(
    join(cliProfile, 'package.json'),
    JSON.stringify({
      name: 'cli-profile',
      dependencies: {
        'cli-local': `file:${rootDir}/cli-plugin`,
      },
    }),
    'utf8',
  )
  writeFileSync(
    join(cliProfile, 'cordis.patch.yml'),
    [
      '# --- dsh-desktop-pro managed mcp ---',
      '- id: managed-cli-mcp',
      '# --- end dsh-desktop-pro managed ---',
      '- id: user-cli-plugin',
      `  dataDir: ${rootDir}/cli-data`,
      '',
    ].join('\n'),
    'utf8',
  )

  mkdirSync(join(rootDir, 'sessions'), { recursive: true })
  writeFileSync(join(rootDir, 'sessions', 'chat-1.json'), '{"messages":[]}\n', 'utf8')
}

try {
  const legacyBundle = join(scratch, 'legacy-import.mjs')
  const pluginBundle = join(scratch, 'legacy-plugins.mjs')
  const marketBundle = join(scratch, 'bundled-market.mjs')
  await Promise.all([
    build({
      entryPoints: [join(ROOT_DIR, 'src', 'pro', 'migration', 'legacy-plugins.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: pluginBundle,
      logLevel: 'silent',
    }),
    build({
      entryPoints: [join(ROOT_DIR, 'src', 'pro', 'migration', 'legacy-import.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: legacyBundle,
      logLevel: 'silent',
    }),
    build({
      entryPoints: [join(ROOT_DIR, 'src', 'pro', 'bundled-market', 'index.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: marketBundle,
      logLevel: 'silent',
    }),
  ])

  const {
    PENDING_PLUGIN_REINSTALL_FILE,
    detectLegacyInstall,
    importLegacyData,
    writePendingLegacyImport,
    requestLegacyImport,
    readPendingLegacyImport,
    runPendingLegacyImport,
    replaceLegacyDirectory,
    writePendingPluginReinstall,
    hasPendingLegacyImport,
    readPendingPluginReinstall,
    writeRemovedLegacyPlugins,
    readRemovedLegacyPlugins,
    clearRemovedLegacyPlugins,
    listLegacyBackupDirs,
  } = await import(pathToFileURL(legacyBundle).href)
  const { prepareLegacyPlugins, reinstallLegacyPlugins, restorePendingLegacyPlugins } = await import(pathToFileURL(pluginBundle).href)
  const { seatBundledMarketForDesktop } = await import(pathToFileURL(marketBundle).href)

  // Fake bundled dsh-market-pro source directory for real seatBundledMarketForDesktop integration checks.
  const fakeMarketPluginDir = join(scratch, 'bundled-dsh-market-pro')
  mkdirSync(fakeMarketPluginDir, { recursive: true })
  writeFileSync(
    join(fakeMarketPluginDir, 'package.json'),
    JSON.stringify({ name: 'dsh-market-pro', version: '1.31.0' }),
    'utf8',
  )

  // Case 1: Only ~/.dsh exists without ~/.bruc3van-dsh-desktop/settings.json -> detectLegacyInstall returns null.
  {
    const homeOnlyDsh = join(scratch, 'case-only-dsh')
    mkdirSync(join(homeOnlyDsh, '.dsh'), { recursive: true })
    assert.equal(await detectLegacyInstall(homeOnlyDsh), null)
    assert.equal(await detectLegacyInstall(homeOnlyDsh, 'enterprise'), null)
    const legacy = join(homeOnlyDsh, '.bruc3van-dsh-desktop')
    mkdirSync(legacy)
    assert.equal(await detectLegacyInstall(homeOnlyDsh, 'enterprise'), null)
    mkdirSync(join(legacy, 'dsh'))
    assert.equal(await detectLegacyInstall(homeOnlyDsh), null)
    const detected = await detectLegacyInstall(homeOnlyDsh, 'enterprise')
    assert.deepEqual(detected.candidates.map(c => c.kind), ['legacy-isolated'])
    assert.equal(detected.settingsPath, null)
    assert.equal(detected.sourceDataDir, join(legacy, 'dsh'))
  }

  // Case 2: Shared mode full migration (B1 personal cred preserved, B2 bundled market reseat, B5 !js + insert&update + top patch, B6 symlinks, S8 uv.lock & profiles/node_modules)
  {
    const home = join(scratch, 'case-shared-full')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const sharedDsh = join(home, '.dsh')
    mkdirSync(legacyClient, { recursive: true })
    createLegacyDataTree(sharedDsh, { includeBundledMarket: true, includePersonalCred: true })

    // B6: valid file symlink, valid dir symlink, and dangling symlink inside legacy data dir.
    const linkedSkillTarget = join(sharedDsh, 'skills', 'personal-skill', 'SKILL.md')
    const fileLink = join(sharedDsh, 'skills', 'linked-file.md')
    try {
      symlinkSync(linkedSkillTarget, fileLink)
    } catch (error) {
      if (process.platform !== 'win32' || error.code !== 'EPERM') throw error
      linkSync(linkedSkillTarget, fileLink)
    }
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    const outside = join(home, 'external-skill')
    mkdirSync(outside)
    writeFileSync(join(outside, 'SKILL.md'), 'external')
    symlinkSync(outside, join(sharedDsh, 'skills', 'outside-link'), linkType)
    symlinkSync(outside, join(sharedDsh, 'root-link'), linkType)
    symlinkSync(join(sharedDsh, 'skills', 'personal-skill'), join(sharedDsh, 'skills', 'linked-dir'), linkType)
    symlinkSync(join(sharedDsh, 'skills', 'missing'), join(sharedDsh, 'skills', 'dangling-link.md'), linkType)

    writeFileSync(
      join(legacyClient, 'settings.json'),
      JSON.stringify({
        dshDataMode: 'shared',
        networkProxyMode: 'custom',
        networkProxyUrl: 'http://127.0.0.1:7890',
        pluginRegistryMode: 'custom',
        pluginRegistryUrl: 'https://registry.npmmirror.com',
        trayIconEnabled: false,
        agentPythonSource: 'bundled',
        agentRuntimeAutoImportDisabled: true,
        bundledMarketDisabled: false,
        macFolderAccessHintDismissed: true,
        enterpriseEnrollmentUrl: 'https://old.example.com',
        unknownLegacyField: 'drop-me',
      }),
      'utf8',
    )

    const detected = await detectLegacyInstall(home)
    assert.ok(detected)
    assert.equal(detected.sourceMode, 'legacy-shared')
    assert.equal(detected.sourceDataDir, sharedDsh)
    assert.ok(detected.estimatedBytes > 0)

    const logs = []
    const result = await importLegacyData({
      userHome: home,
      clientHome,
      log: line => logs.push(line),
      now: new Date(2026, 3, 10, 9, 8, 7),
    })
    assert.equal(result.importedData, true)
    assert.equal(result.sourceDataDir, sharedDsh)
    assert.equal(result.backupDir, null)
    assert.deepEqual([...result.pendingPluginReinstalls].sort(), ['local-plugin', 'third-party-plugin'])
    assert.deepEqual(readPendingPluginReinstall(clientHome).sort(), ['local-plugin', 'third-party-plugin'])

    const targetDsh = join(clientHome, 'dsh')
    for (const skipped of [
      'dsh-runtimes',
      'cache',
      'tmp',
      'logs',
      'lock',
      'custom.lock',
      '.DS_Store',
      '.dsh-desktop-preset.json',
      join('profiles', 'node_modules'),
      join('profiles', 'desktop', 'node_modules'),
      join('profiles', 'desktop', '.pnpm-store'),
      join('profiles', 'desktop', 'pnpm-lock.yaml'),
      join('profiles', 'desktop', 'lock'),
    ]) {
      assert.equal(existsSync(join(targetDsh, skipped)), false, `should skip ${skipped}`)
    }

    // S8: skills/personal-skill/uv.lock is preserved.
    assert.equal(readFileSync(join(targetDsh, 'skills', 'personal-skill', 'uv.lock'), 'utf8'), 'version = 1\n')

    // B1: personal credential preserved while managed ledger keys & DSH_ORG_GATEWAY_KEY stripped.
    assert.equal(existsSync(join(targetDsh, '.dsh-desktop-pro-managed.json')), false)
    assert.equal(existsSync(join(targetDsh, '.credentials.yaml')), true)
    const credsAfter = readFileSync(join(targetDsh, '.credentials.yaml'), 'utf8')
    assert.equal(credsAfter.includes('OPENAI_API_KEY'), true)
    assert.equal(credsAfter.includes('sk-personal-keep'), true)
    assert.equal(credsAfter.includes('DSH_ORG_GATEWAY_KEY'), false)
    assert.equal(credsAfter.includes('MANAGED_CORP_TOKEN'), false)

    // B6: symlinks rewritten to targetDsh and dangling symlink skipped.
    const copiedFileLink = join(targetDsh, 'skills', 'linked-file.md')
    if (lstatSync(fileLink).isSymbolicLink()) {
      assert.equal(lstatSync(copiedFileLink).isSymbolicLink(), true)
      assert.equal(readlinkSync(copiedFileLink), join(targetDsh, 'skills', 'personal-skill', 'SKILL.md'))
    } else {
      assert.equal(readFileSync(copiedFileLink, 'utf8'), readFileSync(linkedSkillTarget, 'utf8'))
      assert.notEqual(lstatSync(copiedFileLink).ino, lstatSync(linkedSkillTarget).ino)
    }
    const copiedDirLink = join(targetDsh, 'skills', 'linked-dir')
    assert.equal(lstatSync(copiedDirLink).isSymbolicLink(), true)
    assert.equal(resolve(readlinkSync(copiedDirLink)), join(targetDsh, 'skills', 'personal-skill'))
    assert.equal(existsSync(join(targetDsh, 'skills', 'dangling-link.md')), false)
    for (const link of ['root-link', join('skills', 'outside-link')]) {
      assert.equal(existsSync(join(targetDsh, link)), false)
      assert.ok(logs.some(line => line.includes(join(sharedDsh, link))))
    }
    assert.equal(readFileSync(join(outside, 'SKILL.md'), 'utf8'), 'external')

    // B2: legacy had dsh-market-pro installed -> marker deleted so seatBundledMarketForDesktop reseats cleanly.
    assert.equal(existsSync(join(targetDsh, 'profiles', 'desktop', '.dsh-desktop-market.json')), false)
    assert.equal(existsSync(join(targetDsh, 'profiles', 'desktop', '.dsmatrix-market.json')), false)
    const reseatOutcome = seatBundledMarketForDesktop({
      dshHome: targetDsh,
      pluginDir: fakeMarketPluginDir,
      runtimeAnchor: join(ROOT_DIR, 'package.json'),
    })
    assert.equal(reseatOutcome.seated, true)
    assert.equal(reseatOutcome.added, true)
    assert.equal(reseatOutcome.owned, true)
    assert.equal(existsSync(join(targetDsh, 'profiles', 'desktop', '.dsmatrix-market.json')), true)

    assert.equal(existsSync(join(targetDsh, 'profiles', 'desktop', '.dsh-desktop-migrated-from-web.json')), false)
    assert.equal(existsSync(join(targetDsh, 'profiles', 'desktop', '.dsmatrix-migrated-from-web.json')), true)

    // B5: top-level and desktop cordis.patch.yml (with !js tag + insert & update arrays) rewritten & sanitized.
    const topPatch = readFileSync(join(targetDsh, 'cordis.patch.yml'), 'utf8')
    assert.equal(topPatch.includes('dsh-desktop-pro managed'), false)
    assert.equal(topPatch.includes(`${targetDsh}/top-data`), true)

    const desktopPatch = readFileSync(join(targetDsh, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')
    assert.equal(desktopPatch.includes('managed-entry'), false)
    assert.equal(desktopPatch.includes('https://bruc3van.com/dsh-plugins/index.json'), false)
    assert.equal(desktopPatch.includes('https://dsh-market-pro.com/index.json'), true)
    assert.equal(desktopPatch.includes('https://custom.example.com/index.json'), true)
    assert.equal(desktopPatch.includes(`${targetDsh}/market-cache`), true)
    assert.equal(desktopPatch.includes(`${targetDsh}/mirror-cache`), true)
    assert.equal(desktopPatch.includes('!js'), true, 'custom !js tag is preserved on round-trip')

    // Settings whitelist + onboardingCompleted
    const savedSettings = JSON.parse(readFileSync(join(clientHome, 'settings.json'), 'utf8'))
    assert.equal(savedSettings.onboardingCompleted, true)
    assert.equal(savedSettings.networkProxyMode, 'custom')
    assert.equal(savedSettings.networkProxyUrl, 'http://127.0.0.1:7890')
    assert.equal(savedSettings.pluginRegistryUrl, 'https://registry.npmmirror.com/')
    assert.equal(savedSettings.enterpriseEnrollmentUrl, undefined)
    assert.equal(savedSettings.unknownLegacyField, undefined)
    assert.equal(hasPendingLegacyImport(clientHome), false)
  }

  // Case 3: B1 (only managed credentials -> file deleted) + B2 (user previously uninstalled dsh-market-pro -> marker preserved and reseat respected)
  {
    const home = join(scratch, 'case-uninstalled-market')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const isolatedDsh = join(legacyClient, 'dsh')
    mkdirSync(isolatedDsh, { recursive: true })
    createLegacyDataTree(isolatedDsh, { includeBundledMarket: false, includePersonalCred: false, includeThirdPartyPlugin: false })
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')

    // Pre-seed stale pending/removed plugin markers to verify S6 cleanup on import without third-party plugins.
    mkdirSync(clientHome, { recursive: true })
    writeFileSync(join(clientHome, '.legacy-import-removed-plugins.json'), JSON.stringify({ packages: ['stale-plugin'] }))
    assert.deepEqual(readRemovedLegacyPlugins(clientHome), [{ name: 'stale-plugin', reason: 'install_failed' }])
    writeFileSync(join(clientHome, PENDING_PLUGIN_REINSTALL_FILE), JSON.stringify({ packages: ['stale-pkg'] }), 'utf8')

    const res = await importLegacyData({ userHome: home, clientHome })
    assert.equal(res.importedData, true)
    assert.deepEqual(res.pendingPluginReinstalls, [])
    assert.deepEqual(readPendingPluginReinstall(clientHome), [])
    assert.deepEqual(readRemovedLegacyPlugins(clientHome), [])

    const targetDsh = join(clientHome, 'dsh')
    assert.equal(existsSync(join(targetDsh, '.credentials.yaml')), false, 'empty refs after stripping managed keys deletes .credentials.yaml')
    assert.equal(existsSync(join(targetDsh, 'profiles', 'desktop', '.dsmatrix-market.json')), true)
    const marker = JSON.parse(readFileSync(join(targetDsh, 'profiles', 'desktop', '.dsmatrix-market.json'), 'utf8'))
    assert.equal(marker.owner, 'dsmatrix')
    assert.equal(marker.seeded, true)

    const reseatOutcome = seatBundledMarketForDesktop({
      dshHome: targetDsh,
      pluginDir: fakeMarketPluginDir,
      runtimeAnchor: join(ROOT_DIR, 'package.json'),
    })
    assert.equal(reseatOutcome.seated, false, 'user uninstalled bundled market must not be force-reinstalled')

    // Verify writeRemovedLegacyPlugins / readRemovedLegacyPlugins / clearRemovedLegacyPlugins lifecycle (S10).
    const removed = [{ name: 'broken-plugin-a', reason: 'blocked' }, { name: 'broken-plugin-b', reason: 'install_failed' }]
    writeRemovedLegacyPlugins(clientHome, removed)
    assert.deepEqual(readRemovedLegacyPlugins(clientHome), removed)
    clearRemovedLegacyPlugins(clientHome)
    assert.deepEqual(readRemovedLegacyPlugins(clientHome), [])
  }

  // Case 4: Active lock checks (S5 root *.lock, corrupt/empty lock fail-closed, English error mode, plugin-manager lock) + backup
  {
    const home = join(scratch, 'case-locks')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const isolatedDsh = join(legacyClient, 'dsh')
    mkdirSync(isolatedDsh, { recursive: true })
    createLegacyDataTree(isolatedDsh)
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')
    mkdirSync(join(clientHome, 'dsh'), { recursive: true })
    writeFileSync(join(clientHome, 'dsh', 'existing.txt'), 'keep-on-failure', 'utf8')

    // Root-level active *.lock
    writeFileSync(join(isolatedDsh, 'cordis.patch.yml.lock'), String(process.pid), 'utf8')
    await assert.rejects(() => importLegacyData({ userHome: home, clientHome, chinese: false }), /active lock/i)
    rmSync(join(isolatedDsh, 'cordis.patch.yml.lock'))

    // Corrupt/empty lock file in profile must fail closed (S5)
    writeFileSync(join(isolatedDsh, 'profiles', 'desktop', 'lock'), 'not-a-pid', 'utf8')
    writePendingLegacyImport(clientHome)
    await assert.rejects(() => importLegacyData({ userHome: home, clientHome }), /活跃锁文件/)
    assert.equal(readFileSync(join(clientHome, 'dsh', 'existing.txt'), 'utf8'), 'keep-on-failure')
    assert.equal(existsSync(join(clientHome, 'dsh.import-staging')), false)
    assert.equal(hasPendingLegacyImport(clientHome), false)
    rmSync(join(isolatedDsh, 'profiles', 'desktop', 'lock'))

    // Active .plugin-manager/run.json lock
    mkdirSync(join(isolatedDsh, 'profiles', 'desktop', '.plugin-manager'), { recursive: true })
    writeFileSync(join(isolatedDsh, 'profiles', 'desktop', '.plugin-manager', 'run.json'), JSON.stringify({ pid: process.pid }), 'utf8')
    await assert.rejects(() => importLegacyData({ userHome: home, clientHome, chinese: false }), /plugin installation/i)
    rmSync(join(isolatedDsh, 'profiles', 'desktop', '.plugin-manager', 'run.json'))

    // Clear locks and succeed -> creates backup dir
    const fixedNow = new Date(2026, 4, 1, 12, 30, 0)
    const okRes = await importLegacyData({ userHome: home, clientHome, now: fixedNow })
    assert.ok(okRes.backupDir?.endsWith('dsh.backup-20260501-123000'))
    assert.equal(readFileSync(join(okRes.backupDir, 'existing.txt'), 'utf8'), 'keep-on-failure')
  }

  // Case 5: B4 swap failure rollback + rollback-failure preserves pending flag
  {
    const home = join(scratch, 'case-swap-rollback')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const isolatedDsh = join(legacyClient, 'dsh')
    mkdirSync(isolatedDsh, { recursive: true })
    createLegacyDataTree(isolatedDsh)
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')
    mkdirSync(join(clientHome, 'dsh'), { recursive: true })
    writeFileSync(join(clientHome, 'dsh', 'original.txt'), 'must-rollback', 'utf8')

    // Fail on second rename (staging -> targetDshHome), allow rollback rename (backup -> targetDshHome)
    let callCount = 0
    await assert.rejects(
      () =>
        importLegacyData({
          userHome: home,
          clientHome,
          renameFn: (from, to) => {
            callCount += 1
            if (callCount === 2) throw new Error('simulated EACCES on swap')
            renameSync(from, to)
          },
        }),
      /simulated EACCES on swap/,
    )
    assert.equal(readFileSync(join(clientHome, 'dsh', 'original.txt'), 'utf8'), 'must-rollback')
    assert.equal(existsSync(join(clientHome, 'dsh.import-staging')), false)
    assert.equal(hasPendingLegacyImport(clientHome), false)

    // Fail on both second rename AND rollback rename -> keeps pending flag and mentions backupDir
    writePendingLegacyImport(clientHome)
    let callCount2 = 0
    await assert.rejects(
      () =>
        importLegacyData({
          userHome: home,
          clientHome,
          now: new Date(2026, 4, 3, 1, 2, 3),
          renameFn: (from, to) => {
            callCount2 += 1
            if (callCount2 >= 2) throw new Error('simulated double failure')
            renameSync(from, to)
          },
        }),
      /dsh\.backup-20260503-010203/,
    )
    assert.equal(hasPendingLegacyImport(clientHome), true)
    assert.equal(existsSync(join(clientHome, 'dsh.backup-20260503-010203', 'original.txt')), true)
  }

  // Case 6: Crash recovery + repeated import suffix -1
  {
    const home = join(scratch, 'case-crash-recovery')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const isolatedDsh = join(legacyClient, 'dsh')
    mkdirSync(isolatedDsh, { recursive: true })
    createLegacyDataTree(isolatedDsh)
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')

    const fixedNow = new Date(2026, 4, 2, 10, 0, 0)
    const preexistingBackup = join(clientHome, 'dsh.backup-20260502-100000')
    mkdirSync(preexistingBackup, { recursive: true })
    writeFileSync(join(preexistingBackup, 'before-crash.txt'), 'prior', 'utf8')
    mkdirSync(join(clientHome, 'dsh.import-staging'), { recursive: true })
    writeFileSync(join(clientHome, 'dsh.import-staging', 'partial.txt'), 'stale-staging', 'utf8')
    writePendingLegacyImport(clientHome)

    const recovered = await importLegacyData({ userHome: home, clientHome, now: fixedNow })
    assert.equal(recovered.importedData, true)
    assert.equal(recovered.backupDir, null)
    assert.equal(hasPendingLegacyImport(clientHome), false)
    assert.equal(existsSync(join(clientHome, 'dsh.import-staging')), false)
    assert.equal(existsSync(join(clientHome, 'dsh', 'partial.txt')), false)

    const repeated = await importLegacyData({ userHome: home, clientHome, now: fixedNow })
    assert.ok(repeated.backupDir?.endsWith('dsh.backup-20260502-100000-1'))
    assert.equal(listLegacyBackupDirs(clientHome).length, 2)
  }

  // Case 7: S10 settings-only migration + corrupt file fault tolerance
  {
    const home = join(scratch, 'case-settings-only')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    mkdirSync(legacyClient, { recursive: true })
    writeFileSync(
      join(legacyClient, 'settings.json'),
      JSON.stringify({ dshDataMode: 'isolated', trayIconEnabled: false }),
      'utf8',
    )
    const detected = await detectLegacyInstall(home)
    assert.ok(detected)
    assert.equal(detected.sourceMode, 'settings-only')
    assert.equal(detected.settingsOnly, true)
    assert.deepEqual(detected.candidates, [])
    assert.equal(await detectLegacyInstall(home, 'enterprise'), null)
    assert.equal(detected.sourceDataDir, null)

    await requestLegacyImport(home, clientHome, 'personal', undefined, true)
    mkdirSync(join(legacyClient, 'dsh'))
    const res = await runPendingLegacyImport({ userHome: home, clientHome, scope: 'personal', chinese: true })
    assert.equal(res.importedData, false)
    assert.equal(res.sourceDataDir, null)
    const saved = JSON.parse(readFileSync(join(clientHome, 'settings.json'), 'utf8'))
    assert.equal(saved.onboardingCompleted, true)
    assert.equal(saved.trayIconEnabled, false)

    // Corrupt settings.json + corrupt package.json + corrupt cordis.patch.yml + corrupt .credentials.yaml
    const corruptHome = join(scratch, 'case-corrupt-files')
    const corruptClient = join(corruptHome, '.dsmatrix')
    const corruptLegacy = join(corruptHome, '.bruc3van-dsh-desktop')
    const corruptDsh = join(corruptLegacy, 'dsh')
    mkdirSync(join(corruptDsh, 'profiles', 'desktop'), { recursive: true })
    writeFileSync(join(corruptLegacy, 'settings.json'), '{bad json', 'utf8')
    writeFileSync(join(corruptDsh, '.credentials.yaml'), ': [unparseable yaml', 'utf8')
    writeFileSync(join(corruptDsh, 'profiles', 'desktop', 'package.json'), '{not-json', 'utf8')
    writeFileSync(
      join(corruptDsh, 'profiles', 'desktop', 'cordis.patch.yml'),
      '# --- dsh-desktop-pro managed ---\nfoo: bar\n# --- end dsh-desktop-pro managed ---\n: [broken yaml\n',
      'utf8',
    )
    const corruptRes = await importLegacyData({ userHome: corruptHome, clientHome: corruptClient })
    assert.equal(corruptRes.importedData, true)
    assert.equal(existsSync(join(corruptClient, 'dsh', '.credentials.yaml')), true, 'unreadable credentials file is preserved safely')
    const brokenPatch = readFileSync(join(corruptClient, 'dsh', 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')
    assert.equal(brokenPatch.includes('dsh-desktop-pro managed'), false, 'managed block stripped even when YAML fails to parse')
  }

  {
    const userHome = join(scratch, 'enterprise')
    const legacy = join(userHome, '.bruc3van-dsh-desktop')
    const clientHome = join(userHome, '.dsmatrix')
    const root = join(clientHome, 'enterprise')
    const sources = [join(legacy, 'enterprise', 'dsh'), join(legacy, 'dsh'), join(userHome, '.dsh')]
    const target = join(root, 'dsh')
    const profile = join(target, 'profiles', 'desktop')
    const selected = sources[1]
    for (const [index, dir] of sources.entries()) {
      createLegacyDataTree(dir, { includeBundledMarket: false })
      writeFileSync(join(dir, 'sessions', 'origin'), String(index))
    }
    writeFileSync(join(selected, 'cordis.patch.yml'), [
      '- id: mcp-manager',
      '- id: llm-deepseek',
      '- id: dsh-desktop-pro-policy',
      '- id: user-top-plugin',
      '  enabled: true',
      `  dataPath: ${selected}/top-data`,
      '',
    ].join('\n'), 'utf8')
    const selectedProfile = join(selected, 'profiles', 'desktop')
    const oldManifest = join(selectedProfile, 'package.json')
    const manifest = JSON.parse(readFileSync(oldManifest, 'utf8'))
    const builtin = ['dsh-desktop-pro-policy', 'dsh-desktop-workbench', 'dsmatrix-policy', 'dsmatrix-workbench', 'dsh-market-pro']
    for (const name of builtin) {
      manifest.dependencies[name] = '*'
      manifest.optionalDependencies[name] = '*'
      manifest.dsh.profile.bundles.push(name)
    }
    writeFileSync(oldManifest, JSON.stringify(manifest))
    const patch = [
      '- id: llm-deepseek',
      '- name: "@deepseek-ai/dsh-plugin-manager"',
      '- insert:',
      '    - id: mcp-manager',
      '    - id: custom',
      '      config: { enabled: true }',
      '  update:',
      '    - id: agent-default-model',
      '    - id: retained',
      '- update: { name: "@deepseek-ai/dsh-llm-pi-ai" }',
    ].join('\n')
    writeFileSync(join(selectedProfile, 'cordis.patch.yml'), patch)
    writeFileSync(join(legacy, 'settings.json'), JSON.stringify({ dshDataMode: 'shared', trayIconEnabled: false }))
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'prior'), 'keep')
    await assert.rejects(replaceLegacyDirectory(root, new Date(), false), { code: 'ENOENT' })
    assert.equal(readFileSync(join(target, 'prior'), 'utf8'), 'keep')
    assert.deepEqual(listLegacyBackupDirs(root), [])
    writeFileSync(join(clientHome, 'settings.json'), '{"trayIconEnabled":true}')
    writeFileSync(join(root, 'state.json'), 'current')
    writePendingPluginReinstall(clientHome, ['personal-plugin'])
    writeRemovedLegacyPlugins(clientHome, [{ name: 'personal-removed', reason: 'install_failed' }])
    const personal = await detectLegacyInstall(userHome)
    assert.deepEqual(personal.candidates.map(c => c.kind), ['legacy-shared', 'legacy-isolated'])
    const detection = await detectLegacyInstall(userHome, 'enterprise')
    assert.equal(detection.sourceDataDir, sources[0])
    assert.deepEqual(detection.candidates.map(c => c.sourceDataDir), sources)
    assert.ok(detection.candidates.every(c => c.estimatedBytes > 0))
    const options = { userHome, clientHome, scope: 'enterprise', chinese: false }
    for (const path of [userHome, '', null, 17, selected + '/..']) {
      await assert.rejects(requestLegacyImport(userHome, clientHome, 'enterprise', { sourceDataDir: path }, false), /Invalid/)
      assert.equal(hasPendingLegacyImport(clientHome), false)
    }
    await assert.rejects(requestLegacyImport(userHome, clientHome, 'personal', { sourceDataDir: sources[0] }, false), /Invalid/)
    for (const scope of ['personal', 'enterprise']) {
      await requestLegacyImport(userHome, clientHome, scope, undefined, false)
      assert.equal(await runPendingLegacyImport({ ...options, scope: scope === 'enterprise' ? 'personal' : 'enterprise' }), null)
      assert.equal(hasPendingLegacyImport(clientHome), false)
      assert.equal(readFileSync(join(target, 'prior'), 'utf8'), 'keep')
    }
    await requestLegacyImport(userHome, clientHome, 'enterprise', { sourceDataDir: selected }, false)
    assert.equal(readPendingLegacyImport(clientHome).sourceDataDir, selected)
    assert.equal(readPendingLegacyImport(clientHome).scope, 'enterprise')
    const result = await runPendingLegacyImport(options)
    assert.equal(result.targetDshHome, target)
    assert.equal(readFileSync(join(target, 'sessions', 'origin'), 'utf8'), '1')
    assert.equal(readFileSync(join(result.backupDir, 'prior'), 'utf8'), 'keep')
    assert.deepEqual(listLegacyBackupDirs(root), [result.backupDir])
    assert.deepEqual(listLegacyBackupDirs(clientHome), [])
    assert.equal(readFileSync(join(clientHome, 'settings.json'), 'utf8'), '{"trayIconEnabled":true}')
    assert.equal(readFileSync(join(root, 'state.json'), 'utf8'), 'current')
    assert.equal(existsSync(join(root, 'settings.json')), false)
    assert.equal(existsSync(join(target, 'skills', 'managed-skill')), false)
    assert.equal(existsSync(join(target, 'skills', 'personal-skill', 'SKILL.md')), true)
    assert.equal(existsSync(join(profile, '.dsh-desktop-market.json')), false)
    assert.equal(existsSync(join(profile, '.dsmatrix-market.json')), false)
    assert.equal(existsSync(join(profile, '.dsmatrix-migrated-from-web.json')), true)
    assert.equal(existsSync(join(target, '.dsh-desktop-pro-managed.json')), false)
    assert.deepEqual(load(readFileSync(join(target, '.credentials.yaml'), 'utf8')).refs, { OPENAI_API_KEY: 'sk-personal-keep' })
    assert.deepEqual(load(readFileSync(join(target, 'cordis.patch.yml'), 'utf8')), [
      { id: 'user-top-plugin', enabled: true, dataPath: `${target}/top-data` },
    ])
    assert.deepEqual(load(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')), [
      { insert: [{ id: 'custom', config: { enabled: true } }], update: [{ id: 'retained' }] },
    ])
    const clean = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
    for (const name of builtin) assert.equal(JSON.stringify(clean).includes(name), false)
    assert.equal(clean.dependencies['third-party-plugin'], '^2.0.0')
    assert.ok(clean.dependencies['local-plugin'].includes(target))
    assert.deepEqual(readPendingPluginReinstall(root).sort(), ['local-plugin', 'other-opt', 'third-party-plugin'])
    assert.deepEqual(readPendingPluginReinstall(clientHome), ['personal-plugin'])
    assert.equal(readRemovedLegacyPlugins(clientHome)[0].name, 'personal-removed')
    assert.deepEqual(JSON.parse(readFileSync(oldManifest, 'utf8')), manifest)
    assert.equal(readFileSync(join(selectedProfile, 'cordis.patch.yml'), 'utf8'), patch)
    writeFileSync(join(selectedProfile, 'cordis.patch.yml'), '[invalid')
    await assert.rejects(importLegacyData({ ...options, selectedSourceDir: selected }), /sanitize/)
    assert.equal(existsSync(join(root, 'dsh.import-staging')), false)
    assert.equal(readFileSync(join(target, 'sessions', 'origin'), 'utf8'), '1')
    await requestLegacyImport(userHome, clientHome, 'enterprise', { sourceDataDir: selected }, false)
    renameSync(selected, join(legacy, 'moved'))
    await assert.rejects(runPendingLegacyImport(options), /Invalid/)
    assert.equal(readFileSync(join(target, 'sessions', 'origin'), 'utf8'), '1')
  }


  // Case 8: Issue 1 — records-only and mixed .credentials.yaml documents (enterprise strips account/device/session records, keeps user-owned records).
  {
    const home = join(scratch, 'case-enterprise-records-only')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    writeFileSync(join(source, '.credentials.yaml'), [
      'version: 1',
      'records:',
      '  deepseek-account-platform/default:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      token: legacy-account-grant-token',
      '      issuer: https://old-enterprise.example',
      '  deepseek-account-platform/device:',
      '    kind: grant',
      '    payload:',
      '      id: 11111111-1111-4111-8111-111111111111',
      '  client-connection/browser-session:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      secret: legacy-browser-session-secret',
      '  client-remote-connection/browser-session:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      secret: legacy-remote-session-secret',
      '  client-remote-connection/device-credentials-0123456789abcdef:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      cookies: {}',
      '  host-authentication-token/device-credentials-0123456789abcdef:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      maxLifetimeMs: 0',
      '      credentials: {}',
      '  llm-pi-ai/deepseek:',
      '    kind: api-key',
      '    key: sk-user-llm-key',
      '  mcp-client/weather-server:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      type: mcp-oauth-grant',
      '      tokens:',
      '        access_token: user-mcp-token',
      '',
    ].join('\n'), 'utf8')

    const res = await importLegacyData({ userHome: home, clientHome, scope: 'enterprise', chinese: false })
    assert.equal(res.importedData, true, 'records-only credentials document is accepted in enterprise scope')
    const credText = readFileSync(join(clientHome, 'enterprise', 'dsh', '.credentials.yaml'), 'utf8')
    const credDoc = load(credText)
    assert.equal(credDoc.version, 1)
    assert.equal(Object.hasOwn(credDoc, 'refs'), false, 'records-only document gains no synthetic refs section')
    assert.deepEqual(Object.keys(credDoc.records).sort(), ['llm-pi-ai/deepseek', 'mcp-client/weather-server'])
    assert.equal(credDoc.records['llm-pi-ai/deepseek'].key, 'sk-user-llm-key')
    assert.equal(credDoc.records['mcp-client/weather-server'].payload.tokens.access_token, 'user-mcp-token')
    for (const removed of [
      'legacy-account-grant-token',
      'legacy-browser-session-secret',
      'legacy-remote-session-secret',
      '11111111-1111-4111-8111-111111111111',
      'deepseek-account-platform',
      'client-connection/browser-session',
      'client-remote-connection/',
      'host-authentication-token/',
    ]) {
      assert.equal(credText.includes(removed), false, 'enterprise credentials must not retain ' + removed)
    }
  }

  {
    // Mixed refs + records: managed refs and account records go, user refs and user records stay.
    const home = join(scratch, 'case-enterprise-records-mixed')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    writeFileSync(join(source, '.credentials.yaml'), [
      'version: 1',
      'refs:',
      '  OPENAI_API_KEY: sk-personal-keep',
      '  DSH_ORG_GATEWAY_KEY: sk-org-drop',
      '  MANAGED_CORP_TOKEN: tok-drop',
      'records:',
      '  deepseek-account-platform/default:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      token: legacy-account-grant-token',
      '      issuer: https://old-enterprise.example',
      '  llm-pi-ai/anthropic:',
      '    kind: api-key',
      '    key: sk-user-anthropic',
      '  mcp-client/calendar:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      type: mcp-oauth-grant',
      '      tokens:',
      '        access_token: user-calendar-token',
      '',
    ].join('\n'), 'utf8')
    const res = await importLegacyData({ userHome: home, clientHome, scope: 'enterprise', chinese: false })
    assert.equal(res.importedData, true)
    const credText = readFileSync(join(clientHome, 'enterprise', 'dsh', '.credentials.yaml'), 'utf8')
    const credDoc = load(credText)
    assert.deepEqual(credDoc.refs, { OPENAI_API_KEY: 'sk-personal-keep' })
    assert.deepEqual(Object.keys(credDoc.records).sort(), ['llm-pi-ai/anthropic', 'mcp-client/calendar'])
    assert.equal(credText.includes('sk-org-drop'), false)
    assert.equal(credText.includes('tok-drop'), false)
    assert.equal(credText.includes('legacy-account-grant-token'), false)
  }

  {
    // Personal scope keeps records (including account and browser-session ones) while stripping managed refs.
    const home = join(scratch, 'case-personal-records')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    writeFileSync(join(source, '.credentials.yaml'), [
      'version: 1',
      'refs:',
      '  OPENAI_API_KEY: sk-personal-keep',
      '  DSH_ORG_GATEWAY_KEY: sk-org-drop',
      'records:',
      '  deepseek-account-platform/default:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      token: legacy-account-grant-token',
      '      issuer: https://old-enterprise.example',
      '  client-connection/browser-session:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      secret: legacy-browser-session-secret',
      '  llm-pi-ai/anthropic:',
      '    kind: api-key',
      '    key: sk-user-anthropic',
      '',
    ].join('\n'), 'utf8')
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')
    const res = await importLegacyData({ userHome: home, clientHome })
    assert.equal(res.importedData, true)
    const credDoc = load(readFileSync(join(clientHome, 'dsh', '.credentials.yaml'), 'utf8'))
    assert.deepEqual(credDoc.refs, { OPENAI_API_KEY: 'sk-personal-keep' })
    assert.deepEqual(Object.keys(credDoc.records).sort(), [
      'client-connection/browser-session',
      'deepseek-account-platform/default',
      'llm-pi-ai/anthropic',
    ], 'personal scope keeps user and account records untouched')
    assert.equal(credDoc.records['deepseek-account-platform/default'].payload.token, 'legacy-account-grant-token')
  }

  {
    // Malformed credentials still fail closed in enterprise scope, leaving the live target untouched.
    const home = join(scratch, 'case-enterprise-invalid-credentials')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    const targetDsh = join(clientHome, 'enterprise', 'dsh')
    mkdirSync(targetDsh, { recursive: true })
    writeFileSync(join(targetDsh, 'live-sentinel.txt'), 'live-untouched', 'utf8')

    const invalidDocuments = [
      ': [unparseable yaml',
      '- just\n- a list',
      'version: 1\nrefs:\n  - not-a-mapping',
      'version: 1\nrecords: not-a-mapping',
      'version: 1\nrecords:\n  deepseek-account-platform/default: not-a-mapping',
      'version: 1\nrecords:\n  deepseek-account-platform/default:\n    kind: unsupported-kind',
      'version: 1\nrefs:\n  OPENAI_API_KEY: 17',
      'version: 2\nrefs:\n  OPENAI_API_KEY: sk-x',
    ]
    for (const document of invalidDocuments) {
      writeFileSync(join(source, '.credentials.yaml'), document, 'utf8')
      await assert.rejects(
        () => importLegacyData({ userHome: home, clientHome, scope: 'enterprise', chinese: false }),
        /Could not sanitize legacy credentials/,
        'enterprise import must reject invalid credentials: ' + JSON.stringify(document),
      )
      assert.equal(existsSync(join(clientHome, 'enterprise', 'dsh.import-staging')), false)
      assert.equal(readFileSync(join(targetDsh, 'live-sentinel.txt'), 'utf8'), 'live-untouched')
    }

    // Personal scope keeps an invalid document instead of aborting the whole import.
    const personalHome = join(scratch, 'case-personal-invalid-credentials')
    const personalClient = join(personalHome, '.dsmatrix')
    const personalLegacy = join(personalHome, '.bruc3van-dsh-desktop')
    const personalSource = join(personalLegacy, 'dsh')
    mkdirSync(personalSource, { recursive: true })
    createLegacyDataTree(personalSource, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    writeFileSync(join(personalLegacy, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')
    const invalidDocument = '- just\n- a list\n'
    writeFileSync(join(personalSource, '.credentials.yaml'), invalidDocument, 'utf8')
    const personalLogs = []
    const personalRes = await importLegacyData({ userHome: personalHome, clientHome: personalClient, log: line => personalLogs.push(line) })
    assert.equal(personalRes.importedData, true)
    assert.equal(readFileSync(join(personalClient, 'dsh', '.credentials.yaml'), 'utf8'), invalidDocument, 'personal import preserves an invalid credentials document')
    assert.ok(personalLogs.some(line => line.includes('preserved unreadable .credentials.yaml')))
  }

  // Case 9: Issue 4 — internal root-level and profiles-level symlinks migrate with rewritten targets.
  {
    const home = join(scratch, 'case-internal-symlinks')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')

    const dirLink = process.platform === 'win32' ? 'junction' : 'dir'
    symlinkSync(join(source, 'sessions'), join(source, 'linked-sessions'), dirLink)
    mkdirSync(join(source, 'shared-skills', 'linked-skill'), { recursive: true })
    writeFileSync(join(source, 'shared-skills', 'linked-skill', 'SKILL.md'), '# Linked skill\n', 'utf8')
    symlinkSync(join(source, 'shared-skills'), join(source, 'linked-skills'), dirLink)
    symlinkSync(join(source, 'profiles', 'cli'), join(source, 'profiles', 'cli-alias'), dirLink)
    symlinkSync(join(source, 'shared-skills'), join(source, 'profiles', 'desktop', 'linked-skills'), dirLink)
    mkdirSync(join(source, 'shared-managed'), { recursive: true })
    writeFileSync(join(source, 'shared-managed', 'SKILL.md'), '# Managed via skill link\n', 'utf8')
    writeFileSync(join(source, 'shared-managed', '.dsh-desktop-pro-managed'), '1\n', 'utf8')
    symlinkSync(join(source, 'shared-managed'), join(source, 'skills', 'linked-managed'), dirLink)

    const outside = join(home, 'outside-internal-links')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'SKILL.md'), 'outside')
    symlinkSync(outside, join(source, 'outside-root-link'), dirLink)
    symlinkSync(outside, join(source, 'profiles', 'outside-profile-link'), dirLink)

    const logs = []
    const res = await importLegacyData({ userHome: home, clientHome, log: line => logs.push(line) })
    assert.equal(res.importedData, true)
    const targetDsh = join(clientHome, 'dsh')

    const expectedLinks = [
      ['linked-sessions', join('sessions')],
      ['linked-skills', join('shared-skills')],
      [join('profiles', 'cli-alias'), join('profiles', 'cli')],
      [join('profiles', 'desktop', 'linked-skills'), join('shared-skills')],
    ]
    for (const [name, expected] of expectedLinks) {
      const linkPath = join(targetDsh, name)
      assert.equal(lstatSync(linkPath).isSymbolicLink(), true, name + ' must migrate as a link')
      assert.equal(resolve(readlinkSync(linkPath)), join(targetDsh, expected), name + ' target must be rewritten to the new data home')
    }
    assert.equal(readFileSync(join(targetDsh, 'linked-sessions', 'chat-1.json'), 'utf8'), '{"messages":[]}\n')
    assert.equal(readFileSync(join(targetDsh, 'linked-skills', 'linked-skill', 'SKILL.md'), 'utf8'), '# Linked skill\n')
    assert.equal(existsSync(join(targetDsh, 'profiles', 'cli-alias', 'package.json')), true)
    assert.equal(readFileSync(join(targetDsh, 'profiles', 'desktop', 'linked-skills', 'linked-skill', 'SKILL.md'), 'utf8'), '# Linked skill\n')
    assert.equal(existsSync(join(targetDsh, 'skills', 'linked-managed')), false, 'a managed skill reached through an internal link must be removed')
    for (const skipped of ['outside-root-link', join('profiles', 'outside-profile-link')]) {
      assert.equal(existsSync(join(targetDsh, skipped)), false, skipped + ' must stay skipped')
      assert.ok(logs.some(line => line.includes(join(source, skipped))), 'skip log must name ' + skipped)
    }
    assert.equal(readFileSync(join(outside, 'SKILL.md'), 'utf8'), 'outside')
  }

  // Case 10: Issue 4 — internal links in staging never let sanitization mutate the live target before the swap.
  {
    const home = join(scratch, 'case-enterprise-link-safety')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    const liveTarget = join(clientHome, 'enterprise', 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: true, includeThirdPartyPlugin: false })
    writeFileSync(join(source, '.credentials.yaml'), [
      'version: 1',
      'refs:',
      '  OPENAI_API_KEY: sk-personal-keep',
      '  DSH_ORG_GATEWAY_KEY: sk-org-drop',
      'records:',
      '  deepseek-account-platform/default:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      token: legacy-account-grant-token',
      '      issuer: https://old-enterprise.example',
      '  llm-pi-ai/anthropic:',
      '    kind: api-key',
      '    key: sk-user-anthropic',
      '',
    ].join('\n'), 'utf8')

    // Keep a user patch row with a source path so enterprise sanitization through the link is observable.
    writeFileSync(
      join(source, 'profiles', 'desktop', 'cordis.patch.yml'),
      readFileSync(join(source, 'profiles', 'desktop', 'cordis.patch.yml'), 'utf8')
        + '- id: user-desktop-entry\n  dataPath: ' + source + '/user-desktop-data\n',
      'utf8',
    )

    // Root-level junctions now migrate; their targets live inside the source.
    renameSync(join(source, 'profiles'), join(source, 'profiles-real'))
    renameSync(join(source, 'skills'), join(source, 'skills-real'))
    const dirLink = process.platform === 'win32' ? 'junction' : 'dir'
    symlinkSync(join(source, 'profiles-real'), join(source, 'profiles'), dirLink)
    symlinkSync(join(source, 'skills-real'), join(source, 'skills'), dirLink)

    // Seed the live target at the paths a link-following sanitizer would rewrite through staging links.
    const liveProfilePkg = JSON.stringify({ name: 'live-sentinel-profile', dependencies: { 'live-only': '1.0.0' } }) + '\n'
    const liveProfilePatch = '# live-sentinel-patch\n- id: live-only\n  marker: live-sentinel\n'
    const liveSkill = 'live sentinel skill\n'
    const liveCredential = 'version: 1\nrefs:\n  LIVE_SENTINEL: live-keep\n'
    mkdirSync(join(liveTarget, 'profiles-real', 'desktop'), { recursive: true })
    writeFileSync(join(liveTarget, 'profiles-real', 'desktop', 'package.json'), liveProfilePkg, 'utf8')
    writeFileSync(join(liveTarget, 'profiles-real', 'desktop', 'cordis.patch.yml'), liveProfilePatch, 'utf8')
    mkdirSync(join(liveTarget, 'skills-real', 'managed-skill'), { recursive: true })
    writeFileSync(join(liveTarget, 'skills-real', 'managed-skill', 'SKILL.md'), liveSkill, 'utf8')
    writeFileSync(join(liveTarget, 'skills-real', 'managed-skill', '.dsh-desktop-pro-managed'), '1\n', 'utf8')
    writeFileSync(join(liveTarget, '.credentials.yaml'), liveCredential, 'utf8')

    const snapshotBeforeSwap = {}
    let snapshotted = false
    const res = await importLegacyData({
      userHome: home,
      clientHome,
      scope: 'enterprise',
      chinese: false,
      renameFn: async (from, to) => {
        if (!snapshotted) {
          snapshotted = true
          const snapshot = (path) => existsSync(path) ? readFileSync(path, 'utf8') : '<missing before swap>'
          snapshotBeforeSwap.profilePkg = snapshot(join(liveTarget, 'profiles-real', 'desktop', 'package.json'))
          snapshotBeforeSwap.profilePatch = snapshot(join(liveTarget, 'profiles-real', 'desktop', 'cordis.patch.yml'))
          snapshotBeforeSwap.skill = snapshot(join(liveTarget, 'skills-real', 'managed-skill', 'SKILL.md'))
          snapshotBeforeSwap.credential = snapshot(join(liveTarget, '.credentials.yaml'))
        }
        renameSync(from, to)
      },
    })
    assert.equal(snapshotted, true)
    assert.deepEqual(snapshotBeforeSwap, {
      profilePkg: liveProfilePkg,
      profilePatch: liveProfilePatch,
      skill: liveSkill,
      credential: liveCredential,
    }, 'sanitization must not mutate the live target before the atomic swap')

    const targetDsh = join(clientHome, 'enterprise', 'dsh')
    assert.equal(lstatSync(join(targetDsh, 'profiles')).isSymbolicLink(), true)
    assert.equal(resolve(readlinkSync(join(targetDsh, 'profiles'))), join(targetDsh, 'profiles-real'))
    assert.equal(lstatSync(join(targetDsh, 'skills')).isSymbolicLink(), true)
    assert.equal(resolve(readlinkSync(join(targetDsh, 'skills'))), join(targetDsh, 'skills-real'))
    assert.equal(existsSync(join(targetDsh, 'skills-real', 'managed-skill')), false, 'managed skill behind the internal link is removed from staging only')
    assert.equal(existsSync(join(targetDsh, 'skills-real', 'personal-skill', 'SKILL.md')), true)
    const sanitizedPkg = JSON.parse(readFileSync(join(targetDsh, 'profiles-real', 'desktop', 'package.json'), 'utf8'))
    assert.equal(sanitizedPkg.name, 'dsh-desktop-profile')
    assert.equal(JSON.stringify(sanitizedPkg).includes('dsh-market-pro'), false, 'profile manifest reached through the link is sanitized')
    const sanitizedPatch = readFileSync(join(targetDsh, 'profiles-real', 'desktop', 'cordis.patch.yml'), 'utf8')
    assert.equal(sanitizedPatch.includes('managed-entry'), false)
    assert.equal(sanitizedPatch.includes('live-sentinel'), false)
    assert.equal(sanitizedPatch.includes('user-desktop-entry'), true)
    assert.equal(sanitizedPatch.includes(targetDsh + '/user-desktop-data'), true)
    const sanitizedCreds = load(readFileSync(join(targetDsh, '.credentials.yaml'), 'utf8'))
    assert.deepEqual(sanitizedCreds.refs, { OPENAI_API_KEY: 'sk-personal-keep' })
    assert.deepEqual(Object.keys(sanitizedCreds.records).sort(), ['llm-pi-ai/anthropic'])
    assert.ok(res.backupDir)
    assert.equal(readFileSync(join(res.backupDir, 'profiles-real', 'desktop', 'package.json'), 'utf8'), liveProfilePkg)
  }

  // File symlinks cannot be created without extra privilege on some Windows hosts; cover them where available.
  let supportsFileSymlinks = false
  try {
    const probeTarget = join(scratch, 'file-link-probe-target')
    writeFileSync(probeTarget, 'probe', 'utf8')
    symlinkSync(probeTarget, join(scratch, 'file-link-probe-link'), 'file')
    supportsFileSymlinks = true
  } catch {
    supportsFileSymlinks = false
  }
  if (supportsFileSymlinks) {
    const home = join(scratch, 'case-enterprise-file-link-safety')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    const liveTarget = join(clientHome, 'enterprise', 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    writeFileSync(join(source, '.credentials.yaml'), [
      'version: 1',
      'refs:',
      '  OPENAI_API_KEY: sk-personal-keep',
      '  DSH_ORG_GATEWAY_KEY: sk-org-drop',
      'records:',
      '  deepseek-account-platform/default:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      token: legacy-account-grant-token',
      '      issuer: https://old-enterprise.example',
      '  llm-pi-ai/anthropic:',
      '    kind: api-key',
      '    key: sk-user-anthropic',
      '',
    ].join('\n'), 'utf8')
    mkdirSync(join(source, 'linked-data'), { recursive: true })
    renameSync(join(source, '.credentials.yaml'), join(source, 'linked-data', 'credentials.yaml'))
    renameSync(join(source, 'cordis.patch.yml'), join(source, 'linked-data', 'cordis.patch.yml'))
    symlinkSync(join(source, 'linked-data', 'credentials.yaml'), join(source, '.credentials.yaml'), 'file')
    symlinkSync(join(source, 'linked-data', 'cordis.patch.yml'), join(source, 'cordis.patch.yml'), 'file')

    // Seed the live target with the paths the final-target link rewrite would resolve to.
    const liveCredential = 'version: 1\nrefs:\n  LIVE_SENTINEL: live-keep\n'
    const livePatch = '# live-sentinel-patch\n- id: live-only\n'
    mkdirSync(join(liveTarget, 'linked-data'), { recursive: true })
    writeFileSync(join(liveTarget, 'linked-data', 'credentials.yaml'), liveCredential, 'utf8')
    writeFileSync(join(liveTarget, 'linked-data', 'cordis.patch.yml'), livePatch, 'utf8')

    let snapshotBeforeSwap = null
    const res = await importLegacyData({
      userHome: home,
      clientHome,
      scope: 'enterprise',
      chinese: false,
      renameFn: async (from, to) => {
        if (snapshotBeforeSwap === null) {
          snapshotBeforeSwap = {
            credential: readFileSync(join(liveTarget, 'linked-data', 'credentials.yaml'), 'utf8'),
            patch: readFileSync(join(liveTarget, 'linked-data', 'cordis.patch.yml'), 'utf8'),
          }
        }
        renameSync(from, to)
      },
    })
    assert.deepEqual(snapshotBeforeSwap, { credential: liveCredential, patch: livePatch })
    const targetDsh = join(clientHome, 'enterprise', 'dsh')
    assert.equal(lstatSync(join(targetDsh, '.credentials.yaml')).isSymbolicLink(), true, 'root credentials symlink keeps its semantics')
    assert.equal(resolve(readlinkSync(join(targetDsh, '.credentials.yaml'))), join(targetDsh, 'linked-data', 'credentials.yaml'))
    assert.equal(lstatSync(join(targetDsh, 'cordis.patch.yml')).isSymbolicLink(), true, 'root patch symlink keeps its semantics')
    assert.equal(resolve(readlinkSync(join(targetDsh, 'cordis.patch.yml'))), join(targetDsh, 'linked-data', 'cordis.patch.yml'))
    const credsAfter = load(readFileSync(join(targetDsh, 'linked-data', 'credentials.yaml'), 'utf8'))
    assert.deepEqual(credsAfter.refs, { OPENAI_API_KEY: 'sk-personal-keep' })
    assert.deepEqual(Object.keys(credsAfter.records).sort(), ['llm-pi-ai/anthropic'])
    const patchAfter = readFileSync(join(targetDsh, 'linked-data', 'cordis.patch.yml'), 'utf8')
    assert.equal(patchAfter.includes('dsh-desktop-pro managed'), false)
    assert.equal(patchAfter.includes(targetDsh + '/top-data'), true)
    assert.ok(res.backupDir)
  }

  {
    const root = join(scratch, 'plugin-policy')
    const profile = join(root, 'dsh', 'profiles', 'desktop')
    const file = join(profile, 'package.json')
    const names = ['@acme/blocked', 'required-one', 'minimum', 'seeded', 'missing-test-plugin', '@vendor/foo']
    mkdirSync(join(profile, 'node_modules', '@acme', 'blocked'), { recursive: true })
    writeFileSync(file, JSON.stringify({
      name: 'import-test', private: true,
      dependencies: Object.fromEntries(names.map(name => [name, '1.0.0'])),
      optionalDependencies: { '@acme/blocked': '1.0.0' },
      dsh: { profile: { bundles: names } },
    }))
    const addon = { name: 'available-test-plugin', version: '1.0.0' }
    mkdirSync(join(root, 'package'))
    writeFileSync(join(root, 'package', 'package.json'), JSON.stringify(addon))
    await promisify(execFile)('tar', ['-czf', 'addon.tgz', 'package'], { cwd: root })
    const archive = readFileSync(join(root, 'addon.tgz'))
    const requests = []
    const server = createServer((req, res) => {
      requests.push(req.url)
      if (req.url === '/fallback/available-test-plugin') {
        res.setHeader('Content-Type', 'application/json')
        const dist = { tarball: registry + '/fallback/addon.tgz', integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64') }
        res.end(JSON.stringify({
          name: addon.name, 'dist-tags': { latest: addon.version }, versions: { [addon.version]: { ...addon, dist } },
          time: { [addon.version]: '2025-01-01T00:00:00.000Z' },
        }))
        return
      }
      if (req.url === '/fallback/addon.tgz') {
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end(archive)
        return
      }
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end('{"error":"Not found"}')
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const registry = 'http://127.0.0.1:' + server.address().port
    const state = { plugins: {
      registry: registry + '/main/', fallbackRegistries: [registry + '/fallback/'],
      blocked: ['@acme/blocked', 'foo'],
      required: [
        { name: 'required-one' }, { name: 'minimum', policy: 'min' }, { name: 'seeded', policy: 'seed' },
        { name: addon.name, spec: addon.name + '@1.0.0', policy: 'manual' },
      ],
    } }
    const attempted = []
    const run = async (args, home, env) => {
      assert.equal(home, join(root, 'dsh'))
      assert.deepEqual(args.slice(0, 4), ['plugin', '--profile', 'desktop', 'install'])
      assert.ok(args.includes('--registry=' + env.npm_config_registry))
      assert.ok(args.includes('--fetch-retries=0'))
      assert.ok(env.npm_config_registry === registry || env.npm_config_registry.startsWith(registry + '/'))
      attempted.push(env.npm_config_registry)
      const exec = promisify(execFile)
      const cli = process.env.npm_execpath
      assert.ok(cli && /pnpm/i.test(cli), 'Run with pnpm run check:legacy-import')
      try {
        const result = await exec(process.execPath, [cli, ...args.slice(3), '--ignore-scripts', '--no-frozen-lockfile'], {
          cwd: profile, env: { ...process.env, ...env, CI: 'true', NO_PROXY: '127.0.0.1' }, timeout: 30000,
        })
        return { ok: true, output: result.stdout + result.stderr }
      } catch (error) {
        return { ok: false, output: error.stdout + error.stderr }
      }
    }
    try {
      writePendingPluginReinstall(root, names)
      prepareLegacyPlugins(root)
      assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).dependencies, {})
      await reinstallLegacyPlugins(root, state, ['https://registry.npmjs.org/'], run)
      assert.ok(requests.some(url => decodeURIComponent(url).includes('/@vendor/foo')), 'blocking foo must allow @vendor/foo')
      assert.deepEqual(attempted, [state.plugins.registry, ...state.plugins.fallbackRegistries, state.plugins.registry, ...state.plugins.fallbackRegistries])
      assert.ok(requests.some(url => url.includes('/main/missing-test-plugin')))
      assert.ok(requests.some(url => url.includes('/fallback/missing-test-plugin')))
      assert.ok(requests.every(url => !/blocked|required-one|minimum|seeded/.test(url)))
      assert.deepEqual(readPendingPluginReinstall(root), [])
      assert.deepEqual(readRemovedLegacyPlugins(root), [
        { name: '@acme/blocked', reason: 'blocked' }, { name: 'missing-test-plugin', reason: 'install_failed' },
        { name: '@vendor/foo', reason: 'install_failed' },
      ])
      assert.equal(existsSync(join(profile, 'node_modules', '@acme', 'blocked')), false)
      const after = JSON.parse(readFileSync(file, 'utf8'))
      assert.deepEqual(after.dependencies, {})
      assert.deepEqual(after.optionalDependencies, {})
      assert.deepEqual(after.dsh.profile.bundles, [])
      attempted.length = 0
      after.dependencies[addon.name] = '^' + addon.version
      after.dsh.profile.bundles.push(addon.name)
      writeFileSync(file, JSON.stringify(after))
      writePendingPluginReinstall(root, [addon.name])
      prepareLegacyPlugins(root)
      await reinstallLegacyPlugins(root, state, [], run)
      assert.deepEqual(attempted, [registry + '/main/', registry + '/fallback/'], 'previously installed manual plugins must use organisation registries')
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).dependencies[addon.name], '^' + addon.version)
      assert.ok(readRemovedLegacyPlugins(root).every(entry => entry.name !== addon.name))
      assert.equal(JSON.parse(readFileSync(join(profile, 'node_modules', addon.name, 'package.json'), 'utf8')).version, addon.version)
      assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).dsh.profile.bundles, [addon.name])
      assert.deepEqual(readPendingPluginReinstall(root), [])
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
    attempted.length = 0
    const offline = ['offline-test-plugin', 'offline-test-plugin-2']
    writePendingPluginReinstall(root, [...offline, 'denied-offline', 'auto-offline'])
    prepareLegacyPlugins(root)
    await reinstallLegacyPlugins(root, { plugins: {
      registry, fallbackRegistries: [], blocked: ['denied-offline'], required: [{ name: 'auto-offline', policy: 'exact' }],
    } }, ['https://registry.npmjs.org/'], run)
    assert.deepEqual(attempted, [registry])
    assert.deepEqual(readPendingPluginReinstall(root), offline)
    assert.deepEqual(readRemovedLegacyPlugins(root).at(-1), { name: 'denied-offline', reason: 'blocked' })
  }

  // Case 11: Issue 3 — a deferred reinstall puts detached declarations back and keeps managed-sync changes.
  {
    const root = join(scratch, 'plugin-restore-deferred')
    const profile = join(root, 'dsh', 'profiles', 'desktop')
    const file = join(profile, 'package.json')
    mkdirSync(profile, { recursive: true })
    writeFileSync(file, JSON.stringify({
      name: 'restore-test', private: true,
      dependencies: { 'third-party-plugin': '^2.0.0', 'required-one': '1.0.0' },
      optionalDependencies: { 'local-plugin': 'file:./local.tgz' },
      dsh: { profile: { bundles: ['third-party-plugin', 'local-plugin', 'required-one'] } },
    }))
    writePendingPluginReinstall(root, ['third-party-plugin', 'local-plugin'])
    prepareLegacyPlugins(root)
    const detached = JSON.parse(readFileSync(file, 'utf8'))
    assert.deepEqual(detached.dependencies, { 'required-one': '1.0.0' }, 'prepare isolates pending dependencies')
    assert.deepEqual(detached.optionalDependencies, {})
    assert.deepEqual(detached.dsh.profile.bundles, ['required-one'])

    // afterRuntimeReady may add a managed plugin while pending declarations are detached.
    detached.dependencies['added-by-managed-sync'] = '1.2.3'
    detached.dsh.profile.bundles.push('added-by-managed-sync')
    writeFileSync(file, JSON.stringify(detached))
    restorePendingLegacyPlugins(root)
    const restored = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(restored.dependencies['third-party-plugin'], '^2.0.0')
    assert.equal(restored.dependencies['added-by-managed-sync'], '1.2.3')
    assert.equal(restored.optionalDependencies['local-plugin'], 'file:./local.tgz')
    assert.equal(restored.dsh.profile.bundles.filter(name => name === 'third-party-plugin').length, 1)
    assert.equal(restored.dsh.profile.bundles.filter(name => name === 'local-plugin').length, 1)
    assert.ok(restored.dsh.profile.bundles.includes('required-one'))
    assert.ok(restored.dsh.profile.bundles.includes('added-by-managed-sync'))
    assert.deepEqual(readPendingPluginReinstall(root), ['third-party-plugin', 'local-plugin'], 'restore preserves the retry queue')

    // A same-name declaration added by managed sync wins over the captured legacy spec; its bundle row still returns.
    writePendingPluginReinstall(root, ['third-party-plugin'])
    prepareLegacyPlugins(root)
    const managed = JSON.parse(readFileSync(file, 'utf8'))
    managed.dependencies['third-party-plugin'] = '9.9.9'
    writeFileSync(file, JSON.stringify(managed))
    restorePendingLegacyPlugins(root)
    const merged = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(merged.dependencies['third-party-plugin'], '9.9.9', 'managed declaration must not be overwritten')
    assert.ok(merged.dsh.profile.bundles.includes('third-party-plugin'))
  }

  // Case 12: Personal mode imports shared ~/.dsh containing only profiles/web and queues third-party plugins.
  {
    const home = join(scratch, 'case-personal-web-only')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const sharedDsh = join(home, '.dsh')
    const webDir = join(sharedDsh, 'profiles', 'web')
    mkdirSync(join(webDir, 'node_modules', 'web-third-party-plugin'), { recursive: true })
    writeFileSync(join(webDir, 'node_modules', 'web-third-party-plugin', 'index.js'), 'skip', 'utf8')
    mkdirSync(join(webDir, 'plugin-data'), { recursive: true })
    writeFileSync(join(webDir, 'plugin-data', 'state.lock'), 'keep\n', 'utf8')
    writeFileSync(join(webDir, 'runtime.lock'), '2147483647\n', 'utf8')
    writeFileSync(join(webDir, 'package-lock.json'), '{"lockfileVersion":3}\n', 'utf8')
    writeFileSync(join(webDir, 'yarn.lock'), '# yarn\n', 'utf8')
    writeFileSync(join(webDir, 'package.json'), JSON.stringify({
      name: 'web-profile',
      dependencies: {
        'web-third-party-plugin': '^1.0.0',
        'dsh-market-pro': '^1.2.0',
      },
      dsh: {
        profile: {
          bundles: ['web-third-party-plugin', 'dsh-market-pro'],
        },
      },
    }), 'utf8')
    mkdirSync(legacyClient, { recursive: true })
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'shared' }), 'utf8')

    const res = await importLegacyData({ userHome: home, clientHome })
    assert.equal(res.importedData, true)
    assert.deepEqual(res.pendingPluginReinstalls, ['web-third-party-plugin'])
    assert.deepEqual(readPendingPluginReinstall(clientHome), ['web-third-party-plugin'])

    const desktopDir = join(clientHome, 'dsh', 'profiles', 'desktop')
    assert.equal(existsSync(join(desktopDir, '.dsmatrix-migrated-from-web.json')), true)
    assert.equal(existsSync(join(desktopDir, 'runtime.lock')), false)
    assert.equal(existsSync(join(desktopDir, 'package-lock.json')), false)
    assert.equal(existsSync(join(desktopDir, 'yarn.lock')), false)
    assert.equal(existsSync(join(desktopDir, 'plugin-data', 'state.lock')), true, 'nested plugin-data *.lock must be preserved')
    const desktopPkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8'))
    assert.equal(desktopPkg.dependencies['web-third-party-plugin'], '^1.0.0')
    assert.equal(desktopPkg.dependencies['dsh-market-pro'], undefined)
    assert.equal(desktopPkg.dsh.profile.bundles.includes('@deepseek-ai/dsh-base'), true)
    assert.equal(desktopPkg.dsh.profile.bundles.includes('@deepseek-ai/dsh-web-app'), true)
    assert.equal(desktopPkg.dsh.profile.bundles.includes('@deepseek-ai/dsh-desktop-host'), true)
    assert.equal(desktopPkg.dsh.profile.bundles.includes('web-third-party-plugin'), true)
    assert.equal(desktopPkg.dsh.profile.bundles.includes('dsh-market-pro'), false)
  }

  // Case 13: Mixed 404 + unreachable fallback keeps partial_offline plugin in retry queue and lets healthy main-registry plugins install.
  {
    const root = join(scratch, 'plugin-mixed-registry-failures')
    const profile = join(root, 'dsh', 'profiles', 'desktop')
    const file = join(profile, 'package.json')
    mkdirSync(profile, { recursive: true })
    const addon = { name: 'available-on-main', version: '1.0.0' }
    mkdirSync(join(root, 'package'))
    writeFileSync(join(root, 'package', 'package.json'), JSON.stringify(addon))
    await promisify(execFile)('tar', ['-czf', 'addon-main.tgz', 'package'], { cwd: root })
    const archive = readFileSync(join(root, 'addon-main.tgz'))
    const mainServer = createServer((req, res) => {
      if (req.url === '/available-on-main') {
        res.setHeader('Content-Type', 'application/json')
        const dist = { tarball: mainUrl + '/addon-main.tgz', integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64') }
        res.end(JSON.stringify({
          name: addon.name, 'dist-tags': { latest: addon.version }, versions: { [addon.version]: { ...addon, dist } },
          time: { [addon.version]: '2025-01-01T00:00:00.000Z' },
        }))
        return
      }
      if (req.url === '/addon-main.tgz') {
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end(archive)
        return
      }
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end('{"error":"Not found"}')
    })
    const deadServer = createServer()
    await new Promise(resolve => mainServer.listen(0, '127.0.0.1', resolve))
    await new Promise(resolve => deadServer.listen(0, '127.0.0.1', resolve))
    const mainUrl = 'http://127.0.0.1:' + mainServer.address().port
    const deadUrl = 'http://127.0.0.1:' + deadServer.address().port
    await new Promise(resolve => deadServer.close(resolve))

    const run = async (args, home, env) => {
      const exec = promisify(execFile)
      const cli = process.env.npm_execpath
      assert.ok(cli && /pnpm/i.test(cli), 'Run with pnpm run check:legacy-import')
      try {
        const result = await exec(process.execPath, [cli, ...args.slice(3), '--ignore-scripts', '--no-frozen-lockfile'], {
          cwd: profile, env: { ...process.env, ...env, CI: 'true', NO_PROXY: '127.0.0.1' }, timeout: 30000,
        })
        return { ok: true, output: result.stdout + result.stderr }
      } catch (error) {
        return { ok: false, output: error.stdout + error.stderr }
      }
    }

    try {
      writeFileSync(file, JSON.stringify({
        name: 'mixed-registry-test',
        private: true,
        dependencies: {
          'partial-offline-plugin': '^1.0.0',
          'available-on-main': '^1.0.0',
        },
        dsh: { profile: { bundles: ['partial-offline-plugin', 'available-on-main'] } },
      }))
      writePendingPluginReinstall(root, ['partial-offline-plugin', 'available-on-main'])
      assert.equal(prepareLegacyPlugins(root), true)
      await reinstallLegacyPlugins(root, { plugins: { registry: mainUrl, fallbackRegistries: [deadUrl] } }, [], run)

      assert.deepEqual(readPendingPluginReinstall(root), ['partial-offline-plugin'])
      assert.deepEqual(readRemovedLegacyPlugins(root), [])
      assert.equal(JSON.parse(readFileSync(join(profile, 'node_modules', 'available-on-main', 'package.json'), 'utf8')).version, '1.0.0')
    } finally {
      await new Promise(resolve => mainServer.close(resolve))
    }
  }

  // Case 14: Missing or malformed desktop package.json fails safely without losing retry queue.
  {
    const missingRoot = join(scratch, 'plugin-missing-manifest')
    writePendingPluginReinstall(missingRoot, ['kept-plugin'])
    assert.equal(prepareLegacyPlugins(missingRoot), false)
    await reinstallLegacyPlugins(missingRoot, null, [], async () => ({ ok: true, output: '' }))
    assert.deepEqual(readPendingPluginReinstall(missingRoot), ['kept-plugin'])

    const corruptRoot = join(scratch, 'plugin-corrupt-manifest')
    const corruptProfile = join(corruptRoot, 'dsh', 'profiles', 'desktop')
    mkdirSync(corruptProfile, { recursive: true })
    writeFileSync(join(corruptProfile, 'package.json'), '{broken json', 'utf8')
    writePendingPluginReinstall(corruptRoot, ['kept-plugin'])
    assert.equal(prepareLegacyPlugins(corruptRoot), false)
    await reinstallLegacyPlugins(corruptRoot, null, [], async () => ({ ok: true, output: '' }))
    assert.deepEqual(readPendingPluginReinstall(corruptRoot), ['kept-plugin'])
  }

  // Case 15: Windows drive-letter casing variance in junction target still rewrites into targetDsh.
  if (process.platform === 'win32') {
    const home = join(scratch, 'case-win-drive-casing')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')

    const lowerSessions = join(source, 'sessions').replace(/^[A-Z]:/, match => match.toLowerCase())
    symlinkSync(lowerSessions, join(source, 'lower-drive-sessions'), 'junction')

    const res = await importLegacyData({ userHome: home, clientHome })
    assert.equal(res.importedData, true)
    const targetDsh = join(clientHome, 'dsh')
    const migratedLink = join(targetDsh, 'lower-drive-sessions')
    assert.equal(lstatSync(migratedLink).isSymbolicLink(), true)
    assert.equal(resolve(readlinkSync(migratedLink)).toLowerCase(), join(targetDsh, 'sessions').toLowerCase())
    assert.equal(readFileSync(join(migratedLink, 'chat-1.json'), 'utf8'), '{"messages":[]}\n')
  }

  // Case 16 (M2-2 & M2-11): managed skill directory symlink/junction removal preserves target,
  // internal directory link rewrites cleanly, and cyclic directory symlinks do not cause infinite recursion.
  {
    const home = join(scratch, 'case-junction-and-cycle')
    const clientHome = join(home, '.dsmatrix')
    const legacyClient = join(home, '.bruc3van-dsh-desktop')
    const source = join(legacyClient, 'dsh')
    mkdirSync(source, { recursive: true })
    createLegacyDataTree(source, { includeBundledMarket: false, includeThirdPartyPlugin: false })
    writeFileSync(join(legacyClient, 'settings.json'), JSON.stringify({ dshDataMode: 'isolated' }), 'utf8')

    // Shared skill directory referenced via symlink/junction marked as managed
    const sharedSkillDir = join(source, 'shared-managed-skill-store')
    mkdirSync(sharedSkillDir, { recursive: true })
    writeFileSync(join(sharedSkillDir, '.dsh-desktop-pro-managed'), 'managed\n', 'utf8')
    writeFileSync(join(sharedSkillDir, 'SKILL.md'), '# Shared\n', 'utf8')
    const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir'
    symlinkSync(sharedSkillDir, join(source, 'skills', 'linked-managed-skill'), dirLinkType)

    // Internal regular directory link rewritten during staging
    symlinkSync(join(source, 'sessions'), join(source, 'linked-sessions'), dirLinkType)

    // Cyclic directory link inside source (must not recurse infinitely)
    const cyclicDir = join(source, 'cyclic-parent')
    mkdirSync(cyclicDir, { recursive: true })
    writeFileSync(join(cyclicDir, 'ok.txt'), 'ok\n', 'utf8')
    symlinkSync(cyclicDir, join(cyclicDir, 'loop-back'), dirLinkType)

    const res = await importLegacyData({ userHome: home, clientHome })
    assert.equal(res.importedData, true)
    const targetDsh = join(clientHome, 'dsh')
    assert.equal(existsSync(join(targetDsh, 'skills', 'linked-managed-skill')), false, 'managed skill symlink/junction must be removed')
    assert.equal(existsSync(join(targetDsh, 'shared-managed-skill-store', 'SKILL.md')), true, 'removing managed skill link must preserve shared target dir')
    assert.equal(lstatSync(join(targetDsh, 'linked-sessions')).isSymbolicLink(), true, 'internal directory link must be rewritten cleanly')
    assert.equal(readFileSync(join(targetDsh, 'linked-sessions', 'chat-1.json'), 'utf8'), '{"messages":[]}\n')
    assert.equal(readFileSync(join(targetDsh, 'cyclic-parent', 'ok.txt'), 'utf8'), 'ok\n')
  }

  console.log('✓ legacy-import checks passed')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
