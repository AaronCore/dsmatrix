/**
 * Built-in Streamable HTTP MCP proxy (`DSMATRIX_GATEWAY=direct`): exposes
 * `<public URL>/mcp/<mcpId>` so upstream API keys and URLs stay on the server.
 *
 * For each request it:
 * 1. Authenticates the device's personal gateway key (`sk-dsmatrix-...`), rejecting
 *    disabled users or revoked devices immediately;
 * 2. Verifies the target MCP exists, has proxy mode enabled, is enabled, and
 *    the caller currently has permission (everyone / subscribed / profile);
 * 3. Inspects JSON-RPC POST payloads (`tools/list`, `tools/call`, etc.) and
 *    checks per-MCP / global-MCP call quotas before forwarding `tools/call`;
 * 4. Strips client auth headers, injects the server-stored upstream headers,
 *    and streams JSON or SSE responses back with backpressure;
 * 5. Records every `tools/call` (and permission/quota refusals) in `mcp_requests`.
 * @module @dsmatrix/server/mcp-proxy
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { renderIdentityHeaderValue } from './attributes.ts'
import type { Auth } from './auth.ts'
import type { ServerConfig } from './config.ts'
import { readText, type Context, type Router } from './http.ts'
import type { LibraryMcp, Market } from './market.ts'
import type { McpRequestRecord, Metering } from './metering.ts'
import { authenticateDeviceKey, clientName, createIdleTimer, PERIOD_TEXT } from './proxy.ts'
import type { Store, User } from './store.ts'

export const MCP_PROXY_PREFIX = '/mcp'

const MAX_BODY_BYTES = 16_000_000
const UNRECORDED_LIMIT = 3
const NEEDS_DEPARTMENT_PATH_RE = /\{\{\s*user\.department\s*\}\}/

type RpcId = string | number | null | undefined

interface ToolCallEntry {
  id: RpcId
  toolName: string
}

interface ParsedJsonRpc {
  isBatch: boolean
  messages: Array<Record<string, unknown>>
  toolCalls: ToolCallEntry[]
  primaryMethod: string
}

function sendJsonError(res: ServerResponse, status: number, code: string, message: string, headers: Record<string, string> = {}): void {
  if (res.headersSent) { res.end(); return }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers })
  res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message, data: { type: code } } }))
}

function sendToolQuotaRefusal(res: ServerResponse, parsed: ParsedJsonRpc, message: string, retrySeconds: number): void {
  if (res.headersSent) { res.end(); return }
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'x-dsmatrix-mcp-refused': 'quota_exceeded',
    'retry-after': String(retrySeconds),
  }
  if (!parsed.isBatch && parsed.toolCalls.length === 1 && parsed.toolCalls[0]?.id !== undefined) {
    res.writeHead(200, headers)
    res.end(JSON.stringify({
      jsonrpc: '2.0',
      id: parsed.toolCalls[0].id,
      result: { isError: true, content: [{ type: 'text', text: message }] },
    }))
    return
  }
  if (parsed.isBatch && parsed.toolCalls.length === parsed.messages.length && parsed.toolCalls.every(call => call.id !== undefined)) {
    res.writeHead(200, headers)
    res.end(JSON.stringify(parsed.toolCalls.map(call => ({
      jsonrpc: '2.0',
      id: call.id,
      result: { isError: true, content: [{ type: 'text', text: message }] },
    }))))
    return
  }
  res.writeHead(429, headers)
  res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32029, message, data: { type: 'quota_exceeded' } } }))
}

function parseJsonRpc(text: string): ParsedJsonRpc | null {
  let raw: unknown
  try { raw = JSON.parse(text) as unknown } catch { return null }
  const isBatch = Array.isArray(raw)
  const items: unknown[] = Array.isArray(raw) ? raw : [raw]
  if (items.length === 0) return null
  const messages: Array<Record<string, unknown>> = []
  const toolCalls: ToolCallEntry[] = []
  let firstMethod = ''
  for (const item of items) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return null
    const msg = item as Record<string, unknown>
    messages.push(msg)
    const method = typeof msg['method'] === 'string' ? msg['method'] : ''
    if (firstMethod === '' && method !== '') firstMethod = method
    if (method === 'tools/call') {
      const params = msg['params']
      const toolName = params !== null && typeof params === 'object' && !Array.isArray(params) && typeof (params as Record<string, unknown>)['name'] === 'string'
        ? String((params as Record<string, unknown>)['name']).slice(0, 200)
        : ''
      const rawId = msg['id']
      const id: RpcId = rawId === undefined ? undefined : (typeof rawId === 'string' || typeof rawId === 'number' || rawId === null ? rawId : null)
      toolCalls.push({ id, toolName })
    }
  }
  return {
    isBatch,
    messages,
    toolCalls,
    primaryMethod: toolCalls.length > 0 ? 'tools/call' : (firstMethod || 'unknown'),
  }
}

function inspectRpcMessage(value: unknown): string | null {
  if (value === null || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = inspectRpcMessage(item)
      if (found !== null) return found
    }
    return null
  }
  const msg = value as Record<string, unknown>
  const err = msg['error']
  if (err !== null && typeof err === 'object' && !Array.isArray(err)) {
    const code = (err as Record<string, unknown>)['code']
    return 'rpc_' + String(typeof code === 'number' || typeof code === 'string' ? code : 'error')
  }
  const result = msg['result']
  if (result !== null && typeof result === 'object' && !Array.isArray(result) && (result as Record<string, unknown>)['isError'] === true) {
    return 'tool_error'
  }
  return null
}

function collectRpcResponseIds(value: unknown, ids: Set<string | number | null>): void {
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) collectRpcResponseIds(item, ids)
    return
  }
  const msg = value as Record<string, unknown>
  if (!Object.hasOwn(msg, 'result') && !Object.hasOwn(msg, 'error')) return
  const rawId = msg['id']
  if (typeof rawId === 'string' || typeof rawId === 'number' || rawId === null) ids.add(rawId)
}

function readRpcReply(tail: string, contentType: string, expectedIds: ReadonlyArray<string | number | null>): { error: string | null; completed: boolean } {
  if (!contentType.includes('event-stream')) {
    try { return { error: inspectRpcMessage(JSON.parse(tail) as unknown), completed: false } } catch { return { error: null, completed: false } }
  }
  let rpcError: string | null = null
  let seenDone = false
  const respondedIds = new Set<string | number | null>()
  for (const rawLine of tail.split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed.startsWith('data:')) continue
    const data = trimmed.slice(5).trim()
    if (data === '') continue
    if (data === '[DONE]') {
      seenDone = true
      continue
    }
    try {
      const parsed = JSON.parse(data) as unknown
      collectRpcResponseIds(parsed, respondedIds)
      if (rpcError === null) rpcError = inspectRpcMessage(parsed)
    } catch { /* partial line at start of tail */ }
  }
  const allResponded = expectedIds.length > 0 && expectedIds.every(id => respondedIds.has(id))
  return { error: rpcError, completed: seenDone || allResponded }
}

