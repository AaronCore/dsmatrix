/**
 * Regression checks for scale, memory, and blind-review security guards.
 * Uses real SQLite, real HTTP server, real ServerSession, and real console modules (no mocks).
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  canonicalJson, DESIRED_STATE_SCHEMA, DESIRED_STATE_VERSION, PROTOCOL_VERSION,
  validateDesiredState, validateProfileSpec, validateSkillFiles,
} from '@dsmatrix/protocol'
import { createApp } from '../apps/server/src/app.ts'
import { loadConfig } from '../apps/server/src/config.ts'
import { openDb } from '../apps/server/src/db.ts'
import { createSealer } from '../apps/server/src/crypto.ts'
import { createStore } from '../apps/server/src/store.ts'
import { applyDesiredState } from '../src/pro/enterprise/reconcile.ts'
import { createGuard, applyEnterprisePolicy } from '../src/pro/enterprise/policy-plugin.ts'
import { readEnterpriseCaPemFile } from '../src/pro/enterprise/tls-ca.ts'
import { PLAIN_CODEC, ServerSession } from '../src/pro/enterprise/server-session.ts'

Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => 'zh', setItem: () => undefined } })
Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' } })
Object.defineProperty(globalThis, 'document', { value: { documentElement: {}, cookie: '' } })

const { parseMarkdownInline } = await import('../apps/console/markdown.js')
const { parsePastedConfig } = await import('../apps/console/paste.js')
const { parseMcpJson } = await import('../apps/console/mcp-json.js')

const work = mkdtempSync(join(tmpdir(), 'dsmatrix-scale-guards-'))
const dbPath = join(work, 'server.sqlite')
const secret = 'scale-guard-test-secret-must-be-long-enough-123456'
const bootstrapToken = 'scale-guard-bootstrap-token-1234567890'

async function postChunkedOversized(baseUrl, path, totalBytes, cookie = '') {
  const url = new URL(path, baseUrl)
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'transfer-encoding': 'chunked',
        ...(cookie ? { cookie, origin: baseUrl } : {}),
      },
    }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode, body }))
      res.on('error', reject)
    })
    req.on('error', reject)
    const chunk = Buffer.alloc(64 * 1024, 0x61)
    let sent = 0
    while (sent < totalBytes) {
      const toSend = Math.min(chunk.length, totalBytes - sent)
      req.write(toSend === chunk.length ? chunk : chunk.subarray(0, toSend))
      sent += toSend
    }
    req.end()
  })
}

async function enrollViaDevLogin(baseUrl, enrollment, email, sessionDir) {
  mkdirSync(sessionDir, { recursive: true })
  const session = new ServerSession({
    enrollment,
    home: sessionDir,
    secrets: PLAIN_CODEC,
    clientVersion: '2.0.8',
    signInTimeoutMs: 5_000,
    openBrowser: async (url) => {
      const page = await fetch(url, { redirect: 'manual' })
      const flow = /name="flow" value="([^"]+)"/.exec(await page.text())?.[1]
      assert.ok(flow, 'sign-in page must contain flow token')
      const submitted = await fetch(baseUrl + '/v1/auth/dev', {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ flow, email }),
      })
      assert.equal(submitted.status, 302)
      const callback = await fetch(submitted.headers.get('location') ?? '')
      await callback.text().catch(() => '')
    },
  })
  await session.signIn()
  return session
}

async function run() {
  // ---- 1. Pure protocol, console parser, TLS CA, policy-plugin checks ----
  {
    assert.equal(validateSkillFiles({ '../evil.sh': '#!/bin/sh\necho hi', 'SKILL.md': '# ok' }).ok, false)
    assert.equal(validateSkillFiles({ '.dsmatrix-managed': 'spoof', 'SKILL.md': '# ok' }).ok, false)
    const protoObj = JSON.parse('{"__proto__":"bad","SKILL.md":"# ok"}')
    assert.equal(validateSkillFiles(protoObj).ok, false)
    assert.equal(validateProfileSpec({
      skills: [{ name: 'bundled-only', bundle: { sha256: 'a'.repeat(64), fileCount: 1, totalBytes: 10 } }],
    }).ok, false)

    // 0-byte SKILL.md and 2.4MB UTF-8 CJK valid skill must pass Protocol 10 validation.
    const emptySha = createHash('sha256').update(canonicalJson({ 'SKILL.md': '' })).digest('hex')
    assert.equal(validateDesiredState({
      schema: DESIRED_STATE_SCHEMA,
      version: DESIRED_STATE_VERSION,
      revision: 1,
      issuedAt: '2026-01-01T00:00:00Z',
      organization: { id: 'org-1', name: 'Org' },
      skills: [{ name: 'empty-skill', bundle: { sha256: emptySha, fileCount: 1, totalBytes: 0 } }],
    }).ok, true)

    const cjkFiles = {
      'SKILL.md': '中'.repeat(160_000),
      'a.md': '中'.repeat(160_000),
      'b.md': '中'.repeat(160_000),
      'c.md': '中'.repeat(160_000),
      'd.md': '中'.repeat(160_000),
    }
    const cjkTotalBytes = Object.values(cjkFiles).reduce((sum, s) => sum + Buffer.byteLength(s, 'utf8'), 0)
    assert.equal(cjkTotalBytes, 2_400_000)
    const cjkSha = createHash('sha256').update(canonicalJson(cjkFiles)).digest('hex')
    assert.equal(validateDesiredState({
      schema: DESIRED_STATE_SCHEMA,
      version: DESIRED_STATE_VERSION,
      revision: 2,
      issuedAt: '2026-01-01T00:00:00Z',
      organization: { id: 'org-1', name: 'Org' },
      skills: [{ name: 'cjk-skill', bundle: { sha256: cjkSha, fileCount: 5, totalBytes: cjkTotalBytes } }],
    }).ok, true)

    const tooManyChars = validateSkillFiles({
      'SKILL.md': 'a'.repeat(500_000),
      'f1.md': 'a'.repeat(500_000),
      'f2.md': 'a'.repeat(500_000),
      'f3.md': 'a'.repeat(500_000),
      'f4.md': 'a',
    })
    assert.equal(tooManyChars.ok, false)
    assert.match(tooManyChars.reason, /2000000 characters/)

    // 2.4MB UTF-8 CJK skill must reconcile idempotently on repeated syncs (changed === false on 2nd pass).
    const cjkHome = join(work, 'reconcile-cjk-home')
    const cjkBlobsDir = join(work, 'reconcile-cjk-blobs')
    mkdirSync(join(cjkHome, 'skills'), { recursive: true })
    mkdirSync(cjkBlobsDir, { recursive: true })
    writeFileSync(join(cjkBlobsDir, cjkSha + '.json'), JSON.stringify(cjkFiles))
    const cjkState = {
      schema: DESIRED_STATE_SCHEMA,
      version: DESIRED_STATE_VERSION,
      revision: 2,
      issuedAt: '2026-01-01T00:00:00Z',
      organization: { id: 'org-1', name: 'Org' },
      skills: [{ name: 'cjk-skill', bundle: { sha256: cjkSha, fileCount: 5, totalBytes: cjkTotalBytes } }],
    }
    const cjkFirst = applyDesiredState(cjkState, { dshHome: cjkHome, skillBlobsDir: cjkBlobsDir, policyPluginAvailable: true })
    assert.equal(cjkFirst.changed, true)
    assert.equal(cjkFirst.problems.length, 0)
    const cjkSecond = applyDesiredState(cjkState, { dshHome: cjkHome, skillBlobsDir: cjkBlobsDir, policyPluginAvailable: true })
    assert.equal(cjkSecond.changed, false, '2.4MB UTF-8 CJK skill must remain idempotent across sync passes')
    assert.equal(cjkSecond.problems.length, 0)

    // Unsafe inline skill path must skip only that skill and still install subsequent valid skills.
    const mixedHome = join(work, 'reconcile-mixed-home')
    mkdirSync(join(mixedHome, 'skills'), { recursive: true })
    const mixedRes = applyDesiredState({
      schema: DESIRED_STATE_SCHEMA,
      version: DESIRED_STATE_VERSION,
      revision: 3,
      issuedAt: '2026-01-01T00:00:00Z',
      organization: { id: 'org-1', name: 'Org' },
      skills: [
        { name: 'bad-inline', files: { '../escape.txt': 'nope', 'SKILL.md': '# bad' } },
        { name: 'good-after-bad', files: { 'SKILL.md': '# good' } },
      ],
    }, { dshHome: mixedHome, policyPluginAvailable: false })
    assert.ok(mixedRes.problems.some(p => p.includes('bad-inline')))
    assert.equal(existsSync(join(mixedHome, 'skills', 'bad-inline')), false)
    assert.equal(readFileSync(join(mixedHome, 'skills', 'good-after-bad', 'SKILL.md'), 'utf8'), '# good')

    // Reconcile must refuse symlink and path-traversal bundles.
    const dshHome = join(work, 'reconcile-home')
    const blobsDir = join(work, 'reconcile-blobs')
    mkdirSync(join(dshHome, 'skills'), { recursive: true })
    mkdirSync(blobsDir, { recursive: true })
    const evilFiles = { '../../escape.txt': 'pwn', 'SKILL.md': '# evil' }
    const evilSha = createHash('sha256').update(canonicalJson(evilFiles)).digest('hex')
    writeFileSync(join(blobsDir, evilSha + '.json'), JSON.stringify(evilFiles))
    const evilRes = applyDesiredState({
      schema: DESIRED_STATE_SCHEMA,
      version: DESIRED_STATE_VERSION,
      revision: 1,
      issuedAt: '2026-01-01T00:00:00Z',
      organization: { id: 'org-1', name: 'Org' },
      skills: [{ name: 'evil-skill', bundle: { sha256: evilSha, fileCount: 2, totalBytes: 10 } }],
    }, { dshHome, skillBlobsDir: blobsDir, policyPluginAvailable: false })
    assert.ok(evilRes.problems.some(p => p.includes('evil-skill')), `expected evil-skill problem, got: ${JSON.stringify(evilRes.problems)}`)
    assert.equal(existsSync(join(dshHome, 'skills', 'evil-skill')), false)
    assert.equal(existsSync(join(dshHome, 'escape.txt')), false)

    const realBlob = join(blobsDir, 'real.json')
    const symFiles = { 'SKILL.md': '# ok' }
    const symSha = createHash('sha256').update(canonicalJson(symFiles)).digest('hex')
    writeFileSync(realBlob, JSON.stringify(symFiles))
    let canTestSymlink = true
    try {
      symlinkSync(realBlob, join(blobsDir, symSha + '.json'))
    } catch (error) {
      if (process.platform === 'win32' && error?.code === 'EPERM') {
        canTestSymlink = false
        console.log('! skipping symlink blob check on Windows without symlink privilege (EPERM)')
      } else {
        throw error
      }
    }
    if (canTestSymlink) {
      const symRes = applyDesiredState({
        schema: DESIRED_STATE_SCHEMA,
        version: DESIRED_STATE_VERSION,
        revision: 2,
        issuedAt: '2026-01-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Org' },
        skills: [{ name: 'sym-skill', bundle: { sha256: symSha, fileCount: 1, totalBytes: 4 } }],
      }, { dshHome, skillBlobsDir: blobsDir, policyPluginAvailable: false })
      assert.ok(symRes.problems.some(p => p.includes('sym-skill')), `expected sym-skill problem, got: ${JSON.stringify(symRes.problems)}`)
      assert.equal(existsSync(join(dshHome, 'skills', 'sym-skill')), false)
    }

    // Markdown inline backtick backtracking guard.
    const t0 = performance.now()
    parseMarkdownInline('`'.repeat(4_000))
    const elapsedMs = performance.now() - t0
    assert.ok(elapsedMs < 100, `parseMarkdownInline took ${elapsedMs.toFixed(1)}ms`)

    // Paste & MCP JSON size guards.
    const huge = 'a'.repeat(300 * 1024)
    assert.equal(parsePastedConfig(huge), null)
    assert.equal(parseMcpJson(huge), null)

    // TLS CA PEM size guard.
    const hugePem = join(work, 'huge-ca.pem')
    writeFileSync(hugePem, 'A'.repeat(600 * 1024))
    const caRes = readEnterpriseCaPemFile(hugePem)
    assert.equal(caRes?.ok, false)

    // policy-plugin denial log rotation.
    const denialLog = join(work, 'denials.ndjson')
    writeFileSync(denialLog, (JSON.stringify({ at: '2026-01-01T00:00:00Z', tool: 'shell_exec' }) + '\n').repeat(25_000))
    assert.ok(statSync(denialLog).size > 1 * 1024 * 1024)
    let capturedGuard
    applyEnterprisePolicy({
      tools: {
        guard(fn) { capturedGuard = fn; return () => {} },
        get() { return undefined },
      },
    }, { enterprise: true, deny: ['shell_exec'], log: denialLog })
    assert.equal(typeof capturedGuard, 'function')
    capturedGuard({ name: 'shell_exec' })
    const rotatedSize = statSync(denialLog).size
    assert.ok(rotatedSize < 512 * 1024, `expected rotated denial log < 512KB, got ${rotatedSize}`)
    assert.ok(readFileSync(denialLog, 'utf8').trim().endsWith('}'))
    assert.equal(typeof createGuard({ deny: ['x'] }), 'function')
  }
  console.log('✓ protocol, skill bundle security, console parser, TLS CA, and denial log rotation guards verified')

  // ---- 2. userByAttribute legacy unindexed duplicate conflict guard ----
  {
    const legacyDb = await openDb('sqlite:' + join(work, 'legacy-attr.sqlite'))
    const { migrate } = await import('../apps/server/src/migrations.ts')
    await migrate(legacyDb)
    const legacyStore = createStore(legacyDb, 'default', createSealer(secret))
    await legacyStore.ensureTenant('Legacy Org')
    const now = Date.now()
    // Insert two legacy rows directly into users bypassing user_attributes.
    await legacyDb.run(
      "INSERT INTO users (id, tenant_id, name, email, role, status, attributes, created_at, updated_at) VALUES ($1, 'default', $2, $3, 'member', 'active', $4, $5, $5)",
      ['u-leg-1', 'Alice', 'a@legacy.test', JSON.stringify({ employee_id: 'E999' }), now],
    )
    await legacyDb.run(
      "INSERT INTO users (id, tenant_id, name, email, role, status, attributes, created_at, updated_at) VALUES ($1, 'default', $2, $3, 'member', 'active', $4, $5, $5)",
      ['u-leg-2', 'Bob', 'b@legacy.test', JSON.stringify({ employee_id: 'E999' }), now],
    )
    // Simulate only Alice getting indexed by an update before the first lookup.
    await legacyStore.updateUser('u-leg-1', { name: 'Alice Updated' })
    const lookup = await legacyStore.userByAttribute('employee_id', 'E999')
    assert.equal(lookup.ambiguous, true, 'must still detect duplicate legacy attribute across unindexed rows')
    await legacyDb.close()
  }
  console.log('✓ userByAttribute full backfill prevents legacy duplicate bypass')

  // ---- 3. Real HTTP server checks ----
  const config = loadConfig({
    DSMATRIX_DATABASE_URL: 'sqlite:' + dbPath,
    DSMATRIX_SERVER_SECRET: secret,
    DSMATRIX_BOOTSTRAP_TOKEN: bootstrapToken,
    PORT: '0',
    HOST: '127.0.0.1',
    DSMATRIX_PUBLIC_URL: 'http://127.0.0.1',
    DSMATRIX_GATEWAY: 'direct',
    DSMATRIX_DEV_LOGIN: '1',
    DSMATRIX_WATCH_MAX_CONCURRENT: '10',
    DSMATRIX_WATCH_POLL_INTERVAL_MS: '500',
    DSMATRIX_KNOWLEDGE_DIR: join(work, 'kb'),
    DSMATRIX_CLIENT_RELEASES_DIR: join(work, 'client-releases'),
    DSMATRIX_RUNTIME_PACKS_DIR: join(work, 'runtime-packs'),
  })
  const db = await openDb('sqlite:' + dbPath)
  const runtimeConfig = { ...config, watchMaxConcurrent: 2 }
  const app = await createApp({ config: runtimeConfig, db })
  const baseUrl = await app.listen()
  runtimeConfig.publicUrl = baseUrl
  try {
    // Bootstrap admin session cookie
    const bootRes = await fetch(baseUrl + '/admin/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: bootstrapToken }),
    })
    assert.equal(bootRes.status, 200)
    const adminCookie = bootRes.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
    const adminCall = async (method, path, body) => {
      const res = await fetch(baseUrl + path, {
        method,
        headers: {
          cookie: adminCookie,
          origin: baseUrl,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
      const text = await res.text()
      return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : null }
    }

    // Create 3 users + enrollment
    const u1 = (await adminCall('POST', '/admin/api/users', { name: 'Alice', email: 'alice@scale.test', role: 'admin' })).body
    const u2 = (await adminCall('POST', '/admin/api/users', { name: 'Bob', email: 'bob@scale.test', role: 'member' })).body
    const u3 = (await adminCall('POST', '/admin/api/users', { name: 'Carol', email: 'carol@scale.test', role: 'member' })).body
    const enrollment = (await adminCall('GET', '/admin/api/enrollment')).body

    const s1 = await enrollViaDevLogin(baseUrl, enrollment, 'alice@scale.test', join(work, 's1'))
    const s2 = await enrollViaDevLogin(baseUrl, enrollment, 'bob@scale.test', join(work, 's2'))
    const s3 = await enrollViaDevLogin(baseUrl, enrollment, 'carol@scale.test', join(work, 's3'))

    // Bring s1/s2/s3 in sync so watch holds open.
    for (const s of [s1, s2, s3]) {
      const ds = await s.fetchDesiredState()
      await s.reportStatus({ revision: ds.revision, result: 'applied', problems: [], appliedAt: new Date().toISOString() })
    }

    // Streaming chunked oversized request -> HTTP 413 JSON (not ECONNRESET).
    const chunked413 = await postChunkedOversized(baseUrl, '/admin/api/users', 1_200_000, adminCookie)
    assert.equal(chunked413.status, 413, `expected 413 for oversized chunked body, got ${chunked413.status}`)
    assert.equal(JSON.parse(chunked413.body).error, 'body_too_large')
    console.log('✓ oversized chunked POST returns standard HTTP 413 JSON')

    // /v1/watch cap (2) & same-device supersede under full capacity.
    const ds1 = await s1.fetchDesiredState()
    const ds2 = await s2.fetchDesiredState()
    const ds3 = await s3.fetchDesiredState()
    const ac1 = new AbortController()
    const ac2 = new AbortController()
    const w1 = s1.watch(ds1.revision, ac1.signal)
    const w2 = s2.watch(ds2.revision, ac2.signal)
    await new Promise(resolve => setTimeout(resolve, 150))

    // 3rd distinct device must receive 503 with parsed Retry-After metadata.
    let got503 = false
    let retryAfterMs
    try {
      await s3.watch(ds3.revision, AbortSignal.timeout(3_000))
    } catch (err) {
      got503 = err?.httpStatus === 503
      retryAfterMs = err?.retryAfterMs
    }
    assert.equal(got503, true, '3rd concurrent watch must be refused with SessionError httpStatus=503')
    assert.ok(typeof retryAfterMs === 'number' && retryAfterMs >= 1_000, `expected retryAfterMs >= 1000, got ${String(retryAfterMs)}`)

    // Same device s1 reconnecting at full capacity must supersede w1 cleanly and succeed.
    const ac1b = new AbortController()
    const w1b = s1.watch(ds1.revision, ac1b.signal)
    const supersededResult = await Promise.race([
      w1,
      new Promise((_, reject) => setTimeout(() => reject(new Error('superseded watch hung')), 2_000)),
    ])
    assert.equal(supersededResult.changed, false, 'superseded watch must immediately return changed: false')
    ac1b.abort()
    ac2.abort()
    ac1.abort()
    await Promise.allSettled([w1b, w2])
    console.log('✓ /v1/watch capacity cap (503) and full-capacity same-device supersede verified')

    // MCP proxy >64 batch rejection without DB write.
    const mcpCreated = (await adminCall('PUT', '/admin/api/mcps/batch-test', {
      title: 'Batch Test',
      distribution: 'everyone',
      proxy: true,
      config: { name: 'batch-test', transport: 'streamable-http', url: 'http://127.0.0.1:1/mcp', enabled: true },
    })).body
    assert.equal(mcpCreated.id, 'batch-test')
    const ds1WithKey = await s1.fetchDesiredState()
    const gwKey = ds1WithKey.credentials?.DSMATRIX_ORG_GATEWAY_KEY
    assert.ok(typeof gwKey === 'string' && gwKey.startsWith('sk-dsmatrix-'))
    const batchPayload = Array.from({ length: 65 }, (_, i) => ({
      jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: 'ping', arguments: {} },
    }))
    const mcpRes = await fetch(baseUrl + '/mcp/batch-test', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify(batchPayload),
    })
    assert.equal(mcpRes.status, 400)
    const mcpJson = await mcpRes.json()
    assert.equal(mcpJson.error?.data?.type ?? mcpJson.error?.type, 'batch_too_large')
    const mcpCount = await db.get('SELECT COUNT(*) AS n FROM mcp_requests')
    assert.equal(Number(mcpCount?.n ?? 0), 0, 'rejected MCP batch must write 0 rows to mcp_requests')
    console.log('✓ MCP proxy >64 batch rejected with 400 and 0 DB writes')

    // Skill submission list omits files; detail includes full files.
    const subRes = await s1.submitSkill({
      skillId: 'scale-skill',
      title: 'Scale Skill',
      description: 'Multi-file skill',
      files: {
        'SKILL.md': '# Scale Skill',
        'scripts/run.sh': '#!/bin/sh\necho ok\n',
      },
    })
    assert.equal(subRes.skillId, 'scale-skill')
    const subList = (await adminCall('GET', '/admin/api/skill-submissions')).body
    assert.ok(Array.isArray(subList) && subList.length >= 1)
    assert.equal(subList[0].files, undefined, 'submission list must omit full files')
    assert.equal(subList[0].fileCount, 2)
    assert.equal(subList[0].scriptCount, 1)
    const subDetail = (await adminCall('GET', '/admin/api/skill-submissions/' + encodeURIComponent(subList[0].id))).body
    assert.equal(subDetail.files['SKILL.md'], '# Scale Skill')

    // Approving a submission that overwrites an existing skill must refresh files_sha256 and file_names.
    const approve1 = await adminCall('POST', '/admin/api/skill-submissions/' + encodeURIComponent(subList[0].id) + '/approve', {
      distribution: 'optional',
    })
    assert.equal(approve1.status, 200)
    const subRes2 = await s1.submitSkill({
      skillId: 'scale-skill',
      title: 'Scale Skill v2',
      description: 'Updated multi-file skill',
      files: {
        'SKILL.md': '# Scale Skill v2',
        'notes/guide.md': 'updated',
      },
    })
    const approve2 = await adminCall('POST', '/admin/api/skill-submissions/' + encodeURIComponent(subRes2.id) + '/approve', {
      distribution: 'optional',
      overwrite: true,
    })
    assert.equal(approve2.status, 200)
    const expectedV2Sha = createHash('sha256').update(canonicalJson({
      'SKILL.md': '# Scale Skill v2',
      'notes/guide.md': 'updated',
    })).digest('hex')
    const skillsList = (await adminCall('GET', '/admin/api/skills')).body
    const updatedSkill = skillsList.find(item => item.id === 'scale-skill')
    assert.ok(updatedSkill !== undefined)
    assert.deepEqual(updatedSkill.files, ['SKILL.md', 'notes/guide.md'])
    const dbMeta = await db.get('SELECT files_sha256, file_names FROM market_skills WHERE id = $1', ['scale-skill'])
    assert.equal(dbMeta?.files_sha256, expectedV2Sha)
    assert.equal(dbMeta?.file_names, JSON.stringify(['SKILL.md', 'notes/guide.md']))
    console.log('✓ skill submission list/detail and overwrite metadata refresh verified')

    // Paged users returns full fields & malformed limit/offset do not 500.
    const pagedUsers = await adminCall('GET', '/admin/api/users?paged=1&limit=2&offset=0')
    assert.equal(pagedUsers.status, 200)
    assert.equal(pagedUsers.body.items.length, 2)
    assert.equal(pagedUsers.body.total, 3)
    const sampleUser = pagedUsers.body.items[0]
    for (const key of ['disabled_by', 'has_password', 'must_change_password', 'password_updated_at', 'locked_until']) {
      assert.ok(Object.hasOwn(sampleUser, key), `paged user missing field: ${key}`)
    }
    assert.equal((await adminCall('GET', '/admin/api/users?paged=1&limit=10.5&offset=Infinity')).status, 200)
    assert.equal((await adminCall('GET', '/admin/api/devices?paged=1&limit=10.5&offset=Infinity')).status, 200)
    assert.equal((await adminCall('GET', '/admin/api/usage/requests?limit=10.5')).status, 200)
    console.log('✓ paged users fields complete and malformed limit/offset handled without 500')

    // Paged devices supports state=revoked, state=offline, userId, and rolloutSummary.
    const devRows = await db.all('SELECT id, user_id FROM devices')
    const devForU2 = devRows.find(r => r.user_id === u2.id)
    const devForU3 = devRows.find(r => r.user_id === u3.id)
    await adminCall('POST', '/admin/api/devices/' + encodeURIComponent(devForU2.id) + '/revoke')
    await db.run('UPDATE devices SET last_seen_at = $1 WHERE id = $2', [Date.now() - 5 * 86_400_000, devForU3.id])
    const revokedPage = (await adminCall('GET', '/admin/api/devices?paged=1&state=revoked&includeSummary=1')).body
    assert.equal(revokedPage.total, 1)
    assert.equal(revokedPage.items[0].id, devForU2.id)
    assert.ok(revokedPage.rolloutSummary !== undefined)
    assert.equal(revokedPage.rolloutSummary.offline, 1)
    const offlinePage = (await adminCall('GET', '/admin/api/devices?paged=1&state=offline')).body
    assert.equal(offlinePage.total, 1)
    assert.equal(offlinePage.items[0].id, devForU3.id)
    const userPage = (await adminCall('GET', '/admin/api/devices?paged=1&userId=' + encodeURIComponent(u1.id))).body
    assert.equal(userPage.total, 1)
    assert.equal(userPage.items[0].user_id, u1.id)
    console.log('✓ paged devices state/userId filters and rolloutSummary verified')

    // Streaming audit export (compact JSON + CSV actor_name + immediate audit.exported).
    const jsonExp = await adminCall('GET', '/admin/api/audit/export?format=json')
    assert.equal(jsonExp.status, 200)
    assert.equal(jsonExp.text.includes('\n  '), false, 'audit JSON export must be compact')
    assert.equal(jsonExp.body.integrity.ok, true)
    assert.ok(jsonExp.body.count >= 1)
    const csvExp = await fetch(baseUrl + '/admin/api/audit/export?format=csv', { headers: { cookie: adminCookie } })
    assert.equal(csvExp.status, 200)
    const csvText = await csvExp.text()
    assert.ok(csvText.startsWith('\uFEFFseq,time,actor_type,actor_id,actor_name') || csvText.startsWith('seq,time,actor_type,actor_id,actor_name'))
    const latestAudit = (await adminCall('GET', '/admin/api/audit?action=audit.exported')).body
    assert.ok(latestAudit.length >= 2, 'audit.exported must be persisted before response completes')
    console.log('✓ streaming audit export compact JSON, CSV, and immediate audit.exported verified')

    // Ensure protocol constant is at least 10.
    assert.ok(PROTOCOL_VERSION >= 10)
    console.log('scale-guards: PASS')
  } finally {
    await app.close()
  }
}

run()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    rmSync(work, { recursive: true, force: true })
  })
