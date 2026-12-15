/**
 * Client identity fingerprint: the handful of fields that say this checkout is
 * still dsh-desktop and not something a stray write replaced. This
 * repository's package.json was once overwritten with Electron's default_app
 * manifest (name=electron, productName=Electron, main=main.js) — a packaging
 * tool pointed at the wrong directory is enough — which silently hands the
 * whole toolchain to the Electron default app: the build succeeds, the
 * installer ships, and the product is gone.
 *
 * This lives outside audit.mjs so the release workflow can afford to run it.
 * The audit is a full Playwright walk of the booted UI (minutes, and it needs
 * a display); this is two file reads, so it belongs in the validate job,
 * before anything is built.
 * Usage: node scripts/check-identity.mjs
 * @module desktop/scripts/check-identity
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { applyProBuilderOverlay } from './pro-builder-overlay.mjs'
import { ARTIFACT_NAME_TEMPLATE } from './release-artifacts.mjs'

const APP_DIR = fileURLToPath(new URL('..', import.meta.url))

/**
 * The version is matched by shape, not by value: the release workflow writes
 * the tag into package.json at build time, so any semver-looking string is the
 * client's own — what this rejects is `undefined` and Electron's own version
 * string arriving with the rest of the default_app manifest.
 */
const EXPECTED = {
  name: 'dsh-desktop-pro',
  main: '.build/pro-extension.mjs',
  appId: 'io.github.bruc3van.dsh-desktop',
  productName: 'DSH Desktop Pro',
}

/**
 * Reading is part of the check. A package.json that no longer parses is the
 * same accident as one that parses into the wrong product, so it reports as an
 * identity mismatch with the same remedy rather than as a bare JSON error from
 * somewhere up the stack.
 * @returns {{ failures: string[], version: string | undefined }}
 */
export function checkClientIdentity() {
  const failures = []
  const describe = error => (error instanceof Error ? error.message : String(error))

  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(APP_DIR, 'package.json'), 'utf8'))
  } catch (error) {
    return { failures: ['package.json is unreadable: ' + describe(error)], version: undefined }
  }

  const check = (name, actual, ok) => { if (!ok) failures.push(name + ': ' + String(actual)) }

  check('package.json name', manifest.name, manifest.name === EXPECTED.name)
  check('package.json main', manifest.main, manifest.main === EXPECTED.main)
  check('package.json version', manifest.version,
    typeof manifest.version === 'string' && /^\d+\.\d+\.\d+/.test(manifest.version))

  try {
    const overlay = applyProBuilderOverlay({ files: [], extraResources: [] }, { ...process.env, DSH_PRO_RELEASE: '1' })
    check('pro-builder-overlay appId', overlay.appId, overlay.appId === EXPECTED.appId)
    check('pro-builder-overlay productName', overlay.productName, overlay.productName === EXPECTED.productName)
    check('pro-builder-overlay extraMetadata.name', overlay.extraMetadata?.name, overlay.extraMetadata?.name === EXPECTED.name)
    check('pro-builder-overlay artifactName', overlay.artifactName, overlay.artifactName === ARTIFACT_NAME_TEMPLATE)
    check('pro-builder-overlay deb.packageName', overlay.deb?.packageName, overlay.deb?.packageName === 'dsh-desktop')
  } catch (error) {
    failures.push('pro-builder-overlay failed to evaluate: ' + describe(error))
  }

  return { failures, version: manifest.version }
}

/**
 * Reports the fingerprint and exits non-zero on a mismatch. Callers that have
 * their own reporting (the audit prints it as its first check) use
 * `checkClientIdentity` directly.
 */
export function assertClientIdentity() {
  const { failures, version } = checkClientIdentity()
  if (failures.length > 0) {
    for (const failure of failures) console.log('✗ identity: ' + failure)
    console.log('Client identity fingerprint mismatch — a stray write may have replaced the manifest '
      + '(Electron default_app?); restore from git before building.')
    process.exit(1)
  }
  console.log('✓ identity: ' + EXPECTED.name + ' ' + String(version) + ' / ' + EXPECTED.productName)
}

/**
 * I30–I32 distribution pins that belong with identity: FAQ copy, the server
 * image's LICENSE/NOTICE, and console as a workspace package. Kept out of
 * `checkClientIdentity` so the Playwright audit still only reads the two
 * fingerprint files.
 */
export function assertDistributionContract() {
  const failures = []
  const read = relative => readFileSync(join(APP_DIR, relative), 'utf8')
  const has = (text, needle) => text.toLowerCase().includes(needle.toLowerCase())

  const banned = [
    ['README.md', ['商业授权', '企业专属功能']],
    ['README_EN.md', ['commercial licensing', 'custom enterprise features']],
    ['docs/enterprise.zh.md', ['商业授权', '企业专属功能']],
    ['docs/enterprise.md', ['commercial licensing', 'custom enterprise features']],
  ]
  for (const [relative, needles] of banned) {
    let text
    try { text = read(relative) } catch (error) {
      failures.push(relative + ' is unreadable: ' + (error instanceof Error ? error.message : String(error)))
      continue
    }
    for (const needle of needles) {
      if (has(text, needle)) failures.push(relative + ' still offers ' + needle)
    }
  }

  try {
    const zh = read('README.md')
    const en = read('README_EN.md')
    if (!zh.includes('付费支持')) failures.push('README.md FAQ must describe 付费支持')
    if (!has(en, 'paid support')) failures.push('README_EN.md FAQ must describe paid support')
  } catch (error) {
    failures.push('README is unreadable: ' + (error instanceof Error ? error.message : String(error)))
  }

  try {
    const docker = read('apps/server/Dockerfile')
    if (!/COPY\s+LICENSE\s+NOTICE\b/.test(docker)) {
      failures.push('apps/server/Dockerfile must COPY LICENSE NOTICE into the image')
    }
  } catch (error) {
    failures.push('apps/server/Dockerfile is unreadable: ' + (error instanceof Error ? error.message : String(error)))
  }

  try {
    const consolePkg = JSON.parse(read('apps/console/package.json'))
    const serverPkg = JSON.parse(read('apps/server/package.json'))
    if (consolePkg.name !== '@dsh-desktop-pro/console') {
      failures.push('apps/console/package.json name: ' + String(consolePkg.name))
    }
    if (consolePkg.private !== true) failures.push('apps/console/package.json must be private')
    if (consolePkg.license !== 'Apache-2.0') {
      failures.push('apps/console/package.json license: ' + String(consolePkg.license))
    }
    if (consolePkg.type !== 'module') {
      failures.push('apps/console/package.json type: ' + String(consolePkg.type))
    }
    if (consolePkg.scripts?.build !== undefined) {
      failures.push('apps/console/package.json must not have a build script')
    }
    if (consolePkg.version !== serverPkg.version) {
      failures.push('apps/console/package.json version ' + String(consolePkg.version)
        + ' must match apps/server/package.json ' + String(serverPkg.version))
    }
  } catch (error) {
    failures.push('apps/console/package.json is unreadable: ' + (error instanceof Error ? error.message : String(error)))
  }

  if (failures.length > 0) {
    for (const failure of failures) console.log('✗ identity: ' + failure)
    process.exit(1)
  }
  console.log('✓ identity: FAQ copy, server LICENSE/NOTICE, console workspace package')
}

// Only when run as the script, so importing it costs nothing. pathToFileURL,
// not a string concat: a Windows argv[1] is `C:\...`, which does not survive
// being pasted after `file://`.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assertClientIdentity()
  assertDistributionContract()
}
