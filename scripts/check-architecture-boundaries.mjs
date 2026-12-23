import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/u

function collectSourceFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.build' || entry.name === 'dist') continue
        stack.push(fullPath)
      } else if (SOURCE_EXT.test(entry.name)) {
        out.push(fullPath)
      }
    }
  }
  return out
}

function readNormalized(filePath) {
  return readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n')
}

export function validatePatchManifest(patchesDir = join(ROOT_DIR, 'upstream-patches')) {
  const manifestPath = join(patchesDir, 'patch-manifest.json')
  assert.ok(existsSync(manifestPath), `missing patch manifest: ${manifestPath}`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  assert.equal(manifest.schemaVersion, 1, 'patch-manifest.json schemaVersion must be 1')
  assert.equal(manifest.policy, 'readonly-submodule-no-upstream-pr')
  assert.ok(Array.isArray(manifest.patches), 'patch-manifest.json patches must be an array')

  const diskPatches = readdirSync(patchesDir)
    .filter((file) => file.endsWith('.patch'))
    .sort((a, b) => a.localeCompare(b))
  const declaredFiles = manifest.patches.map((entry) => entry.file).sort((a, b) => a.localeCompare(b))
  assert.deepEqual(diskPatches, declaredFiles, 'upstream-patches/*.patch must match patch-manifest.json entries')

  for (const entry of manifest.patches) {
    assert.ok(Array.isArray(entry.allowedTargets) && entry.allowedTargets.length > 0, `missing allowedTargets for ${entry.file}`)
    assert.ok(typeof entry.maxAddedLines === 'number' && entry.maxAddedLines >= 0, `invalid maxAddedLines for ${entry.file}`)
    const patchText = readNormalized(join(patchesDir, entry.file))
    const headers = [...patchText.matchAll(/^diff --git a\/(.+?) b\/(.+?)$/gm)]
    assert.ok(headers.length > 0, `${entry.file} contains no diff headers`)
    const targets = []
    for (const match of headers) {
      if (match[1] !== '/dev/null') targets.push(match[1])
      if (match[2] !== '/dev/null') targets.push(match[2])
    }
    const allowed = new Set(entry.allowedTargets)
    const unexpected = [...new Set(targets)].filter((target) => !allowed.has(target))
    assert.deepEqual(unexpected, [], `${entry.file} modifies undeclared target(s): ${unexpected.join(', ')}`)
    const addedLines = patchText
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .length
    assert.ok(
      addedLines <= entry.maxAddedLines,
      `${entry.file} exceeded added-line budget: ${addedLines} > ${entry.maxAddedLines}`,
    )
  }
  return manifest.patches.length
}

export function checkArchitectureBoundaries() {
  // 1. Pure-Node enterprise core and protocol packages must have zero Electron dependencies.
  const pureNodeFiles = [
    ...collectSourceFiles(join(ROOT_DIR, 'src', 'pro', 'enterprise')),
    ...collectSourceFiles(join(ROOT_DIR, 'src', 'pro', 'diagnostics')),
    ...collectSourceFiles(join(ROOT_DIR, 'packages')),
  ]
  for (const file of pureNodeFiles) {
    const content = readNormalized(file)
    assert.equal(
      /(?:from\s+['"]electron['"]|require\s*\(\s*['"]electron['"]\s*\)|import\s*\(\s*['"]electron['"]\s*\))/u.test(content),
      false,
      `pure-Node boundary violation in ${file}: must not reference electron`,
    )
  }

  // 2. Client plugin bundles must stay strictly browser-only with no node:* / electron / Node-side src/pro imports.
  const clientFiles = [
    ...collectSourceFiles(join(ROOT_DIR, 'src', 'workbench-plugin', 'client')),
    ...collectSourceFiles(join(ROOT_DIR, 'packages', 'knowledge-plugin', 'src', 'client')),
    ...collectSourceFiles(join(ROOT_DIR, 'packages', 'knowledge-plugin', 'src', 'shared')),
  ]
  const nodeBuiltinRe = /(?:from|import|require)\s*(?:\(\s*|\s+)['"](?:node:|electron['"]|(?:fs|path|child_process|crypto|http|https|os|net|tls|worker_threads)['"]|[^'"\n]*\/pro\/(?!brand-mark\.ts['"]))/u
  for (const file of clientFiles) {
    const content = readNormalized(file)
    assert.equal(
      nodeBuiltinRe.test(content),
      false,
      `client plugin boundary violation in ${file}`,
    )
  }

  // 2b. Sandboxed Electron preload scripts must not import Node built-ins or emit non-electron require()/import() calls.
  const preloadNodeRe = /(?:from|import|require)\s*(?:\(\s*|\s+)['"](?:node:|(?:fs|path|child_process|crypto|http|https|os|net|tls|module|worker_threads|stream|util|url|events|timers|zlib|dns|buffer|assert|vm|perf_hooks|readline|tty|querystring|string_decoder|dgram|http2|inspector|async_hooks|diagnostics_channel|v8)(?:\/[^'"]+)?['"])/u
  const preloadSources = [
    join(ROOT_DIR, 'src', 'pro', 'preload-addon.ts'),
    join(ROOT_DIR, 'src', 'pro', 'shell-preload.ts'),
  ]
  for (const preloadFile of preloadSources) {
    const content = readNormalized(preloadFile)
    assert.equal(
      preloadNodeRe.test(content),
      false,
      `sandboxed preload source boundary violation in ${preloadFile}: must not import Node built-ins`,
    )
  }
  const preloadBundles = [
    join(ROOT_DIR, '.build', 'pro-preload.cjs'),
    join(ROOT_DIR, '.build', 'pro-shell-preload.cjs'),
  ]
  for (const bundlePath of preloadBundles) {
    if (!existsSync(bundlePath)) continue
    const code = readNormalized(bundlePath)
    const disallowed = []
    for (const match of code.matchAll(/\b(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)/gu)) {
      if (match[1] !== 'electron') disallowed.push(match[1])
    }
    assert.deepEqual(
      [...new Set(disallowed)],
      [],
      `sandboxed preload bundle violation in ${bundlePath}: non-electron require()/import()`,
    )
  }

  // 3. Host plugin entry must stay self-contained without Electron main or shell UI dependencies.
  const workbenchClientDir = join(ROOT_DIR, 'src', 'workbench-plugin', 'client')
  const hostPluginFiles = [
    ...collectSourceFiles(join(ROOT_DIR, 'src', 'workbench-plugin'))
      .filter((file) => !file.startsWith(workbenchClientDir)),
    ...collectSourceFiles(join(ROOT_DIR, 'packages', 'knowledge-plugin', 'src', 'host')),
    join(ROOT_DIR, 'src', 'pro', 'enterprise', 'policy-plugin.ts'),
  ]
  const hostForbiddenRe = /(?:(?:from|import|require)\s*(?:\(\s*|\s+)['"]electron['"]|extension\.ts|shell-pages)/u
  const knowledgeHostFiles = collectSourceFiles(join(ROOT_DIR, 'packages', 'knowledge-plugin', 'src', 'host'))
  const knowledgeHostForbiddenRe = /(?:from|import|require)\s*(?:\(\s*|\s+)['"](?:@deepseek-ai\/|zod['"/])/u
  for (const file of knowledgeHostFiles) {
    const content = readNormalized(file)
    if (knowledgeHostForbiddenRe.test(content)) {
      throw new Error(`Knowledge plugin host must not statically import @deepseek-ai/* or zod: ${file}`)
    }
  }
  for (const hostFile of hostPluginFiles) {
    const content = readNormalized(hostFile)
    assert.equal(
      hostForbiddenRe.test(content),
      false,
      `host plugin boundary violation in ${hostFile}`,
    )
  }

  // 4. Unified plugin check: no standalone policy-plugin.mjs build, packaging, or lookup regressions.
  const buildProLines = readNormalized(join(ROOT_DIR, 'scripts', 'build-pro.mjs'))
    .split('\n')
    .filter((line) => !line.includes('rmSync'))
    .join('\n')
  assert.equal(buildProLines.includes('policy-plugin.mjs'), false, 'build-pro.mjs must not build standalone policy-plugin.mjs')
  assert.equal(readNormalized(join(ROOT_DIR, 'scripts', 'pro-builder-overlay.mjs')).includes('policy-plugin.mjs'), false)
  assert.equal(readNormalized(join(ROOT_DIR, 'src', 'pro', 'resources.ts')).includes('policy-plugin.mjs'), false)

  // 5. In-app confirmation convergence: dialog.showMessageBox stays confined to OS permission prompts,
  // and two-phase join preview + confirmed sign-out + in-page runtime confirm hooks exist.
  const extensionSource = readNormalized(join(ROOT_DIR, 'src', 'pro', 'extension.ts'))
  const msgBoxMatches = extensionSource.match(/\bdialog\.showMessageBox\b/g) ?? []
  assert.ok(
    msgBoxMatches.length <= 4,
    `expected <= 4 dialog.showMessageBox calls (confirmAuthorization & macFolderAccess.ask), got ${msgBoxMatches.length}`,
  )
  assert.ok(extensionSource.includes('PRO_IPC.enterpriseJoinPreview'), 'extension.ts must handle enterpriseJoinPreview')
  assert.ok(extensionSource.includes('pendingJoinConfirmations') && extensionSource.includes('confirmationToken'), 'extension.ts must bind join preview confirmation tokens')
  assert.ok(extensionSource.includes("'sign-out-confirmed'"), 'extension.ts must handle sign-out-confirmed')
  assert.ok(extensionSource.includes('confirmInPage'), 'extension.ts must handle agentRuntimeSetSource confirmInPage')

  // 6. Upstream patch manifest targets and added-line budgets.
  const patchCount = validatePatchManifest(join(ROOT_DIR, 'upstream-patches'))
  return { pureNodeFiles: pureNodeFiles.length, clientFiles: clientFiles.length, patchCount }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const summary = checkArchitectureBoundaries()
  console.log(
    `✓ architecture boundaries verified (pureNodeFiles=${summary.pureNodeFiles}, clientFiles=${summary.clientFiles}, patches=${summary.patchCount})`,
  )
}
