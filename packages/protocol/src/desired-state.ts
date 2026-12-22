/**
 * The desired-state document: everything an organisation decides about one
 * person's DSH environment, in one versioned JSON document.
 *
 * The same document arrives from two sources and the client applies it with
 * one reconciler: a file an administrator places on the machine (file mode),
 * or the management server (server mode). The server composes it from the
 * profiles bound to the person and signs it; a file may be signed too.
 *
 * What it can express is bounded on purpose. Hard limits (model allow-lists,
 * budgets, content audit) belong to the model gateway the credentials point
 * at; this document only configures the desktop client and its DSH profile,
 * which a determined user on their own machine can always change.
 * @module @dsmatrix/protocol/desired-state
 */

import { MAX_SKILL_FILE_BYTES, MAX_SKILL_FILES, MAX_SKILL_TOTAL_CHARS } from './skill-package.ts'
import { logoToSafeImageUrl, validateSafeLogoSvg } from './svg-sanitize.ts'
import {
  array, asResult, boolean, fail, httpUrl, integer, isoTimestamp, onlyKeys, optionalBoolean, optionalString, record,
  string, stringArray, type Result,
} from './validation.ts'

export { logoToSafeImageUrl, validateSafeLogoSvg }

export const DESIRED_STATE_SCHEMA = 'dsmatrix/desired-state'
export const DESIRED_STATE_VERSION = 1

/** Wire protocols a gateway route can speak (the pi-ai adapter's `api`). */
export const MODEL_APIS = ['openai-completions', 'openai-responses', 'anthropic-messages'] as const
export type ModelApi = typeof MODEL_APIS[number]

export const MODEL_INPUT_MODALITIES = ['text', 'image'] as const
export type ModelInputModality = typeof MODEL_INPUT_MODALITIES[number]

export const MODEL_REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type ModelReasoningLevel = typeof MODEL_REASONING_LEVELS[number]

export type ModelReasoningEfforts = Partial<Record<ModelReasoningLevel, string | null>>

export const DEFAULT_REASONING_EFFORTS: Readonly<ModelReasoningEfforts> = {
  off: null,
  low: 'low',
  medium: 'medium',
  high: 'high',
}

export interface ModelEntry {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  input?: ModelInputModality[]
  reasoningEfforts?: false | ModelReasoningEfforts
}

/** One gateway route in the DSH model picker. */
export interface ModelRoute {
  displayName?: string
  api: ModelApi
  baseURL: string
  /** Name of an entry in `credentials`; the route reads it per request. */
  credential?: string
  models: ModelEntry[]
}

export const PLUGIN_INSTALL_POLICIES = ['exact', 'min', 'seed', 'manual'] as const
export type PluginInstallPolicy = typeof PLUGIN_INSTALL_POLICIES[number]

export interface RequiredPlugin {
  /** Package name as the profile lists it. */
  name: string
  /** Exact install target: `name@1.2.3`, or a Git/tarball URL pinned to one revision. */
  spec: string
  policy?: PluginInstallPolicy
}

export interface ManagedSkillBundle {
  /** Lowercase hex SHA-256 of canonicalJson(files). */
  sha256: string
  fileCount: number
  totalBytes: number
}

export interface ManagedSkill {
  /** Directory name under `<DSH_HOME>/skills`. */
  name: string
  /** Relative path → UTF-8 content. Must include `SKILL.md`. Present for inline skills (protocol <= 9 and profiles). */
  files?: Record<string, string>
  /** Content-addressed bundle pointer (protocol >= 10 desired states). */
  bundle?: ManagedSkillBundle
}

export const MCP_TRANSPORTS = ['stdio', 'streamable-http'] as const
export type McpTransport = typeof MCP_TRANSPORTS[number]

/** One managed MCP server entry matching `@deepseek-ai/dsh-mcp-manager`. */
export interface ManagedMcpServer {
  /** Entry key matching `SERVER_NAME_PATTERN` (`/^[A-Za-z0-9_-]{1,32}$/`). */
  name: string
  transport: McpTransport
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  url?: string
  headers?: Record<string, string>
  enabled?: boolean
}

export interface EnterpriseBranding {
  /** Replaces the product / sidebar brand name. */
  appName?: string
  /** Left sidebar workbench navigation label (defaults to "企业工作台" / "Workbench"). */
  workbenchTitle?: string
  /** Sanitized inline `<svg>...</svg>` logo mark. */
  logoSvg?: string
}

export const AGENT_RUNTIME_PYTHON_MODES = ['bundled', 'local-first'] as const
export type AgentRuntimePythonMode = typeof AGENT_RUNTIME_PYTHON_MODES[number]

export const AGENT_RUNTIME_PLATFORMS = ['win-x64', 'mac-arm64'] as const
export type AgentRuntimePlatform = typeof AGENT_RUNTIME_PLATFORMS[number]

