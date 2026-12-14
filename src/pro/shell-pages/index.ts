export interface ShellPageOptions {
  readonly chinese: boolean
  readonly dark: boolean
}

export interface ShellErrorPayload extends ShellPageOptions {
  readonly title?: string
  readonly message: string
  readonly detail?: string
}

export interface ShellOnboardingPayload extends ShellPageOptions {}

export interface ShellEnterpriseLoginPayload extends ShellPageOptions {
  readonly serverUrl?: string
  readonly orgName?: string
  readonly authKind?: string
  readonly error?: string
}

export interface ShellUpdatePayload extends ShellPageOptions {
  readonly currentVersion: string
  readonly availableVersion: string
  readonly notes?: string
  readonly mandatory?: boolean
  readonly percent?: number
  readonly phase: string
  readonly error?: string
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function baseStyle(dark: boolean): string {
  const bg = dark ? '#0f1115' : '#f7f8fa'
  const card = dark ? '#181b22' : '#ffffff'
  const fg = dark ? '#f3f4f6' : '#111827'
  const muted = dark ? '#9ca3af' : '#4b5563'
  const border = dark ? '#2a303c' : '#e5e7eb'
  const accent = '#2563eb'
  return `
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif; }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: ${bg}; color: ${fg}; }
    body { display: flex; align-items: center; justify-content: center; padding: 24px; }
    .card { width: 100%; max-width: 520px; background: ${card}; border: 1px solid ${border}; border-radius: 14px; padding: 28px; box-shadow: 0 12px 32px rgba(0,0,0,${dark ? '0.35' : '0.08'}); }
    h1 { margin: 0 0 8px; font-size: 20px; font-weight: 600; }
    p { margin: 0 0 18px; color: ${muted}; font-size: 14px; line-height: 1.55; }
    .stack { display: flex; flex-direction: column; gap: 10px; }
    .row { display: flex; gap: 10px; }
    button { border: 1px solid ${border}; background: ${card}; color: ${fg}; border-radius: 9px; padding: 11px 16px; font-size: 14px; font-weight: 500; cursor: pointer; text-align: left; }
    button:hover { border-color: ${accent}; }
    button.primary { background: ${accent}; color: #fff; border-color: ${accent}; text-align: center; }
    button.danger { border-color: #ef4444; color: #ef4444; }
    input { width: 100%; padding: 10px 12px; border-radius: 8px; border: 1px solid ${border}; background: ${bg}; color: ${fg}; font-size: 14px; }
    pre { background: ${bg}; border: 1px solid ${border}; border-radius: 8px; padding: 12px; font-size: 12px; color: ${muted}; white-space: pre-wrap; max-height: 160px; overflow: auto; margin: 0 0 16px; }
    .sub { display: block; font-size: 12px; color: ${muted}; margin-top: 3px; font-weight: 400; }
    .err { color: #ef4444; font-size: 13px; margin-bottom: 12px; }
  `
}

export function renderOnboardingHtml(opts: ShellOnboardingPayload): string {
  const zh = opts.chinese
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><style>${baseStyle(opts.dark)}</style></head><body>
    <div class="card">
      <h1>${zh ? '欢迎使用 DSH Desktop Pro' : 'Welcome to DSH Desktop Pro'}</h1>
      <p>${zh ? '请选择当前设备的使用方式：' : 'Choose how you want to use this device:'}</p>
      <div class="stack">
        <button class="primary" id="personal">
          ${zh ? '个人使用' : 'Personal Use'}
          <span class="sub" style="color: rgba(255,255,255,0.85)">${zh ? '使用本地内置运行时与个人 DeepSeek 账号或 API Key' : 'Run locally with your personal DeepSeek account or API key'}</span>
        </button>
        <button id="enterprise">
          ${zh ? '加入组织' : 'Join Organisation'}
          <span class="sub">${zh ? '连接企业服务地址或输入企业加入链接' : 'Connect to an organisation server or join link'}</span>
        </button>
      </div>
    </div>
    <script>
      document.getElementById('personal').addEventListener('click', () => window.dshProShell.invoke('pro-shell:onboarding-choose', 'personal'));
      document.getElementById('enterprise').addEventListener('click', () => window.dshProShell.invoke('pro-shell:onboarding-choose', 'enterprise'));
    </script>
  </body></html>`
}

export function renderErrorHtml(opts: ShellErrorPayload): string {
  const zh = opts.chinese
  const title = opts.title || (zh ? '桌面运行时启动失败' : 'Desktop Runtime Failed to Start')
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><style>${baseStyle(opts.dark)}</style></head><body>
    <div class="card">
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(opts.message)}</p>
      ${opts.detail ? `<pre>${escapeHtml(opts.detail)}</pre>` : ''}
      <div class="stack">
        <button id="reset-proxy">${zh ? '重置代理为系统默认' : 'Reset Proxy to System Default'}</button>
        <button id="disable-plugins">${zh ? '禁用第三方插件并重启' : 'Disable Third-Party Plugins and Restart'}</button>
        <button id="diag-or-switch">${zh ? '导出诊断包 / 切换个人或企业模式' : 'Export Diagnostics / Switch Personal or Organisation Mode'}</button>
      </div>
    </div>
    <script>
      document.getElementById('reset-proxy').addEventListener('click', () => window.dshProShell.invoke('pro-shell:error-action', 'reset-proxy'));
      document.getElementById('disable-plugins').addEventListener('click', () => window.dshProShell.invoke('pro-shell:error-action', 'disable-plugins'));
      document.getElementById('diag-or-switch').addEventListener('click', () => window.dshProShell.invoke('pro-shell:error-action', 'diagnostics-or-switch'));
    </script>
  </body></html>`
}

export function renderEnterpriseLoginHtml(opts: ShellEnterpriseLoginPayload): string {
  const zh = opts.chinese
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><style>${baseStyle(opts.dark)}</style></head><body>
    <div class="card">
      <h1>${escapeHtml(opts.orgName || (zh ? '连接企业工作区' : 'Connect to Organisation'))}</h1>
      <p>${zh ? '输入企业服务端地址或企业加入链接（dsh-pro://join?...）：' : 'Enter your organisation server URL or join link (dsh-pro://join?...):'}</p>
      ${opts.error ? `<div class="err">${escapeHtml(opts.error)}</div>` : ''}
      <div class="stack">
        <input id="server-url" type="text" value="${escapeHtml(opts.serverUrl ?? '')}" placeholder="https://dsh.example.com" />
        <div class="row">
          <button class="primary" style="flex:1" id="connect-btn">${zh ? '连接并登录' : 'Connect & Sign In'}</button>
          <button id="personal-btn">${zh ? '切换个人模式' : 'Switch to Personal'}</button>
        </div>
      </div>
    </div>
    <script>
      const input = document.getElementById('server-url');
      document.getElementById('connect-btn').addEventListener('click', () => window.dshProShell.invoke('pro-shell:enterprise-connect', input.value.trim()));
      document.getElementById('personal-btn').addEventListener('click', () => window.dshProShell.invoke('pro-shell:enterprise-switch-personal'));
    </script>
  </body></html>`
}

export function renderUpdateDialogHtml(opts: ShellUpdatePayload): string {
  const zh = opts.chinese
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><style>${baseStyle(opts.dark)}</style></head><body>
    <div class="card">
      <h1>${zh ? `发现新版本 v${escapeHtml(opts.availableVersion)}` : `Update Available: v${escapeHtml(opts.availableVersion)}`}</h1>
      <p>${zh ? `当前版本 v${escapeHtml(opts.currentVersion)}。` : `Current version: v${escapeHtml(opts.currentVersion)}.`}${opts.mandatory ? (zh ? ' 该更新为强制更新。' : ' This update is mandatory.') : ''}</p>
      ${opts.notes ? `<pre>${escapeHtml(opts.notes)}</pre>` : ''}
      ${opts.error ? `<div class="err">${escapeHtml(opts.error)}</div>` : ''}
      ${opts.phase === 'downloading' ? `<p>${zh ? '下载进度：' : 'Downloading: '}${String(opts.percent ?? 0)}%</p>` : ''}
      <div class="row">
        <button class="primary" style="flex:1" id="install-btn">${zh ? '立即下载并安装' : 'Download & Install'}</button>
        ${opts.mandatory ? '' : `<button id="later-btn">${zh ? '稍后提醒' : 'Later'}</button>`}
      </div>
    </div>
    <script>
      document.getElementById('install-btn').addEventListener('click', () => window.dshProShell.invoke('pro-shell:update-install'));
      const later = document.getElementById('later-btn');
      if (later) later.addEventListener('click', () => window.dshProShell.invoke('pro-shell:update-later'));
    </script>
  </body></html>`
}