function buildUpstreamHeaders(
  req: IncomingMessage,
  item: LibraryMcp,
  method: string,
  person: User,
  departmentPath: string | null,
): { headers: Headers } | { missing: { header: string; missingKeys: string[] } } {
  const headers = new Headers()
  const accept = req.headers['accept']
  headers.set('accept', typeof accept === 'string' && accept !== '' ? accept : (method === 'GET' ? 'text/event-stream' : 'application/json, text/event-stream'))
  if (method === 'POST') {
    const contentType = req.headers['content-type']
    headers.set('content-type', typeof contentType === 'string' && contentType !== '' ? contentType : 'application/json')
  }
  for (const name of ['mcp-session-id', 'mcp-protocol-version', 'last-event-id'] as const) {
    const val = req.headers[name]
    if (typeof val === 'string' && val !== '') headers.set(name, val)
  }
  for (const [key, val] of Object.entries(item.config.headers ?? {})) {
    headers.set(key, val)
  }
  for (const rule of item.identityHeaders) {
    const rendered = renderIdentityHeaderValue(rule.value, { user: person, departmentPath })
    if (rendered.value === undefined) {
      if (rule.required === true) return { missing: { header: rule.header, missingKeys: rendered.missingKeys } }
      continue
    }
    headers.set(rule.header, rendered.value)
  }
  return { headers }
}

