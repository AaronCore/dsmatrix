// Standard mcpServers JSON parsing shared by the MCP library and profile editor.

function slugId(raw) {
  const cleaned = String(raw ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)
  return cleaned || 'mcp-server'
}

/**
 * Parse standard MCP JSON snippets (Claude Desktop / Cursor / Windsurf / VS Code / DSH):
 *   - { "mcpServers": { "name": { "url": "..." } | { "command": "...", "args": [...] } } }
 *   - { "servers": { ... } }
 *   - Single server object { "url": "..." } or { "command": "..." }
 */
const MAX_MCP_JSON_CHARS = 256 * 1024

export function parseMcpJson(text) {
  const raw = String(text ?? '')
  if (raw.length > MAX_MCP_JSON_CHARS) return null
  const cleaned = raw.trim()
  if (cleaned === '') return null
  let json = null
  const candidates = [cleaned, '{' + cleaned + '}']
  const trailingCommas = /("(?:[^"\\]|\\[\s\S])*")|,\s*(?=[}\]]|$)/g
  for (const candidate of [...candidates, ...candidates.map(value => value.replace(trailingCommas, '$1'))]) {
    try { json = JSON.parse(candidate); break } catch { /* try the next form */ }
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null

  const normalizeOne = (rawName, raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const name = slugId(rawName || raw.name || 'mcp')
    const url = typeof raw.url === 'string' && raw.url.trim() !== '' ? raw.url.trim()
      : typeof raw.serverUrl === 'string' && raw.serverUrl.trim() !== '' ? raw.serverUrl.trim() : ''
    const command = typeof raw.command === 'string' && raw.command.trim() !== '' ? raw.command.trim() : ''
    if (url !== '' && command === '') {
      const headers = raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)
        ? Object.fromEntries(Object.entries(raw.headers).map(([k, v]) => [String(k), String(v)]))
        : undefined
      return {
        name,
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : name,
        description: typeof raw.description === 'string' ? raw.description.trim() : '',
        config: { name, transport: 'streamable-http', url, ...headers && Object.keys(headers).length > 0 && { headers }, enabled: raw.enabled !== false },
      }
    }
    if (command !== '') {
      const args = Array.isArray(raw.args) ? raw.args.map(item => String(item)) : undefined
      const env = raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)
        ? Object.fromEntries(Object.entries(raw.env).map(([k, v]) => [String(k), String(v)]))
        : undefined
      const cwd = typeof raw.cwd === 'string' && raw.cwd.trim() !== '' ? raw.cwd.trim() : undefined
      return {
        name,
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : name,
        description: typeof raw.description === 'string' ? raw.description.trim() : '',
        config: {
          name, transport: 'stdio', command,
          ...args && args.length > 0 && { args },
          ...env && Object.keys(env).length > 0 && { env },
          ...cwd && { cwd },
          enabled: raw.enabled !== false,
        },
      }
    }
    return null
  }

  const container = json.mcpServers && typeof json.mcpServers === 'object' ? json.mcpServers
    : json.servers && typeof json.servers === 'object' ? json.servers : null
  if (container) {
    const items = uniqueMcpIds(Object.entries(container).map(([k, v]) => normalizeOne(k, v)).filter(Boolean))
    return items.length > 0 ? items : null
  }
  const single = normalizeOne(json.name, json)
  if (single) return [single]
  const topEntries = uniqueMcpIds(Object.entries(json).map(([k, v]) => normalizeOne(k, v)).filter(Boolean))
  return topEntries.length > 0 ? topEntries : null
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
