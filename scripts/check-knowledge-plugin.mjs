/**
 * Integration tests for `@dsmatrix/plugin-knowledge` and shell reconcile/wipe hooks
 * against a real HTTP knowledge server and real filesystem (zero mocks for I/O).
 */

import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { API, generateOrganizationKey, PROTOCOL_HEADER, signDocument } from '@dsmatrix/protocol'
import { build } from 'esbuild'
import { createApp } from '../apps/server/src/app.ts'
import { loadConfig } from '../apps/server/src/config.ts'
import { openDb } from '../apps/server/src/db.ts'
import { createEnterpriseController } from '../src/pro/enterprise/controller.ts'
import { prepareManagedDesktopProfile } from '../src/pro/enterprise/managed-boot.ts'
import {
  applyDesiredState, cleanupPendingKnowledgeWipe, KNOWLEDGE_DESIRED_FILE, KNOWLEDGE_DIRNAME,
  KNOWLEDGE_PLUGIN_ID, KNOWLEDGE_WIPE_PENDING_FILE, LOCKED_OVERLAY_FILENAME, removeManagedConfiguration,
} from '../src/pro/enterprise/reconcile.ts'
import { PLAIN_CODEC } from '../src/pro/enterprise/server-session.ts'
import { Context as CordisContext } from '../upstream/deepseek-harness/vendor/cordis/lib/index.js'
import { TypertRegistry } from '../upstream/deepseek-harness/packages/typert/registry/lib/index.js'
import * as TypertRegistryClient from '../upstream/deepseek-harness/packages/typert/registry/lib/client.node.js'
import * as GatewayClient from '../upstream/deepseek-harness/packages/api/gateway/lib/client.node.js'

const root = process.cwd()
const pluginDir = join(root, '.build', 'knowledge-plugin')
assert.ok(existsSync(join(pluginDir, 'package.json')), 'missing .build/knowledge-plugin/package.json')
assert.ok(existsSync(join(pluginDir, 'lib', 'index.js')), 'missing .build/knowledge-plugin/lib/index.js')
assert.ok(existsSync(join(pluginDir, 'lib', 'client.js')), 'missing .build/knowledge-plugin/lib/client.js')

const manifest = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8'))
assert.equal(manifest.name, '@dsmatrix/plugin-knowledge')
assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-api-gateway'))
assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-sidebar-right'))

