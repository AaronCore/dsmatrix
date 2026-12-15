import { PRO_BRAND_MARK_PATH } from '../brand-mark.ts'
import { renderReleaseNotes } from '../../workbench-plugin/client/shared/release-notes.ts'
import { hostTokensCss } from './tokens.ts'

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

export interface ShellBootSplashPayload extends ShellPageOptions {
  readonly brandName: string
  readonly version: string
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
  const bg = dark ? 'rgb(21,21,23)' : 'rgb(245,246,247)'
  const card = dark ? 'rgb(35,35,36)' : '#ffffff'
  const fg = dark ? 'rgb(249,250,251)' : 'rgb(15,17,21)'
  const muted = dark ? 'rgb(173,178,184)' : 'rgb(97,102,107)'
  const border = dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.12)'
  const borderHover = dark ? 'rgba(255,255,255,.24)' : 'rgba(0,0,0,.22)'
  const primaryBg = dark ? 'rgb(249,250,251)' : 'rgb(15,17,21)'
  const primaryHover = dark ? 'rgb(235,238,242)' : 'rgb(67,69,74)'
  const primaryActive = dark ? 'rgb(212,219,233)' : 'rgb(0,0,0)'
  const primaryFg = dark ? 'rgb(15,17,21)' : '#ffffff'
  const secondaryHover = dark ? 'rgba(255,255,255,.08)' : 'rgba(38,49,72,.06)'
  const secondaryActive = dark ? 'rgba(255,255,255,.14)' : 'rgba(38,49,72,.1)'
  const inputBg = dark ? 'rgb(27,27,28)' : 'rgb(249,250,251)'
  const danger = dark ? 'rgb(242,90,90)' : 'rgb(236,19,19)'
  return `
    ${hostTokensCss()}
    * { box-sizing: border-box; font-family: var(--dsw-font-family); }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: ${bg}; color: ${fg}; }
    body { display: flex; align-items: center; justify-content: center; padding: 24px; }
    .card { width: 100%; max-width: 520px; background: ${card}; border: 1px solid ${border}; border-radius: var(--dsw-radius-lg); padding: 28px; box-shadow: var(--dsw-shadow-lv3); }
    h1 { margin: 0 0 8px; font-size: 20px; font-weight: 600; color: ${fg}; }
    p { margin: 0 0 18px; color: ${muted}; font-size: 14px; line-height: 1.55; }
    .stack { display: flex; flex-direction: column; gap: 10px; }
    .row { display: flex; gap: 10px; }
    button { appearance: none; -webkit-appearance: none; outline: none; border: 1px solid ${border}; background: ${card}; color: ${fg}; border-radius: var(--dsw-radius-md); padding: 11px 16px; font-size: 14px; font-weight: 500; cursor: pointer; text-align: left; transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out); }
    button:hover { background: ${secondaryHover}; border-color: ${borderHover}; }
    button:active { background: ${secondaryActive}; border-color: ${borderHover}; }
    button:focus-visible { outline: 2px solid ${primaryBg}; outline-offset: 2px; }
    button.primary { background: ${primaryBg}; color: ${primaryFg}; border-color: ${primaryBg}; text-align: center; }
    button.primary:hover { background: ${primaryHover}; border-color: ${primaryHover}; }
    button.primary:active { background: ${primaryActive}; border-color: ${primaryActive}; }
    button.danger { border-color: ${danger}; color: ${danger}; }
    input { width: 100%; padding: 10px 12px; border-radius: var(--dsw-radius-sm); border: 1px solid ${border}; background: ${inputBg}; color: ${fg}; font-size: 14px; outline: none; transition: border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out); }
    input:focus { border-color: ${primaryBg}; }
    pre { background: ${inputBg}; border: 1px solid ${border}; border-radius: var(--dsw-radius-sm); padding: 12px; font-size: 12px; color: ${muted}; white-space: pre-wrap; max-height: 160px; overflow: auto; margin: 0 0 16px; font-family: var(--ds-font-family-code); }
    .notes { background: ${inputBg}; border: 1px solid ${border}; border-radius: var(--dsw-radius-sm); padding: 12px 14px; font-size: 13px; line-height: 1.55; color: ${fg}; max-height: 200px; overflow: auto; margin: 0 0 16px; }
    .notes h3 { margin: 8px 0 4px; font-size: 13px; font-weight: 600; }
    .notes h3:first-child { margin-top: 0; }
    .notes p { margin: 4px 0 8px; font-size: 13px; color: ${fg}; }
    .notes ul { margin: 4px 0 8px; padding-left: 18px; }
    .notes li { margin: 3px 0; }
    .notes code { font-family: var(--ds-font-family-code); font-size: 12px; }
    .progress { width: 100%; height: 6px; border-radius: 999px; background: ${border}; overflow: hidden; margin: 0 0 14px; }
    .progress > div { height: 100%; background: ${primaryBg}; transition: width 0.2s ease; }
    button:disabled { opacity: 0.55; cursor: not-allowed; }
    .sub { display: block; font-size: 12px; color: ${muted}; margin-top: 3px; font-weight: 400; }
    button.primary .sub { color: inherit; opacity: 0.78; }
    .err { color: ${danger}; font-size: 13px; margin-bottom: 12px; }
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
          <span class="sub">${zh ? '直接使用个人 DeepSeek 账号或 API Key' : 'Use your personal DeepSeek account or API key'}</span>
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
  const title = opts.title || (zh ? '启动失败' : 'Failed to Start')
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
      const connect = () => window.dshProShell.invoke('pro-shell:enterprise-connect', input.value.trim());
      document.getElementById('connect-btn').addEventListener('click', connect);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
      document.getElementById('personal-btn').addEventListener('click', () => window.dshProShell.invoke('pro-shell:enterprise-switch-personal'));
    </script>
  </body></html>`
}

