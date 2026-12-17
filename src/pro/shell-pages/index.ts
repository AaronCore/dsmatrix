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

export interface ShellOnboardingPayload extends ShellPageOptions {
  readonly legacyImport?: {
    readonly sourceDataDir: string | null
    readonly settingsPath: string
    readonly estimatedBytes: number
  } | null
}

export interface ShellEnterpriseLoginPayload extends ShellPageOptions {
  readonly serverUrl?: string
  readonly orgName?: string
  readonly authKind?: string
  readonly error?: string
  readonly personalAllowed?: boolean
  readonly lockedServer?: boolean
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
  readonly statusText?: string
}

export interface ShellConfirmButton {
  readonly label: string
  readonly variant?: 'primary' | 'secondary' | 'danger'
}

export interface ShellConfirmPayload extends ShellPageOptions {
  readonly eyebrow?: string
  readonly title: string
  readonly message: string
  readonly detail?: string
  readonly badge?: string
  readonly tone?: 'default' | 'warning' | 'danger' | 'error'
  readonly buttons: readonly ShellConfirmButton[]
  readonly defaultId?: number
}

const USER_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<circle cx="12" cy="8" r="4"></circle><path d="M5 20a7 7 0 0 1 14 0"></path></svg>'

const ORG_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<path d="M4 20V5.6A1.6 1.6 0 0 1 5.6 4h7.8A1.6 1.6 0 0 1 15 5.6V20M15 10h3.4A1.6 1.6 0 0 1 20 11.6V20M2 20h20M8 8h3M8 12h3M8 16h3"></path></svg>'

const CHECK_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<path d="M3.5 8.5l3 3 6-7"></path></svg>'

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function baseStyle(): string {
  return `
    ${hostTokensCss()}
    * { box-sizing: border-box; font-family: var(--dsw-font-family); }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
    body { display: flex; align-items: center; justify-content: center; padding: 24px; }
    .card { width: 100%; max-width: 520px; background: var(--dsw-alias-bg-layer-2); border: 0; border-radius: var(--dsw-radius-panel); padding: 24px; box-shadow: var(--dsw-elevation-prominent); --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2); --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2); }
    h1 { margin: 0 0 8px; font-size: 20px; line-height: 28px; font-weight: 500; color: var(--dsw-alias-label-primary); }
    p { margin: 0 0 16px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
    .stack { display: flex; flex-direction: column; gap: 10px; }
    .row { display: flex; gap: 10px; }
    button { font: inherit; appearance: none; -webkit-appearance: none; display: inline-flex; align-items: center; justify-content: center; height: 36px; border: 0; box-shadow: inset 0 0 0 .5px var(--dsw-alias-border-l3); background: transparent; color: var(--dsw-alias-label-primary); border-radius: var(--dsw-radius-md); padding: 0 14px; font-size: 14px; line-height: 22px; font-weight: 400; cursor: pointer; text-align: center; transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), opacity var(--ds-transition-duration-fast) var(--ds-ease-in-out); }
    @media (hover: hover) { button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }
    button:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
    button.primary { background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); font-weight: 500; box-shadow: none; }
    @media (hover: hover) { button.primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); } }
    button.primary:active:not(:disabled) { background: var(--dsw-alias-button-primary-hover); opacity: .9; }
    button.danger { color: var(--dsw-alias-state-error-primary); box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent); }
    @media (hover: hover) { button.danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger); } }
    input { font: inherit; width: 100%; height: 36px; padding: 0 12px; border-radius: var(--dsw-radius-md); border: .5px solid var(--dsw-alias-border-l4); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; outline: none; transition: border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out); }
    input:focus { border-color: var(--dsw-alias-state-business-primary); }
    input::placeholder { color: var(--dsw-alias-label-tertiary); }
    @media (pointer: coarse) { input { font-size: 16px; } }
    pre { background: var(--dsw-alias-markdown-code-block); border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); padding: 12px; font-size: 12px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; max-height: 160px; overflow: auto; margin: 0 0 16px; font-family: var(--ds-font-family-code); }
    .notes { background: var(--dsw-alias-markdown-code-block); border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); padding: 12px 14px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); max-height: 200px; overflow: auto; margin: 0 0 16px; }
    .notes h3, .notes h4, .notes h5, .notes h6 { margin: 8px 0 4px; font-size: 13px; line-height: 20px; font-weight: 500; }
    .notes h3:first-child, .notes h4:first-child, .notes h5:first-child, .notes h6:first-child { margin-top: 0; }
    .notes strong { font-weight: 500; }
    .notes p { margin: 4px 0 8px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
    .notes ul { margin: 4px 0 8px; padding-left: 18px; }
    .notes li { margin: 3px 0; }
    .notes code { font-family: var(--ds-font-family-code); font-size: 12px; }
    .progress { width: 100%; height: 6px; border-radius: 999px; corner-shape: round; background: var(--dsw-alias-border-l2); overflow: hidden; margin: 0 0 14px; }
    .progress > div { height: 100%; border-radius: inherit; corner-shape: round; background: var(--dsw-alias-button-primary-fill); transition: width var(--ds-transition-duration) var(--ds-ease-in-out); }
    button:disabled { opacity: 0.4; cursor: not-allowed; }
    .err { color: var(--dsw-alias-state-error-primary); background: var(--dsw-alias-interactive-bg-hover-danger); border: .5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent); border-radius: var(--dsw-radius-md); padding: 8px 12px; font-size: 12px; line-height: 18px; margin-bottom: 12px; overflow-wrap: anywhere; }
  `
}

