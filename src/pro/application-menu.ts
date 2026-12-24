export interface ApplicationMenuItemLike {
  readonly type?: string
  readonly role?: string
  readonly label?: string
  readonly submenu?: readonly ApplicationMenuItemLike[] | unknown
}

export interface ApplicationMenuFilterOptions {
  readonly enterpriseActive: boolean
  readonly cliCommandLabel: string
}

export interface EnterprisePreBootMenuOptions {
  readonly platform: NodeJS.Platform
  readonly appName: string
  readonly chinese: boolean
}

export interface GuardedWebContentsLike {
  isDestroyed(): boolean
  getType?(): string
  isDevToolsOpened(): boolean
  closeDevTools(): void
  on(event: 'devtools-opened', listener: () => void): unknown
  off(event: 'devtools-opened', listener: () => void): unknown
  once(event: 'destroyed', listener: () => void): unknown
  off(event: 'destroyed', listener: () => void): unknown
}

export interface EnterpriseDevToolsGuardAppLike {
  on(event: 'web-contents-created', listener: (_event: unknown, contents: GuardedWebContentsLike) => void): unknown
  off(event: 'web-contents-created', listener: (_event: unknown, contents: GuardedWebContentsLike) => void): unknown
}

export interface EnterpriseDevToolsGuardOptions {
  readonly app: EnterpriseDevToolsGuardAppLike
  readonly getAllWebContents: () => readonly GuardedWebContentsLike[]
  readonly isPackaged: () => boolean
  readonly isEnterpriseActive: () => boolean
}

export interface EnterpriseDevToolsGuard {
  attach(contents: GuardedWebContentsLike): void
  enforceExisting(): void
  dispose(): void
}

function isBlockedEnterpriseMenuItem(
  item: ApplicationMenuItemLike,
  cliCommandLabel: string,
): boolean {
  if (typeof item.role === 'string' && item.role.toLowerCase() === 'toggledevtools') {
    return true
  }
  return cliCommandLabel !== '' && item.label === cliCommandLabel
}

export function filterApplicationMenuItems<T extends ApplicationMenuItemLike>(
  items: readonly T[],
  options: ApplicationMenuFilterOptions,
): T[] {
  if (!options.enterpriseActive) return [...items]

  const filtered: T[] = []
  for (const item of items) {
    if (isBlockedEnterpriseMenuItem(item, options.cliCommandLabel)) continue
    let candidate = item
    if (Array.isArray(item.submenu)) {
      const nextSubmenu = filterApplicationMenuItems(item.submenu, options)
      if (nextSubmenu.length === 0) continue
      candidate = { ...item, submenu: nextSubmenu }
    }
    if (candidate.type === 'separator') {
      const previous = filtered[filtered.length - 1]
      if (previous === undefined || previous.type === 'separator') continue
    }
    filtered.push(candidate)
  }

  while (filtered.length > 0 && filtered[filtered.length - 1]?.type === 'separator') {
    filtered.pop()
  }

  return filtered
}

export function buildEnterprisePreBootMenuTemplate(
  options: EnterprisePreBootMenuOptions,
): ApplicationMenuItemLike[] | null {
  if (options.platform === 'win32') return null
  if (options.platform === 'darwin') {
    return [
      {
        label: options.appName,
        submenu: [
          { role: 'hide', label: options.chinese ? `隐藏 ${options.appName}` : `Hide ${options.appName}` },
          { role: 'hideOthers', label: options.chinese ? '隐藏其他' : 'Hide Others' },
          { role: 'unhide', label: options.chinese ? '全部显示' : 'Show All' },
          { type: 'separator' },
          { role: 'quit', label: options.chinese ? `退出 ${options.appName}` : `Quit ${options.appName}` },
        ],
      },
      { role: 'editMenu' },
    ]
  }
  return [
    {
      label: options.chinese ? '应用' : 'Application',
      submenu: [{ role: 'quit', label: options.chinese ? '退出' : 'Quit' }],
    },
    { role: 'editMenu' },
  ]
}

export function createEnterpriseDevToolsGuard(
  options: EnterpriseDevToolsGuardOptions,
): EnterpriseDevToolsGuard {
  const cleanups = new Map<GuardedWebContentsLike, () => void>()
  let disposed = false

  const shouldBlock = (): boolean => options.isPackaged() && options.isEnterpriseActive()

  const attach = (contents: GuardedWebContentsLike): void => {
    if (disposed || contents.isDestroyed()) return
    if (contents.getType?.() === 'devtools') return

    const closeIfBlocked = (): void => {
      if (!contents.isDestroyed() && shouldBlock()) {
        contents.closeDevTools()
      }
    }

    if (!cleanups.has(contents)) {
      const cleanup = (): void => {
        cleanups.delete(contents)
        if (!contents.isDestroyed()) {
          contents.off('devtools-opened', closeIfBlocked)
          contents.off('destroyed', cleanup)
        }
      }
      cleanups.set(contents, cleanup)
      contents.on('devtools-opened', closeIfBlocked)
      contents.once('destroyed', cleanup)
    }

    if (shouldBlock() && contents.isDevToolsOpened()) {
      closeIfBlocked()
    }
  }

  const onWebContentsCreated = (_event: unknown, contents: GuardedWebContentsLike): void => {
    attach(contents)
  }

  options.app.on('web-contents-created', onWebContentsCreated)

  const enforceExisting = (): void => {
    if (disposed) return
    for (const contents of options.getAllWebContents()) {
      attach(contents)
    }
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    options.app.off('web-contents-created', onWebContentsCreated)
    for (const cleanup of [...cleanups.values()]) {
      cleanup()
    }
    cleanups.clear()
  }

  return { attach, enforceExisting, dispose }
}