export const CLIENT_UPDATE_PLATFORMS = [
  'mac-arm64',
  'mac-x64',
  'win-x64',
  'win-arm64',
  'linux-deb-x64',
  'linux-deb-arm64',
  'linux-x64',
  'linux-arm64',
] as const
export type ClientUpdatePlatform = typeof CLIENT_UPDATE_PLATFORMS[number]

export const CLIENT_VERSION_RE = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/

export interface AgentRuntimePackageSpec {
  sha256: string
  url?: string
}

export interface CuaPolicy {
  disabled?: boolean
}

export const KB_SPACE_ID = /^kbs_[A-Za-z0-9_-]{1,64}$/
export const KB_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/
export const KB_SHA256 = /^[0-9a-f]{64}$/
export const KB_PERMISSIONS = ['read', 'maintain'] as const
export type KbPermission = typeof KB_PERMISSIONS[number]
export const KB_SYNC_POLICIES = ['auto', 'optional'] as const
export type KbSyncPolicy = typeof KB_SYNC_POLICIES[number]

export interface ManagedKnowledgeSpace {
  id: string
  slug: string
  name: string
  permission: KbPermission
  syncPolicy: KbSyncPolicy
  subscribed: boolean
  allowContributions?: boolean
  manifestRevision?: number
  manifestHash?: string
  maintainPrefixes?: string[]
}

export interface DesiredKnowledgeConfig {
  serverUrl: string
  credential: string
  spaces: ManagedKnowledgeSpace[]
  maxFileBytes?: number
  maxLocalBytes?: number
}

export interface AgentRuntimePolicy {
  /** Defaults to `'bundled'` in enterprise mode. */
  python?: AgentRuntimePythonMode
  /** Organisation-pinned runtime zip packages per platform, taking precedence over the built-in pack. */
  packages?: Partial<Record<AgentRuntimePlatform, AgentRuntimePackageSpec>>
}

export interface DesiredState {
  schema: typeof DESIRED_STATE_SCHEMA
  version: typeof DESIRED_STATE_VERSION
  /** Monotonic per organisation and person; a client never goes back to a lower one. */
  revision: number
  issuedAt: string
  /** After this instant a cached copy is no longer used offline. */
  expiresAt?: string
  organization: { id: string; name: string }
  /** The profile versions that produced this document, echoed in status reports. */
  source?: { profiles: Array<{ id: string; version: number }> }
  models?: {
    providers: Record<string, ModelRoute>
    /** The model new sessions start with; must name one of `providers`. */
    default?: { provider: string; model: string }
  }
  /** Credential values by reference name, stored in the DSH credential file. */
  credentials?: Record<string, string>
  plugins?: {
    /** Plugin index sources the Discover page lists. */
    indexes?: string[]
    /** npm registry for plugin installation; `fallbackRegistries` are tried in order. */
    registry?: string
    fallbackRegistries?: string[]
    required?: RequiredPlugin[]
    /** Package names removed from the profile and never installed by the client. */
    blocked?: string[]
  }
  skills?: ManagedSkill[]
  /** Managed MCP servers mounted into `@deepseek-ai/dsh-mcp-manager`. */
  mcp?: ManagedMcpServer[]
  /** Tool names refused before dispatch, for every agent in the profile. */
  tools?: { deny?: string[]; message?: string }
  updates?: {
    /** Replaces the public update feed, for an intranet mirror. */
    feedUrl?: string
    autoCheck?: boolean
    /** Require clients older than the advertised version to upgrade before continuing. */
    force?: boolean
    /** Minimum required client version when mandatory updates are enforced. */
    minVersion?: string
  }
  offline?: {
    /** Days a cached document keeps working without reaching the server. */
    graceDays?: number
  }
  /** The device was revoked: remove the managed configuration and sign out. */
  wipe?: boolean
  /**
   * File mode: let the person switch this machine to personal mode. Server
   * mode decides this in the enrollment file instead, before anyone signs in.
   */
  allowPersonal?: boolean
  /** Optional organisation branding (app name, workbench title, sanitized SVG logo). */
  branding?: EnterpriseBranding
  /** Offline Agent runtime (Python + office libraries) policy and pinned packages. */
  agentRuntime?: AgentRuntimePolicy
  /** Computer Use Agent (CUA) desktop automation toggle. */
  cua?: CuaPolicy
  /** Enterprise knowledge base sync configuration and authorized space summaries. */
  knowledge?: DesiredKnowledgeConfig
}