export function renderOnboardingHtml(opts: ShellOnboardingPayload): string {
  const zh = opts.chinese
  const h = (cn: string, en: string): string => (zh ? cn : en)
  const item = (cn: string, en: string): string => `<li>${CHECK_SVG}<span>${escapeHtml(h(cn, en))}</span></li>`
  const title = h('欢迎使用 DS矩阵', 'Welcome to DSMatrix')
  const legacy = opts.legacyImport ?? null
  const formatBytes = (bytes: number): string => {
    if (bytes <= 0) return zh ? '仅配置' : 'Settings only'
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  }
  const legacyBanner = legacy
    ? `<div class="legacy-banner" id="legacy-banner">
        <div class="legacy-info">
          <strong>${escapeHtml(h('检测到旧版客户端数据', 'Legacy client installation detected'))}</strong>
          <span>${escapeHtml(h('可导入原有会话、技能、插件与桌面设置（原目录保持不变）', 'Import existing conversations, skills, plugins, and settings (original directory stays intact)'))}</span>
        </div>
        <button id="legacy-open-btn" class="secondary legacy-btn" type="button">${escapeHtml(h('从旧版导入', 'Import from legacy'))}</button>
      </div>
      <div class="legacy-confirm" id="legacy-confirm" hidden>
        <div class="legacy-confirm-head"><strong>${escapeHtml(h('确认从旧版导入', 'Confirm Legacy Import'))}</strong></div>
        <p class="desc">${escapeHtml(h(
          '导入前请先退出旧版客户端及正在运行的 dsh CLI / Web。若当前目录已有个人数据，将被备份后替换。',
          'Quit the legacy client and any running dsh CLI / Web first. Any existing personal data in the new directory will be backed up before replacement.',
        ))}</p>
        <div class="legacy-meta">
          <div><span>${escapeHtml(h('数据来源', 'Source'))}:</span> <code>${escapeHtml(legacy.sourceDataDir ?? legacy.settingsPath)}</code></div>
          <div><span>${escapeHtml(h('预计占用空间', 'Estimated size'))}:</span> <code>${escapeHtml(formatBytes(legacy.estimatedBytes))}</code></div>
        </div>
        <div class="row">
          <button id="legacy-back-btn" class="secondary" type="button" style="flex:1">${escapeHtml(h('返回', 'Back'))}</button>
          <button id="legacy-confirm-btn" class="primary" type="button" style="flex:1">${escapeHtml(h('确认导入并继续', 'Import & Continue'))}</button>
        </div>
      </div>`
    : ''
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}" data-theme="${opts.dark ? 'dark' : 'light'}"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${escapeHtml(title)}</title><style>
    ${hostTokensCss()}
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: var(--dsw-font-family); }
    html, body { height: 100%; }
    body { display: flex; flex-direction: column; min-height: 100vh; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
    main { flex: 1; display: grid; place-items: center; padding: 24px 24px 12px; }
    .shell { width: min(740px, 100%); }
    .head { text-align: center; margin-bottom: 18px; }
    .mark { width: 42px; height: 42px; border: 0; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary); display: grid; place-items: center; margin: 0 auto 12px; box-shadow: var(--dsw-elevation-panel); }
    h1 { font-size: 20px; line-height: 28px; font-weight: 500; color: var(--dsw-alias-label-primary); }
    .lead { margin-top: 4px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
    .card { display: flex; flex-direction: column; background: var(--dsw-alias-settings-card-fill); border: .5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); padding: 20px 20px 18px; transition: border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out); }
    @media (hover: hover) { .card:hover { border-color: var(--dsw-alias-border-selected); } }
    .card-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
    .badge-icon { width: 34px; height: 34px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary); display: grid; place-items: center; flex: none; }
    .card h2 { font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary); }
    .desc { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
    ul { list-style: none; margin: 12px 0 16px; display: grid; gap: 8px; flex: 1; }
    li { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
    li svg { flex: none; margin-top: 2px; color: var(--dsw-alias-state-success-primary); }
    .card-foot { margin-top: auto; }
    .legacy-banner { margin-top: 14px; padding: 12px 16px; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-settings-card-fill); border: .5px solid var(--dsw-alias-settings-card-stroke); display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .legacy-info { display: flex; flex-direction: column; gap: 2px; font-size: 13px; line-height: 20px; }
    .legacy-info strong { font-weight: 500; }
    .legacy-info span { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
    .legacy-btn { width: auto !important; flex: none; padding: 0 16px !important; }
    .legacy-confirm { margin-top: 14px; padding: 16px 18px; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-settings-card-fill); border: .5px solid var(--dsw-alias-border-selected); display: flex; flex-direction: column; gap: 10px; }
    .legacy-confirm[hidden] { display: none; }
    .legacy-confirm-head { font-size: 14px; line-height: 22px; }
    .legacy-confirm-head strong { font-weight: 500; }
    .legacy-meta { display: flex; flex-direction: column; gap: 4px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-markdown-code-block); border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); padding: 8px 10px; word-break: break-all; }
    .legacy-meta code { font-family: var(--ds-font-family-code); color: var(--dsw-alias-label-primary); }
    .row { display: flex; gap: 10px; }
    button { font: inherit; display: inline-flex; align-items: center; justify-content: center; font-size: 14px; line-height: 22px; cursor: pointer; border-radius: var(--dsw-radius-md); transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), opacity var(--ds-transition-duration-fast) var(--ds-ease-in-out); }
    button:disabled { opacity: .4; cursor: not-allowed; }
    .primary { display: flex; width: 100%; height: 36px; padding: 0 14px; border: 0; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); font-weight: 500; }
    @media (hover: hover) { .primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); } }
    .primary:active:not(:disabled) { background: var(--dsw-alias-button-primary-hover); opacity: .9; }
    .secondary { display: flex; width: 100%; height: 36px; padding: 0 14px; border: 0; box-shadow: inset 0 0 0 .5px var(--dsw-alias-border-l3); background: transparent; color: var(--dsw-alias-label-primary); font-weight: 400; }
    @media (hover: hover) { .secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }
    .secondary:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
    .join-form { display: flex; flex-direction: column; gap: 8px; }
    input { font: inherit; font-size: 13px; line-height: 20px; width: 100%; height: 34px; padding: 0 12px; border: .5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); outline: none; transition: border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out); }
    input:focus { border-color: var(--dsw-alias-state-business-primary); }
    input::placeholder { color: var(--dsw-alias-label-tertiary); }
    @media (pointer: coarse) { input { font-size: 16px; } }
    .status { margin-top: 8px; font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
    .status.error { color: var(--dsw-alias-state-error-primary); }
    .status:empty { display: none; }
    footer { display: flex; justify-content: center; gap: 8px; padding: 4px 20px 18px; }
    .link { height: 28px; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; padding: 0 12px; border-radius: var(--dsw-radius-sm); }
    @media (hover: hover) { .link:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); } }
    @media (max-width: 680px) { .grid { grid-template-columns: 1fr; } }
  </style></head><body><main><div class="shell">
    <div class="head">
      <div class="mark" aria-hidden="true">
        <svg width="26" height="26" viewBox="0 0 50 50" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="${PRO_BRAND_MARK_PATH}" fill="currentColor"/></svg>
      </div>
      <h1>${escapeHtml(title)}</h1>
      <p class="lead">${escapeHtml(h('选择使用方式，随时可在桌面设置中切换', 'Choose how to start. Switch any time in Desktop settings.'))}</p>
    </div>
    <div class="grid" id="onboarding-grid">
      <section class="card">
        <div class="card-head"><span class="badge-icon">${USER_SVG}</span><h2>${escapeHtml(h('个人使用', 'Personal use'))}</h2></div>
        <p class="desc">${escapeHtml(h('使用个人账号或 API Key，本地即开即用', 'Start locally with your own account or API key'))}</p>
        <ul>
          ${item('内置官方 DSH 运行时', 'Bundled official DSH runtime')}
          ${item('内置离线 Python 与 Word / Excel / PPT / PDF 办公库', 'Offline Python & Word / Excel / PPT / PDF libraries')}
          ${item('独立个人数据与插件配置，内置 DSH Market Pro', 'Personal data, plugins, and bundled DSH Market Pro')}
        </ul>
        <div class="card-foot"><button id="personal-btn" class="primary" type="button">${escapeHtml(h('开始个人使用', 'Continue for personal use'))}</button></div>
      </section>
      <section class="card">
        <div class="card-head"><span class="badge-icon">${ORG_SVG}</span><h2>${escapeHtml(h('加入组织', 'Join organisation'))}</h2></div>
        <p class="desc">${escapeHtml(h('输入 IT 提供的组织地址或加入链接，企业账号一键接入', 'Enter the organisation address or join link from IT'))}</p>
        <ul>
          ${item('自动配置企业模型、工具权限与托管 Python 运行时', 'Managed models, permissions, and Python runtime')}
          ${item('自动同步团队插件、公司 Skill 与 MCP 服务', 'Synced team plugins, company skills, and MCPs')}
          ${item('与个人数据目录完全隔离，随时可离开', 'Isolated from personal data; leave any time')}
        </ul>
        <div class="card-foot">
          <div class="join-form">
            <input id="join-url" type="text" spellcheck="false" autocomplete="url" placeholder="https://dsmatrix.example.com" aria-label="${escapeHtml(h('加入地址', 'Join address'))}" />
            <button id="join-btn" class="secondary" type="button">${escapeHtml(h('登录并加入', 'Sign in and join'))}</button>
          </div>
          <p id="join-status" class="status" role="status" aria-live="polite"></p>
        </div>
      </section>
    </div>
    ${legacyBanner}
  </div></main>
  <footer>
    <button id="quit-btn" class="link" type="button">${escapeHtml(h('退出', 'Quit'))}</button>
  </footer>
  <script>
    const personalBtn = document.getElementById('personal-btn');
    const joinBtn = document.getElementById('join-btn');
    const joinInput = document.getElementById('join-url');
    const joinStatus = document.getElementById('join-status');
    const quitBtn = document.getElementById('quit-btn');
    const legacyBanner = document.getElementById('legacy-banner');
    const legacyConfirm = document.getElementById('legacy-confirm');
    const legacyOpenBtn = document.getElementById('legacy-open-btn');
    const legacyBackBtn = document.getElementById('legacy-back-btn');
    const legacyConfirmBtn = document.getElementById('legacy-confirm-btn');
    let busy = false;
    const setDisabled = (disabled) => {
      personalBtn.disabled = disabled;
      joinBtn.disabled = disabled;
      quitBtn.disabled = disabled;
      if (legacyOpenBtn) legacyOpenBtn.disabled = disabled;
      if (legacyBackBtn) legacyBackBtn.disabled = disabled;
      if (legacyConfirmBtn) legacyConfirmBtn.disabled = disabled;
    };
    personalBtn.addEventListener('click', () => {
      if (busy) return;
      busy = true;
      setDisabled(true);
      window.dsmatrixShell.invoke('pro-shell:onboarding-choose', 'personal');
    });
    quitBtn.addEventListener('click', () => {
      if (busy) return;
      window.dsmatrixShell.invoke('pro-shell:onboarding-choose', 'quit');
    });
    if (legacyOpenBtn && legacyConfirm && legacyBanner) {
      legacyOpenBtn.addEventListener('click', () => {
        legacyBanner.hidden = true;
        legacyConfirm.hidden = false;
      });
    }
    if (legacyBackBtn && legacyConfirm && legacyBanner) {
      legacyBackBtn.addEventListener('click', () => {
        legacyConfirm.hidden = true;
        legacyBanner.hidden = false;
      });
    }
    if (legacyConfirmBtn) {
      legacyConfirmBtn.addEventListener('click', () => {
        if (busy) return;
        busy = true;
        setDisabled(true);
        window.dsmatrixShell.invoke('pro-shell:onboarding-choose', 'legacy-import');
      });
    }
    const submitJoin = async () => {
      if (busy) return;
      const address = joinInput.value.trim();
      busy = true;
      setDisabled(true);
      joinStatus.className = 'status';
      joinStatus.textContent = ${JSON.stringify(h('正在连接组织并准备登录…', 'Connecting to organisation…'))};
      try {
        const res = await window.dsmatrixShell.invoke('pro-shell:onboarding-join', address);
        if (res && res.saved) return;
        if (res && res.cancelled) {
          joinStatus.className = 'status';
          joinStatus.textContent = ${JSON.stringify(h('已取消登录', 'Sign-in cancelled'))};
        } else {
          joinStatus.className = 'status error';
          joinStatus.textContent = (res && res.error) ? res.error : ${JSON.stringify(h('加入组织失败', 'Failed to join organisation'))};
        }
      } catch (err) {
        joinStatus.className = 'status error';
        joinStatus.textContent = (err && err.message) ? err.message : String(err);
      } finally {
        busy = false;
        setDisabled(false);
      }
    };
    joinBtn.addEventListener('click', submitJoin);
    joinInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') void submitJoin(); });
  </script></body></html>`
}

export function renderErrorHtml(opts: ShellErrorPayload): string {
  const zh = opts.chinese
  const title = opts.title || (zh ? '启动失败' : 'Failed to Start')
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}" data-theme="${opts.dark ? 'dark' : 'light'}"><head><meta charset="utf-8"><style>${baseStyle()}</style></head><body>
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
      document.getElementById('reset-proxy').addEventListener('click', () => window.dsmatrixShell.invoke('pro-shell:error-action', 'reset-proxy'));
      document.getElementById('disable-plugins').addEventListener('click', () => window.dsmatrixShell.invoke('pro-shell:error-action', 'disable-plugins'));
      document.getElementById('diag-or-switch').addEventListener('click', () => window.dsmatrixShell.invoke('pro-shell:error-action', 'diagnostics-or-switch'));
    </script>
  </body></html>`
}

