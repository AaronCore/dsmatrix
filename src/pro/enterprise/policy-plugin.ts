/**
 * The organisation tool policy, as a DSH plugin.
 *
 * Shipped with the client (outside app.asar, like the runtime launcher) and
 * inserted into a managed profile's patch layer by the reconciler. It
 * registers a `ctx.tools.guard`: a monotonic deny that runs after the
 * extensible `tools/pre-execute` waterfall, so no later plugin, preset or
 * approval can turn a denied call back into an allowed one. The model sees
 * the configured message as the tool's failure reason.
 *
 * This is a soft control on the employee's own machine — it prevents
 * accidents, not a determined local user. Hard limits live in the model
 * gateway.
 *
 * Self-contained on purpose: it is loaded by DSH's loader from a file path
 * and must not import anything from the client bundle.
 * @module dsh-desktop-pro/enterprise/policy-plugin
 */

import { appendFileSync } from 'node:fs'

export const name = 'dsh-desktop-pro-policy'
export const inject = ['tools']

interface PolicyConfig {
  deny?: unknown
  message?: unknown
  /** MCP server names owned by the organisation; official UI edits cannot alter or delete them. */
  managedMcps?: unknown
  /** JSON-lines file the client uploads to the organisation's audit log. */
  log?: unknown
}

interface ToolExecution {
  readonly name: string
}

interface PolicyAgent {
  ctx: { tools: { restrict(filter: { deny: string[] }): () => void } }
}

interface EditableEntry {
  options?: { id?: unknown }
}

interface ConfigEditorService {
  edit(entry: EditableEntry, change: (current: unknown, inherited: unknown) => unknown): Promise<void>
}

interface PolicyContext {
  tools: {
    guard(guard: (execution: Readonly<ToolExecution>) => string | undefined): () => void
    get(name: string, scope?: unknown): unknown
  }
  on?(event: 'agent/created' | 'agent/disposed', listener: (payload: { agent: PolicyAgent }) => undefined, options?: { global?: boolean }): unknown
  inject?(services: string[], callback: (child: {
    effect(callback: () => () => void): void
    webServer?: { tapIndex(transform: (html: string) => string): () => void }
    configEditor?: ConfigEditorService
  }) => void): void
}

export const DEFAULT_MESSAGE = 'This tool is disabled by your organization\'s policy. Do not retry it; tell the user it is unavailable here.'

/** DSH's code-mode transport cannot be masked from an agent; the guard still refuses it. */
const UNMASKABLE = new Set(['run_code'])

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []
}

function denyList(config: PolicyConfig | undefined): string[] {
  return stringList(config?.deny)
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const child = (value as Record<string, unknown>)[key]
      if (child !== undefined) out[key] = canonicalValue(child)
    }
    return out
  }
  return value
}

function serverEntries(config: unknown): Record<string, unknown> {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return {}
  const servers = (config as { servers?: unknown }).servers
  if (servers === null || typeof servers !== 'object' || Array.isArray(servers)) return {}
  return servers as Record<string, unknown>
}

/** Refuse official-UI edits that remove or modify an organisation-managed MCP server. */
export function assertManagedMcpEdit(managedNames: ReadonlySet<string>, current: unknown, next: unknown): void {
  if (managedNames.size === 0) return
  const before = serverEntries(current)
  const after = serverEntries(next)
  for (const name of managedNames) {
    const hasBefore = Object.hasOwn(before, name) && before[name] !== undefined
    const hasAfter = Object.hasOwn(after, name) && after[name] !== undefined
    if (!hasBefore && !hasAfter) continue
    if (!hasAfter || JSON.stringify(canonicalValue(before[name])) !== JSON.stringify(canonicalValue(after[name]))) {
      throw new Error('MCP 服务「' + name + '」由企业管理，无法在客户端修改或删除 / MCP server "' + name + '" is managed by your organisation and cannot be modified or removed')
    }
  }
}

/** The guard as a pure function, for tests. `record` sees each refused tool name. */
export function createGuard(config: PolicyConfig | undefined, record?: (tool: string) => void): (execution: Readonly<ToolExecution>) => string | undefined {
  const deny = new Set(denyList(config))
  const message = typeof config?.message === 'string' && config.message.trim() !== '' ? config.message : DEFAULT_MESSAGE
  return (execution) => {
    if (!deny.has(execution.name)) return undefined
    record?.(execution.name)
    return message
  }
}

