// Standard mcpServers JSON parsing shared by the MCP library and profile editor.
import { t } from './i18n.js'

const MAX_MCP_JSON_CHARS = 256 * 1024
const TRAILING_COMMAS = /("(?:[^"\\]|\\[\s\S])*")|,\s*(?=[}\]]|$)/g
const KNOWN_HTTP_TYPES = new Set(['http', 'streamablehttp', 'streamable-http', 'streamable_http'])

export function mcpJsonErrorText(result) {
  if (result.code === 'empty') return t('请粘贴包含 MCP 服务器配置的 JSON 内容')
  if (result.code === 'too-large') return t('JSON 内容过长，请分段导入')
  if (result.code === 'invalid-json') return t('JSON 格式有误，请检查括号与引号后重试')
  if (result.code === 'unsupported-transport') return t('暂不支持该传输方式（例如旧版 SSE）。请使用 stdio 或 Streamable HTTP 配置。')
  return t('未在 JSON 中找到包含 url 或 command 的 MCP 服务器配置')
}

function slugId(raw) {
  const cleaned = String(raw ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)
  return cleaned || 'mcp-server'
}

function parseJsonWithFallbacks(text) {
  const stripped = text.trim().replace(/^```(?:json|jsonc)?\s*/i, '').replace(/\s*```$/, '').trim()
  const candidates = [stripped, '{' + stripped + '}']
  for (const candidate of [...candidates, ...candidates.map(value => value.replace(TRAILING_COMMAS, '$1'))]) {
    try { return { ok: true, value: JSON.parse(candidate) } } catch { /* try the next form */ }
  }
  return { ok: false }
}

function normalizePairs(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { pairs: undefined, complete: false }
  const out = {}
  let complete = true
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k).trim()
    if (key === '') { complete = false; continue }
    if (typeof v === 'string') out[key] = v
    else if (typeof v === 'number' || typeof v === 'boolean') out[key] = String(v)
    else complete = false
  }
  return { pairs: Object.keys(out).length > 0 ? out : undefined, complete }
}

function normalizeOne(rawName, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const url = typeof raw.url === 'string' && raw.url.trim() !== '' ? raw.url.trim()
    : typeof raw.serverUrl === 'string' && raw.serverUrl.trim() !== '' ? raw.serverUrl.trim() : ''
  const command = typeof raw.command === 'string' && raw.command.trim() !== '' ? raw.command.trim() : ''
  if (url === '' && command === '') return null

  const rawType = typeof raw.transport === 'string' && raw.transport.trim() !== '' ? raw.transport.trim().toLowerCase()
    : typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : ''
  const explicitHttp = KNOWN_HTTP_TYPES.has(rawType)
  if (rawType !== '' && rawType !== 'stdio' && !explicitHttp) return 'unsupported-transport'

  // Without an explicit HTTP type, a command wins over a companion docs URL.
  const useHttp = explicitHttp || (rawType === '' && command === '')
  if (useHttp ? url === '' : command === '') return null

  const displayName = String(rawName || raw.name || '').trim()
  const name = slugId(displayName || 'mcp')
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : (displayName || name)
  const description = typeof raw.description === 'string' ? raw.description.trim() : ''

  const ignored = new Set(Object.keys(raw))
  for (const key of ['name', 'title', 'description', 'type', 'transport', 'enabled']) ignored.delete(key)

  if (useHttp) {
    ignored.delete(typeof raw.url === 'string' && raw.url.trim() !== '' ? 'url' : 'serverUrl')
    const { pairs: headers, complete } = normalizePairs(raw.headers)
    if (raw.headers === undefined || complete) ignored.delete('headers')
    return {
      rawName: displayName || name,
      name,
      title,
      description,
      ignored: [...ignored],
      config: { name, transport: 'streamable-http', url, ...headers && { headers }, enabled: raw.enabled !== false },
    }
  }

  ignored.delete('command')
  const rawArgs = raw.args
  const args = Array.isArray(rawArgs) ? rawArgs.filter(item => typeof item === 'string') : undefined
  if (rawArgs === undefined || (Array.isArray(rawArgs) && args.length === rawArgs.length)) ignored.delete('args')
  const { pairs: env, complete: envComplete } = normalizePairs(raw.env)
  if (raw.env === undefined || envComplete) ignored.delete('env')
  const cwd = typeof raw.cwd === 'string' && raw.cwd.trim() !== '' ? raw.cwd.trim() : undefined
  if (raw.cwd === undefined || typeof raw.cwd === 'string') ignored.delete('cwd')
  return {
    rawName: displayName || name,
    name,
    title,
    description,
    ignored: [...ignored],
    config: {
      name,
      transport: 'stdio',
      command,
      ...args && args.length > 0 && { args },
      ...env && { env },
      ...cwd && { cwd },
      enabled: raw.enabled !== false,
    },
  }
}

function uniqueMcpIds(items) {
  const used = new Set()
  for (const item of items) {
    const base = item.name
    let name = base
    for (let n = 2; used.has(name); n += 1) name = (base.slice(0, 28) + '-' + String(n)).slice(0, 32)
    if (name !== base) {
      item.name = name
      item.config.name = name
    }
    used.add(name)
  }
  return items
}

/**
 * Parse standard MCP JSON snippets (Claude Desktop / Cursor / Windsurf / VS Code / DSH)
 * with structured error codes, unsupported transport detection, and ignored field reporting.
 */
export function parseMcpJsonDetailed(text) {
  const raw = String(text ?? '')
  if (raw.length > MAX_MCP_JSON_CHARS) return { ok: false, code: 'too-large', unsupported: [] }
  if (raw.trim() === '') return { ok: false, code: 'empty', unsupported: [] }

  const decoded = parseJsonWithFallbacks(raw)
  if (!decoded.ok) return { ok: false, code: 'invalid-json', unsupported: [] }
  const json = decoded.value
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, code: 'no-server', unsupported: [] }

  const entries = []
  const unsupported = []
  const collect = (rawName, value) => {
    const parsed = normalizeOne(rawName, value)
    if (parsed === null) return false
    if (parsed === 'unsupported-transport') unsupported.push(String(rawName || 'default'))
    else entries.push(parsed)
    return true
  }

  const container = json.mcpServers && typeof json.mcpServers === 'object' && !Array.isArray(json.mcpServers) ? json.mcpServers
    : json.servers && typeof json.servers === 'object' && !Array.isArray(json.servers) ? json.servers : null
  if (container) {
    for (const [k, v] of Object.entries(container)) collect(k, v)
  } else if (!collect(json.name, json)) {
    for (const [k, v] of Object.entries(json)) collect(k, v)
  }

  if (entries.length > 0) return { ok: true, entries: uniqueMcpIds(entries), unsupported }
  if (unsupported.length > 0) return { ok: false, code: 'unsupported-transport', unsupported }
  return { ok: false, code: 'no-server', unsupported: [] }
}

/**
 * Parse standard MCP JSON snippets (Claude Desktop / Cursor / Windsurf / VS Code / DSH):
 *   - { "mcpServers": { "name": { "url": "..." } | { "command": "...", "args": [...] } } }
 *   - { "servers": { ... } }
 *   - Single server object { "url": "..." } or { "command": "..." }
 */
export function parseMcpJson(text) {
  const result = parseMcpJsonDetailed(text)
  return result.ok ? result.entries : null
}