const PROVIDER_KEY = /^[a-z][a-z0-9-]{0,62}$/
export const CREDENTIAL_NAME = /^[A-Z][A-Z0-9_]{0,63}$/
const MODEL_ID = /^[\w./:@+-]{1,200}$/
export const SKILL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
export const MCP_NAME = /^[A-Za-z0-9_-]{1,32}$/
const TOOL_NAME = /^[a-z][a-z0-9_]{0,127}$/
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i
const ID = /^[\w.-]{1,128}$/

export const MAX_SKILL_BUNDLE_BYTES = 6_000_000
const FORBIDDEN_SKILL_KEYS = new Set(['.dsmatrix-managed', '__proto__', 'constructor', 'prototype'])

/** A relative, forward-slash path inside a skill directory. */
function skillPath(value: string, path: string): string {
  if (value.startsWith('/') || value.includes('\\') || value.split('/').some(part => part === '' || part === '.' || part === '..')) {
    fail(path, 'must be a relative path inside the skill')
  }
  if (!/^[\w./ -]{1,200}$/.test(value)) fail(path, 'contains unsupported characters')
  return value
}

function parseSkillFilesObject(raw: unknown, at: string): Record<string, string> {
  const files = record(raw, at)
  const fileEntries = Object.entries(files)
  if (fileEntries.length === 0) fail(at, 'must include SKILL.md')
  if (fileEntries.length > MAX_SKILL_FILES) {
    fail(at, 'has more than ' + String(MAX_SKILL_FILES) + ' files')
  }
  const out: Record<string, string> = {}
  let totalChars = 0
  let totalBytes = 0
  const encoder = new TextEncoder()
  for (const [file, content] of fileEntries) {
    if (FORBIDDEN_SKILL_KEYS.has(file) || file.split('/').some(part => FORBIDDEN_SKILL_KEYS.has(part))) {
      fail(at + '.' + file, 'uses a reserved file name')
    }
    skillPath(file, at + '.' + file)
    if (typeof content !== 'string') fail(at + '.' + file, 'must be text')
    const byteLen = content.length > MAX_SKILL_FILE_BYTES ? MAX_SKILL_FILE_BYTES + 1 : encoder.encode(content).byteLength
    if (content.length > MAX_SKILL_FILE_BYTES || byteLen > MAX_SKILL_FILE_BYTES) {
      fail(at + '.' + file, 'is larger than ' + String(MAX_SKILL_FILE_BYTES) + ' bytes')
    }
    totalChars += content.length
    totalBytes += byteLen
    out[file] = content
  }
  if (!Object.hasOwn(out, 'SKILL.md')) fail(at, 'must include SKILL.md')
  if (totalChars > MAX_SKILL_TOTAL_CHARS) {
    fail(at, 'has more than ' + String(MAX_SKILL_TOTAL_CHARS) + ' characters')
  }
  if (totalBytes > MAX_SKILL_BUNDLE_BYTES) {
    fail(at, 'is larger than ' + String(MAX_SKILL_BUNDLE_BYTES) + ' bytes')
  }
  return out
}

export function validateSkillFiles(raw: unknown, pathPrefix = '$.files'): Result<Record<string, string>> {
  return asResult(() => parseSkillFilesObject(raw, pathPrefix))
}

/** Install targets the client is willing to run: an exact npm version or a pinned Git/tarball URL. */
function pluginSpec(name: string, value: unknown, path: string): string {
  const spec = string(value, path, { max: 1024 })
  if (spec.startsWith(name + '@')) {
    const version = spec.slice(name.length + 1)
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(version)) fail(path, 'must pin an exact version')
    return spec
  }
  if (/^git\+https:\/\/[^#\s]+#[0-9a-f]{40}(?:&path:\/[^\s]+)?$/.test(spec)) return spec
  if (/^https?:\/\//i.test(spec)) {
    const parsed = new URL(httpUrl(spec, path))
    if (/\.(?:tgz|tar\.gz)$/i.test(parsed.pathname)) return spec
  }
  fail(path, 'must be name@exact-version, git+https://…#<40-hex commit>, or an http(s) .tgz/.tar.gz')
}

export function isValidPluginPackageName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 214 && PACKAGE_NAME.test(value)
}

export function isValidPluginSpec(name: string, value: unknown): value is string {
  if (!isValidPluginPackageName(name)) return false
  try {
    pluginSpec(name, value, '$.spec')
    return true
  } catch {
    return false
  }
}

export function isValidPluginRegistryUrl(value: unknown): value is string {
  try {
    const url = new URL(httpUrl(value, '$.registry'))
    return url.username === '' && url.password === ''
  } catch {
    return false
  }
}

export function parseModelInput(value: unknown, path: string): ModelInputModality[] {
  const raw = array(value, path, 16)
  if (raw.length === 0) fail(path, 'must name at least one modality')
  const out: ModelInputModality[] = []
  raw.forEach((item, index) => {
    const at = path + '[' + String(index) + ']'
    const modality = string(item, at)
    if (!(MODEL_INPUT_MODALITIES as readonly string[]).includes(modality)) {
      fail(at, 'must be one of ' + MODEL_INPUT_MODALITIES.join(', '))
    }
    if (!out.includes(modality as ModelInputModality)) out.push(modality as ModelInputModality)
  })
  return out
}