export function renderUpdateDialogHtml(opts: ShellUpdatePayload): string {
  const zh = opts.chinese
  const notesHtml = opts.notes ? renderReleaseNotes(opts.notes) : ''
  const busy = opts.phase === 'downloading' || opts.phase === 'installing'
  const percent = Math.max(0, Math.min(100, Math.round(opts.percent ?? 0)))
  const manualInstall = opts.phase === 'restartRequired'
  const installLabel = opts.phase === 'downloading'
    ? (zh ? `正在下载 ${String(percent)}%…` : `Downloading ${String(percent)}%…`)
    : opts.phase === 'installing'
      ? (zh ? '正在安装更新…' : 'Installing update…')
      : manualInstall
        ? (zh ? '在文件夹中查看安装包' : 'Show Installer in Folder')
        : opts.phase === 'downloaded'
          ? (zh ? '重启并安装' : 'Restart & Install')
          : (zh ? '立即下载并安装' : 'Download & Install')
  const manualHint = manualInstall
    ? `<p>${zh ? '安装包已校验并下载完成，请在打开的文件夹中运行安装包完成升级，然后重新启动客户端。' : 'The verified installer has been downloaded. Run it from the opened folder to complete the upgrade, then relaunch the app.'}</p>`
    : ''
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><style>${baseStyle(opts.dark)}</style></head><body>
    <div class="card">
      <h1>${zh ? `发现新版本 v${escapeHtml(opts.availableVersion)}` : `Update Available: v${escapeHtml(opts.availableVersion)}`}</h1>
      <p>${zh ? `当前版本 v${escapeHtml(opts.currentVersion)}。` : `Current version: v${escapeHtml(opts.currentVersion)}.`}${opts.mandatory ? (zh ? ' 组织策略要求升级到此版本后方可继续使用。' : ' Organisation policy requires this update before continuing.') : ''}</p>
      ${manualHint}
      ${notesHtml ? `<div class="notes">${notesHtml}</div>` : ''}
      ${opts.error ? `<div class="err">${escapeHtml(opts.error)}</div>` : ''}
      ${opts.phase === 'downloading' ? `<div class="progress"><div id="progress-fill" style="width:${String(Math.max(4, percent))}%"></div></div>` : ''}
      <div class="row">
        <button class="primary" style="flex:1" id="install-btn"${busy ? ' disabled' : ''}>${installLabel}</button>
        ${opts.mandatory && !manualInstall ? '' : `<button id="later-btn"${busy ? ' disabled' : ''}>${manualInstall ? (zh ? '关闭' : 'Close') : (zh ? '稍后提醒' : 'Later')}</button>`}
      </div>
    </div>
    <script>
      const installBtn = document.getElementById('install-btn');
      if (installBtn && !installBtn.disabled) {
        installBtn.addEventListener('click', () => {
          installBtn.disabled = true;
          window.dshProShell.invoke('pro-shell:update-install');
        });
      }
      const later = document.getElementById('later-btn');
      if (later && !later.disabled) {
        later.addEventListener('click', () => window.dshProShell.invoke('pro-shell:update-later'));
      }
    </script>
  </body></html>`
}

export function renderBootSplashHtml(opts: ShellBootSplashPayload): string {
  const zh = opts.chinese
  const dark = opts.dark
  const bg = dark ? 'rgb(21,21,23)' : '#ffffff'
  const fg = dark ? 'rgb(249,250,251)' : 'rgb(15,17,21)'
  const muted = dark ? 'rgb(173,178,184)' : 'rgb(97,102,107)'
  const track = dark ? 'rgba(255,255,255,.12)' : 'rgba(15,17,21,.1)'
  const bar = dark ? 'rgb(249,250,251)' : 'rgb(15,17,21)'
  const border = dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.08)'
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><style>
    ${hostTokensCss()}
    * { box-sizing: border-box; font-family: var(--dsw-font-family); }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: ${bg}; color: ${fg}; overflow: hidden; user-select: none; -webkit-app-region: drag; }
    body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; border: 1px solid ${border}; padding: 28px; text-align: center; }
    .mark { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; }
    .title { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.01em; }
    .ver { font-size: 12px; color: ${muted}; }
    .track { width: 200px; height: 3px; border-radius: 999px; background: ${track}; overflow: hidden; margin-top: 6px; }
    .bar { width: 42%; height: 100%; border-radius: 999px; background: ${bar}; animation: slide 1.3s ease-in-out infinite; }
    .status { font-size: 12px; color: ${muted}; margin-top: 2px; }
    @keyframes slide { 0% { transform: translateX(-110%); } 100% { transform: translateX(260%); } }
  </style></head><body>
    <div class="mark" aria-hidden="true">
      <svg width="40" height="40" viewBox="0 0 50 50" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="${PRO_BRAND_MARK_PATH}" fill="currentColor"/>
      </svg>
    </div>
    <h1 class="title">${escapeHtml(opts.brandName)}</h1>
    <div class="ver">v${escapeHtml(opts.version)}</div>
    <div class="track"><div class="bar"></div></div>
    <div class="status">${zh ? '正在启动，请稍候…' : 'Starting up…'}</div>
  </body></html>`
}
