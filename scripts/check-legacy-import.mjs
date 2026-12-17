import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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
  const marketBundle = join(scratch, 'bundled-market.mjs')
  await Promise.all([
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
    hasPendingLegacyImport,
    readPendingPluginReinstall,
    writeRemovedLegacyPlugins,
    readRemovedLegacyPlugins,
    clearRemovedLegacyPlugins,
    listLegacyBackupDirs,
  } = await import(pathToFileURL(legacyBundle).href)
  const { seatBundledMarketForDesktop } = await import(pathToFileURL(marketBundle).href)

  // Fake bundled dsh-market-pro source directory for real seatBundledMarketForDesktop integration checks.
  const fakeMarketPluginDir = join(scratch, 'bundled-dsh-market-pro')
  mkdirSync(fakeMarketPluginDir, { recursive: true })
  writeFileSync(
    join(fakeMarketPluginDir, 'package.json'),
    JSON.stringify({ name: 'dsh-market-pro', version: '1.26.0' }),
    'utf8',
  )

  // Case 1: Only ~/.dsh exists without ~/.bruc3van-dsh-desktop/settings.json -> detectLegacyInstall returns null.
  {
    const homeOnlyDsh = join(scratch, 'case-only-dsh')
    mkdirSync(join(homeOnlyDsh, '.dsh'), { recursive: true })
    assert.equal(await detectLegacyInstall(homeOnlyDsh), null)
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
    symlinkSync(linkedSkillTarget, join(sharedDsh, 'skills', 'linked-file.md'))
    symlinkSync(join(sharedDsh, 'skills', 'personal-skill'), join(sharedDsh, 'skills', 'linked-dir'))
    symlinkSync(join(sharedDsh, 'skills', 'does-not-exist.md'), join(sharedDsh, 'skills', 'dangling-link.md'))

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
    assert.equal(detected.sourceMode, 'shared')
    assert.equal(detected.sourceDataDir, sharedDsh)
    assert.ok(detected.estimatedBytes > 0)

    const result = await importLegacyData({
      userHome: home,
      clientHome,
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
    assert.equal(lstatSync(copiedFileLink).isSymbolicLink(), true)
    assert.equal(readlinkSync(copiedFileLink), join(targetDsh, 'skills', 'personal-skill', 'SKILL.md'))
    const copiedDirLink = join(targetDsh, 'skills', 'linked-dir')
    assert.equal(lstatSync(copiedDirLink).isSymbolicLink(), true)
    assert.equal(readlinkSync(copiedDirLink), join(targetDsh, 'skills', 'personal-skill'))
    assert.equal(existsSync(join(targetDsh, 'skills', 'dangling-link.md')), false)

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
    writeRemovedLegacyPlugins(clientHome, ['stale-plugin'])
    assert.deepEqual(readRemovedLegacyPlugins(clientHome), ['stale-plugin'])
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
    writeRemovedLegacyPlugins(clientHome, ['broken-plugin-a', 'broken-plugin-b'])
    assert.deepEqual(readRemovedLegacyPlugins(clientHome), ['broken-plugin-a', 'broken-plugin-b'])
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
    assert.equal(detected.sourceDataDir, null)

    const res = await importLegacyData({ userHome: home, clientHome })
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

  console.log('✓ legacy-import checks passed')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