export function parseModelReasoningEfforts(value: unknown, path: string): false | ModelReasoningEfforts {
  if (value === false) return false
  const obj = record(value, path)
  const keys = Object.keys(obj)
  if (keys.length === 0) fail(path, 'must not be empty')
  const out: ModelReasoningEfforts = {}
  for (const level of keys) {
    const at = path + '.' + level
    if (!(MODEL_REASONING_LEVELS as readonly string[]).includes(level)) {
      fail(at, 'must be one of ' + MODEL_REASONING_LEVELS.join(', '))
    }
    const wire = obj[level]
    if (wire === null) {
      if (level !== 'off') fail(at, 'must be a non-empty string')
      out[level as ModelReasoningLevel] = null
    } else {
      out[level as ModelReasoningLevel] = string(wire, at, { max: 100 })
    }
  }
  if (!keys.some(level => level !== 'off')) fail(path, 'must include at least one level other than off')
  return out
}

function modelRoute(value: unknown, path: string): ModelRoute {
  const route = record(value, path)
  onlyKeys(route, path, ['displayName', 'api', 'baseURL', 'credential', 'models'])
  const api = string(route['api'], path + '.api')
  if (!(MODEL_APIS as readonly string[]).includes(api)) fail(path + '.api', 'must be one of ' + MODEL_APIS.join(', '))
  // A reference the document does not carry is allowed: the person may have
  // saved that credential themselves. Only its shape is checked.
  const credential = optionalString(route['credential'], path + '.credential', { pattern: CREDENTIAL_NAME })
  const models = array(route['models'], path + '.models', 200).map((item, index) => {
    const at = path + '.models[' + String(index) + ']'
    const model = record(item, at)
    onlyKeys(model, at, ['id', 'name', 'contextWindow', 'maxTokens', 'input', 'reasoningEfforts'])
    const entry: ModelEntry = { id: string(model['id'], at + '.id', { pattern: MODEL_ID }) }
    const name = optionalString(model['name'], at + '.name', { max: 200 })
    if (name !== undefined) entry.name = name
    if (model['contextWindow'] !== undefined) entry.contextWindow = integer(model['contextWindow'], at + '.contextWindow', 1, 100_000_000)
    if (model['maxTokens'] !== undefined) entry.maxTokens = integer(model['maxTokens'], at + '.maxTokens', 1, 100_000_000)
    if (model['input'] !== undefined) entry.input = parseModelInput(model['input'], at + '.input')
    if (model['reasoningEfforts'] !== undefined) entry.reasoningEfforts = parseModelReasoningEfforts(model['reasoningEfforts'], at + '.reasoningEfforts')
    return entry
  })
  if (models.length === 0) fail(path + '.models', 'must list at least one model')
  const result: ModelRoute = { api: api as ModelApi, baseURL: httpUrl(route['baseURL'], path + '.baseURL'), models }
  const displayName = optionalString(route['displayName'], path + '.displayName', { max: 120 })
  if (displayName !== undefined) result.displayName = displayName
  if (credential !== undefined) result.credential = credential
  return result
}

function stringDict(value: unknown, path: string, maxEntries = 100): Record<string, string> {
  const obj = record(value, path)
  const keys = Object.keys(obj)
  if (keys.length > maxEntries) fail(path, 'has too many entries')
  const out: Record<string, string> = {}
  for (const key of keys) {
    if (key.trim() === '' || key.length > 200) fail(path + '.' + key, 'must be a non-empty key')
    out[key] = string(obj[key], path + '.' + key, { max: 4096 })
  }
  return out
}