async function streamUpstreamResponse(
  ctx: Context,
  upstream: Response,
  abort: AbortController,
  idle: ReturnType<typeof createIdleTimer>,
): Promise<{ tail: string; cut: boolean; type: string }> {
  const type = upstream.headers.get('content-type') ?? 'application/json'
  const sessionId = upstream.headers.get('mcp-session-id')
  ctx.res.writeHead(upstream.status, {
    'content-type': type,
    'cache-control': 'no-store',
    ...sessionId !== null && sessionId !== '' && { 'mcp-session-id': sessionId },
  })
  let tail = ''
  let cut = false
  if (upstream.body !== null) {
    const iterator = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream<Uint8Array>)[Symbol.asyncIterator]()
    const waitForDrain = (): Promise<void> => new Promise<void>((resolve, reject) => {
      const cleanup = (): void => {
        ctx.res.off('drain', onReady)
        ctx.res.off('close', onReady)
        abort.signal.removeEventListener('abort', onAbort)
      }
      const onReady = (): void => { cleanup(); resolve() }
      const onAbort = (): void => { cleanup(); reject(new Error('stream_aborted')) }
      if (abort.signal.aborted) { onAbort(); return }
      ctx.res.once('drain', onReady)
      ctx.res.once('close', onReady)
      abort.signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      while (true) {
        idle.arm()
        const next = await iterator.next()
        idle.disarm()
        if (next.done) break
        const chunk = next.value as Uint8Array
        tail = (tail + Buffer.from(chunk).toString('utf8')).slice(-24_000)
        if (!ctx.res.write(chunk)) {
          idle.arm()
          try { await waitForDrain() } finally { idle.disarm() }
        }
      }
    } catch {
      cut = true
    } finally {
      idle.dispose()
      await iterator.return?.().catch(() => undefined)
    }
  } else {
    idle.dispose()
  }
  return { tail, cut, type }
}

