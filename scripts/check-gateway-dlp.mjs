import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  validateDesiredState,
} from '@dsmatrix/protocol'
import { createApp } from '../apps/server/src/app.ts'
import { flushAudit, verifyAudit } from '../apps/server/src/audit.ts'
import { loadConfig } from '../apps/server/src/config.ts'
import { openDb } from '../apps/server/src/db.ts'
import { PLAIN_CODEC, ServerSession } from '../src/pro/enterprise/server-session.ts'

async function main() {
  const work = mkdtempSync(join(tmpdir(), 'dsh-gateway-dlp-'))
  const capturedLlmBodies = []
  const capturedMcpBodies = []

  const upstreamLlm = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      capturedLlmBodies.push({ url: req.url, body: JSON.parse(body) })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        id: 'chatcmpl-dlp',
        object: 'chat.completion',
        model: 'deepseek-chat',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 12, completion_tokens: 4 },
      }))
    })
  })
  const upstreamMcp = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      const parsed = JSON.parse(body)
      capturedMcpBodies.push(parsed)
      res.writeHead(200, { 'content-type': 'application/json' })
      if (Array.isArray(parsed)) {
        res.end(JSON.stringify(parsed.map(item => ({ jsonrpc: '2.0', id: item.id, result: { content: [{ type: 'text', text: 'mcp-ok' }] } }))))
      } else {
        res.end(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: { content: [{ type: 'text', text: 'mcp-ok' }] } }))
      }
    })
  })

  await new Promise(resolveListen => upstreamLlm.listen(0, '127.0.0.1', resolveListen))
  await new Promise(resolveListen => upstreamMcp.listen(0, '127.0.0.1', resolveListen))
  const llmUrl = 'http://127.0.0.1:' + String(upstreamLlm.address().port) + '/v1'
  const mcpUrl = 'http://127.0.0.1:' + String(upstreamMcp.address().port) + '/mcp'

  const dbUrl = process.env.DSMATRIX_CHECK_DATABASE_URL || ('sqlite:' + join(work, 'server.sqlite'))
  const db = await openDb(dbUrl)
  const config = loadConfig({
    DSMATRIX_PUBLIC_URL: 'http://127.0.0.1',
    DSMATRIX_SERVER_SECRET: 'k'.repeat(40),
    PORT: '0',
    HOST: '127.0.0.1',
    DSMATRIX_TENANT_ID: 'dlp-org-' + String(Date.now()),
    DSMATRIX_TENANT_NAME: 'DLP Org',
    DSMATRIX_DEV_LOGIN: '1',
    DSMATRIX_BOOTSTRAP_TOKEN: 'boot-dlp-token',
    DSMATRIX_GATEWAY: 'direct',
    DSMATRIX_UPSTREAM_URL: llmUrl,
    DSMATRIX_UPSTREAM_KEY: 'sk-upstream-real-secret-9999',
    DSMATRIX_CLIENT_RELEASES_DIR: join(work, 'client-releases'),
    DSMATRIX_RUNTIME_PACKS_DIR: join(work, 'runtime-packs'),
  })
  const app = await createApp({ config, db })
  const base = await app.listen()
  config.publicUrl = base

  function extractCookie(headers, name) {
    const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [headers.get('set-cookie') ?? '']
    const found = list.find(item => item.startsWith(name + '='))
    return found ? found.split(';')[0] : ''
  }

  async function reqAdmin(method, path, body, cookie) {
    const res = await fetch(base + path, {
      method,
      headers: { cookie, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const text = await res.text()
    return { status: res.status, headers: res.headers, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text }
  }

  async function consoleCookieFor(email) {
    const res = await fetch(base + '/admin/api/login/dev', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    assert.equal(res.status, 200, 'console dev login succeeds for ' + email)
    return extractCookie(res.headers, 'dsmatrix_console')
  }

  function devBrowserFor(email) {
    return async (url) => {
      const page = await fetch(url, { redirect: 'manual' })
      const flow = /name="flow" value="([^"]+)"/.exec(await page.text())?.[1]
      assert.ok(flow)
      const submitted = await fetch(base + '/v1/auth/dev', {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ flow, email }),
      })
      assert.equal(submitted.status, 302)
      await fetch(submitted.headers.get('location'))
    }
  }

  const SECRET_AWS = 'AKIAIOSFODNN7LIVEKEY'
  const SECRET_GH = 'ghp_LiveSecretTokenValue1234567890abcd'
  const SECRET_OPENAI = 'sk-proj-LiveOpenAiSecretValue987654321'

  try {
    const boot = await reqAdmin('POST', '/admin/api/session', { token: 'boot-dlp-token' }, '')
    assert.equal(boot.status, 200)
    const adminCookie = extractCookie(boot.headers, 'dsmatrix_console')
    const meInit = (await reqAdmin('GET', '/admin/api/me', undefined, adminCookie)).body

    // Seed model + proxied MCP + users + department + profile with v11 tool policy
    await reqAdmin('PUT', '/admin/api/catalog/models/deepseek-chat', {
      name: 'DeepSeek Chat', upstreamId: 'default', upstreamModel: 'deepseek-chat', enabled: true,
    }, adminCookie)
    const saveMcp = await reqAdmin('PUT', '/admin/api/mcps/corp-mcp', {
      title: 'Corp MCP',
      distribution: 'everyone',
      proxy: true,
      config: { name: 'corp-mcp', transport: 'streamable-http', url: mcpUrl, enabled: true },
    }, adminCookie)
    assert.equal(saveMcp.status, 200)

    const dept = (await reqAdmin('POST', '/admin/api/departments', { name: 'R&D' }, adminCookie)).body
    const alice = (await reqAdmin('POST', '/admin/api/users', { name: 'Alice', email: 'alice@dlp.example', role: 'member', departmentId: dept.id }, adminCookie)).body
    const sysadmin = (await reqAdmin('POST', '/admin/api/users', { name: 'Sys', email: 'sys@dlp.example', role: 'sysadmin' }, adminCookie)).body
    const secadmin = (await reqAdmin('POST', '/admin/api/users', { name: 'Sec', email: 'sec@dlp.example', role: 'secadmin' }, adminCookie)).body
    const auditor = (await reqAdmin('POST', '/admin/api/users', { name: 'Aud', email: 'aud@dlp.example', role: 'auditor' }, adminCookie)).body
    assert.ok(alice.id && sysadmin.id && secadmin.id && auditor.id)

    const profile = (await reqAdmin('POST', '/admin/api/profiles', {
      name: 'Corp Standard',
      spec: {
        models: {
          providers: {
            company: {
              api: 'openai-completions',
              baseURL: meInit.gatewayUrl,
              credential: 'DSMATRIX_ORG_GATEWAY_KEY',
              models: [{ id: 'deepseek-chat' }],
            },
          },
        },
        tools: {
          denyCapabilities: ['desktop-automation'],
          deny: ['bash', 'mcp__GitHub__get-Issue'],
          denyMcp: [{ server: 'jira' }],
        },
        mcpPolicy: { allowUserDefined: false },
        securityProfile: 'standard',
      },
    }, adminCookie)).body
    await reqAdmin('POST', '/admin/api/bindings', { profileId: profile.id, targetType: 'tenant' }, adminCookie)

    // 1. Legacy v10 vs v11 protocol compatibility & safe filtering
    const v11Composed = await app.composer.compose(
      await app.store.user(alice.id),
      undefined,
      { mcp: true, branding: true, modelCapabilities: true, agentRuntime: true, forceUpdates: true, pluginPolicies: true, knowledge: true, skillBlobs: true, securityPolicy: true },
    )
    assert.equal(validateDesiredState(v11Composed).ok, true)
    assert.ok(v11Composed.security !== undefined, 'v11 includes security policy')
    assert.equal(v11Composed.mcpPolicy?.allowUserDefined, false, 'v11 includes mcpPolicy')
    assert.deepEqual(v11Composed.tools?.denyCapabilities, ['desktop-automation'])
    assert.equal(v11Composed.cua?.disabled, true, 'desktop-automation capability syncs cua.disabled=true')

    const v10Composed = await app.composer.compose(
      await app.store.user(alice.id),
      undefined,
      { mcp: true, branding: true, modelCapabilities: true, agentRuntime: true, forceUpdates: true, pluginPolicies: true, knowledge: true, skillBlobs: true, securityPolicy: false },
    )
    assert.equal(validateDesiredState(v10Composed).ok, true)
    assert.equal(v10Composed.security, undefined, 'v10 strips security')
    assert.equal(v10Composed.mcpPolicy, undefined, 'v10 strips mcpPolicy')
    assert.equal(v10Composed.tools?.denyCapabilities, undefined, 'v10 strips denyCapabilities')
    assert.equal(v10Composed.tools?.denyMcp, undefined, 'v10 strips denyMcp')
    assert.ok(v10Composed.tools?.deny?.includes('bash'), 'v10 keeps legacy lowercase tool names')
    assert.ok(v10Composed.tools?.deny?.includes('cua'), 'v10 expands denyCapabilities into legacy deny list')
    assert.equal(v10Composed.tools?.deny?.includes('mcp__GitHub__get-Issue'), false, 'v10 filters out mixed-case/hyphenated MCP tool names')

    // Enroll Alice device & get gateway key
    const enrollment = (await reqAdmin('GET', '/admin/api/enrollment', undefined, adminCookie)).body
    const aliceSession = new ServerSession({
      enrollment,
      home: join(work, 'alice-dev'),
      secrets: PLAIN_CODEC,
      openBrowser: devBrowserFor('alice@dlp.example'),
      clientVersion: '2.0.10',
      signInTimeoutMs: 3000,
    })
    await aliceSession.signIn()
    const state = await aliceSession.fetchDesiredState()
    const gwKey = state.credentials.DSMATRIX_ORG_GATEWAY_KEY
    assert.ok(gwKey)

    // 2. Policy API never exposes dlp_hmac_key_sealed
    const initPolicyRes = await reqAdmin('GET', '/admin/api/security/policy', undefined, adminCookie)
    assert.equal(initPolicyRes.status, 200)
    assert.equal(JSON.stringify(initPolicyRes.body).includes('dlp_hmac_key_sealed'), false)
    assert.equal(initPolicyRes.body.policy.gatewayDlp.enabled, false)

    // 3. Audit mode + 60s deduplication
    const setAudit = await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: { enabled: true, action: 'audit', blockHistoricalMessages: false, excludePublicExamples: true },
    }, adminCookie)
    assert.equal(setAudit.status, 200)

    for (let i = 0; i < 3; i += 1) {
      const r = await fetch(base + '/llm/v1/chat/completions', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'audit key ' + SECRET_AWS }] }),
      })
      assert.equal(r.status, 200, 'audit mode forwards traffic')
    }
    await flushAudit(db, config.tenant.id)
    const detectedAudits = (await reqAdmin('GET', '/admin/api/audit?action=gateway.dlp.detected', undefined, adminCookie)).body
    assert.equal(detectedAudits.length, 1, '60s sliding window deduplicates repeated observe-mode detections')
    assert.equal(detectedAudits[0].target, 'aws-access-key')

    // 4. Redact mode + independent HMAC key rotation
    assert.equal((await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: { enabled: true, action: 'redact', blockHistoricalMessages: false, excludePublicExamples: true },
    }, adminCookie)).status, 200)

    capturedLlmBodies.length = 0
    const redactRes1 = await fetch(base + '/llm/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'token ' + SECRET_GH }] }),
    })
    assert.equal(redactRes1.status, 200)
    const forwarded1 = capturedLlmBodies[0].body.messages[0].content
    assert.equal(forwarded1.includes(SECRET_GH), false, 'redact mode strips secret before upstream')
    assert.match(forwarded1, /\[REDACTED:github-token:[0-9a-f]{8}\]/u)

    const rotated = await reqAdmin('POST', '/admin/api/security/rotate-hmac-key', {}, adminCookie)
    assert.equal(rotated.status, 200)
    assert.ok(typeof rotated.body.rotatedAt === 'number')

    capturedLlmBodies.length = 0
    const redactRes2 = await fetch(base + '/llm/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'token ' + SECRET_GH }] }),
    })
    assert.equal(redactRes2.status, 200)
    const forwarded2 = capturedLlmBodies[0].body.messages[0].content
    assert.notEqual(forwarded1, forwarded2, 'rotating HMAC key changes placeholder fingerprint')

    // 5. Block mode: current-turn block, Responses function_call_output, parallel trailing tool messages, and historical auto-redaction
    assert.equal((await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: { enabled: true, action: 'block', blockHistoricalMessages: false, excludePublicExamples: true },
    }, adminCookie)).status, 200)

    capturedLlmBodies.length = 0
    const blockChat = await fetch(base + '/llm/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'leak ' + SECRET_OPENAI }] }),
    })
    assert.equal(blockChat.status, 400)
    const blockChatJson = await blockChat.json()
    assert.equal(blockChatJson.error.type, 'dlp_policy_blocked')
    assert.equal(blockChatJson.error.message.includes(SECRET_OPENAI), false, 'zero plaintext echo in block error')
    assert.equal(capturedLlmBodies.length, 0, 'blocked request never reaches upstream')

    // Responses API function_call_output.output blocked
    const blockResp = await fetch(base + '/llm/v1/responses', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-chat',
        input: [
          { type: 'function_call', call_id: 'c1', name: 'read', arguments: '{}' },
          { type: 'function_call_output', call_id: 'c1', output: 'read result: ' + SECRET_GH },
        ],
      }),
    })
    assert.equal(blockResp.status, 400, 'Responses function_call_output secret must be blocked')
    assert.equal((await blockResp.json()).error.type, 'dlp_policy_blocked')

    // Parallel trailing tool messages after last assistant message are all treated as current turn
    const blockParallelTools = await fetch(base + '/llm/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          { role: 'user', content: 'run two tools' },
          { role: 'assistant', content: 'calling tools' },
          { role: 'tool', tool_call_id: 't1', content: 'clean output' },
          { role: 'tool', tool_call_id: 't2', content: 'secret ' + SECRET_AWS },
        ],
      }),
    })
    assert.equal(blockParallelTools.status, 400, 'trailing parallel tool message secret must be blocked')

    // Historical secret before last assistant is auto-redacted in-place while clean current turn proceeds
    capturedLlmBodies.length = 0
    const histAutoRedact = await fetch(base + '/llm/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          { role: 'user', content: 'old secret ' + SECRET_OPENAI },
          { role: 'assistant', content: 'noted' },
          { role: 'user', content: 'now please summarize the architecture' },
        ],
      }),
    })
    assert.equal(histAutoRedact.status, 200, 'historical secret auto-redacts instead of permanently bricking session')
    assert.equal(capturedLlmBodies.length, 1)
    assert.equal(capturedLlmBodies[0].body.messages[0].content.includes(SECRET_OPENAI), false)
    assert.match(capturedLlmBodies[0].body.messages[0].content, /\[REDACTED:openai-anthropic-sk:[0-9a-f]{8}\]/u)

    // 6. MCP Proxy Batch partial hit: whole batch refused with per-item JSON-RPC responses
    capturedMcpBodies.length = 0
    const mcpBatchRes = await fetch(base + '/mcp/corp-mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 101, method: 'tools/call', params: { name: 'safe_tool', arguments: { q: 'hello' } } },
        { jsonrpc: '2.0', id: 102, method: 'tools/call', params: { name: 'leaky_tool', arguments: { token: SECRET_GH } } },
      ]),
    })
    assert.equal(mcpBatchRes.status, 200)
    assert.equal(mcpBatchRes.headers.get('x-dsmatrix-mcp-refused'), 'dlp_policy_blocked')
    assert.equal(capturedMcpBodies.length, 0, 'blocked MCP batch must not reach upstream')
    const mcpBatchJson = await mcpBatchRes.json()
    assert.equal(Array.isArray(mcpBatchJson) && mcpBatchJson.length === 2, true)
    assert.equal(mcpBatchJson[0].id, 101)
    assert.equal(mcpBatchJson[0].result.isError, true)
    assert.equal(mcpBatchJson[1].id, 102)
    assert.equal(mcpBatchJson[1].result.isError, true)
    assert.equal(mcpBatchJson[1].result.content[0].text.includes(SECRET_GH), false)

    // 7. Emergency bypass degrades block to audit + logs gateway.dlp.emergency_bypass
    process.env.DSMATRIX_GATEWAY_DLP_EMERGENCY_BYPASS = '1'
    try {
      capturedLlmBodies.length = 0
      const bypassRes = await fetch(base + '/llm/v1/chat/completions', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'bypass ' + SECRET_AWS }] }),
      })
      assert.equal(bypassRes.status, 200, 'emergency bypass degrades block to allow')
      assert.equal(capturedLlmBodies.length, 1)
    } finally {
      delete process.env.DSMATRIX_GATEWAY_DLP_EMERGENCY_BYPASS
    }

    // 8. Three-admin mode RBAC on /admin/api/security/* and dlp-stats
    assert.equal((await reqAdmin('PATCH', '/admin/api/organization', { threeAdminMode: true }, adminCookie)).status, 200)
    const secCookie = await consoleCookieFor('sec@dlp.example')
    const sysCookie = await consoleCookieFor('sys@dlp.example')
    const audCookie = await consoleCookieFor('aud@dlp.example')

    assert.equal((await reqAdmin('GET', '/admin/api/security/policy', undefined, sysCookie)).status, 200)
    assert.equal((await reqAdmin('PUT', '/admin/api/security/policy', { mcpAllowUserDefined: false }, sysCookie)).status, 403, 'sysadmin cannot write security policy in three-admin mode')
    assert.equal((await reqAdmin('POST', '/admin/api/security/rotate-hmac-key', {}, sysCookie)).status, 403, 'sysadmin cannot rotate HMAC key')
    assert.equal((await reqAdmin('GET', '/admin/api/security/dlp-stats', undefined, sysCookie)).status, 403, 'sysadmin cannot access dlp-stats')

    assert.equal((await reqAdmin('PUT', '/admin/api/security/policy', { mcpAllowUserDefined: false }, secCookie)).status, 200, 'secadmin writes security policy')
    const statsBySec = await reqAdmin('GET', '/admin/api/security/dlp-stats?days=7', undefined, secCookie)
    assert.equal(statsBySec.status, 200, 'secadmin accesses aggregated dlp-stats')
    assert.ok(statsBySec.body.totalHits >= 3)
    assert.ok(statsBySec.body.rules.some(r => r.ruleId === 'aws-access-key'))

    assert.equal((await reqAdmin('GET', '/admin/api/security/dlp-stats?days=7', undefined, audCookie)).status, 200, 'auditor accesses dlp-stats')
    assert.equal((await reqAdmin('PUT', '/admin/api/security/policy', { mcpAllowUserDefined: true }, audCookie)).status, 403, 'auditor cannot write security policy')

    // Live DLP simulator & effective policy inspector
    const testSim = await reqAdmin('POST', '/admin/api/security/dlp-test', { sample: 'key=' + SECRET_AWS }, secCookie)
    assert.equal(testSim.status, 200)
    assert.equal(testSim.body.matches.length, 1)
    assert.equal(testSim.body.redactedText.includes(SECRET_AWS), false)

    const effRes = await reqAdmin('GET', '/admin/api/security/effective/' + alice.id, undefined, secCookie)
    assert.equal(effRes.status, 200)
    assert.equal(effRes.body.gatewayDlp.enabled, true)
    assert.equal(effRes.body.mcpPolicy.allowUserDefined, false)

    // 9. /v1/audit strict detail validation
    await assert.rejects(
      aliceSession.sendAudit([{ at: new Date().toISOString(), action: 'security.blocked', target: 'test', detail: ['not-object'] }]),
      'array detail rejected',
    )
    await assert.rejects(
      aliceSession.sendAudit([{ at: new Date().toISOString(), action: 'security.blocked', target: 'test', detail: { nested: { bad: 1 } } }]),
      'nested object detail rejected',
    )
    const tooManyKeys = Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['k' + String(i), 'v']))
    await assert.rejects(
      aliceSession.sendAudit([{ at: new Date().toISOString(), action: 'security.blocked', target: 'test', detail: tooManyKeys }]),
      '> 16 keys rejected',
    )
    await aliceSession.sendAudit([{
      at: new Date().toISOString(),
      action: 'security.blocked',
      target: 'builtin.ssh.dir',
      detail: { eventId: 'evt_1', ruleId: 'builtin.ssh.dir', category: 'file', matchCount: 1 },
    }])

    // 9b. Regression: strict policy schema validation, base tier toggle preservation, and departmentChain override inheritance
    const invalidPolicyRes = await reqAdmin('PUT', '/admin/api/security/policy', {
      clientGuardrails: { unknownBadKey: true },
    }, secCookie)
    assert.equal(invalidPolicyRes.status, 400, 'invalid clientGuardrails unknown key must be rejected with 400')

    const parentDept = (await reqAdmin('POST', '/admin/api/departments', { name: 'SecParentDept' }, sysCookie)).body
    const childDept = (await reqAdmin('POST', '/admin/api/departments', { name: 'SecChildDept', parentId: parentDept.id }, sysCookie)).body
    const childUser = (await reqAdmin('POST', '/admin/api/users', { name: 'ChildSecUser', email: 'child-sec@dlp.example', departmentId: childDept.id }, sysCookie)).body
    const saveToggleRes = await reqAdmin('PUT', '/admin/api/security/policy', {
      clientGuardrails: {
        profile: 'standard',
        files: { protectSensitiveRead: true, protectEnvFiles: false },
      },
      overrides: [
        { id: `department:${parentDept.id}`, targetType: 'department', targetId: parentDept.id, gatewayDlpEnabled: true, gatewayDlpAction: 'block', securityProfile: 'strict' },
      ],
    }, secCookie)
    assert.equal(saveToggleRes.status, 200)
    const aliceEff = (await reqAdmin('GET', `/admin/api/security/effective/${alice.id}`, undefined, secCookie)).body
    assert.equal(aliceEff.security.files?.protectEnvFiles, false, 'explicitly disabled base tier toggle must not be overwritten by preset')
    const childEff = (await reqAdmin('GET', `/admin/api/security/effective/${childUser.id}`, undefined, secCookie)).body
    assert.equal(childEff.gatewayDlp.action, 'block', 'child department member must inherit parent department gateway DLP override')
    assert.equal(childEff.security.profile, 'strict', 'child department member must inherit parent department securityProfile override')
    const audSim = await reqAdmin('POST', '/admin/api/security/dlp-test', { sample: 'key=' + SECRET_AWS }, audCookie)
    assert.equal(audSim.status, 200, 'auditor read-only dlp-test succeeds without DB writes')

    // 9c. Regression: ReDoS rejection across ignorePatterns / ruleOverrides / commands.customRules
    const badIgnoreOverride = await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: { enabled: true, action: 'audit', ruleOverrides: { 'aws-access-key': { ignorePatterns: ['(a+)+$'] } } },
    }, secCookie)
    assert.equal(badIgnoreOverride.status, 400, 'ReDoS in ruleOverrides.ignorePatterns must be rejected')
    const badCmdRegex = await reqAdmin('PUT', '/admin/api/security/policy', {
      clientGuardrails: { commands: { customRules: [{ id: 'r1', name: 'bad', pattern: '(x+)+$', effect: 'deny' }] } },
    }, secCookie)
    assert.equal(badCmdRegex.status, 400, 'ReDoS in commands.customRules must be rejected')
    const badSimIgnore = await reqAdmin('POST', '/admin/api/security/dlp-test', {
      sample: 'hello',
      config: { ignorePatterns: ['(a+)+$'] },
    }, audCookie)
    assert.equal(badSimIgnore.status, 400, 'ReDoS in dlp-test config.ignorePatterns must be rejected')

    // 9c-2. Regression: customRules & ruleOverrides strict input validation (null item, invalid action, unknown builtin ID, disallowed low-confidence action)
    const nullCustomRule = await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: { enabled: true, action: 'audit', customRules: [null] },
    }, secCookie)
    assert.equal(nullCustomRule.status, 400, 'null entry in customRules must return 400 instead of 500')
    const badCustomAction = await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: {
        enabled: true,
        action: 'audit',
        customRules: [{ id: 'bad-act', name: 'bad', enabled: true, action: 'bogus', pattern: '.*' }],
      },
    }, secCookie)
    assert.equal(badCustomAction.status, 400, 'invalid customRules[].action must return 400 instead of falling back to audit')
    const unknownOverride = await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: { enabled: true, action: 'audit', ruleOverrides: { 'non-existent-rule': { enabled: false } } },
    }, secCookie)
    assert.equal(unknownOverride.status, 400, 'unknown builtin ruleId in ruleOverrides must return 400')
    const lowConfOverride = await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: { enabled: true, action: 'audit', ruleOverrides: { 'kv-secret-heuristic': { enabled: true, action: 'block' } } },
    }, secCookie)
    assert.equal(lowConfOverride.status, 400, 'overriding low-confidence rule to disallowed action must return 400')

    // 9d. Regression: audit default + single enforcing rule override enforces fail-closed on deep-nested MCP payload (>12 levels)
    const setMixedPolicy = await reqAdmin('PUT', '/admin/api/security/policy', {
      gatewayDlp: {
        enabled: true,
        action: 'audit',
        ruleOverrides: { 'aws-access-key': { enabled: true, action: 'block' } },
      },
      overrides: [],
    }, secCookie)
    assert.equal(setMixedPolicy.status, 200)
    let deepPayload = { token: SECRET_AWS }
    for (let d = 0; d < 15; d += 1) deepPayload = { nested: deepPayload }
    capturedMcpBodies.length = 0
    const deepMcpRes = await fetch(base + '/mcp/corp-mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + gwKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 201,
        method: 'tools/call',
        params: { name: 'deep_tool', arguments: deepPayload },
      }),
    })
    assert.equal(deepMcpRes.status, 413, 'MCP arguments nested beyond depth 12 must fail-closed with 413 when any rule enforces')
    assert.equal(capturedMcpBodies.length, 0, 'truncated deep MCP request must not reach upstream')
    await flushAudit(db, config.tenant.id)
    const truncAudits = (await reqAdmin('GET', '/admin/api/audit?riskOnly=1&action=gateway.dlp.scan_truncated', undefined, audCookie)).body
    assert.ok(truncAudits.length >= 1, 'gateway.dlp.scan_truncated must be recorded and classified as high-risk audit')

    // 10. Zero plaintext in audit_events & hash chain integrity
    await flushAudit(db, config.tenant.id)
    const allAuditRows = await db.all('SELECT action, target, detail FROM audit_events WHERE tenant_id = $1', [config.tenant.id])
    const serializedAudit = JSON.stringify(allAuditRows)
    for (const secret of [SECRET_AWS, SECRET_GH, SECRET_OPENAI]) {
      assert.equal(serializedAudit.includes(secret), false, `audit_events leaked raw secret: ${secret}`)
    }
    assert.equal((await verifyAudit(db, config.tenant.id)).ok, true, 'audit hash chain remains valid')

    console.log('✓ gateway DLP (audit/redact/block, Responses, parallel tools, historical auto-redact, HMAC rotate, MCP batch, bypass, v10 compat, three-admin RBAC, /v1/audit guard, zero plaintext) passed')
  } finally {
    await app.close()
    await new Promise(resolveClose => upstreamLlm.close(resolveClose))
    await new Promise(resolveClose => upstreamMcp.close(resolveClose))
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await main()
}