const hostSource = readFileSync(join(pluginDir, 'lib', 'index.js'), 'utf8')
assert.doesNotMatch(hostSource, /from\s+["']@deepseek-ai\//, 'host bundle must have zero bare @deepseek-ai imports')
assert.ok(hostSource.includes('submitDocumentFromSession(sessionId,filePath,spaceId,targetRelPath'), 'minifyIdentifiers must be false')

const clientSource = readFileSync(join(pluginDir, 'lib', 'client.js'), 'utf8')
assert.match(clientSource, /^window\.__ModuleLoader__\.load\(\{\s*id:\s*['"]@dsmatrix\/plugin-knowledge['"]/)
console.log('✓ .build/knowledge-plugin manifest, ModuleLoader handshake, and minifyIdentifiers: false verified')

const work = mkdtempSync(join(tmpdir(), 'dsmatrix-kb-plugin-'))
let db
let app

try {
  const cfg = loadConfig({
    DSMATRIX_PUBLIC_URL: 'http://127.0.0.1',
    DSMATRIX_SERVER_SECRET: 'p'.repeat(40),
    DATABASE_URL: 'sqlite:' + join(work, 'server.sqlite'),
    PORT: '0',
    HOST: '127.0.0.1',
    DSMATRIX_TENANT_ID: 'kb-plugin-test',
    DSMATRIX_TENANT_NAME: 'KB Plugin Test',
    DSMATRIX_GATEWAY: 'none',
    DSMATRIX_BOOTSTRAP_TOKEN: 'boot-kb-plugin',
    DSMATRIX_DEV_LOGIN: '1',
    DSMATRIX_KNOWLEDGE_DIR: join(work, 'blobs'),
  })
  db = await openDb(cfg.databaseUrl)
  app = await createApp({ config: cfg, db })
  const base = await app.listen()
  cfg.publicUrl = base
  const login = await fetch(base + '/admin/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'boot-kb-plugin' }) })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const adminCall = async (method, path, body, extraHeaders = {}) => {
    const isBuf = Buffer.isBuffer(body)
    const res = await fetch(base + path, {
      method,
      headers: {
        cookie,
        ...(isBuf ? { 'content-type': 'application/octet-stream' } : body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined ? { body: isBuf ? body : JSON.stringify(body) } : {}),
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  }

  const alice = (await adminCall('POST', '/admin/api/users', { name: 'Alice', email: 'alice@plugin.test', role: 'member' })).body
  const space = (await adminCall('POST', '/admin/api/kb/spaces', { name: '规范库', slug: 'specs', syncPolicy: 'auto' })).body
  await adminCall('PUT', `/admin/api/kb/spaces/${space.id}/permissions`, {
    permissions: [{ targetType: 'user', targetId: alice.id, permission: 'maintain' }],
  })
  const docContent = Buffer.from('# Spec\nValue with ${VAR} and {{TOKEN}} literally.\n')
  await adminCall('POST', `/admin/api/kb/spaces/${space.id}/documents`, docContent, {
    'X-KB-Rel-Path': encodeURIComponent('guide/readme.md'),
  })

  // Enroll device to get real kb-dsmatrix-* token
  const { generateKeyPairSync } = await import('node:crypto')
  const { createDeviceProof, DEVICE_ID_HEADER, DEVICE_PROOF_HEADER, pkceChallenge } = await import('@dsmatrix/protocol')
  const verifier = 'w'.repeat(48)
  const start = await fetch(base + `${API.authorize}?response_type=code&client_id=dsmatrix&redirect_uri=${encodeURIComponent('http://127.0.0.1:43211/callback')}&state=st1&code_challenge=${pkceChallenge(verifier)}&code_challenge_method=S256`, { redirect: 'manual' })
  const flowCookie = start.headers.get('set-cookie')?.split(';')[0] ?? ''
  const html = await start.text()
  const flowId = /name="flow" value="([^"]+)"/.exec(html)?.[1] ?? ''
  assert.ok(flowId !== '', 'expected flow id in authorize HTML')
  const loginRes = await fetch(base + '/v1/auth/dev', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: flowCookie },
    body: new URLSearchParams({ flow: flowId, email: 'alice@plugin.test' }),
    redirect: 'manual',
  })
  const loc = loginRes.headers.get('location')
  assert.ok(loc, `dev login failed: ${loginRes.status}`)
  const code = new URL(loc).searchParams.get('code')
  const tokens = await (await fetch(base + API.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: 'http://127.0.0.1:43211/callback', client_id: 'dsmatrix' }),
  })).json()
  const kp = generateKeyPairSync('ed25519')
  const enrollBody = JSON.stringify({ publicKey: kp.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), platform: 'darwin', arch: 'arm64', clientVersion: '2.0.3' })
  const enrolled = await (await fetch(base + API.devices, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokens.access_token, [PROTOCOL_HEADER]: '9' },
    body: enrollBody,
  })).json()
  const proof = createDeviceProof(kp.privateKey, 'GET', API.desiredState, Date.now(), '')
  const ds = await (await fetch(base + API.desiredState, {
    headers: { authorization: 'Bearer ' + tokens.access_token, [DEVICE_ID_HEADER]: enrolled.deviceId, [DEVICE_PROOF_HEADER]: proof, [PROTOCOL_HEADER]: '9' },
  })).json()
  const kbToken = ds.payload.credentials.DSMATRIX_KB_TOKEN
  assert.ok(kbToken.startsWith('kb-dsmatrix-'))

  // 1. Reconcile keeps enterprise-locked.patch.yml unchanged when only spaces change
  const dshHome = join(work, 'dsh-home')
  const lockedOverlayPath = join(work, LOCKED_OVERLAY_FILENAME)
  mkdirSync(join(dshHome, 'profiles', 'desktop'), { recursive: true })
  writeFileSync(join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml'), '[]\n')
  writeFileSync(join(dshHome, 'profiles', 'desktop', 'package.json'), JSON.stringify({ name: 'dsh-profile-web', dependencies: {}, dsh: { profile: { bundles: [] } } }))
  applyDesiredState(ds.payload, { dshHome, lockedOverlayPath, policyPluginAvailable: true })
  const overlay1 = readFileSync(lockedOverlayPath, 'utf8')
  assert.ok(overlay1.includes(KNOWLEDGE_PLUGIN_ID))
  const desiredSpacesPath = join(dshHome, KNOWLEDGE_DIRNAME, KNOWLEDGE_DESIRED_FILE)
  assert.ok(existsSync(desiredSpacesPath))

  const updatedDoc = {
    ...ds.payload,
    revision: ds.payload.revision + 1,
    knowledge: {
      ...ds.payload.knowledge,
      spaces: ds.payload.knowledge.spaces.map(s => ({ ...s, manifestRevision: 99, manifestHash: 'b'.repeat(64) })),
    },
  }
  applyDesiredState(updatedDoc, { dshHome, lockedOverlayPath, policyPluginAvailable: true })
  assert.equal(readFileSync(lockedOverlayPath, 'utf8'), overlay1, 'space manifest updates must not alter enterprise-locked.patch.yml')
  console.log('✓ reconcile keeps enterprise-locked.patch.yml byte-identical across document/manifest updates')

  // 2. Load Host plugin into a REAL Cordis Context with strict ReflectService Proxy
  //    and mount TypertRegistry AFTER the plugin to verify deferred inject registration.
  const hostMod = await import(pathToFileURL(join(pluginDir, 'lib', 'index.js')).href)
  const workspaceDir = join(work, 'user-workspace')
  mkdirSync(workspaceDir, { recursive: true })
  const outsideFile = join(work, 'outside.txt')
  writeFileSync(outsideFile, 'secret')
  const wsFile = join(workspaceDir, 'report.md')
  writeFileSync(wsFile, '# Output Report\n')
  const escapeLink = join(workspaceDir, 'escape.md')
  symlinkSync(outsideFile, escapeLink)

  let promptEntry
  let activeToken = kbToken
  const hostCtx = new CordisContext()
  hostCtx.provide('credentials', { resolve: async () => activeToken })
  hostCtx.provide('sessions', { get: (id) => (id === 'sess-1' ? { id: 'sess-1' } : undefined) })
  hostCtx.provide('workingDirectory', { get: () => workspaceDir })
  hostCtx.provide('systemPrompt', { context: (entry) => { promptEntry = entry; return () => {} } })

  applyDesiredState(ds.payload, { dshHome, lockedOverlayPath, policyPluginAvailable: true })
  const hostFiber = hostCtx.plugin(hostMod, {
    enabled: true,
    serverUrl: base,
    credential: 'DSMATRIX_KB_TOKEN',
    knowledgeDir: join(dshHome, KNOWLEDGE_DIRNAME),
    desiredFile: desiredSpacesPath,
    dshHome,
    maxFileBytes: 10 * 1024 * 1024,
  })
  // Mount TypertRegistry after the knowledge plugin to verify deferred ctx.inject(['typert'])
  const typertFiber = hostCtx.plugin(TypertRegistry)
  await new Promise(r => setTimeout(r, 80))

  const providedService = hostCtx.get('dsmatrixKnowledge')
  const typertSvc = hostCtx.get('typert')
  assert.ok(providedService, 'real Cordis provided dsmatrixKnowledge service')
  assert.ok(typertSvc, 'real TypertRegistry active')
  assert.equal(promptEntry?.interpolate, false)

  const snap = await providedService.syncNow()
  assert.equal(snap.spaces[0].status, 'synced')
  const localFile = join(dshHome, KNOWLEDGE_DIRNAME, 'specs', 'guide', 'readme.md')
  assert.ok(existsSync(localFile))
  assert.equal(readFileSync(localFile, 'utf8'), docContent.toString('utf8'))
  if (process.platform !== 'win32') {
    assert.equal(statSync(localFile).mode & 0o222, 0, 'synced file must be read-only (0o444)')
  }

  // Document listing, preview, and download
  const docList = await providedService.listSpaceDocuments(space.id)
  assert.ok(docList.some(d => d.relPath === 'guide/readme.md'), 'listSpaceDocuments returns synced document')
  const preview = await providedService.previewDocument(space.id, 'guide/readme.md')
  assert.equal(preview.kind, 'markdown')
  assert.equal('allowDownload' in preview, false, 'previewDocument omits allowDownload')
  assert.ok(preview.text?.includes(docContent.toString('utf8').trim()))
  const dlAllowed = await providedService.downloadDocument(space.id, 'guide/readme.md')
  assert.equal(Buffer.from(dlAllowed.base64, 'base64').toString('utf8'), docContent.toString('utf8'))

  // Missing binary returns document not found; fake PNG magic falls back to unsupported/binary
  await assert.rejects(() => providedService.previewDocument(space.id, 'missing/no-such.zip'), /document not found/)
  await adminCall('POST', `/admin/api/kb/spaces/${space.id}/documents`, Buffer.from('not a real png image'), {
    'X-KB-Rel-Path': encodeURIComponent('fake/pixel.png'),
  })
  const fakePngPreview = await providedService.previewDocument(space.id, 'fake/pixel.png')
  assert.equal(fakePngPreview.kind, 'unsupported')
  assert.equal(fakePngPreview.reason, 'binary')
  console.log('✓ listSpaceDocuments, previewDocument (magic check), and downloadDocument verified')

  // Tamper/delete and verify self-heal from .objects
  chmodSync(localFile, 0o644)
  rmSync(localFile)
  await providedService.syncNow()
  assert.ok(existsSync(localFile), 'missing synced file self-heals from .objects')

  // Strict directory reconciliation removes untracked files, empty nested dirs, and symlinks without touching targets
  const spaceDir = join(dshHome, KNOWLEDGE_DIRNAME, 'specs')
  const untrackedFile = join(spaceDir, 'guide', 'parsed.tmp.md')
  const emptyNestedDir = join(spaceDir, 'extra-empty', 'nested')
  writeFileSync(untrackedFile, 'stale parsed output')
  mkdirSync(emptyNestedDir, { recursive: true })
  const outsideTargetDir = join(work, 'outside-prune-target')
  const outsideTargetFile = join(outsideTargetDir, 'keep.txt')
  const externalSymlink = join(spaceDir, 'linked-outside')
  if (process.platform !== 'win32') {
    mkdirSync(outsideTargetDir, { recursive: true })
    writeFileSync(outsideTargetFile, 'must survive')
    symlinkSync(outsideTargetDir, externalSymlink, 'dir')
  }
  await providedService.syncNow()
  assert.equal(existsSync(untrackedFile), false, 'untracked file must be pruned during sync')
  assert.equal(existsSync(join(spaceDir, 'extra-empty')), false, 'empty nested directories must be pruned during sync')
  assert.ok(existsSync(localFile), 'tracked read-only file must remain intact after prune')
  if (process.platform !== 'win32') {
    assert.equal(existsSync(externalSymlink), false, 'symlink inside space must be removed during prune')
    assert.equal(readFileSync(outsideTargetFile, 'utf8'), 'must survive', 'prune must never delete symlink targets')
  }

  // Exercise !needsManifest patrol branch (including POSIX read-only untracked subdirectory cleanup)
  const patrolBundleOut = join(work, 'patrol-helpers.mjs')
  await build({
    stdin: {
      contents: `
        export { KnowledgeSyncEngine } from './packages/knowledge-plugin/src/host/sync.ts'
        export { KnowledgeAttachmentsStore } from './packages/knowledge-plugin/src/host/attachments.ts'
      `,
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: patrolBundleOut,
    logLevel: 'silent',
  })
  const { KnowledgeSyncEngine, KnowledgeAttachmentsStore } = await import(pathToFileURL(patrolBundleOut).href)
  const patrolEngine = new KnowledgeSyncEngine(
    {
      enabled: true,
      serverUrl: base,
      credential: 'DSMATRIX_KB_TOKEN',
      knowledgeDir: join(dshHome, KNOWLEDGE_DIRNAME),
      desiredFile: desiredSpacesPath,
      dshHome,
      maxFileBytes: 10 * 1024 * 1024,
    },
    async () => activeToken,
    new KnowledgeAttachmentsStore(join(dshHome, KNOWLEDGE_DIRNAME)),
  )
  const roUntrackedDir = join(spaceDir, 'ro-untracked')
  const roUntrackedFile = join(roUntrackedDir, 'stale.txt')
  const unreadableUntrackedDir = join(spaceDir, 'unreadable-untracked')
  const unreadableUntrackedFile = join(unreadableUntrackedDir, 'hidden.txt')
  mkdirSync(roUntrackedDir, { recursive: true })
  writeFileSync(roUntrackedFile, 'stale read-only output')
  if (process.platform !== 'win32') {
    mkdirSync(unreadableUntrackedDir, { recursive: true })
    writeFileSync(unreadableUntrackedFile, 'stale unreadable output')
    chmodSync(roUntrackedFile, 0o444)
    chmodSync(roUntrackedDir, 0o555)
    chmodSync(unreadableUntrackedDir, 0o000)
  }
  let patrolSnap
  try {
    patrolSnap = await patrolEngine.syncNow({ forceManifest: false })
  } finally {
    patrolEngine.dispose()
    if (process.platform !== 'win32' && existsSync(unreadableUntrackedDir)) {
      chmodSync(unreadableUntrackedDir, 0o755)
    }
  }
  assert.equal(patrolSnap.spaces[0].status, 'synced', '!needsManifest patrol must cleanly finish after pruning read-only and unreadable untracked subdirs')
  assert.equal(existsSync(roUntrackedDir), false, '!needsManifest patrol must remove read-only untracked subdir')
  if (process.platform !== 'win32') {
    assert.equal(existsSync(unreadableUntrackedDir), false, '!needsManifest patrol must recover and remove unreadable (0o000) untracked subdir')
  }
  assert.ok(existsSync(localFile), 'tracked read-only file must remain intact after !needsManifest patrol')
  console.log('✓ strict directory reconciliation (forceManifest and !needsManifest patrol + read-only/unreadable subdirs) verified')

  if (process.platform !== 'win32') {
    const outsideSyncDir = join(work, 'outside-sync')
    const linkedDir = join(dshHome, KNOWLEDGE_DIRNAME, 'specs', 'linked')
    mkdirSync(outsideSyncDir, { recursive: true })
    symlinkSync(outsideSyncDir, linkedDir, 'dir')
    const linkedContent = Buffer.from('must stay inside the knowledge space\n')
    await adminCall('POST', `/admin/api/kb/spaces/${space.id}/documents`, linkedContent, {
      'X-KB-Rel-Path': encodeURIComponent('linked/escape.md'),
    })
    const symlinkSnap = await providedService.syncNow()
    assert.equal(symlinkSnap.spaces[0].status, 'error', 'sync must reject a symlink parent directory')
    assert.equal(existsSync(join(outsideSyncDir, 'escape.md')), false, 'sync must not write through a symlink parent')
    rmSync(linkedDir, { force: true })
  }

  // Attachments & prompt context: double evaluation per step, runtime-context commit, workspace isolation, and session/disposed reset
  await providedService.setAttachments('workspace', workspaceDir, [
    { spaceId: space.id, slug: 'specs', relPath: 'guide/readme.md', kind: 'file' },
    { spaceId: space.id, slug: 'specs', relPath: 'guide', kind: 'directory' },
    { spaceId: space.id, slug: 'specs', relPath: '', kind: 'space' },
  ])
  const commitRuntimeContext = (sessionId) => {
    hostCtx.emit('session/event', { id: sessionId }, { type: 'user/message', data: { source: { kind: 'runtime-context' } } })
  }
  // Initial step: preStep() assemble + step() refreshContext() both stay static without update notice
  const initPass1 = promptEntry.text({ agent: { session: { id: 'sess-1' } } })
  const initPass2 = promptEntry.text({ agent: { session: { id: 'sess-1' } } })
  assert.equal(initPass1, initPass2)
  assert.ok(initPass1.includes('specs/guide/readme.md'))
  assert.ok(initPass1.includes('read-only'))
  assert.ok(initPass1.includes('system temp directory'))
  assert.equal(initPass1.includes('Knowledge updated since earlier in this session'), false, 'initial prompt must stay static without update notice')
  commitRuntimeContext('sess-1')
  // Initialize sess-2 baseline as well
  assert.equal(promptEntry.text({ agent: { session: { id: 'sess-2' } } }).includes('Knowledge updated since earlier in this session'), false)
  commitRuntimeContext('sess-2')

  // Upload v2: BOTH evaluations in the next step must include the update notice (preStep must not consume it!)
  const updatedDocV2 = Buffer.from('# Updated Guide\n\nVersion 2 content.\n')
  assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${space.id}/documents`, updatedDocV2, {
    'X-KB-Rel-Path': encodeURIComponent('guide/readme.md'),
  })).status, 200)
  await providedService.syncNow()
  const v2PreStep = promptEntry.text({ agent: { session: { id: 'sess-1' } } })
  const v2Refresh = promptEntry.text({ agent: { session: { id: 'sess-1' } } })
  assert.equal(v2PreStep, v2Refresh, 'preStep and refreshContext in same step must yield identical prompt text')
  assert.ok(v2PreStep.includes('Knowledge updated since earlier in this session'), 'updated doc triggers notice on preStep')
  assert.ok(v2Refresh.includes('specs/guide/readme.md (v2)'), 'refreshContext must still include v2 update notice before commit')
  assert.ok(v2Refresh.includes('specs/guide ('), 'directory attachment must report updated digest')
  assert.ok(v2Refresh.includes('specs/ ('), 'space attachment must report updated digest')
  // A snapshot runtime-context event without dsmatrix:knowledge-attachments must NOT commit pending state
  assert.equal(promptEntry.text({ agent: { session: { id: 'sess-suppress' } } }).includes('Knowledge updated since earlier in this session'), false)
  hostCtx.emit('session/event', { id: 'sess-suppress' }, {
    type: 'user/message',
    data: {
      source: {
        kind: 'runtime-context',
        form: 'snapshot',
        sections: [{ name: 'other:context', text: 'unrelated' }],
      },
    },
  })
  // Commit sess-1 with a snapshot explicitly containing dsmatrix:knowledge-attachments
  hostCtx.emit('session/event', { id: 'sess-1' }, {
    type: 'user/message',
    data: {
      source: {
        kind: 'runtime-context',
        form: 'snapshot',
        sections: [{ name: 'dsmatrix:knowledge-attachments', text: v2Refresh }],
      },
    },
  })
  const v2Settled = promptEntry.text({ agent: { session: { id: 'sess-1' } } })
  assert.equal(v2Settled, v2Refresh, 'unchanged step after commit must keep exact text for projection dedupe')

  // Removing a previously noticed attachment must drop its stale entry from subsequent notices
  await providedService.setAttachments('workspace', workspaceDir, [
    { spaceId: space.id, slug: 'specs', relPath: 'guide', kind: 'directory' },
    { spaceId: space.id, slug: 'specs', relPath: '', kind: 'space' },
  ])
  const afterDetachFile = promptEntry.text({ agent: { session: { id: 'sess-1' } } })
  assert.equal(afterDetachFile.includes('specs/guide/readme.md (v2)'), false, 'detached attachment must not linger in update notice')
  assert.ok(afterDetachFile.includes('specs/guide (') && afterDetachFile.includes('specs/ ('), 'remaining attached entries keep their update notice')
  // Restore file attachment for remaining sess-2 v3 assertion
  await providedService.setAttachments('workspace', workspaceDir, [
    { spaceId: space.id, slug: 'specs', relPath: 'guide/readme.md', kind: 'file' },
    { spaceId: space.id, slug: 'specs', relPath: 'guide', kind: 'directory' },
    { spaceId: space.id, slug: 'specs', relPath: '', kind: 'space' },
  ])

  // Dispose sess-1, upload v3: reused sess-1 starts silently, suppressed sess-suppress stays silent (v2 never committed), while surviving sess-2 receives v3 notice
  hostCtx.emit('session/disposed', { id: 'sess-1' })
  const updatedDocV3 = Buffer.from('# Updated Guide\n\nVersion 3 content.\n')
  assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${space.id}/documents`, updatedDocV3, {
    'X-KB-Rel-Path': encodeURIComponent('guide/readme.md'),
  })).status, 200)
  await providedService.syncNow()
  const sess1AfterDispose = promptEntry.text({ agent: { session: { id: 'sess-1' } } })
  const sessSuppressAfterV3 = promptEntry.text({ agent: { session: { id: 'sess-suppress' } } })
  const sess2AfterV3 = promptEntry.text({ agent: { session: { id: 'sess-2' } } })
  assert.equal(sess1AfterDispose.includes('Knowledge updated since earlier in this session'), false, 'disposed session resets baseline')
  assert.equal(sessSuppressAfterV3.includes('Knowledge updated since earlier in this session'), false, 'snapshot omitting dsmatrix:knowledge-attachments must not commit pending baseline')
  assert.ok(sess2AfterV3.includes('Knowledge updated since earlier in this session') && sess2AfterV3.includes('specs/guide/readme.md (v3)'), 'other active session still receives v3 update notice')
  console.log('✓ prompt temp-output guidance, double-eval commit semantics, dir/space digests, workspace isolation, and session/disposed reset verified')

  // Workspace confinement rejects outside path, symlink escape, and .credentials.yaml
  await assert.rejects(() => providedService.submitDocumentFromSession('sess-1', outsideFile, space.id, 'bad/out.txt'))
  await assert.rejects(() => providedService.submitDocumentFromSession('sess-1', escapeLink, space.id, 'bad/link.txt'))
  const credFile = join(workspaceDir, '.credentials.yaml')
  writeFileSync(credFile, 'refs: {}')
  await assert.rejects(() => providedService.submitDocumentFromSession('sess-1', credFile, space.id, 'bad/cred.yaml'))
  const shared = await providedService.submitDocumentFromSession('sess-1', wsFile, space.id, 'shared/report.md', 'Report')
  assert.equal(shared.ok, true)

  // Credential invalidation triggers auth_error on next remote fetch; restoring heals
  activeToken = 'kb-dsmatrix-invalid'
  writeFileSync(desiredSpacesPath, JSON.stringify({
    version: 1,
    spaces: ds.payload.knowledge.spaces.map(s => ({ ...s, manifestRevision: 99, manifestHash: 'c'.repeat(64) })),
  }))
  hostCtx.emit('credentials/reference-updated', 'DSMATRIX_KB_TOKEN')
  const authSnap = await providedService.syncNow()
  assert.equal(authSnap.authError, 'HTTP 401')
  activeToken = kbToken
  writeFileSync(desiredSpacesPath, JSON.stringify({ version: 1, spaces: ds.payload.knowledge.spaces }))
  hostCtx.emit('credentials/reference-updated', 'DSMATRIX_KB_TOKEN')
  await providedService.syncNow()

  // Verify chunked upload + abortUpload flow
  const aborted = await providedService.beginUpload(space.id, 'aborted/doc.md', 'Aborted', 'test', 100)
  assert.equal((await providedService.abortUpload(aborted.uploadId)).ok, true)
  const chunkPayload = Buffer.from('# Chunked Upload\nHello knowledge base!\n')
  const started = await providedService.beginUpload(space.id, 'chunked/doc.md', 'Chunked Doc', 'test', chunkPayload.length)
  assert.ok(started.uploadId.startsWith('kbu_'))
  await providedService.appendUploadChunk(started.uploadId, chunkPayload.subarray(0, 12).toString('base64'))
  await providedService.appendUploadChunk(started.uploadId, chunkPayload.subarray(12).toString('base64'))
  const finished = await providedService.finishUpload(started.uploadId)
  assert.equal(finished.ok, true)

  // 3. Load Client bundle into a REAL Cordis Context + TypertRegistry + ClientRemoteService
  //    to enforce exact Gateway argument counts, strict inject, Fiber disposal, and hot remount!
  let loadedClient
  const fakeWin = { __ModuleLoader__: { load: (m) => { loadedClient = m } } }
  vm.runInNewContext(clientSource, { window: fakeWin, globalThis: fakeWin })
  const clientMod = loadedClient.factory((id) => {
    if (id === 'react') return { useState: x => [x, () => {}], useEffect: () => {}, useRef: x => ({ current: x }), useSyncExternalStore: (_s, g) => g() }
    if (id === 'react-dom') return { createPortal: (c) => c }
    if (id === 'react/jsx-runtime') return { jsx: (t, p) => ({ t, p }), jsxs: (t, p) => ({ t, p }), Fragment: Symbol('F') }
    return {}
  })

  const { canMaintainKnowledgePath, createKnowledgeRemoteDescriptors } = await import('../packages/knowledge-plugin/src/shared/types.ts')
  assert.equal(canMaintainKnowledgePath({ permission: 'maintain', maintainPrefixes: ['eng/backend'] }, 'eng/backend/api.md'), true)
  assert.equal(canMaintainKnowledgePath({ permission: 'maintain', maintainPrefixes: ['eng/backend'] }, 'eng/frontend/ui.md'), false)
  assert.equal(canMaintainKnowledgePath({ permission: 'maintain' }, 'eng/frontend/ui.md'), true)
  const descriptorByEndpoint = new Map(createKnowledgeRemoteDescriptors().map(d => [`${d.namespace}/${d.method}`, d]))
  const invokeHost = async (endpoint, argsObj, signal) => {
    const desc = descriptorByEndpoint.get(endpoint)
    const vals = (desc?.parameters ?? []).map(p => argsObj[p.name])
    if (desc?.cancellation !== undefined) vals.push(signal)
    const method = endpoint.split('/')[1]
    return providedService[method](...vals)
  }

  const clientCtx = new CordisContext()
  clientCtx.plugin(TypertRegistryClient)
  clientCtx.provide('connection', {
    interactions: 'answer',
    isLoopback: true,
    generation: { getSnapshot: () => ({ host: { home: work } }), subscribe: () => () => {} },
    registerGenerationSource: () => () => {},
    start: () => ({ stop() {} }),
    openWebSocket: () => { throw new Error('unused') },
    rpc: {
      call: async (_base, endpoint, payload, signal) => {
        try {
          return { ok: true, value: await invokeHost(endpoint, payload?.args ?? {}, signal) }
        } catch (error) {
          return { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error), details: {} } }
        }
      },
      open: (_base, endpoint, payload, signal) => {
        const method = endpoint.split('/')[1]
        return providedService[method](signal)
      },
    },
  })
  clientCtx.plugin(GatewayClient)

  const registered = { at: null, menu: null, tab: null, slots: [] }
  clientCtx.provide('locale', { register: () => () => {}, bind: () => (k) => k })
  clientCtx.provide('slots', { inject: (_k, cb) => cb(), register: (opts) => { registered.slots.push(opts.name); return () => {} } })
  clientCtx.provide('inputTriggers', { registerSource: (src) => { registered.at = src; return () => {} } })
  clientCtx.provide('contextMenus', { register: (m) => { registered.menu = m; return () => {} }, notify: () => {} })
  clientCtx.provide('sidebarRightTabs', { register: (t) => { registered.tab = t; return () => {} } })
  clientCtx.provide('sidebarRight', { mounted: { getSnapshot: () => 'sess-1' }, openResource: () => {}, openTab: () => {} })
  clientCtx.provide('sessions', {
    list: { getSnapshot: () => ({ ids: ['sess-1'], byId: { 'sess-1': { projectionValues: { workingDirectory: workspaceDir } } }, phase: 'ready', projectionsBySession: {} }) },
  })
  await new Promise(r => setTimeout(r, 80))

  // First mount via real Cordis fiber
  const clientFiber1 = clientCtx.plugin(clientMod)
  await new Promise(r => setTimeout(r, 80))
  assert.ok(registered.at, 'inputTriggers source registered under real Cordis')
  assert.equal(registered.at.name, 'knowledge')
  assert.equal(registered.tab.kind, 'knowledge')
  assert.equal(typeof registered.tab.guide[0].id, 'string', 'guide entry must define id')
  assert.equal(typeof registered.tab.guide[0].order, 'number', 'guide entry must define order')
  assert.equal(typeof registered.tab.guide[0].title, 'function', 'guide entry must define title()')

  // Verify @ candidates shape & onPick({ candidate }) contract
  const cands = await registered.at.candidates({}, { query: 'readme' })
  assert.ok(cands.length >= 1)
  assert.equal(typeof cands[0].name, 'string', '@ candidate must include required name field')
  const picked = registered.at.onPick({ candidate: cands[0] })
  assert.ok(picked.insert.ref.includes('readme.md'))
  assert.ok(picked.insert.clipboardText.startsWith('@'))

  // Verify context menu excludes knowledgeDir and invokes 6-arg submitDocumentFromSession cleanly through real Gateway
  assert.equal(registered.menu.resolve({ sessionId: 'sess-1', path: join(dshHome, KNOWLEDGE_DIRNAME, 'specs', 'a.md') }).length, 0, 'context menu excludes knowledgeDir itself')
  const menuItems = registered.menu.resolve({ sessionId: 'sess-1', path: wsFile })
  assert.ok(menuItems.length >= 1)
  await menuItems[0].run()

  // Verify real Gateway argument count rejection if an optional arg is omitted
  const remoteKb = clientCtx.get('remote.knowledge')
  assert.ok(remoteKb && typeof remoteKb.abortUpload === 'function')
  await assert.rejects(() => remoteKb.reviewSubmission('x', 'approve'), /expected 3 business argument/)

  // Dispose & hot remount cleanly (verifies Fiber disposal and remote $mount cleanup)
  await clientFiber1.dispose()
  await new Promise(r => setTimeout(r, 40))
  const clientFiber2 = clientCtx.plugin(clientMod)
  await new Promise(r => setTimeout(r, 80))
  assert.ok(clientCtx.get('remote.knowledge'), 'hot remount succeeded without duplicate mount error')
  await clientFiber2.dispose()

  await hostFiber.dispose()
  await typertFiber.dispose()
  console.log('✓ real Cordis + Typert + Gateway host/client integration, strict inject, arg counts, and hot remount verified')

  // 3. Revoking all knowledge spaces (state.knowledge = undefined) clears synced files immediately
  applyDesiredState({ ...ds.payload, revision: ds.payload.revision + 5, knowledge: undefined }, { dshHome, lockedOverlayPath, policyPluginAvailable: true })
  assert.equal(existsSync(join(dshHome, KNOWLEDGE_DIRNAME)), false, 'revoking all spaces removes local knowledge directory')
  const disabledOverlay = readFileSync(lockedOverlayPath, 'utf8')
  assert.ok(disabledOverlay.includes('disabled: true'), 'locked overlay explicitly disables dsmatrix-knowledge when unauthorized')
  console.log('✓ revoking all spaces removes local knowledge directory and disables plugin')

  // 4. controller beforeWipe ordering + .knowledge-wipe-pending fallback + managed-boot cleanup
  const events = []
  const ctrlHome = join(work, 'ctrl-home')
  const ctrlManaged = join(work, 'ctrl-managed')
  mkdirSync(ctrlManaged, { recursive: true })
  const org = generateOrganizationKey()
  writeFileSync(join(ctrlManaged, 'organization-keys.json'), JSON.stringify({ keys: [org.record] }))
  writeFileSync(join(ctrlManaged, 'managed.json'), JSON.stringify(signDocument({
    schema: 'dsmatrix/desired-state', version: 1, revision: 1, issuedAt: '2026-12-20T00:00:00Z',
    organization: { id: 'acme', name: 'Acme' },
    knowledge: { serverUrl: base, credential: 'DSMATRIX_KB_TOKEN', spaces: [] },
  }, org.privateKeyPem)))
  let kbDirExistedDuringBeforeWipe
  const ctrl = createEnterpriseController({
    clientHome: ctrlHome,
    managedDir: ctrlManaged,
    clientVersion: '2.0.3',
    chinese: () => true,
    policyPluginAvailable: () => true,
    beforeWipe: async () => {
      kbDirExistedDuringBeforeWipe = existsSync(join(ctrl.dshHome(), KNOWLEDGE_DIRNAME))
      events.push('stopHost')
    },
    secrets: () => PLAIN_CODEC,
    openBrowser: async () => {},
    runPluginCommand: async () => ({ ok: true }),
    dshVersion: () => undefined,
    log: () => {},
  })
  await ctrl.prepare(false)
  const kbTestDir = join(ctrl.dshHome(), KNOWLEDGE_DIRNAME)
  mkdirSync(kbTestDir, { recursive: true })
  writeFileSync(join(kbTestDir, 'doc.txt'), 'hi')
  chmodSync(join(kbTestDir, 'doc.txt'), 0o444)

  // Real wipe: kbTestDir MUST still exist inside beforeWipe, and be gone AFTER prepare(false)
  writeFileSync(join(ctrlManaged, 'managed.json'), JSON.stringify(signDocument({
    schema: 'dsmatrix/desired-state', version: 1, revision: 2, issuedAt: '2026-12-20T00:00:01Z',
    organization: { id: 'acme', name: 'Acme' },
    wipe: true,
  }, org.privateKeyPem)))
  await ctrl.reloadManagedSource()
  await ctrl.prepare(false)
  assert.equal(events[0], 'stopHost', 'beforeWipe runs before file removal')
  assert.equal(kbDirExistedDuringBeforeWipe, true, 'knowledge dir must still exist when beforeWipe executes')
  assert.equal(existsSync(kbTestDir), false, 'wipe removes read-only knowledge dir after beforeWipe')

  // Pending marker cleanup via standalone helper & prepareManagedDesktopProfile
  mkdirSync(kbTestDir, { recursive: true })
  writeFileSync(join(kbTestDir, 'stale.txt'), 'stale')
  writeFileSync(join(ctrl.dshHome(), KNOWLEDGE_WIPE_PENDING_FILE), 'pending\n')
  const statePath = join(work, 'boot-state.json')
  writeFileSync(statePath, JSON.stringify({ state: { ...ds.payload, knowledge: undefined } }))
  prepareManagedDesktopProfile({ home: ctrl.dshHome(), statePath, lockedOverlayPath, policyPluginAvailable: true })
  assert.equal(existsSync(kbTestDir), false, 'managed-boot clears pending wipe before starting Host')
  assert.equal(existsSync(join(ctrl.dshHome(), KNOWLEDGE_WIPE_PENDING_FILE)), false)

  // Direct removeManagedConfiguration on read-only file
  mkdirSync(kbTestDir, { recursive: true })
  writeFileSync(join(kbTestDir, 'doc2.txt'), 'hi')
  chmodSync(join(kbTestDir, 'doc2.txt'), 0o444)
  removeManagedConfiguration({ dshHome: ctrl.dshHome(), lockedOverlayPath: ctrl.lockedOverlayPath() })
  assert.equal(existsSync(kbTestDir), false)
  assert.equal(cleanupPendingKnowledgeWipe(ctrl.dshHome()), false)
  ctrl.stop()
  console.log('✓ controller beforeWipe ordering, managed-boot cleanup, and .knowledge-wipe-pending recovery verified')
} finally {
  if (app !== undefined) await app.close()
  else if (db !== undefined) await db.close()
  rmSync(work, { recursive: true, force: true })
}