function mcpServer(value: unknown, path: string): ManagedMcpServer {
  const entry = record(value, path)
  onlyKeys(entry, path, ['name', 'transport', 'command', 'args', 'env', 'cwd', 'url', 'headers', 'enabled'])
  const name = string(entry['name'], path + '.name', { pattern: MCP_NAME })
  const transport = string(entry['transport'], path + '.transport')
  if (!(MCP_TRANSPORTS as readonly string[]).includes(transport)) fail(path + '.transport', 'must be one of ' + MCP_TRANSPORTS.join(', '))
  const enabled = optionalBoolean(entry['enabled'], path + '.enabled')
  if (transport === 'stdio') {
    if (entry['url'] !== undefined) fail(path + '.url', 'is not allowed for stdio transport')
    if (entry['headers'] !== undefined) fail(path + '.headers', 'is not allowed for stdio transport')
    const command = string(entry['command'], path + '.command', { max: 512 })
    const out: ManagedMcpServer = { name, transport: 'stdio', command }
    if (entry['args'] !== undefined) {
      // Unlike names and URLs, process arguments may repeat: repeated flags
      // such as `--volume` or `--env` are meaningful and order-sensitive.
      out.args = array(entry['args'], path + '.args', 200).map((item, index) => string(item, path + '.args[' + String(index) + ']', { max: 1024 }))
    }
    if (entry['env'] !== undefined) out.env = stringDict(entry['env'], path + '.env')
    const cwd = optionalString(entry['cwd'], path + '.cwd', { max: 1024 })
    if (cwd !== undefined) out.cwd = cwd
    if (enabled !== undefined) out.enabled = enabled
    return out
  }
  if (entry['command'] !== undefined) fail(path + '.command', 'is not allowed for streamable-http transport')
  if (entry['args'] !== undefined) fail(path + '.args', 'is not allowed for streamable-http transport')
  if (entry['env'] !== undefined) fail(path + '.env', 'is not allowed for streamable-http transport')
  if (entry['cwd'] !== undefined) fail(path + '.cwd', 'is not allowed for streamable-http transport')
  const url = httpUrl(entry['url'], path + '.url')
  const out: ManagedMcpServer = { name, transport: 'streamable-http', url }
  if (entry['headers'] !== undefined) out.headers = stringDict(entry['headers'], path + '.headers')
  if (enabled !== undefined) out.enabled = enabled
  return out
}

function parseAgentRuntime(value: unknown, path: string): AgentRuntimePolicy {
  const raw = record(value, path)
  onlyKeys(raw, path, ['python', 'packages'])
  const out: AgentRuntimePolicy = {}
  if (raw['python'] !== undefined) {
    const mode = string(raw['python'], path + '.python')
    if (!(AGENT_RUNTIME_PYTHON_MODES as readonly string[]).includes(mode)) {
      fail(path + '.python', 'must be one of ' + AGENT_RUNTIME_PYTHON_MODES.join(', '))
    }
    out.python = mode as AgentRuntimePythonMode
  }
  if (raw['packages'] !== undefined) {
    const pkgs = record(raw['packages'], path + '.packages')
    onlyKeys(pkgs, path + '.packages', AGENT_RUNTIME_PLATFORMS)
    const parsedPackages: Partial<Record<AgentRuntimePlatform, AgentRuntimePackageSpec>> = {}
    for (const platform of Object.keys(pkgs) as AgentRuntimePlatform[]) {
      const at = path + '.packages.' + platform
      const spec = record(pkgs[platform], at)
      onlyKeys(spec, at, ['sha256', 'url'])
      const sha256 = string(spec['sha256'], at + '.sha256', { max: 64, pattern: /^[0-9a-f]{64}$/i }).toLowerCase()
      const entry: AgentRuntimePackageSpec = { sha256 }
      if (spec['url'] !== undefined) entry.url = httpUrl(spec['url'], at + '.url')
      parsedPackages[platform] = entry
    }
    if (Object.keys(parsedPackages).length > 0) out.packages = parsedPackages
  }
  return out
}

function parseCua(value: unknown, path: string): CuaPolicy {
  const raw = record(value, path)
  onlyKeys(raw, path, ['disabled'])
  const out: CuaPolicy = {}
  const disabled = optionalBoolean(raw['disabled'], path + '.disabled')
  if (disabled !== undefined) out.disabled = disabled
  return out
}