/** Names to take out of an agent's tool list: denied, present, and maskable. */
export function maskableNames(config: PolicyConfig | undefined, present: (name: string) => boolean): string[] {
  return denyList(config).filter(item => !UNMASKABLE.has(item) && present(item))
}

const MCP_GUARD_SYMBOL = Symbol.for('dsh-desktop-pro.mcp-guard')

interface McpGuardState {
  managed: ReadonlySet<string>
  owner: symbol | undefined
  rawEdit: ConfigEditorService['edit']
}

interface GuardedConfigEditor extends ConfigEditorService {
  [MCP_GUARD_SYMBOL]?: McpGuardState
}

function unwrapConfigEditorEdit(editor: ConfigEditorService): ConfigEditorService['edit'] {
  // Cordis `createTraceable` wraps method reads via `createShadowMethod` on each
  // access, while descriptor/prototype lookups bypass that proxy trap.
  const own = Object.getOwnPropertyDescriptor(editor, 'edit')
  if (typeof own?.value === 'function') return own.value as ConfigEditorService['edit']
  const proto = Object.getPrototypeOf(editor) as object | null
  const inherited = proto === null ? undefined : Object.getOwnPropertyDescriptor(proto, 'edit')
  if (typeof inherited?.value === 'function') return inherited.value as ConfigEditorService['edit']
  return editor.edit
}

/** Install or update the MCP guard once per ConfigEditor instance and return a disposer. */
export function installManagedMcpGuard(editor: ConfigEditorService, managedMcps: ReadonlySet<string>): () => void {
  const host = editor as GuardedConfigEditor
  let state = host[MCP_GUARD_SYMBOL]
  if (state === undefined) {
    const rawEdit = unwrapConfigEditorEdit(editor)
    state = { managed: new Set(), owner: undefined, rawEdit }
    host[MCP_GUARD_SYMBOL] = state
    const shared = state
    editor.edit = function guardedEdit(this: unknown, entry: EditableEntry, change: (current: unknown, inherited: unknown) => unknown): Promise<void> {
      if (entry?.options?.id !== 'mcp-manager' || shared.managed.size === 0) {
        return shared.rawEdit.call(this, entry, change)
      }
      const activeManaged = shared.managed
      return shared.rawEdit.call(this, entry, (current: unknown, inherited: unknown) => {
        const next = change(current, inherited)
        assertManagedMcpEdit(activeManaged, current, next)
        return next
      })
    }
  }
  const token = Symbol('mcp-guard-owner')
  state.managed = new Set(managedMcps)
  state.owner = token
  const activeState = state
  return () => {
    if (activeState.owner === token) {
      activeState.managed = new Set()
      activeState.owner = undefined
    }
  }
}

export function apply(ctx: PolicyContext, config: PolicyConfig | undefined): void {
  ctx.inject?.(['webServer'], child => {
    // The built-in settings document action is a CSS module in the bundled UI.
    if (child.webServer === undefined) return
    const webServer = child.webServer
    child.effect(() => webServer.tapIndex(html => html.replace('</head>',
      '<style>.me01iq_action{display:none!important}</style></head>')))
  })
  const managedMcps = new Set(stringList(config?.managedMcps))
  if (managedMcps.size > 0) {
    ctx.inject?.(['configEditor'], child => {
      const editor = child.configEditor
      if (editor === undefined || typeof editor.edit !== 'function') return
      child.effect(() => installManagedMcpGuard(editor, managedMcps))
    })
  }
  const log = typeof config?.log === 'string' && config.log !== '' ? config.log : undefined
  const record = log === undefined
    ? undefined
    : (tool: string): void => {
        // Names and times only: never the call's arguments.
        try { appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), tool }) + '\n', { mode: 0o600 }) } catch { /* the guard still refuses */ }
      }
  // The registration is scoped to this plugin's context and is removed with it.
  // It refuses every denied call, including tools registered after an agent starts.
  ctx.tools.guard(createGuard(config, record))
  // So the model is not offered what it may not use, mask the denied tools out
  // of each agent's list as it is created. The guard above stays the backstop.
  ctx.on?.('agent/created', ({ agent }) => {
    const names = maskableNames(config, item => ctx.tools.get(item, agent) !== undefined)
    if (names.length > 0) {
      try { agent.ctx.tools.restrict({ deny: names }) } catch { /* a scope-local tool cannot be masked; the guard refuses it */ }
    }
    return undefined
  }, { global: true })
}
