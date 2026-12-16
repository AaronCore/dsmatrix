import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const scratch = mkdtempSync(join(tmpdir(), 'dsh-web-desktop-mig-'))

try {
  const out = join(scratch, 'web-to-desktop.mjs')
  await build({
    entryPoints: [join(ROOT_DIR, 'src', 'pro', 'migration', 'web-to-desktop.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: out,
    logLevel: 'silent',
  })
  const { migrateWebProfileToDesktop } = await import(pathToFileURL(out).href)

  // 1. Missing web profile returns no-web-profile cleanly.
  const emptyHome = join(scratch, 'empty-home')
  mkdirSync(emptyHome, { recursive: true })
  const emptyRes = migrateWebProfileToDesktop({ dshHome: emptyHome, mode: 'personal-shared' })
  assert.equal(emptyRes.migrated, false)
  assert.equal(emptyRes.reason, 'no-web-profile')

  // 2. Personal shared, personal isolated, and enterprise modes migrate cleanly without legacy node_modules/workspace/lock files.
  for (const mode of ['personal-shared', 'personal-isolated', 'enterprise']) {
    const home = join(scratch, `home-${mode}`)
    const webDir = join(home, 'profiles', 'web')
    mkdirSync(join(webDir, 'node_modules', 'old-pkg'), { recursive: true })
    mkdirSync(join(webDir, 'plugin-data'), { recursive: true })
    writeFileSync(join(webDir, 'node_modules', 'old-pkg', 'index.js'), 'legacy', 'utf8')
    writeFileSync(join(webDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\n', 'utf8')
    writeFileSync(join(webDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8')
    writeFileSync(join(webDir, 'lock'), '12345\n', 'utf8')
    writeFileSync(join(webDir, 'cordis.patch.yml'), '- id: user-plugin\n  config:\n    token: abc\n', 'utf8')
    writeFileSync(join(webDir, 'plugin-data', 'state.json'), '{"ok":true}\n', 'utf8')
    writeFileSync(
      join(webDir, 'package.json'),
      JSON.stringify({
        name: 'web-profile',
        dependencies: {
          '@deepseek-ai/dsh-web-app': '0.2.2',
          'third-party-plugin': '^1.4.0',
        },
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-web-app', 'third-party-bundle'],
          },
        },
      }),
      'utf8',
    )

    const desktopDir = join(home, 'profiles', 'desktop')
    mkdirSync(desktopDir, { recursive: true })
    writeFileSync(
      join(desktopDir, 'package.json'),
      JSON.stringify({
        name: '@deepseek-ai/dsh-desktop-runtime',
        private: true,
        version: '0.0.0',
        dependencies: { '@deepseek-ai/dsh': '0.3.0-rc.2' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-desktop-host'] } },
      }),
      'utf8',
    )

    const first = migrateWebProfileToDesktop({ dshHome: home, mode })
    assert.equal(first.migrated, true, `expected first run to migrate for ${mode}`)
    assert.equal(first.reason, 'migrated')
    assert.ok(existsSync(join(desktopDir, 'cordis.patch.yml')))
    assert.ok(existsSync(join(desktopDir, 'plugin-data', 'state.json')))
    assert.equal(existsSync(join(desktopDir, 'node_modules')), false)
    assert.equal(existsSync(join(desktopDir, 'pnpm-workspace.yaml')), false)
    assert.equal(existsSync(join(desktopDir, 'pnpm-lock.yaml')), false)
    assert.equal(existsSync(join(desktopDir, 'lock')), false)

    const migratedPkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8'))
    assert.equal(migratedPkg.dependencies['third-party-plugin'], '^1.4.0')
    assert.equal(migratedPkg.dependencies['@deepseek-ai/dsh-web-app'], undefined)
    assert.ok(migratedPkg.dsh.profile.bundles.includes('third-party-bundle'))
    assert.ok(!migratedPkg.dsh.profile.bundles.includes('@deepseek-ai/dsh-web-app'))

    // 3. Re-running migration must be idempotent and not overwrite modified desktop files.
    writeFileSync(join(desktopDir, 'cordis.patch.yml'), '- id: updated-by-user\n', 'utf8')
    const second = migrateWebProfileToDesktop({ dshHome: home, mode })
    assert.equal(second.migrated, false, `expected second run to be idempotent for ${mode}`)
    assert.equal(second.reason, 'already-migrated')
    assert.equal(readFileSync(join(desktopDir, 'cordis.patch.yml'), 'utf8'), '- id: updated-by-user\n')
  }

  // 4. Empty desktop cordis.patch.yml template created by initProfile before migration is replaced by valid legacy user patch.
  {
    const home = join(scratch, 'home-empty-template')
    const webDir = join(home, 'profiles', 'web')
    const desktopDir = join(home, 'profiles', 'desktop')
    mkdirSync(webDir, { recursive: true })
    mkdirSync(desktopDir, { recursive: true })
    const legacyPatch = '- id: mcp-manager\n  config:\n    servers:\n      my-local:\n        transport: stdio\n        command: npx\n'
    writeFileSync(join(webDir, 'cordis.patch.yml'), legacyPatch, 'utf8')
    writeFileSync(join(desktopDir, 'cordis.patch.yml'), '# Generated empty patch\n[]\n', 'utf8')
    const res = migrateWebProfileToDesktop({ dshHome: home, mode: 'personal-isolated' })
    assert.equal(res.migrated, true)
    assert.ok(res.copiedEntries.includes('cordis.patch.yml'))
    assert.equal(readFileSync(join(desktopDir, 'cordis.patch.yml'), 'utf8'), legacyPatch)
  }

  // 5. Non-empty desktop cordis.patch.yml is preserved, and corrupted legacy web cordis.patch.yml is skipped safely.
  {
    const home = join(scratch, 'home-corrupt-and-preserve')
    const webDir = join(home, 'profiles', 'web')
    const desktopDir = join(home, 'profiles', 'desktop')
    mkdirSync(webDir, { recursive: true })
    mkdirSync(desktopDir, { recursive: true })
    writeFileSync(join(webDir, 'cordis.patch.yml'), 'not: a-yaml-list\n', 'utf8')
    writeFileSync(join(desktopDir, 'cordis.patch.yml'), '# Generated empty patch\n[]\n', 'utf8')
    const res = migrateWebProfileToDesktop({ dshHome: home, mode: 'personal-shared' })
    assert.equal(res.migrated, true)
    assert.equal(res.copiedEntries.includes('cordis.patch.yml'), false)
    assert.equal(readFileSync(join(desktopDir, 'cordis.patch.yml'), 'utf8'), '# Generated empty patch\n[]\n')
  }

  console.log('✓ check-web-to-desktop-migration ok (personal-shared, personal-isolated, enterprise, template-replace, corrupt-skip, idempotent)')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
