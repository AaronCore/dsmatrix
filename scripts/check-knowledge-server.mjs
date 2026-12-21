/**
 * Integration tests for enterprise knowledge base server APIs (SQLite default,
 * PostgreSQL when DSMATRIX_CHECK_DATABASE_URL is set).
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { API, PROTOCOL_HEADER, PROTOCOL_VERSION, verifyDocument } from '@dsmatrix/protocol'
import { createApp } from '../apps/server/src/app.ts'
import { verifyAudit } from '../apps/server/src/audit.ts'
import { loadConfig } from '../apps/server/src/config.ts'
import { openDb } from '../apps/server/src/db.ts'
import { createKnowledgeStore } from '../apps/server/src/knowledge-store.ts'
import { createSealer } from '../apps/server/src/crypto.ts'
import { createStore } from '../apps/server/src/store.ts'

const work = mkdtempSync(join(tmpdir(), 'dsmatrix-kb-server-'))
const pgUrl = process.env['DSMATRIX_CHECK_DATABASE_URL']
const dbUrl = pgUrl || ('sqlite:' + join(work, 'server.sqlite'))
const kbDir = join(work, 'knowledge-blobs')
const tenantId = 'kb-check-' + Date.now()
const secret = 'k'.repeat(40)

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

async function createUpstreamStub() {
  const server = createServer((req, res) => {
    req.resume()
    res.writeHead(200, { 'content-type': 'application/json' })
    if (req.url?.includes('/key/generate')) {
      res.end(JSON.stringify({ key: 'sk-litellm-stub-' + Date.now() }))
      return
    }
    res.end(JSON.stringify({ ok: true, choices: [{ message: { role: 'assistant', content: 'ok' } }] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise(resolve => server.close(resolve)) }
}

async function enrollDevice(base, email, protocol = PROTOCOL_VERSION) {
  const { generateKeyPairSync } = await import('node:crypto')
  const { createDeviceProof, DEVICE_ID_HEADER, DEVICE_PROOF_HEADER, pkceChallenge } = await import('@dsmatrix/protocol')
  const verifier = 'v'.repeat(48)
  const start = await fetch(base + `${API.authorize}?response_type=code&client_id=dsmatrix&redirect_uri=${encodeURIComponent('http://127.0.0.1:43210/callback')}&state=st1&code_challenge=${pkceChallenge(verifier)}&code_challenge_method=S256`, { redirect: 'manual' })
  const flowCookie = start.headers.get('set-cookie')?.split(';')[0] ?? ''
  const html = await start.text()
  const flowId = /name="flow" value="([^"]+)"/.exec(html)?.[1] ?? ''
  assert.ok(flowId !== '', `expected flow id in authorize HTML (${start.status}): ${html.slice(0, 300)}`)
  const loginRes = await fetch(base + '/v1/auth/dev', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: flowCookie },
    body: new URLSearchParams({ flow: flowId, email }),
    redirect: 'manual',
  })
  const loc = loginRes.headers.get('location')
  assert.ok(loc, `dev login failed: ${loginRes.status} ${await loginRes.text()}`)
  const code = new URL(loc).searchParams.get('code')
  const tokenRes = await fetch(base + API.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: 'http://127.0.0.1:43210/callback', client_id: 'dsmatrix' }),
  })
  const tokens = await tokenRes.json()
  assert.equal(tokenRes.status, 200, JSON.stringify(tokens))
  const kp = generateKeyPairSync('ed25519')
  const pub = kp.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const enrollBody = JSON.stringify({ publicKey: pub, platform: 'darwin', arch: 'arm64', clientVersion: '2.0.3', hostname: 'kb-host' })
  const enrollRes = await fetch(base + API.devices, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + tokens.access_token,
      [PROTOCOL_HEADER]: String(protocol),
    },
    body: enrollBody,
  })
  const enrolled = await enrollRes.json()
  assert.equal(enrollRes.status, 200, JSON.stringify(enrolled))
  const signedFetch = (method, path, body = '') => {
    const proof = createDeviceProof(kp.privateKey, method, path, Date.now(), body)
    return fetch(base + path, {
      method,
      headers: {
        authorization: 'Bearer ' + tokens.access_token,
        [DEVICE_ID_HEADER]: enrolled.deviceId,
        [DEVICE_PROOF_HEADER]: proof,
        [PROTOCOL_HEADER]: String(protocol),
        ...(body !== '' ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== '' ? { body } : {}),
    })
  }
  return { deviceId: enrolled.deviceId, accessToken: tokens.access_token, refreshToken: tokens.refresh_token, user: tokens.user, signedFetch }
}

const upstream = await createUpstreamStub()
let db

try {
  // 1. Verify all 3 gateway modes issue independent kb-dsmatrix-* tokens and enforce cross-plane separation.
  for (const kind of ['none', 'litellm', 'direct']) {
    const modeTenant = `${tenantId}-${kind}`
    const modeDir = join(work, `blobs-${kind}`)
    const modeDbUrl = pgUrl || ('sqlite:' + join(work, `${kind}.sqlite`))
    const cfg = loadConfig({
      DSMATRIX_PUBLIC_URL: 'http://127.0.0.1',
      DSMATRIX_SERVER_SECRET: secret,
      DATABASE_URL: modeDbUrl,
      PORT: '0',
      HOST: '127.0.0.1',
      DSMATRIX_TENANT_ID: modeTenant,
      DSMATRIX_TENANT_NAME: 'KB Mode ' + kind,
      DSMATRIX_GATEWAY: kind,
      ...(kind === 'litellm' ? { LITELLM_URL: upstream.url, LITELLM_MASTER_KEY: 'sk-master' } : {}),
      ...(kind === 'direct' ? { DSMATRIX_UPSTREAM_URL: upstream.url + '/v1', DSMATRIX_UPSTREAM_KEY: 'sk-up' } : {}),
      DSMATRIX_BOOTSTRAP_TOKEN: 'boot-kb-' + kind,
      DSMATRIX_DEV_LOGIN: '1',
      DSMATRIX_KNOWLEDGE_DIR: modeDir,
    })
    const modeDb = await openDb(modeDbUrl)
    const app = await createApp({ config: cfg, db: modeDb })
    try {
      const base = await app.listen()
      cfg.publicUrl = base
      const login = await fetch(base + '/admin/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'boot-kb-' + kind }) })
      const cookie = login.headers.get('set-cookie').split(';')[0]
      const adminCall = async (method, path, body) => {
        const res = await fetch(base + path, {
          method,
          headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        })
        return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) }
      }
      const user = (await adminCall('POST', '/admin/api/users', { name: 'Alice', email: `alice-${kind}@acme.test`, role: 'member' })).body
      const space = (await adminCall('POST', '/admin/api/kb/spaces', { name: 'Spec', slug: 'spec-' + kind, syncPolicy: 'auto' })).body
      assert.equal((await adminCall('PUT', `/admin/api/kb/spaces/${space.id}/permissions`, {
        permissions: [{ targetType: 'user', targetId: user.id, permission: 'read' }],
      })).status, 200)

      if (kind === 'direct') {
        const gwProfile = (await adminCall('POST', '/admin/api/profiles', {
          name: 'Direct Gateway',
          spec: {
            models: {
              providers: {
                company: {
                  api: 'openai-completions',
                  baseURL: base + '/llm/v1',
                  credential: 'DSMATRIX_ORG_GATEWAY_KEY',
                  models: [{ id: 'deepseek-chat' }],
                },
              },
              default: { provider: 'company', model: 'deepseek-chat' },
            },
          },
        })).body
        assert.equal((await adminCall('POST', '/admin/api/bindings', { profileId: gwProfile.id, targetType: 'tenant' })).status, 200)
      }

      const dev = await enrollDevice(base, `alice-${kind}@acme.test`, 9)
      const dsRes = await dev.signedFetch('GET', API.desiredState)
      assert.equal(dsRes.status, 200)
      const ds = await dsRes.json()
      const keys = (await adminCall('GET', '/admin/api/enrollment')).body.keys
      const verified = verifyDocument(ds, keys)
      assert.equal(verified.ok, true)
      const kbToken = verified.value.credentials?.DSMATRIX_KB_TOKEN
      assert.ok(typeof kbToken === 'string' && kbToken.startsWith('kb-dsmatrix-'), `${kind}: expected independent kb-dsmatrix-* token`)
      const realGatewayToken = verified.value.credentials?.DSMATRIX_ORG_GATEWAY_KEY

      const listSpaces = await fetch(base + API.knowledgeSpaces, { headers: { authorization: 'Bearer ' + kbToken } })
      assert.equal(listSpaces.status, 200)

      const badKb = await fetch(base + API.knowledgeSpaces, {
        headers: { authorization: 'Bearer ' + (realGatewayToken ?? 'sk-dsmatrix-fake') },
      })
      assert.equal(badKb.status, 401, `${kind}: real gateway token rejected by /v1/knowledge/*`)

      if (kind === 'direct') {
        assert.ok(typeof realGatewayToken === 'string' && realGatewayToken.startsWith('sk-dsmatrix-'), 'direct mode issues real gateway key')
        const badProxy = await fetch(base + '/llm/v1/chat/completions', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + kbToken, 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'x', messages: [] }),
        })
        assert.equal(badProxy.status, 401, 'kb token rejected by model proxy')
        const badMcp = await fetch(base + '/mcp/test', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + kbToken, 'content-type': 'application/json' },
          body: '{}',
        })
        assert.equal(badMcp.status, 401, 'kb token rejected by MCP proxy')
      }
    } finally {
      await app.close()
    }
  }
  console.log('✓ all 3 gateway modes (none/litellm/direct) issue kb-dsmatrix-* tokens with cross-plane isolation')

  // 2. Full functional, security, ACL, Range, preview, submission, idle timeout, and GC suite.
  const cfg = loadConfig({
    DSMATRIX_PUBLIC_URL: 'http://127.0.0.1',
    DSMATRIX_SERVER_SECRET: secret,
    DATABASE_URL: dbUrl,
    PORT: '0',
    HOST: '127.0.0.1',
    DSMATRIX_TENANT_ID: tenantId,
    DSMATRIX_TENANT_NAME: 'KB Full Test',
    DSMATRIX_GATEWAY: 'none',
    DSMATRIX_BOOTSTRAP_TOKEN: 'boot-kb-full',
    DSMATRIX_DEV_LOGIN: '1',
    DSMATRIX_KNOWLEDGE_DIR: kbDir,
    DSMATRIX_KNOWLEDGE_MAX_FILE_MB: '2',
    DSMATRIX_KNOWLEDGE_DEFAULT_QUOTA_GB: '1',
    DSMATRIX_KNOWLEDGE_MAX_VERSIONS: '3',
    DSMATRIX_KNOWLEDGE_TRASH_RETENTION_DAYS: '1',
  })
  db = await openDb(dbUrl)
  const app = await createApp({ config: cfg, db })
  try {
    const base = await app.listen()
    cfg.publicUrl = base
    const login = await fetch(base + '/admin/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'boot-kb-full' }) })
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
      const ct = res.headers.get('content-type') ?? ''
      return {
        status: res.status,
        headers: res.headers,
        body: ct.includes('application/json') ? await res.json().catch(() => null) : await res.arrayBuffer(),
      }
    }

    // Create departments, users, profile, spaces
    const rootDept = (await adminCall('POST', '/admin/api/departments', { name: 'Engineering' })).body
    const childDept = (await adminCall('POST', '/admin/api/departments', { name: 'Platform', parentId: rootDept.id })).body
    const alice = (await adminCall('POST', '/admin/api/users', { name: 'Alice', email: 'alice@kb.test', role: 'member', departmentId: childDept.id })).body
    const bob = (await adminCall('POST', '/admin/api/users', { name: 'Bob', email: 'bob@kb.test', role: 'member' })).body
    assert.ok(bob.id)
    const maint = (await adminCall('POST', '/admin/api/users', { name: 'Maintainer', email: 'maint@kb.test', role: 'member' })).body
    const folderReader = (await adminCall('POST', '/admin/api/users', { name: 'Folder reader', email: 'folder-reader@kb.test', role: 'member' })).body

    const spaceA = (await adminCall('POST', '/admin/api/kb/spaces', { name: '研发规范', slug: 'eng-specs', syncPolicy: 'auto' })).body
    const spaceOpt = (await adminCall('POST', '/admin/api/kb/spaces', { name: '可选资料', slug: 'opt-docs', syncPolicy: 'optional' })).body
    const spaceB = (await adminCall('POST', '/admin/api/kb/spaces', { name: '财务资料', slug: 'fin-docs', syncPolicy: 'auto' })).body
    const folderSpace = (await adminCall('POST', '/admin/api/kb/spaces', { name: '目录权限', slug: 'folder-acl', syncPolicy: 'auto' })).body
    assert.equal(spaceA.id.startsWith('kbs_'), true)
    assert.equal('allowDownload' in spaceA, false, 'admin space create omits allowDownload')

    // PATCH /admin/api/kb/spaces/:id updates metadata, persists, audits, and omits allowDownload
    const patchedA = await adminCall('PATCH', `/admin/api/kb/spaces/${spaceA.id}`, {
      name: '研发规范（已更新）',
      description: '核心研发文档库',
      allowContributions: false,
    })
    assert.equal(patchedA.status, 200)
    assert.equal(patchedA.body.name, '研发规范（已更新）')
    assert.equal(patchedA.body.description, '核心研发文档库')
    assert.equal(patchedA.body.allowContributions, false)
    assert.equal('allowDownload' in patchedA.body, false, 'admin space patch omits allowDownload')
    const fetchedA = await adminCall('GET', `/admin/api/kb/spaces/${spaceA.id}`)
    assert.equal(fetchedA.status, 200)
    assert.equal(fetchedA.body.description, '核心研发文档库')
    assert.equal(fetchedA.body.allowContributions, false)
    assert.equal('allowDownload' in fetchedA.body, false, 'admin space get omits allowDownload')
    const restoreA = await adminCall('PATCH', `/admin/api/kb/spaces/${spaceA.id}`, {
      name: '研发规范',
      description: '',
      allowContributions: true,
    })
    assert.equal(restoreA.status, 200)
    assert.equal(restoreA.body.allowContributions, true)

    // Archive and recreate same slug
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceB.id}/archive`, {})).status, 200)
    const spaceB2 = (await adminCall('POST', '/admin/api/kb/spaces', { name: '财务新空间', slug: 'fin-docs', syncPolicy: 'auto' })).body
    assert.equal(spaceB2.slug, 'fin-docs')

    // Permissions: dept inherits to childDept; maint maintains spaceA
    assert.equal((await adminCall('PUT', `/admin/api/kb/spaces/${spaceA.id}/permissions`, {
      permissions: [
        { targetType: 'department', targetId: rootDept.id, permission: 'read' },
        { targetType: 'user', targetId: maint.id, permission: 'maintain' },
      ],
    })).status, 200)
    assert.equal((await adminCall('PUT', `/admin/api/kb/spaces/${spaceOpt.id}/permissions`, {
      permissions: [{ targetType: 'user', targetId: alice.id, permission: 'read' }],
    })).status, 200)

    // Profile knowledgeLibrary linkage + archive 409 guard returns { id, name }
    const profile = (await adminCall('POST', '/admin/api/profiles', { name: 'KB Profile', spec: { knowledgeLibrary: [spaceB2.id] } })).body
    const archBlocked = await adminCall('POST', `/admin/api/kb/spaces/${spaceB2.id}/archive`, {})
    assert.equal(archBlocked.status, 409)
    assert.equal(archBlocked.body.error, 'kb_space_in_use')
    assert.deepEqual(archBlocked.body.profiles, [{ id: profile.id, name: 'KB Profile' }])
    assert.equal((await adminCall('POST', '/admin/api/bindings', { profileId: profile.id, targetType: 'user', targetId: alice.id })).status, 200)

    // Folder-scoped read access filters manifests and blobs on complete path boundaries.
    await adminCall('POST', `/admin/api/kb/spaces/${folderSpace.id}/documents`, Buffer.from('hr'), { 'X-KB-Rel-Path': encodeURIComponent('hr/policy.md') })
    await adminCall('POST', `/admin/api/kb/spaces/${folderSpace.id}/documents`, Buffer.from('ops'), { 'X-KB-Rel-Path': encodeURIComponent('hr-ops/notes.md') })
    await adminCall('POST', `/admin/api/kb/spaces/${folderSpace.id}/documents`, Buffer.from('root'), { 'X-KB-Rel-Path': encodeURIComponent('root.md') })
    assert.equal((await adminCall('PUT', `/admin/api/kb/spaces/${folderSpace.id}/permissions`, {
      pathPrefix: 'hr', permissions: [{ targetType: 'user', targetId: folderReader.id, permission: 'read', pathPrefix: 'hr' }],
    })).status, 200)
    const folderDevice = await enrollDevice(base, 'folder-reader@kb.test', 9)
    const folderDesired = await (await folderDevice.signedFetch('GET', API.desiredState)).json()
    const folderToken = folderDesired.payload.credentials.DSMATRIX_KB_TOKEN
    const folderManifest = await fetch(base + `${API.knowledgeSpaces}/${folderSpace.id}/manifest`, { headers: { authorization: 'Bearer ' + folderToken } })
    assert.equal(folderManifest.status, 200)
    assert.deepEqual((await folderManifest.json()).documents.map(document => document.relPath), ['hr/policy.md'])
    const folderBlob = await fetch(base + `${API.knowledgeBlobs}/${sha256Hex(Buffer.from('ops'))}`, { headers: { authorization: 'Bearer ' + folderToken } })
    assert.equal(folderBlob.status, 403)

    // Permissions validation: non-array -> 400, tenant+maintain -> 400
    assert.equal((await adminCall('PUT', `/admin/api/kb/spaces/${spaceA.id}/permissions`, { permissions: 'bad' })).status, 400)
    assert.equal((await adminCall('PUT', `/admin/api/kb/spaces/${spaceA.id}/permissions`, {
      permissions: [{ targetType: 'tenant', targetId: '', permission: 'maintain' }],
    })).status, 400)

    // Admin desired-state preview includes knowledge & masked DSMATRIX_KB_TOKEN
    const adminPreview = await adminCall('GET', `/admin/api/users/${alice.id}/desired-state`)
    assert.equal(adminPreview.status, 200)
    assert.ok(adminPreview.body.knowledge !== undefined)
    assert.equal(adminPreview.body.credentials?.DSMATRIX_KB_TOKEN, '••••••')

    // Auditor is strictly read-only
    const auditor = (await adminCall('POST', '/admin/api/users', { name: 'Auditor', email: 'auditor@kb.test', role: 'auditor', password: 'Password123' })).body
    assert.ok(auditor.id)
    const audLogin = await fetch(base + '/admin/api/login/dev', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'auditor@kb.test' }),
    })
    assert.equal(audLogin.status, 200, 'auditor dev login should succeed')
    const audCookie = audLogin.headers.get('set-cookie').split(';')[0]
    const audWrite = await fetch(base + '/admin/api/kb/spaces', {
      method: 'POST',
      headers: { cookie: audCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Nope', slug: 'nope' }),
    })
    assert.equal(audWrite.status, 403)

    // Protocol < 9 does not receive knowledge config or token
    const devV8 = await enrollDevice(base, 'alice@kb.test', 8)
    const dsV8 = await (await devV8.signedFetch('GET', API.desiredState)).json()
    assert.equal(dsV8.payload.knowledge, undefined)
    assert.equal(dsV8.payload.credentials?.DSMATRIX_KB_TOKEN, undefined)

    // Protocol 9 receives knowledge spaces; optional unsubscribed omits manifestHash
    const devAlice = await enrollDevice(base, 'alice@kb.test', 9)
    const devMaint = await enrollDevice(base, 'maint@kb.test', 9)
    const devBob = await enrollDevice(base, 'bob@kb.test', 9)
    const dsAlice = await (await devAlice.signedFetch('GET', API.desiredState)).json()
    const dsMaint = await (await devMaint.signedFetch('GET', API.desiredState)).json()
    const aliceKbToken = dsAlice.payload.credentials.DSMATRIX_KB_TOKEN
    const maintKbToken = dsMaint.payload.credentials.DSMATRIX_KB_TOKEN
    assert.ok(aliceKbToken.startsWith('kb-dsmatrix-'))
    const optEntry = dsAlice.payload.knowledge.spaces.find(s => s.id === spaceOpt.id)
    assert.equal(optEntry.subscribed, false)
    assert.equal(optEntry.manifestHash, undefined)
    assert.equal(dsAlice.payload.knowledge.spaces.every(s => !('allowDownload' in s)), true, 'desired-state omits allowDownload')
    const kbSpacesList = await fetch(base + API.knowledgeSpaces, { headers: { authorization: 'Bearer ' + aliceKbToken } })
    assert.equal(kbSpacesList.status, 200)
    const kbSpacesBody = await kbSpacesList.json()
    assert.ok(Array.isArray(kbSpacesBody.spaces) && kbSpacesBody.spaces.some(s => s.id === spaceOpt.id), 'GET /v1/knowledge/spaces returns space list')
    assert.equal(kbSpacesBody.spaces.every(s => !('allowDownload' in s)), true, 'GET /v1/knowledge/spaces omits allowDownload')
    const b2Entry = dsAlice.payload.knowledge.spaces.find(s => s.id === spaceB2.id)
    assert.equal(b2Entry.syncPolicy, 'auto', 'profile-linked space forces auto sync')

    // Upload documents: PDF, PNG, HTML (downgraded to text/plain), Chinese filename, and test collision/invalid path
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF\n')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
    const htmlBytes = Buffer.from('<script>alert(1)</script>')
    const docPdf = (await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, pdfBytes, {
      'X-KB-Rel-Path': encodeURIComponent('policy/报销制度.pdf'),
      'X-KB-Title': encodeURIComponent('报销制度'),
    })).body
    assert.equal(docPdf.currentVersion, 1)
    const docPng = (await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, pngBytes, { 'X-KB-Rel-Path': encodeURIComponent('img/logo.png') })).body
    const docHtml = (await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, htmlBytes, { 'X-KB-Rel-Path': encodeURIComponent('web/page.html') })).body

    // Path collision (PG collation-safe) and cross-platform invalid path rejection
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('policy/报销制度.pdf/child.md') })).status, 409)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('policy') })).status, 409)
    // Sibling file with `+` must NOT falsely collide with `report`
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('plus'), { 'X-KB-Rel-Path': encodeURIComponent('report+1.pdf') })).status, 201)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('base'), { 'X-KB-Rel-Path': encodeURIComponent('report') })).status, 201)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('CON.txt') })).status, 400)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('CON .txt') })).status, 400)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('a:b.txt') })).status, 400)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('a"b.txt') })).status, 400)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('长'.repeat(90) + '.md') })).status, 400)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('../escape.txt') })).status, 400)

    // Archived space rejects document mutations (409)
    const archivedDoc = (await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('fake'), { 'X-KB-Rel-Path': encodeURIComponent('fake.pdf') })).body
    assert.equal((await adminCall('GET', `/admin/api/kb/documents/${archivedDoc.id}/preview`)).status, 415, 'spoofed PDF magic rejected')
    assert.equal((await adminCall('DELETE', `/admin/api/kb/documents/${archivedDoc.id}`)).status, 200)
    assert.equal((await adminCall('PATCH', `/admin/api/kb/documents/${docPdf.id}`, { relPath: 'policy/moved.pdf', title: '报销制度' })).status, 200)
    assert.equal((await adminCall('PATCH', `/admin/api/kb/documents/${docPdf.id}`, { relPath: 'policy/报销制度.pdf', title: '报销制度' })).status, 200)

    // Weak ETag If-None-Match returns 304 on manifest
    const manRes = await fetch(base + `${API.knowledgeSpaces}/${spaceA.id}/manifest`, {
      headers: { authorization: 'Bearer ' + aliceKbToken },
    })
    assert.equal(manRes.status, 200)
    const manEtag = manRes.headers.get('etag')
    assert.ok(manEtag && manEtag.startsWith('W/"'))
    const man304 = await fetch(base + `${API.knowledgeSpaces}/${spaceA.id}/manifest`, {
      headers: { authorization: 'Bearer ' + aliceKbToken, 'if-none-match': manEtag },
    })
    assert.equal(man304.status, 304)

    // Archived space refuses modifying docs inside it
    const archTemp = (await adminCall('POST', '/admin/api/kb/spaces', { name: 'Arch Temp', slug: 'arch-temp', syncPolicy: 'auto' })).body
    const archTempDoc = (await adminCall('POST', `/admin/api/kb/spaces/${archTemp.id}/documents`, Buffer.from('x'), { 'X-KB-Rel-Path': encodeURIComponent('a.txt') })).body
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${archTemp.id}/archive`, {})).status, 200)
    assert.equal((await adminCall('DELETE', `/admin/api/kb/documents/${archTempDoc.id}`)).status, 409)

    // Delete and recreate same path
    assert.equal((await adminCall('DELETE', `/admin/api/kb/documents/${docHtml.id}`)).status, 200)
    const docHtml2 = (await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, htmlBytes, { 'X-KB-Rel-Path': encodeURIComponent('web/page.html') })).body
    assert.equal(docHtml2.relPath, 'web/page.html')

    // Preview headers & Magic Bytes
    const pdfPrev = await adminCall('GET', `/admin/api/kb/documents/${docPdf.id}/preview`)
    assert.equal(pdfPrev.status, 200)
    assert.equal(pdfPrev.headers.get('content-type'), 'application/pdf')
    assert.equal(pdfPrev.headers.get('x-frame-options'), 'SAMEORIGIN')
    assert.match(pdfPrev.headers.get('content-security-policy'), /frame-ancestors 'self'/)
    const pngPrev = await adminCall('GET', `/admin/api/kb/documents/${docPng.id}/preview`)
    assert.equal(pngPrev.headers.get('content-type'), 'image/png')
    assert.equal(pngPrev.headers.get('x-frame-options'), 'DENY')
    const htmlPrev = await adminCall('GET', `/admin/api/kb/documents/${docHtml2.id}/preview`)
    assert.equal(htmlPrev.headers.get('content-type'), 'text/plain; charset=utf-8')
    assert.match(htmlPrev.headers.get('content-security-policy'), /sandbox/)

    // RFC 5987 download header & crossSiteDownload rejection
    const dl = await adminCall('GET', `/admin/api/kb/documents/${docPdf.id}/download`)
    assert.equal(dl.status, 200)
    assert.match(dl.headers.get('content-disposition'), /filename\*=UTF-8''/)
    const crossSite = await fetch(base + `/admin/api/kb/documents/${docPdf.id}/download`, {
      headers: { cookie, 'sec-fetch-site': 'cross-site' },
    })
    assert.equal(crossSite.status, 403)

    // Single-segment Range 206, 416, and multi-range fallback 200
    const r206 = await fetch(base + `${API.knowledgeBlobs}/${docPdf.sha256}`, {
      headers: { authorization: 'Bearer ' + aliceKbToken, range: 'bytes=0-4' },
    })
    assert.equal(r206.status, 206)
    assert.equal(Buffer.from(await r206.arrayBuffer()).toString('ascii'), '%PDF-')
    const r416 = await fetch(base + `${API.knowledgeBlobs}/${docPdf.sha256}`, {
      headers: { authorization: 'Bearer ' + aliceKbToken, range: 'bytes=99999-100000' },
    })
    assert.equal(r416.status, 416)
    const rMulti = await fetch(base + `${API.knowledgeBlobs}/${docPdf.sha256}`, {
      headers: { authorization: 'Bearer ' + aliceKbToken, range: 'bytes=0-1, 2-3' },
    })
    assert.equal(rMulti.status, 200)

    // Cross-space IDOR check by maintainer
    const docInB2 = (await adminCall('POST', `/admin/api/kb/spaces/${spaceB2.id}/documents`, Buffer.from('fin'), { 'X-KB-Rel-Path': encodeURIComponent('secret.txt') })).body
    const idor = await fetch(base + `${API.knowledgeSpaces}/${spaceA.id}/documents/${docInB2.id}`, {
      method: 'DELETE',
      headers: { authorization: 'Bearer ' + maintKbToken },
    })
    assert.equal(idor.status, 404)

    // Version pruning (max 3) & rollback optimistic lock 409
    await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('v2'), { 'X-KB-Rel-Path': encodeURIComponent('web/page.html'), 'X-KB-Expected-Version': '1' })
    await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('v3'), { 'X-KB-Rel-Path': encodeURIComponent('web/page.html') })
    await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents`, Buffer.from('v4'), { 'X-KB-Rel-Path': encodeURIComponent('web/page.html') })
    const docDetail = (await adminCall('GET', `/admin/api/kb/documents/${docHtml2.id}`)).body
    assert.equal(docDetail.versions.length, 3, 'version history pruned to max 3')
    assert.equal((await adminCall('POST', `/admin/api/kb/documents/${docHtml2.id}/rollback`, { version: 2, expectedVersion: 1 })).status, 409)
    assert.equal((await adminCall('POST', `/admin/api/kb/documents/${docHtml2.id}/rollback`, { version: 2, expectedVersion: 4 })).status, 200)

    // Pure document upload does not wake protocol < 9 or unsubscribed optional spaces (sample BEFORE upload!)
    const beforeOptRev = (await db.get('SELECT config_revision FROM tenants WHERE id = $1', [tenantId])).config_revision
    const dsAliceAfterOpt = await adminCall('POST', `/admin/api/kb/spaces/${spaceOpt.id}/documents`, Buffer.from('opt-content'), { 'X-KB-Rel-Path': encodeURIComponent('opt.md') })
    assert.equal(dsAliceAfterOpt.status, 201)
    const dsAlice2 = await (await devAlice.signedFetch('GET', API.desiredState)).json()
    assert.equal(dsAlice2.payload.revision, beforeOptRev, 'doc upload must not bump config_revision')
    assert.equal(dsAlice2.payload.knowledge.spaces.find(s => s.id === spaceOpt.id).manifestHash, undefined)

    // Batch commit endpoint bumps kb_revision explicitly
    const kbRevBefore = Number((await db.get('SELECT kb_revision FROM tenants WHERE id = $1', [tenantId])).kb_revision)
    assert.equal((await adminCall('POST', `/admin/api/kb/spaces/${spaceOpt.id}/commit`, {})).status, 200)
    const kbRevAfter = Number((await db.get('SELECT kb_revision FROM tenants WHERE id = $1', [tenantId])).kb_revision)
    assert.ok(kbRevAfter > kbRevBefore, 'commit endpoint bumps kb_revision')

    // Submission rate limit (10 pending per user) & review approval
    for (let i = 0; i < 10; i += 1) {
      const sRes = await fetch(base + API.knowledgeSubmissions, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + aliceKbToken,
          'content-type': 'application/octet-stream',
          'x-kb-space-id': spaceA.id,
          'x-kb-rel-path': encodeURIComponent(`shared/s${i}.md`),
        },
        body: Buffer.from(`submission ${i}`),
      })
      assert.equal(sRes.status, 201)
    }
    const s11 = await fetch(base + API.knowledgeSubmissions, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + aliceKbToken,
        'content-type': 'application/octet-stream',
        'x-kb-space-id': spaceA.id,
        'x-kb-rel-path': encodeURIComponent('shared/s10.md'),
      },
      body: Buffer.from('overflow'),
    })
    assert.equal(s11.status, 429)

    // Unauthorized/over-limit submissions must NOT leak bytes into kb_blobs
    const quotaBeforeLeak = (await adminCall('GET', '/admin/api/kb/quota')).body.physicalUsedBytes
    const deniedSub = await fetch(base + API.knowledgeSubmissions, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + aliceKbToken,
        'content-type': 'application/octet-stream',
        'x-kb-space-id': spaceA.id,
        'x-kb-rel-path': encodeURIComponent('shared/leak.bin'),
      },
      body: Buffer.from('must-not-persist-' + Date.now()),
    })
    assert.equal(deniedSub.status, 429)
    const quotaAfterLeak = (await adminCall('GET', '/admin/api/kb/quota')).body.physicalUsedBytes
    assert.equal(quotaAfterLeak, quotaBeforeLeak, 'rejected submission must not consume kb_blobs quota')

    // Submission binary download endpoint & crossSiteDownload guard
    const subsForA = await (await fetch(base + `${API.knowledgeSpaces}/${spaceA.id}/submissions?status=pending`, {
      headers: { authorization: 'Bearer ' + maintKbToken },
    })).json()
    assert.equal(subsForA.submissions.length, 10)
    const subDl = await adminCall('GET', `/admin/api/kb/submissions/${subsForA.submissions[0].id}/download`)
    assert.equal(subDl.status, 200)
    assert.match(subDl.headers.get('content-disposition'), /filename\*=UTF-8''/)
    const subCross = await fetch(base + `/admin/api/kb/submissions/${subsForA.submissions[0].id}/download`, {
      headers: { cookie, 'sec-fetch-site': 'cross-site' },
    })
    assert.equal(subCross.status, 403)
    const approveRes = await fetch(base + `${API.knowledgeSubmissions}/${subsForA.submissions[0].id}/review`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + maintKbToken, 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approve', reviewNote: 'ok' }),
    })
    assert.equal(approveRes.status, 200)

    // With idle timeout DISABLED (default), revoking session (email change) blocks write endpoints too
    const emailChangeUser = (await adminCall('POST', '/admin/api/users', { name: 'EmailTest', email: 'email1@kb.test', role: 'member' })).body
    await adminCall('PUT', `/admin/api/kb/spaces/${spaceA.id}/permissions`, {
      permissions: [
        { targetType: 'department', targetId: rootDept.id, permission: 'read' },
        { targetType: 'user', targetId: maint.id, permission: 'maintain' },
        { targetType: 'user', targetId: emailChangeUser.id, permission: 'maintain' },
      ],
    })
    const devEmail = await enrollDevice(base, 'email1@kb.test', 9)
    const dsEmail = await (await devEmail.signedFetch('GET', API.desiredState)).json()
    const emailKbToken = dsEmail.payload.credentials.DSMATRIX_KB_TOKEN
    await adminCall('PATCH', `/admin/api/users/${emailChangeUser.id}`, { email: 'email2@kb.test' })
    const writeAfterEmailChange = await fetch(base + `${API.knowledgeSpaces}/${spaceA.id}/documents`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + emailKbToken,
        'content-type': 'application/octet-stream',
        'x-kb-rel-path': encodeURIComponent('evil.txt'),
      },
      body: Buffer.from('should fail'),
    })
    assert.equal(writeAfterEmailChange.status, 401, 'email change revokes kb token on write endpoints even with idle timeout off')

    // Logout immediately revokes the device's kb token
    const logoutUser = (await adminCall('POST', '/admin/api/users', { name: 'LogoutTest', email: 'logout@kb.test', role: 'member' })).body
    await adminCall('PUT', `/admin/api/kb/spaces/${spaceA.id}/permissions`, {
      permissions: [
        { targetType: 'department', targetId: rootDept.id, permission: 'read' },
        { targetType: 'user', targetId: maint.id, permission: 'maintain' },
        { targetType: 'user', targetId: emailChangeUser.id, permission: 'maintain' },
        { targetType: 'user', targetId: logoutUser.id, permission: 'read' },
      ],
    })
    const devLogout = await enrollDevice(base, 'logout@kb.test', 9)
    const dsLogout = await (await devLogout.signedFetch('GET', API.desiredState)).json()
    const logoutKbToken = dsLogout.payload.credentials.DSMATRIX_KB_TOKEN
    assert.equal((await fetch(base + API.knowledgeSpaces, { headers: { authorization: 'Bearer ' + logoutKbToken } })).status, 200)
    assert.equal((await fetch(base + API.logout, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ refresh_token: devLogout.refreshToken }),
    })).status, 200)
    assert.equal((await fetch(base + API.knowledgeSpaces, { headers: { authorization: 'Bearer ' + logoutKbToken } })).status, 401, 'logout revokes device kb token immediately')

    // Idle timeout: background read-only endpoints do not refresh last_active_at and return 401 when expired
    await adminCall('PATCH', '/admin/api/organization', { idleTimeoutEnabled: true, idleTimeoutMinutes: 15 })
    const oldTime = Date.now() - 20 * 60_000
    await db.run('UPDATE sessions SET last_active_at = $1 WHERE tenant_id = $2 AND user_id = $3', [oldTime, tenantId, alice.id])
    const idleRead = await fetch(base + API.knowledgeSpaces, { headers: { authorization: 'Bearer ' + aliceKbToken } })
    assert.equal(idleRead.status, 401)
    const stillOld = await db.get('SELECT last_active_at FROM sessions WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1', [tenantId, alice.id])
    assert.equal(Number(stillOld.last_active_at), oldTime, 'background read must not touch last_active_at')

    // Revoking device immediately revokes kb token
    assert.equal((await adminCall('POST', `/admin/api/devices/${devMaint.deviceId}/revoke`, {})).status, 200)
    const revokedCall = await fetch(base + API.knowledgeSpaces, { headers: { authorization: 'Bearer ' + maintKbToken } })
    assert.equal(revokedCall.status, 401)

    // Delayed CAS GC: protect blob inside grace window, remove orphan past grace window
    const freshBytes = Buffer.from('fresh-gc-payload')
    const freshHash = sha256Hex(freshBytes)
    const freshDir = join(kbDir, tenantId, freshHash.slice(0, 2))
    mkdirSync(freshDir, { recursive: true })
    const freshPath = join(freshDir, freshHash + '.bin')
    writeFileSync(freshPath, freshBytes)
    await db.run(
      'INSERT INTO kb_blobs (tenant_id, sha256, size_bytes, created_at, last_referenced_at) VALUES ($1, $2, $3, $4, $4)',
      [tenantId, freshHash, freshBytes.length, Date.now()],
    )
    const orphanBytes = Buffer.from('orphan-gc-payload')
    const orphanHash = sha256Hex(orphanBytes)
    const orphanDir = join(kbDir, tenantId, orphanHash.slice(0, 2))
    mkdirSync(orphanDir, { recursive: true })
    const orphanPath = join(orphanDir, orphanHash + '.bin')
    writeFileSync(orphanPath, orphanBytes)
    const tmpOrphan = join(kbDir, tenantId, '.tmp-old.bin')
    writeFileSync(tmpOrphan, 'stale')
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000)
    utimesSync(tmpOrphan, twoDaysAgo, twoDaysAgo)
    await db.run(
      'INSERT INTO kb_blobs (tenant_id, sha256, size_bytes, created_at, last_referenced_at) VALUES ($1, $2, $3, $4, $4)',
      [tenantId, orphanHash, orphanBytes.length, Date.now() - 2 * 3_600_000],
    )
    const store = createStore(db, tenantId, createSealer(secret))
    const ks = createKnowledgeStore(store, cfg, createSealer(secret))
    const gc = await ks.runRetention(Date.now())
    assert.ok(gc.removedTmp >= 1 && gc.removedBlobs >= 1)
    assert.equal(existsSync(orphanPath), false)
    assert.equal(existsSync(tmpOrphan), false)
    assert.equal(existsSync(freshPath), true, 'blob inside grace window must be kept')

    // migrateLegacy clears kb_device_tokens on --force-clear-sessions
    if (!pgUrl) {
      const { migrateLegacy } = await import('../apps/server/src/migrate-legacy.ts')
      const migDbPath = join(work, 'mig-test.sqlite')
      const migDb = await openDb('sqlite:' + migDbPath)
      const { migrate } = await import('../apps/server/src/migrations.ts')
      await migrate(migDb)
      const sealer = createSealer(secret)
      await migDb.run(
        'INSERT INTO kb_device_tokens (tenant_id, device_id, user_id, token_hash, token_sealed, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, NULL)',
        ['t1', 'd1', 'u1', sha256Hex('tok'), sealer.seal('kb-dsmatrix-tok'), Date.now()],
      )
      await migDb.close()
      const migRes = await migrateLegacy({ databaseUrl: 'sqlite:' + migDbPath, secret, forceClearSessions: true })
      assert.equal(migRes.kbDeviceTokensDeleted, 1)
    }

    // Verify batch folder upload with Chinese folder name and book-title marks
    const batchFiles = [
      '国标/GB 45438-2025《网络安全技术 人工智能生成合成内容标识办法》.pdf',
      '国标/GBT 45652-2025 《网络安全技术 生成式人工智能预训练和优化训练数据安全规范》.pdf',
      '国标/GBT 45654-2025《网络安全技术 生成式人工智能服务安全基本要求》.pdf',
    ]
    for (let i = 0; i < batchFiles.length; i += 1) {
      const relPath = batchFiles[i]
      const fileName = relPath.split('/').at(-1)
      const payload = Buffer.from(`%PDF-1.4\n% batch file ${i}\n%%EOF\n`)
      const upRes = await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/documents?batchCommit=0`, payload, {
        'X-KB-Rel-Path': encodeURIComponent(relPath),
        'X-KB-Title': encodeURIComponent(fileName),
      })
      assert.equal(upRes.status, 201, `batch upload failed for ${relPath}: ${JSON.stringify(upRes.body)}`)
    }
    const commitRes = await adminCall('POST', `/admin/api/kb/spaces/${spaceA.id}/commit`, {})
    assert.equal(commitRes.status, 200)
    const listedRes = await adminCall('GET', `/admin/api/kb/spaces/${spaceA.id}/documents`)
    assert.equal(listedRes.status, 200)
    const listedPaths = new Set(listedRes.body.map(doc => doc.relPath))
    for (const relPath of batchFiles) {
      assert.equal(listedPaths.has(relPath), true, `expected uploaded document ${relPath} in space listing`)
    }

    // Verify bob (no grants) receives no knowledge config or token and audit chain stays intact
    const dsBob = await (await devBob.signedFetch('GET', API.desiredState)).json()
    assert.equal(dsBob.payload.knowledge, undefined)
    assert.equal(dsBob.payload.credentials?.DSMATRIX_KB_TOKEN, undefined)
    assert.equal((await adminCall('GET', `/admin/api/kb/spaces/${spaceA.id}`)).status, 200)
    assert.equal((await verifyAudit(db, tenantId)).ok, true)
  } finally {
    await app.close()
  }

  // 3. Static deployment config assertions for persistent storage defaults.
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const dockerfile = readFileSync(join(repoRoot, 'apps/server/Dockerfile'), 'utf8')
  const composeYml = readFileSync(join(repoRoot, 'deploy/docker-compose.yml'), 'utf8')
  assert.match(dockerfile, /DSMATRIX_RUNTIME_PACKS_DIR=\/data\/runtime-packs/, 'Dockerfile must set DSMATRIX_RUNTIME_PACKS_DIR')
  assert.match(dockerfile, /DSMATRIX_CLIENT_RELEASES_DIR=\/data\/client-releases/, 'Dockerfile must set DSMATRIX_CLIENT_RELEASES_DIR')
  assert.match(dockerfile, /DSMATRIX_KNOWLEDGE_DIR=\/data\/knowledge-blobs/, 'Dockerfile must set DSMATRIX_KNOWLEDGE_DIR')
  assert.match(composeYml, /DSMATRIX_KNOWLEDGE_DIR:\s*\/data\/knowledge-blobs/, 'docker-compose.yml must set DSMATRIX_KNOWLEDGE_DIR')

  // 4. Unwritable knowledge storage directory surfaces kb_storage_unwritable (POSIX non-root only).
  if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
    const readonlyDir = join(work, 'readonly-blobs')
    mkdirSync(readonlyDir, { recursive: true, mode: 0o700 })
    chmodSync(readonlyDir, 0o500)
    const roTenant = `${tenantId}-ro`
    const roDbUrl = pgUrl || ('sqlite:' + join(work, 'readonly.sqlite'))
    const roCfg = loadConfig({
      DSMATRIX_PUBLIC_URL: 'http://127.0.0.1',
      DSMATRIX_SERVER_SECRET: secret,
      DATABASE_URL: roDbUrl,
      PORT: '0',
      HOST: '127.0.0.1',
      DSMATRIX_TENANT_ID: roTenant,
      DSMATRIX_TENANT_NAME: 'KB Readonly Test',
      DSMATRIX_GATEWAY: 'none',
      DSMATRIX_BOOTSTRAP_TOKEN: 'boot-kb-ro',
      DSMATRIX_KNOWLEDGE_DIR: readonlyDir,
    })
    const roDb = await openDb(roDbUrl)
    const roApp = await createApp({ config: roCfg, db: roDb })
    try {
      const roBase = await roApp.listen()
      roCfg.publicUrl = roBase
      const roLogin = await fetch(roBase + '/admin/api/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: 'boot-kb-ro' }),
      })
      const roCookie = roLogin.headers.get('set-cookie').split(';')[0]
      const spaceRes = await fetch(roBase + '/admin/api/kb/spaces', {
        method: 'POST',
        headers: { cookie: roCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Readonly', slug: 'readonly-kb', syncPolicy: 'auto' }),
      })
      assert.equal(spaceRes.status, 201)
      const roSpace = await spaceRes.json()
      const failRes = await fetch(roBase + `/admin/api/kb/spaces/${roSpace.id}/documents?batchCommit=0`, {
        method: 'POST',
        headers: {
          cookie: roCookie,
          'content-type': 'application/octet-stream',
          'X-KB-Rel-Path': encodeURIComponent('test.pdf'),
          'X-KB-Title': encodeURIComponent('test.pdf'),
        },
        body: Buffer.from('%PDF-1.4\n%%EOF\n'),
      })
      assert.equal(failRes.status, 500)
      const failBody = await failRes.json()
      assert.equal(failBody.error, 'kb_storage_unwritable')
    } finally {
      await roApp.close()
      chmodSync(readonlyDir, 0o700)
    }
  }
  console.log(`✓ enterprise knowledge base server integration checks passed (${pgUrl ? 'postgres' : 'sqlite'})`)
} finally {
  await upstream.close()
  rmSync(work, { recursive: true, force: true })
}