export function renderEnterpriseLoginHtml(opts: ShellEnterpriseLoginPayload): string {
  const zh = opts.chinese
  const lockedServer = opts.lockedServer === true && typeof opts.serverUrl === 'string' && opts.serverUrl !== ''
  const showPersonal = opts.personalAllowed !== false
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}" data-theme="${opts.dark ? 'dark' : 'light'}"><head><meta charset="utf-8"><style>${baseStyle()}
    .server-box { font-family: var(--ds-font-family-code); font-size: 12px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-markdown-code-block); border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); padding: 9px 12px; word-break: break-all; }
  </style></head><body>
    <div class="card">
      <h1>${escapeHtml(opts.orgName || (zh ? '连接企业工作区' : 'Connect to Organisation'))}</h1>
      <p>${lockedServer
        ? (zh ? '需要使用组织账号在浏览器中完成登录，以同步企业配置与工作区权限。' : 'Sign in with your organisation account in the browser to sync configuration and workspace access.')
        : (zh ? '输入企业服务端地址或企业加入链接（dsmatrix://join?...）：' : 'Enter your organisation server URL or join link (dsmatrix://join?...):')}</p>
      ${opts.error ? `<div class="err">${escapeHtml(opts.error)}</div>` : ''}
      <div class="stack">
        ${lockedServer
          ? `<div class="server-box">${escapeHtml(opts.serverUrl ?? '')}</div>`
          : `<input id="server-url" type="text" value="${escapeHtml(opts.serverUrl ?? '')}" placeholder="https://dsmatrix.example.com" />`}
        <div class="row">
          <button class="primary" style="flex:1" id="connect-btn">${lockedServer ? (zh ? '在浏览器中登录' : 'Sign In in Browser') : (zh ? '连接并登录' : 'Connect & Sign In')}</button>
          ${showPersonal ? `<button id="personal-btn">${zh ? '切换个人模式' : 'Switch to Personal'}</button>` : ''}
        </div>
      </div>
    </div>
    <script>
      const input = document.getElementById('server-url');
      const connectBtn = document.getElementById('connect-btn');
      const connect = () => {
        connectBtn.disabled = true;
        const val = input ? input.value.trim() : ${JSON.stringify(opts.serverUrl ?? '')};
        window.dsmatrixShell.invoke('pro-shell:enterprise-connect', val).finally(() => { connectBtn.disabled = false; });
      };
      connectBtn.addEventListener('click', connect);
      if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
      const personalBtn = document.getElementById('personal-btn');
      if (personalBtn) personalBtn.addEventListener('click', () => window.dsmatrixShell.invoke('pro-shell:enterprise-switch-personal'));
    </script>
  </body></html>`
}

export function renderConfirmDialogHtml(opts: ShellConfirmPayload): string {
  const zh = opts.chinese
  const defaultId = opts.defaultId ?? 0
  const toneColor = opts.tone === 'danger' || opts.tone === 'error'
    ? 'var(--dsw-alias-state-error-primary)'
    : opts.tone === 'warning'
      ? 'var(--dsw-alias-state-warn-label)'
      : 'var(--dsw-alias-state-business-primary)'
  const buttonsHtml = opts.buttons.map((button, index) => {
    const cls = button.variant === 'primary'
      ? 'primary'
      : button.variant === 'danger'
        ? 'danger'
        : 'secondary'
    const idAttr = index === defaultId ? ' id="default-action"' : ''
    return `<a role="button" href="dsmatrix-confirm:${String(index)}" class="${cls}"${idAttr}>${escapeHtml(button.label)}</a>`
  }).join('')
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}" data-theme="${opts.dark ? 'dark' : 'light'}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <meta name="color-scheme" content="light dark">
    <title>${escapeHtml(opts.title)}</title>
    <style>
      ${hostTokensCss()}
      * { box-sizing: border-box; font-family: var(--dsw-font-family); }
      html, body { height: 100%; margin: 0; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
      body:not(.kbd) a:focus-visible { outline: none; }
      main { min-height: 100vh; padding: 24px 24px 20px; display: flex; flex-direction: column; gap: 16px; }
      .content { flex: 1; overflow: auto; }
      .eyebrow { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; line-height: 17px; font-weight: 500; color: ${toneColor}; margin-bottom: 8px; }
      h1 { margin: 0 0 8px; font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
      .badge { display: inline-block; margin: 0 0 10px; padding: 4px 10px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-markdown-code-block); border: .5px solid var(--dsw-alias-border-l2); font-family: var(--ds-font-family-code); font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); word-break: break-all; }
      p { margin: 0; font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
      footer { flex-shrink: 0; margin-top: auto; display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
      a { display: inline-flex; align-items: center; justify-content: center; min-width: 88px; height: 36px; padding: 0 14px; text-decoration: none; font: inherit; font-size: 14px; line-height: 22px; font-weight: 400; border-radius: var(--dsw-radius-md); color: var(--dsw-alias-label-primary); background: transparent; box-shadow: inset 0 0 0 .5px var(--dsw-alias-border-l3); transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), opacity var(--ds-transition-duration-fast) var(--ds-ease-in-out); }
      @media (hover: hover) { a:hover { background: var(--dsw-alias-interactive-bg-hover); } }
      a:active { background: var(--dsw-alias-interactive-bg-active); }
      a.primary { background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); font-weight: 500; box-shadow: none; }
      @media (hover: hover) { a.primary:hover { background: var(--dsw-alias-button-primary-hover); } }
      a.primary:active { background: var(--dsw-alias-button-primary-hover); opacity: .9; }
      a.danger { background: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-label-on-color); font-weight: 500; box-shadow: none; }
      @media (hover: hover) { a.danger:hover { opacity: .9; background: var(--dsw-alias-state-error-primary); } }
      a.danger:active { opacity: .82; }
    </style></head><body><main>
      <div class="content">
        ${opts.eyebrow ? `<div class="eyebrow">${escapeHtml(opts.eyebrow)}</div>` : ''}
        <h1>${escapeHtml(opts.message)}</h1>
        ${opts.badge ? `<div class="badge">${escapeHtml(opts.badge)}</div>` : ''}
        ${opts.detail ? `<p>${escapeHtml(opts.detail)}</p>` : ''}
      </div>
      <footer>${buttonsHtml}</footer>
    </main></body></html>`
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
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}" data-theme="${opts.dark ? 'dark' : 'light'}"><head><meta charset="utf-8"><style>${baseStyle()}</style></head><body>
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
          window.dsmatrixShell.invoke('pro-shell:update-install');
        });
      }
      const later = document.getElementById('later-btn');
      if (later && !later.disabled) {
        later.addEventListener('click', () => window.dsmatrixShell.invoke('pro-shell:update-later'));
      }
    </script>
  </body></html>`
}

export function renderBootSplashHtml(opts: ShellBootSplashPayload): string {
  const zh = opts.chinese
  return `<!DOCTYPE html><html lang="${zh ? 'zh-CN' : 'en'}" data-theme="${opts.dark ? 'dark' : 'light'}"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>
    ${hostTokensCss()}
    * { box-sizing: border-box; font-family: var(--dsw-font-family); }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); overflow: hidden; user-select: none; -webkit-app-region: drag; }
    body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; border: .5px solid var(--dsw-alias-border-l2); padding: 28px; text-align: center; }
    .mark { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; }
    .title { margin: 0; font-size: 20px; line-height: 28px; font-weight: 500; }
    .ver { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
    .track { width: 200px; height: 3px; border-radius: 999px; corner-shape: round; background: var(--dsw-alias-border-l2); overflow: hidden; margin-top: 6px; }
    .bar { width: 42%; height: 100%; border-radius: 999px; corner-shape: round; background: var(--dsw-alias-brand-primary); animation: slide 1.3s ease-in-out infinite; }
    .status { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); margin-top: 2px; }
    @keyframes slide { 0% { transform: translateX(-110%); } 100% { transform: translateX(260%); } }
    @media (prefers-reduced-motion: reduce) { .bar { animation: none; width: 100%; opacity: .35; } }
  </style></head><body>
    <div class="mark" aria-hidden="true">
      <svg width="40" height="40" viewBox="0 0 50 50" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="${PRO_BRAND_MARK_PATH}" fill="currentColor"/>
      </svg>
    </div>
    <h1 class="title">${escapeHtml(opts.brandName)}</h1>
    <div class="ver">v${escapeHtml(opts.version)}</div>
    <div class="track"><div class="bar"></div></div>
    <div class="status">${escapeHtml(opts.statusText || (zh ? '正在启动，请稍候…' : 'Starting up…'))}</div>
  </body></html>`
}