export function installMcpProxy(router: Router, store: Store, config: ServerConfig, fetchImpl: typeof fetch, metering: Metering, market: Market, auth?: Auth): void {
  const gateway = config.gateway
  if (gateway.kind !== 'direct') return

  const inFlight = new Map<string, number>()
  const sseInFlight = new Map<string, number>()
  let unrecorded = 0

  const recorded = async (entry: McpRequestRecord): Promise<boolean> => {
    try {
      await metering.recordMcp(entry)
      unrecorded = 0
      return true
    } catch (error) {
      unrecorded += 1
      console.error('[mcp-proxy] could not record a call (' + String(unrecorded) + ' in a row)', error)
      return false
    }
  }

  /** Real-time permission check combining library distribution/subscription with bound profiles. */
  async function personCanUseMcp(person: User, item: LibraryMcp): Promise<boolean> {
    let allowed = item.distribution === 'everyone' || (item.distribution === 'optional' && await market.isSubscribedMcp(person.id, item.id))
    let enabled = item.config.enabled !== false
    for (const layer of await store.profilesFor(person)) {
      if (layer.spec.mcpLibrary?.includes(item.id) === true) {
        allowed = true
        enabled = item.config.enabled !== false
      }
      for (const entry of layer.spec.mcp ?? []) {
        if (entry.name === item.id) {
          allowed = true
          enabled = entry.enabled !== false
        }
      }
    }
    return allowed && enabled
  }

  async function authorize(ctx: Context, recordRefusal: boolean): Promise<{ person: User; deviceId: string; item: LibraryMcp } | undefined> {
    const startedAt = Date.now()
    const from = await authenticateDeviceKey(store, ctx, auth)
    if (from === undefined) {
      sendJsonError(ctx.res, 401, 'invalid_api_key', 'Invalid or revoked DSMatrix gateway key')
      return undefined
    }
    const mcpId = ctx.params['id'] ?? ''
    const item = await market.mcp(mcpId)
    if (item === undefined) {
      sendJsonError(ctx.res, 404, 'mcp_not_found', 'MCP server "' + mcpId + '" was not found')
      return undefined
    }
    if (item.config.transport !== 'streamable-http' || !item.proxy || item.config.url === undefined) {
      sendJsonError(ctx.res, 403, 'mcp_not_proxied', 'MCP server "' + mcpId + '" is not enabled for gateway proxy')
      return undefined
    }
    const client = clientName(ctx.req.headers['user-agent'])
    if (item.config.enabled === false) {
      if (recordRefusal) {
        await recorded({
          userId: from.person.id, deviceId: from.deviceId, departmentId: from.person.department_id,
          startedAt, mcpId, method: ctx.method, client, status: 'refused', httpStatus: 403, error: 'mcp_disabled',
          durationMs: Date.now() - startedAt,
        })
      }
      sendJsonError(ctx.res, 403, 'mcp_disabled', 'MCP server "' + mcpId + '" is disabled by your organisation')
      return undefined
    }
    if (!(await personCanUseMcp(from.person, item))) {
      if (recordRefusal) {
        await recorded({
          userId: from.person.id, deviceId: from.deviceId, departmentId: from.person.department_id,
          startedAt, mcpId, method: ctx.method, client, status: 'refused', httpStatus: 403, error: 'mcp_not_allowed',
          durationMs: Date.now() - startedAt,
        })
      }
      sendJsonError(ctx.res, 403, 'mcp_not_allowed', 'MCP server "' + mcpId + '" is not enabled for you by your organisation')
      return undefined
    }
    return { ...from, item }
  }

  async function forwardSimple(ctx: Context, method: 'GET' | 'DELETE'): Promise<void> {
    const auth = await authorize(ctx, false)
    if (auth === undefined) return
    const { person, item } = auth
    if (method === 'GET') {
      const running = sseInFlight.get(person.id) ?? 0
      if (running >= gateway.maxConcurrent * 4) {
        sendJsonError(ctx.res, 429, 'too_many_requests', 'Too many concurrent MCP SSE streams', { 'retry-after': '5' })
        return
      }
      sseInFlight.set(person.id, running + 1)
    }
    try {
      const needsDept = item.identityHeaders.some(rule => NEEDS_DEPARTMENT_PATH_RE.test(rule.value))
      const departmentPath = needsDept ? await store.departmentPath(person.department_id) : null
      const built = buildUpstreamHeaders(ctx.req, item, method, person, departmentPath)
      if ('missing' in built) {
        sendJsonError(
          ctx.res,
          403,
          'identity_attribute_missing',
          'Missing required user identity attribute (' + built.missing.missingKeys.join(', ') + ') for MCP "' + item.id + '" header "' + built.missing.header + '"',
        )
        return
      }
      const abort = new AbortController()
      ctx.res.on('close', () => { if (!ctx.res.writableFinished) abort.abort() })
      const idle = createIdleTimer(abort, gateway.streamIdleTimeoutMs)
      let upstream: Response
      try {
        idle.arm()
        upstream = await fetchImpl(item.config.url as string, {
          method,
          headers: built.headers,
          signal: abort.signal,
        })
      } catch (error) {
        if (idle.hasTimedOut()) {
          idle.dispose()
          sendJsonError(ctx.res, 504, 'upstream_timeout', 'The organisation MCP service timed out after ' + String(gateway.streamIdleTimeoutMs) + 'ms')
          return
        }
        idle.dispose()
        const message = error instanceof Error ? error.message : String(error)
        sendJsonError(ctx.res, 502, 'upstream_unreachable', 'The organisation MCP service is unreachable: ' + message)
        return
      } finally {
        idle.disarm()
      }
      await streamUpstreamResponse(ctx, upstream, abort, idle)
      if (!ctx.res.writableEnded) ctx.res.end()
    } finally {
      if (method === 'GET') {
        const left = (sseInFlight.get(person.id) ?? 1) - 1
        if (left <= 0) sseInFlight.delete(person.id)
        else sseInFlight.set(person.id, left)
      }
    }
  }

  router.get(MCP_PROXY_PREFIX + '/:id', ctx => forwardSimple(ctx, 'GET'))
  router.delete(MCP_PROXY_PREFIX + '/:id', ctx => forwardSimple(ctx, 'DELETE'))

  router.post(MCP_PROXY_PREFIX + '/:id', async (ctx) => {
    const startedAt = Date.now()
    const auth = await authorize(ctx, true)
    if (auth === undefined) return
    const { person, deviceId, item } = auth
    const running = inFlight.get(person.id) ?? 0
    if (running >= gateway.maxConcurrent) {
      sendJsonError(ctx.res, 429, 'too_many_requests', 'You already have ' + String(running) + ' MCP requests running through the organisation gateway; wait for one to finish', { 'retry-after': '5' })
      return
    }
    inFlight.set(person.id, running + 1)
    try {
      const text = await readText(ctx.req, MAX_BODY_BYTES)
      const parsed = parseJsonRpc(text)
      if (parsed === null) {
        sendJsonError(ctx.res, 400, 'invalid_json', 'Request body must be a valid JSON-RPC 2.0 object or non-empty batch')
        return
      }
      const client = clientName(ctx.req.headers['user-agent'])
      const mcpId = item.id
      const recordCalls = async (status: McpRequestRecord['status'], httpStatus: number, error: string | null): Promise<void> => {
        const durationMs = Date.now() - startedAt
        for (const call of parsed.toolCalls) {
          await recorded({
            userId: person.id, deviceId, departmentId: person.department_id, startedAt,
            mcpId, method: 'tools/call', toolName: call.toolName || null, client,
            status, httpStatus, error, durationMs,
          })
        }
      }

      if (parsed.toolCalls.length > 0) {
        if (unrecorded >= UNRECORDED_LIMIT) {
          await recordCalls('refused', 503, 'metering_unavailable')
          sendJsonError(ctx.res, 503, 'metering_unavailable', 'The organisation gateway cannot record MCP usage right now, so it is not forwarding tool calls. Try again shortly.', { 'retry-after': '30' })
          return
        }
        const verdict = await metering.checkMcp(person, mcpId, startedAt, parsed.toolCalls.length)
        if (verdict.kind === 'blocked') {
          const quota = verdict.quota
          const targetLabel = quota.targetId === null ? 'MCP tool calls' : 'MCP "' + item.title + '" (' + mcpId + ')'
          const reset = verdict.reset === null ? '' : '; it resets at ' + new Date(verdict.reset).toISOString()
          const retry = verdict.reset === null ? 300 : Math.max(1, Math.ceil((verdict.reset - Date.now()) / 1000))
          const message = 'Your organisation\'s limit of ' + String(quota.amount) + ' requests ' + (PERIOD_TEXT[quota.period] ?? quota.period)
            + ' for ' + targetLabel + ' is used up' + reset
          await recordCalls('refused', 429, 'quota_exceeded')
          sendToolQuotaRefusal(ctx.res, parsed, message, retry)
          return
        }
      }

      const needsDept = item.identityHeaders.some(rule => NEEDS_DEPARTMENT_PATH_RE.test(rule.value))
      const departmentPath = needsDept ? await store.departmentPath(person.department_id) : null
      const built = buildUpstreamHeaders(ctx.req, item, 'POST', person, departmentPath)
      if ('missing' in built) {
        if (parsed.toolCalls.length > 0) await recordCalls('refused', 403, 'identity_attribute_missing')
        sendJsonError(
          ctx.res,
          403,
          'identity_attribute_missing',
          'Missing required user identity attribute (' + built.missing.missingKeys.join(', ') + ') for MCP "' + item.id + '" header "' + built.missing.header + '"',
        )
        return
      }

      const abort = new AbortController()
      ctx.res.on('close', () => { if (!ctx.res.writableFinished) abort.abort() })
      const idle = createIdleTimer(abort, gateway.streamIdleTimeoutMs)
      let upstream: Response
      try {
        idle.arm()
        upstream = await fetchImpl(item.config.url as string, {
          method: 'POST',
          headers: built.headers,
          body: text,
          signal: abort.signal,
        })
      } catch (error) {
        if (idle.hasTimedOut()) {
          idle.dispose()
          if (parsed.toolCalls.length > 0) await recordCalls('error', 504, 'upstream_timeout')
          sendJsonError(ctx.res, 504, 'upstream_timeout', 'The organisation MCP service timed out after ' + String(gateway.streamIdleTimeoutMs) + 'ms')
          return
        }
        idle.dispose()
        const message = error instanceof Error ? error.message : String(error)
        if (parsed.toolCalls.length > 0) await recordCalls('error', 502, 'upstream_unreachable')
        sendJsonError(ctx.res, 502, 'upstream_unreachable', 'The organisation MCP service is unreachable: ' + message)
        return
      } finally {
        idle.disarm()
      }

      const { tail, cut, type } = await streamUpstreamResponse(ctx, upstream, abort, idle)
      if (parsed.toolCalls.length > 0) {
        const expectedIds = parsed.toolCalls.map(call => call.id).filter((id): id is string | number | null => id !== undefined)
        const rpc = readRpcReply(tail, type, expectedIds)
        const interrupted = cut && !rpc.completed
        const ok = upstream.ok && !interrupted && rpc.error === null
        const error = ok ? null : idle.hasTimedOut() ? 'upstream_timeout' : interrupted ? 'stream_interrupted' : rpc.error ?? 'upstream_' + String(upstream.status)
        await recordCalls(ok ? 'ok' : 'error', upstream.status, error)
      }
      if (!ctx.res.writableEnded) ctx.res.end()
    } finally {
      const left = (inFlight.get(person.id) ?? 1) - 1
      if (left <= 0) inFlight.delete(person.id)
      else inFlight.set(person.id, left)
    }
  })
}