function parseKnowledge(value: unknown, path: string): DesiredKnowledgeConfig {
  const raw = record(value, path)
  onlyKeys(raw, path, ['serverUrl', 'credential', 'spaces', 'maxFileBytes', 'maxLocalBytes'])
  const serverUrl = httpUrl(raw['serverUrl'], path + '.serverUrl')
  const credential = string(raw['credential'], path + '.credential', { pattern: CREDENTIAL_NAME })
  const ids = new Set<string>()
  const slugs = new Set<string>()
  const spaces = array(raw['spaces'], path + '.spaces', 200).map((item, index) => {
    const at = path + '.spaces[' + String(index) + ']'
    const space = record(item, at)
    onlyKeys(space, at, ['id', 'slug', 'name', 'permission', 'syncPolicy', 'subscribed', 'allowContributions', 'manifestRevision', 'manifestHash', 'maintainPrefixes'])
    const id = string(space['id'], at + '.id', { pattern: KB_SPACE_ID })
    if (ids.has(id)) fail(at + '.id', 'is a duplicate')
    ids.add(id)
    const slug = string(space['slug'], at + '.slug', { pattern: KB_SLUG })
    if (slugs.has(slug)) fail(at + '.slug', 'is a duplicate')
    slugs.add(slug)
    const name = string(space['name'], at + '.name', { max: 120 })
    const permission = string(space['permission'], at + '.permission')
    if (!(KB_PERMISSIONS as readonly string[]).includes(permission)) {
      fail(at + '.permission', 'must be one of ' + KB_PERMISSIONS.join(', '))
    }
    const syncPolicy = string(space['syncPolicy'], at + '.syncPolicy')
    if (!(KB_SYNC_POLICIES as readonly string[]).includes(syncPolicy)) {
      fail(at + '.syncPolicy', 'must be one of ' + KB_SYNC_POLICIES.join(', '))
    }
    const subscribed = boolean(space['subscribed'], at + '.subscribed')
    const out: ManagedKnowledgeSpace = {
      id,
      slug,
      name,
      permission: permission as KbPermission,
      syncPolicy: syncPolicy as KbSyncPolicy,
      subscribed,
    }
    if (space['allowContributions'] !== undefined) {
      out.allowContributions = boolean(space['allowContributions'], at + '.allowContributions')
    }
    if (space['manifestRevision'] !== undefined) {
      out.manifestRevision = integer(space['manifestRevision'], at + '.manifestRevision', 1, Number.MAX_SAFE_INTEGER)
    }
    if (space['manifestHash'] !== undefined) {
      out.manifestHash = string(space['manifestHash'], at + '.manifestHash', { max: 64, pattern: KB_SHA256 })
    }
    if (space['maintainPrefixes'] !== undefined) {
      out.maintainPrefixes = array(space['maintainPrefixes'], at + '.maintainPrefixes', 200).map((prefix, prefixIndex) => string(prefix, at + '.maintainPrefixes[' + prefixIndex + ']', { max: 4096 }))
    }
    return out
  })
  const out: DesiredKnowledgeConfig = { serverUrl, credential, spaces }
  if (raw['maxFileBytes'] !== undefined) {
    out.maxFileBytes = integer(raw['maxFileBytes'], path + '.maxFileBytes', 1, 524_288_000)
  }
  if (raw['maxLocalBytes'] !== undefined) {
    out.maxLocalBytes = integer(raw['maxLocalBytes'], path + '.maxLocalBytes', 1, 107_374_182_400)
  }
  return out
}

