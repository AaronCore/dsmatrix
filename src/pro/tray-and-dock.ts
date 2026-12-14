import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron'

export interface TrayAndDockActions {
  openSettings: () => void
  showWindow: () => void
  checkUpdates: () => void
  exportDiagnostics?: () => void
  switchMode?: { zh: string; en: string; click: () => void }
  signOut?: { leaves: boolean; click: () => void }
  restart: () => void
  quit: () => void
}

export interface TrayAndDockState {
  chinese: boolean
  enabled: boolean
  updateAvailableVersion?: string
  iconsDir: string
  actions: TrayAndDockActions
}

function updateMenuLabel(chinese: boolean, availableVersion: string | undefined): string {
  if (availableVersion) {
    return chinese ? `更新到 v${availableVersion}` : `Update to v${availableVersion}`
  }
  return chinese ? '检查更新…' : 'Check for Updates…'
}

function accountItems(chinese: boolean, actions: TrayAndDockActions): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = []
  if (actions.switchMode) {
    items.push({ label: chinese ? actions.switchMode.zh : actions.switchMode.en, click: actions.switchMode.click })
  }
  if (actions.signOut) {
    items.push({
      label: actions.signOut.leaves
        ? (chinese ? '离开组织…' : 'Leave Organisation…')
        : (chinese ? '退出企业账号…' : 'Sign Out of Organisation…'),
      click: actions.signOut.click,
    })
  }
  return items
}

function buildTrayTemplate(state: TrayAndDockState): MenuItemConstructorOptions[] {
  const { chinese, actions, updateAvailableVersion } = state
  const account = accountItems(chinese, actions)
  return [
    { label: chinese ? '显示主窗口' : 'Show Window', click: actions.showWindow },
    { label: chinese ? '桌面设置…' : 'Desktop Settings…', click: actions.openSettings },
    ...(account.length > 0 ? [{ type: 'separator' as const }, ...account] : []),
    { type: 'separator' },
    { label: updateMenuLabel(chinese, updateAvailableVersion), click: actions.checkUpdates },
    ...(actions.exportDiagnostics
      ? [{ label: chinese ? '导出诊断信息…' : 'Export Diagnostics…', click: actions.exportDiagnostics }]
      : []),
    { type: 'separator' },
    { label: chinese ? '重启客户端' : 'Restart', click: actions.restart },
    { label: chinese ? '退出' : 'Quit', click: actions.quit },
  ]
}

function buildDockTemplate(state: TrayAndDockState): MenuItemConstructorOptions[] {
  const { chinese, actions, updateAvailableVersion } = state
  const account = accountItems(chinese, actions)
  return [
    { label: chinese ? '桌面设置…' : 'Desktop Settings…', click: actions.openSettings },
    ...(account.length > 0 ? [{ type: 'separator' as const }, ...account] : []),
    { type: 'separator' },
    { label: updateMenuLabel(chinese, updateAvailableVersion), click: actions.checkUpdates },
    ...(actions.exportDiagnostics
      ? [{ label: chinese ? '导出诊断信息…' : 'Export Diagnostics…', click: actions.exportDiagnostics }]
      : []),
    { type: 'separator' },
    { label: chinese ? '重启客户端' : 'Restart', click: actions.restart },
  ]
}

function loadTrayIcon(iconsDir: string): Electron.NativeImage {
  const templatePath = join(iconsDir, 'iconMenuTemplate.png')
  if (process.platform === 'darwin' && existsSync(templatePath)) {
    const img = nativeImage.createFromPath(templatePath)
    img.setTemplateImage(true)
    return img
  }
  const fallback = join(iconsDir, 'iconTray-24.png')
  return existsSync(fallback) ? nativeImage.createFromPath(fallback) : nativeImage.createEmpty()
}

export class ProTrayAndDockController {
  private tray: Tray | undefined
  private lastSignature = ''

  sync(state: TrayAndDockState): void {
    if (process.platform === 'darwin') {
      app.dock?.setMenu(Menu.buildFromTemplate(buildDockTemplate(state)))
    }
    if (!state.enabled) {
      this.disposeTray()
      return
    }
    if (!this.tray) {
      const icon = loadTrayIcon(state.iconsDir)
      this.tray = new Tray(icon)
      this.tray.setToolTip('DSH Desktop Pro')
      this.tray.on('click', () => {
        if (process.platform !== 'darwin') state.actions.showWindow()
      })
    }
    const template = buildTrayTemplate(state)
    const signature = JSON.stringify(template.map((item) => [item.type, item.label]))
    if (signature !== this.lastSignature) {
      this.lastSignature = signature
      this.tray.setContextMenu(Menu.buildFromTemplate(template))
    }
  }

  disposeTray(): void {
    if (!this.tray) return
    this.tray.destroy()
    this.tray = undefined
    this.lastSignature = ''
  }

  dispose(): void {
    this.disposeTray()
  }
}