function parse(value: unknown): DesiredState {
  const doc = record(value, '$')
  onlyKeys(doc, '$', ['schema', 'version', 'revision', 'issuedAt', 'expiresAt', 'organization', 'source', 'models',
    'credentials', 'plugins', 'skills', 'mcp', 'tools', 'updates', 'offline', 'wipe', 'allowPersonal', 'branding', 'agentRuntime', 'cua', 'knowledge'])
  if (doc['schema'] !== DESIRED_STATE_SCHEMA) fail('$.schema', 'must be ' + DESIRED_STATE_SCHEMA)
  if (doc['version'] !== DESIRED_STATE_VERSION) fail('$.version', 'unsupported version; update DSMatrix')
  const organization = record(doc['organization'], '$.organization')
  onlyKeys(organization, '$.organization', ['id', 'name'])
  const state: DesiredState = {
    schema: DESIRED_STATE_SCHEMA,
    version: DESIRED_STATE_VERSION,
    revision: integer(doc['revision'], '$.revision', 0, Number.MAX_SAFE_INTEGER),
    issuedAt: isoTimestamp(doc['issuedAt'], '$.issuedAt'),
    organization: {
      id: string(organization['id'], '$.organization.id', { pattern: ID }),
      name: string(organization['name'], '$.organization.name', { max: 200 }),
    },
  }
  if (doc['expiresAt'] !== undefined) state.expiresAt = isoTimestamp(doc['expiresAt'], '$.expiresAt')
  if (doc['source'] !== undefined) {
    const source = record(doc['source'], '$.source')
    onlyKeys(source, '$.source', ['profiles'])
    state.source = {
      profiles: array(source['profiles'], '$.source.profiles', 100).map((item, index) => {
        const at = '$.source.profiles[' + String(index) + ']'
        const profile = record(item, at)
        onlyKeys(profile, at, ['id', 'version'])
        return { id: string(profile['id'], at + '.id', { pattern: ID }), version: integer(profile['version'], at + '.version', 0, Number.MAX_SAFE_INTEGER) }
      }),
    }
  }
  if (doc['credentials'] !== undefined) {
    const credentials = record(doc['credentials'], '$.credentials')
    const values: Record<string, string> = {}
    for (const [name, secret] of Object.entries(credentials)) {
      const at = '$.credentials.' + name
      if (!CREDENTIAL_NAME.test(name)) fail(at, 'must be an UPPER_SNAKE reference name')
      values[name] = string(secret, at, { max: 8192 })
    }
    state.credentials = values
  }
  if (doc['models'] !== undefined) {
    const models = record(doc['models'], '$.models')
    onlyKeys(models, '$.models', ['providers', 'default'])
    const providers = record(models['providers'], '$.models.providers')
    const routes: Record<string, ModelRoute> = {}
    for (const [key, route] of Object.entries(providers)) {
      if (!PROVIDER_KEY.test(key)) fail('$.models.providers.' + key, 'must be a lowercase hyphenated route key')
      routes[key] = modelRoute(route, '$.models.providers.' + key)
    }
    state.models = { providers: routes }
    if (models['default'] !== undefined) {
      const selection = record(models['default'], '$.models.default')
      onlyKeys(selection, '$.models.default', ['provider', 'model'])
      const provider = string(selection['provider'], '$.models.default.provider', { pattern: PROVIDER_KEY })
      const model = string(selection['model'], '$.models.default.model', { pattern: MODEL_ID })
      if (!routes[provider]?.models.some(entry => entry.id === model)) fail('$.models.default', 'must name a listed provider and model')
      state.models.default = { provider, model }
    }
  }
  if (doc['plugins'] !== undefined) {
    const plugins = record(doc['plugins'], '$.plugins')
    onlyKeys(plugins, '$.plugins', ['indexes', 'registry', 'fallbackRegistries', 'required', 'blocked'])
    state.plugins = {}
    if (plugins['indexes'] !== undefined) {
      state.plugins.indexes = stringArray(plugins['indexes'], '$.plugins.indexes').map((url, index) => httpUrl(url, '$.plugins.indexes[' + String(index) + ']'))
    }
    if (plugins['registry'] !== undefined) state.plugins.registry = httpUrl(plugins['registry'], '$.plugins.registry')
    if (plugins['fallbackRegistries'] !== undefined) {
      state.plugins.fallbackRegistries = stringArray(plugins['fallbackRegistries'], '$.plugins.fallbackRegistries')
        .map((url, index) => httpUrl(url, '$.plugins.fallbackRegistries[' + String(index) + ']'))
    }
    if (plugins['blocked'] !== undefined) state.plugins.blocked = stringArray(plugins['blocked'], '$.plugins.blocked', { pattern: PACKAGE_NAME, max: 214 })
    if (plugins['required'] !== undefined) {
      const names = new Set<string>()
      state.plugins.required = array(plugins['required'], '$.plugins.required', 200).map((item, index) => {
        const at = '$.plugins.required[' + String(index) + ']'
        const plugin = record(item, at)
        onlyKeys(plugin, at, ['name', 'spec', 'policy'])
        const name = string(plugin['name'], at + '.name', { pattern: PACKAGE_NAME, max: 214 })
        if (names.has(name)) fail(at + '.name', 'is a duplicate')
        if (state.plugins?.blocked?.includes(name) === true) fail(at + '.name', 'is also blocked')
        let policy: PluginInstallPolicy | undefined
        if (plugin['policy'] !== undefined) {
          const rawPolicy = string(plugin['policy'], at + '.policy')
          if (!(PLUGIN_INSTALL_POLICIES as readonly string[]).includes(rawPolicy)) {
            fail(at + '.policy', 'must be one of ' + PLUGIN_INSTALL_POLICIES.join(', '))
          }
          policy = rawPolicy as PluginInstallPolicy
        }
        names.add(name)
        return {
          name,
          spec: pluginSpec(name, plugin['spec'], at + '.spec'),
          ...policy !== undefined && { policy },
        }
      })
    }
  }
  if (doc['skills'] !== undefined) {
    const names = new Set<string>()
    state.skills = array(doc['skills'], '$.skills', 200).map((item, index) => {
      const at = '$.skills[' + String(index) + ']'
      const skill = record(item, at)
      onlyKeys(skill, at, ['name', 'files', 'bundle'])
      const name = string(skill['name'], at + '.name', { pattern: SKILL_NAME })
      if (names.has(name)) fail(at + '.name', 'is a duplicate')
      names.add(name)
      if (skill['files'] === undefined && skill['bundle'] === undefined) {
        fail(at, 'must include files or bundle')
      }
      if (skill['files'] !== undefined && skill['bundle'] !== undefined) {
        fail(at, 'must not specify both files and bundle')
      }
      if (skill['bundle'] !== undefined) {
        const bundle = record(skill['bundle'], at + '.bundle')
        onlyKeys(bundle, at + '.bundle', ['sha256', 'fileCount', 'totalBytes'])
        const sha256 = string(bundle['sha256'], at + '.bundle.sha256', { pattern: /^[0-9a-f]{64}$/ })
        const fileCount = integer(bundle['fileCount'], at + '.bundle.fileCount', 1, MAX_SKILL_FILES)
        const totalBytes = integer(bundle['totalBytes'], at + '.bundle.totalBytes', 0, MAX_SKILL_BUNDLE_BYTES)
        return { name, bundle: { sha256, fileCount, totalBytes } }
      }
      const out = parseSkillFilesObject(skill['files'], at + '.files')
      return { name, files: out }
    })
  }
  if (doc['mcp'] !== undefined) {
    const names = new Set<string>()
    state.mcp = array(doc['mcp'], '$.mcp', 200).map((item, index) => {
      const at = '$.mcp[' + String(index) + ']'
      const parsed = mcpServer(item, at)
      if (names.has(parsed.name)) fail(at + '.name', 'is a duplicate')
      names.add(parsed.name)
      return parsed
    })
  }
  if (doc['tools'] !== undefined) {
    const tools = record(doc['tools'], '$.tools')
    onlyKeys(tools, '$.tools', ['deny', 'message'])
    state.tools = {}
    if (tools['deny'] !== undefined) state.tools.deny = stringArray(tools['deny'], '$.tools.deny', { pattern: TOOL_NAME })
    const message = optionalString(tools['message'], '$.tools.message', { max: 500 })
    if (message !== undefined) state.tools.message = message
  }
  if (doc['updates'] !== undefined) {
    const updates = record(doc['updates'], '$.updates')
    onlyKeys(updates, '$.updates', ['feedUrl', 'autoCheck', 'force', 'minVersion'])
    state.updates = {}
    if (updates['feedUrl'] !== undefined) state.updates.feedUrl = httpUrl(updates['feedUrl'], '$.updates.feedUrl')
    const autoCheck = optionalBoolean(updates['autoCheck'], '$.updates.autoCheck')
    if (autoCheck !== undefined) state.updates.autoCheck = autoCheck
    const force = optionalBoolean(updates['force'], '$.updates.force')
    if (force !== undefined) state.updates.force = force
    const minVersion = optionalString(updates['minVersion'], '$.updates.minVersion', { max: 64, pattern: CLIENT_VERSION_RE })
    if (minVersion !== undefined) state.updates.minVersion = minVersion
  }
  if (doc['offline'] !== undefined) {
    const offline = record(doc['offline'], '$.offline')
    onlyKeys(offline, '$.offline', ['graceDays'])
    state.offline = {}
    if (offline['graceDays'] !== undefined) state.offline.graceDays = integer(offline['graceDays'], '$.offline.graceDays', 0, 365)
  }
  if (doc['wipe'] !== undefined) state.wipe = boolean(doc['wipe'], '$.wipe')
  if (doc['allowPersonal'] !== undefined) state.allowPersonal = boolean(doc['allowPersonal'], '$.allowPersonal')
  if (doc['branding'] !== undefined) {
    const raw = record(doc['branding'], '$.branding')
    onlyKeys(raw, '$.branding', ['appName', 'workbenchTitle', 'logoSvg'])
    const branding: EnterpriseBranding = {}
    const appName = optionalString(raw['appName'], '$.branding.appName', { max: 60 })
    if (appName !== undefined && appName.trim() !== '') branding.appName = appName.trim()
    const workbenchTitle = optionalString(raw['workbenchTitle'], '$.branding.workbenchTitle', { max: 40 })
    if (workbenchTitle !== undefined && workbenchTitle.trim() !== '') branding.workbenchTitle = workbenchTitle.trim()
    if (raw['logoSvg'] !== undefined) {
      branding.logoSvg = validateSafeLogoSvg(raw['logoSvg'], '$.branding.logoSvg')
    }
    if (branding.appName !== undefined || branding.workbenchTitle !== undefined || branding.logoSvg !== undefined) {
      state.branding = branding
    }
  }
  if (doc['agentRuntime'] !== undefined) {
    state.agentRuntime = parseAgentRuntime(doc['agentRuntime'], '$.agentRuntime')
  }
  if (doc['cua'] !== undefined) {
    state.cua = parseCua(doc['cua'], '$.cua')
  }
  if (doc['knowledge'] !== undefined) {
    state.knowledge = parseKnowledge(doc['knowledge'], '$.knowledge')
  }
  return state
}

/** Validate an untrusted document. Unknown fields are refused, not ignored. */
export function validateDesiredState(value: unknown): Result<DesiredState> {
  return asResult(() => parse(value))
}

/** Default offline grace when a document does not say. */
export const DEFAULT_GRACE_DAYS = 7

/** Whether a cached document may still be applied at `now`. */
export function usableOffline(state: DesiredState, receivedAt: number, now: number): boolean {
  if (state.expiresAt !== undefined && Date.parse(state.expiresAt) <= now) return false
  const graceDays = state.offline?.graceDays ?? DEFAULT_GRACE_DAYS
  return now - receivedAt <= graceDays * 24 * 60 * 60 * 1000
}
