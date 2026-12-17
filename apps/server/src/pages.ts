/**
 * The few pages the management server shows in a browser: choosing how to
 * sign in, and the short notices when a sign-in cannot go on. They share the
 * client's sign-in look so people can tell where they are signing in.
 *
 * Served under `default-src 'none'`: styles are inline, images are inline SVG.
 * @module @dsmatrix/server/pages
 */

import { escapeHtml } from './http.ts'

export type PageLanguage = 'zh' | 'en'

/** Chinese when preferred or the browser prefers it, English otherwise. */
export function pageLanguage(acceptLanguage: string | string[] | undefined, preferred?: string | null): PageLanguage {
  if (preferred === 'zh' || preferred === 'en') return preferred
  const first = String(Array.isArray(acceptLanguage) ? acceptLanguage[0] : acceptLanguage ?? '').split(',')[0]?.trim().toLowerCase() ?? ''
  return first.startsWith('zh') ? 'zh' : 'en'
}

const WHALE = 'M48.8354 10.0479C48.3232 9.79199 48.1025 10.2798 47.8032 10.5278C47.7007 10.6079 47.6143 10.7119 47.5273 10.8076C46.7793 11.624 45.9048 12.1597 44.7622 12.0957C43.0923 12 41.666 12.5356 40.4058 13.8398C40.1377 12.2319 39.2476 11.272 37.8926 10.6558C37.1836 10.3359 36.4668 10.0156 35.9702 9.31982C35.6235 8.82373 35.5293 8.27197 35.356 7.72754C35.2456 7.3999 35.1353 7.06396 34.7651 7.00781C34.3633 6.94385 34.2056 7.2876 34.0479 7.57568C33.418 8.75195 33.1733 10.0479 33.1973 11.3599C33.2524 14.312 34.4736 16.6641 36.8999 18.3359C37.1758 18.5278 37.2466 18.7197 37.1597 19C36.9946 19.5757 36.7974 20.1357 36.624 20.7119C36.5137 21.0801 36.3486 21.1597 35.9624 21C34.6309 20.4321 33.481 19.5918 32.4644 18.5757C30.7393 16.8721 29.1792 14.9917 27.2334 13.52C26.7764 13.1758 26.3193 12.856 25.8467 12.5518C23.8618 10.584 26.1069 8.96777 26.627 8.77588C27.1704 8.57568 26.8159 7.8877 25.0591 7.896C23.3022 7.90381 21.6953 8.50391 19.647 9.30371C19.3477 9.42383 19.0322 9.51172 18.7095 9.58398C16.8501 9.22363 14.9199 9.14355 12.9033 9.37598C9.10596 9.80762 6.07275 11.6396 3.84326 14.7681C1.16455 18.5278 0.53418 22.7998 1.30664 27.2559C2.11768 31.9521 4.46582 35.8398 8.07373 38.8799C11.8159 42.0322 16.1255 43.5762 21.041 43.2803C24.0269 43.104 27.3516 42.6963 31.1016 39.4561C32.0469 39.936 33.0396 40.1279 34.686 40.272C35.9546 40.3921 37.1758 40.208 38.1211 40.0078C39.6021 39.688 39.4995 38.2881 38.9639 38.0322C34.623 35.9678 35.5762 36.8081 34.71 36.1279C36.9155 33.4639 40.2402 30.6958 41.54 21.728C41.6426 21.0161 41.5557 20.5679 41.54 19.9917C41.5322 19.6396 41.6108 19.5039 42.0049 19.4639C43.0923 19.3359 44.1479 19.0317 45.1167 18.4878C47.9292 16.9199 49.064 14.3438 49.3315 11.2559C49.3711 10.7837 49.3237 10.2959 48.8354 10.0479ZM24.3262 37.8398C20.1196 34.4639 18.0791 33.3521 17.2358 33.3999C16.4482 33.4482 16.5898 34.3682 16.7632 34.9678C16.9443 35.5601 17.1812 35.9683 17.5117 36.4878C17.7402 36.832 17.8979 37.3442 17.2832 37.728C15.9282 38.584 13.5728 37.4399 13.4624 37.3838C10.7207 35.7358 8.42822 33.5601 6.81348 30.584C5.25342 27.7197 4.34766 24.6479 4.19775 21.3677C4.1582 20.5757 4.38672 20.2959 5.15869 20.1519C6.17529 19.96 7.22314 19.9199 8.23926 20.0718C12.5327 20.7119 16.1885 22.6719 19.2529 25.7759C21.002 27.5439 22.3252 29.6558 23.6885 31.7202C25.1377 33.9121 26.6978 36 28.6831 37.7119C29.3843 38.312 29.9434 38.7681 30.479 39.104C28.8643 39.2881 26.1699 39.3281 24.3262 37.8398ZM26.3433 24.6001C26.3433 24.248 26.6191 23.9678 26.9658 23.9678C27.0444 23.9678 27.1152 23.9839 27.1782 24.0078C27.2651 24.04 27.3438 24.0879 27.4067 24.1602C27.5171 24.272 27.5801 24.4321 27.5801 24.6001C27.5801 24.9521 27.3042 25.2319 26.9575 25.2319C26.6108 25.2319 26.3433 24.9521 26.3433 24.6001ZM32.6064 27.8799C32.204 28.0439 31.8022 28.1841 31.416 28.2002C30.8174 28.2241 30.1636 27.9761 29.8086 27.6802C29.2573 27.2119 28.8633 26.9497 28.6978 26.1338C28.6265 25.7856 28.6665 25.248 28.7295 24.9395C28.8711 24.272 28.7134 23.8481 28.249 23.4561C27.8701 23.1362 27.3906 23.0479 26.8638 23.0479C26.667 23.0479 26.4858 22.9599 26.3516 22.8877C26.1309 22.7759 25.9497 22.4961 26.123 22.1563C26.1782 22.0479 26.4463 21.7764 26.5093 21.728C27.2256 21.3159 28.0527 21.4077 28.8169 21.7197C29.5259 22.0161 30.0615 22.5601 30.834 23.3281C31.6216 24.2559 31.7632 24.5117 32.2124 25.208C32.5669 25.752 32.8901 26.312 33.1104 26.9521C33.2446 27.3521 33.0713 27.6802 32.6064 27.8799Z'

const MARK = '<span class="tile tile-app" aria-hidden="true"><svg viewBox="0 0 50 50"><path fill="#fff" d="' + WHALE + '"/></svg></span>'
const LOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>'
const ALERT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8v5m0 3.2v.3M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'

const STYLE = ':root{color-scheme:light dark;--dsw-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",Helvetica,Arial,sans-serif;'
  + '--ds-ease-in-out:cubic-bezier(0.4,0,0.2,1);--ds-transition-duration-fast:0.1s;'
  + '--dsw-radius-sm:8px;--dsw-radius-md:12px;--dsw-radius-panel:20px;'
  + '--dsw-alias-label-primary:rgb(15,17,21);--dsw-alias-label-secondary:rgb(97,102,107);--dsw-alias-label-tertiary:rgb(129,133,140);--dsw-alias-label-caption:rgb(173,178,184);'
  + '--dsw-alias-label-primary-foreground:#fff;--dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#fff;'
  + '--dsw-alias-bg-module-platform:rgb(245,246,247);--dsw-alias-border-l2:rgba(0,0,0,.1);--dsw-alias-border-l3:rgba(0,0,0,.12);--dsw-alias-border-l4:rgba(0,0,0,.16);'
  + '--dsw-alias-interactive-bg-hover:rgba(38,49,72,.06);--dsw-alias-interactive-bg-active:rgba(38,49,72,.1);'
  + '--dsw-alias-brand-primary:rgb(15,17,21);--dsw-alias-button-primary-fill:var(--dsw-alias-brand-primary);--dsw-alias-button-primary-hover:rgb(67,69,74);'
  + '--dsw-alias-state-business-primary:rgb(65,118,230);--dsw-alias-state-warn-primary:rgb(245,158,11);--dsw-alias-state-warn-label:rgb(221,134,41);--dsw-alias-state-warn-tertiary:rgb(254,245,231);'
  + '--dsw-elevation-prominent:0 20px 56px rgba(0,0,0,.14)}'
  + '@media(prefers-color-scheme:dark){:root{--dsw-alias-label-primary:rgb(249,250,251);--dsw-alias-label-secondary:rgb(207,211,214);--dsw-alias-label-tertiary:rgb(173,178,184);--dsw-alias-label-caption:rgb(129,133,140);'
  + '--dsw-alias-label-primary-foreground:rgb(15,17,21);--dsw-alias-bg-base:rgb(21,21,23);--dsw-alias-bg-layer-1:rgb(35,35,36);--dsw-alias-bg-layer-2:rgb(44,44,46);'
  + '--dsw-alias-bg-module-platform:rgb(53,54,56);--dsw-alias-border-l2:rgba(255,255,255,.12);--dsw-alias-border-l3:rgba(255,255,255,.16);--dsw-alias-border-l4:rgba(255,255,255,.2);'
  + '--dsw-alias-interactive-bg-hover:rgba(255,255,255,.08);--dsw-alias-interactive-bg-active:rgba(255,255,255,.14);'
  + '--dsw-alias-brand-primary:rgb(249,250,251);--dsw-alias-button-primary-hover:rgb(235,238,242);'
  + '--dsw-alias-state-business-primary:rgb(122,170,255);--dsw-alias-state-warn-tertiary:rgb(39,36,31)}}'
  + '@supports (corner-shape:superellipse(1.5)){*,*::before,*::after{corner-shape:superellipse(1.5)}}'
  + '*{box-sizing:border-box;margin:0;padding:0}'
  + 'body{font-family:var(--dsw-font-family);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 20px;-webkit-font-smoothing:antialiased}'
  + 'main{width:min(400px,100%);background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-panel);padding:28px 24px 24px}'
  + '.identity{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:20px}'
  + '.tile{width:40px;height:40px;border-radius:var(--dsw-radius-sm);display:grid;place-items:center;flex:none}'
  + '.tile-app{background:rgb(15,17,21);border:.5px solid var(--dsw-alias-border-l3)}.tile-app svg{width:26px;height:26px}'
  + '.tile-alert{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-state-warn-label);border:.5px solid var(--dsw-alias-border-l3)}.tile-alert svg{width:20px;height:20px}'
  + 'h1{font-size:22px;line-height:30px;font-weight:500;text-align:center;overflow-wrap:anywhere}'
  + '.lead{margin-top:6px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);text-align:center}'
  + '.methods{margin-top:24px;display:grid;gap:8px}'
  + '.button,button{display:flex;align-items:center;justify-content:center;width:100%;height:38px;padding:0 14px;border-radius:var(--dsw-radius-md);border:0;font:inherit;font-size:13px;line-height:20px;font-weight:500;text-decoration:none;cursor:pointer;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out),opacity var(--ds-transition-duration-fast) var(--ds-ease-in-out)}'
  + '@media(hover:hover){.button:hover,button:hover{background:var(--dsw-alias-button-primary-hover)}}'
  + '.button:active,button:active{opacity:.9}'
  + '.button:focus-visible,button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}'
  + '.button.secondary,button.secondary{background:transparent;color:var(--dsw-alias-label-primary);font-weight:400;box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3)}'
  + '@media(hover:hover){.button.secondary:hover,button.secondary:hover{background:var(--dsw-alias-interactive-bg-hover)}}'
  + '.button.secondary:active,button.secondary:active{background:var(--dsw-alias-interactive-bg-active);opacity:1}'
  + '.actions{margin-top:20px;display:grid;gap:8px}'
  + '.back-row{margin-top:16px;padding-top:14px;border-top:.5px solid var(--dsw-alias-border-l2);text-align:center}'
  + '.back-link{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);text-decoration:none}'
  + '@media(hover:hover){.back-link:hover{color:var(--dsw-alias-label-primary);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px}}'
  + '.or{display:flex;align-items:center;gap:12px;margin:20px 0 14px;font-size:12px;color:var(--dsw-alias-label-caption)}.or::before,.or::after{content:"";flex:1;height:.5px;background:var(--dsw-alias-border-l2)}'
  + '.dev-head{display:flex;align-items:center;gap:8px;margin-bottom:10px;font-size:13px;line-height:20px;font-weight:500}'
  + 'form{display:grid;gap:10px}'
  + 'input{width:100%;height:36px;padding:0 12px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;outline:none;transition:border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out)}'
  + 'input:focus{border-color:var(--dsw-alias-state-business-primary)}'
  + 'input::placeholder{color:var(--dsw-alias-label-tertiary)}'
  + '@media(pointer:coarse){input{font-size:16px}}'
  + '.help{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}'
  + '.alert-error{margin-top:16px;padding:10px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label);font-size:12px;line-height:18px}'
  + '.empty{margin-top:20px;padding:12px 14px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);text-align:center}'
  + '.alt-methods{margin-top:18px;border-top:.5px solid var(--dsw-alias-border-l2);padding-top:12px}'
  + '.alt-methods summary{cursor:pointer;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);list-style:none;text-align:center}'
  + '.alt-methods summary::-webkit-details-marker{display:none}'
  + '.alt-methods[open] summary{margin-bottom:12px}'
  + 'footer{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:16px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);text-align:center}footer svg{width:13px;height:13px;flex:none}'

function page(lang: PageLanguage, title: string, body: string, host: string): string {
  return '<!doctype html><html lang="' + (lang === 'zh' ? 'zh-CN' : 'en') + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="color-scheme" content="light dark"><title>' + escapeHtml(title) + '</title><style>' + STYLE + '</style></head><body>'
    + '<main>' + body + '</main>'
    + '<footer>' + LOCK + '<span>' + escapeHtml(host !== '' ? host : (lang === 'zh' ? 'DS矩阵' : 'DSMatrix')) + '</span></footer>'
    + '</body></html>'
}

export interface SignInPageOptions {
  organization: string
  flowId: string
  methods: Array<{ id: string; label: string; labels?: { zh: string; en: string } }>
  devLogin: boolean
  passwordLogin: boolean
  /** `client` for DSMatrix, `console` for the management console. */
  audience: 'client' | 'console'
  lang: PageLanguage
  host: string
  errorMessage?: string
  emailValue?: string
  preferredMethod?: 'password' | 'dev'
}

/** Choosing how to sign in: the company SSO first, then password login, and evaluation login below. */
export function signInPage(options: SignInPageOptions): string {
  const zh = options.lang === 'zh'
  const t = (chinese: string, english: string): string => zh ? chinese : english
  const sso = options.methods.filter(method => method.id !== 'dev' && method.id !== 'password')
  const buttons = sso.map(method => '<a class="button" href="/v1/auth/start/' + escapeHtml(method.id) + '?flow=' + encodeURIComponent(options.flowId) + '">'
    + escapeHtml(t('使用' + (method.labels?.zh ?? method.label) + '登录', 'Continue with ' + (method.labels?.en ?? method.label))) + '</a>').join('')
  const errorBox = options.errorMessage ? '<div class="alert-error" role="alert">' + escapeHtml(options.errorMessage) + '</div>' : ''
  const preferred = options.preferredMethod === 'password' && options.passwordLogin
    ? 'password'
    : options.preferredMethod === 'dev' && options.devLogin
      ? 'dev'
      : undefined
  const renderPasswordForm = (primary: boolean): string => (primary ? '<div style="height:20px"></div>' : '<div class="or">' + t('或', 'or') + '</div>')
    + '<div class="dev-head">' + t('账号密码登录', 'Sign in with password') + '</div>'
    + '<form method="post" action="/v1/auth/password"><input type="hidden" name="flow" value="' + escapeHtml(options.flowId) + '">'
    + '<input name="email" type="email" required value="' + escapeHtml(options.emailValue ?? '') + '" placeholder="name@example.com" autocomplete="email" aria-label="' + t('邮箱', 'Email') + '"' + (primary && !options.emailValue ? ' autofocus' : '') + '>'
    + '<input name="password" type="password" required placeholder="' + t('密码', 'Password') + '" autocomplete="current-password" aria-label="' + t('密码', 'Password') + '"' + (primary && options.emailValue ? ' autofocus' : '') + '>'
    + '<button type="submit">' + t('登录', 'Sign in') + '</button></form>'
  const renderDevForm = (primary: boolean): string => (primary ? '<div style="height:20px"></div>' : '<div class="or">' + t('或', 'or') + '</div>')
    + '<div class="dev-head">' + t('评估登录', 'Evaluation sign-in') + '</div>'
    + '<form method="post" action="/v1/auth/dev"><input type="hidden" name="flow" value="' + escapeHtml(options.flowId) + '">'
    + '<input name="email" type="email" required placeholder="name@example.com" autocomplete="email" aria-label="' + t('邮箱', 'Email') + '"' + (primary ? ' autofocus' : '') + '>'
    + '<button type="submit"' + (primary ? '' : ' class="secondary"') + '>' + t('继续', 'Continue') + '</button>'
    + '<p class="help">' + t('评估入口，正式使用前请启用企业 SSO 或账号密码登录，并将 DSMATRIX_DEV_LOGIN 设为 0 后重启服务', 'Evaluation sign-in. Enable company SSO or password sign-in, then set DSMATRIX_DEV_LOGIN=0 and restart before production use.') + '</p></form>'
  let content = ''
  if (preferred === 'password') {
    const others = (buttons !== '' ? '<div class="methods">' + buttons + '</div>' : '') + (options.devLogin ? renderDevForm(false) : '')
    content = renderPasswordForm(true) + (others !== '' ? '<details class="alt-methods"><summary>' + t('切换其他登录方式', 'Use another sign-in method') + '</summary>' + others + '</details>' : '')
  } else if (preferred === 'dev') {
    const others = (buttons !== '' ? '<div class="methods">' + buttons + '</div>' : '') + (options.passwordLogin ? renderPasswordForm(false) : '')
    content = renderDevForm(true) + (others !== '' ? '<details class="alt-methods"><summary>' + t('切换其他登录方式', 'Use another sign-in method') + '</summary>' + others + '</details>' : '')
  } else {
    const passwordForm = options.passwordLogin ? renderPasswordForm(sso.length === 0) : ''
    const dev = options.devLogin ? renderDevForm(sso.length === 0 && !options.passwordLogin) : ''
    content = (buttons !== '' ? '<div class="methods">' + buttons + '</div>' : '') + passwordForm + dev
  }
  const none = sso.length === 0 && !options.passwordLogin && !options.devLogin
    ? '<p class="empty">' + t('暂未配置登录方式，请联系 IT 管理员', 'No sign-in method configured. Contact your IT administrator.') + '</p>'
    : ''
  const forConsole = options.audience === 'console'
  const orgName = zh && options.organization === 'My Organisation' ? '我的组织' : options.organization
  const heading = forConsole
    ? t('登录管理控制台', 'Sign in to console')
    : t('登录 ' + orgName, 'Sign in to ' + orgName)
  const lead = forConsole
    ? orgName
    : t('使用企业账号登录，自动应用组织配置', 'Sign in with your company account to apply organisation settings')
  const back = forConsole
    ? '<div class="back-row"><a class="back-link" href="/console/">' + escapeHtml(t('← 返回控制台登录', '← Back to console sign-in')) + '</a></div>'
    : ''
  return page(options.lang, heading,
    '<div class="identity">' + MARK + '</div>'
    + '<h1>' + escapeHtml(heading) + '</h1><p class="lead">' + escapeHtml(lead) + '</p>'
    + errorBox
    + content + none + back,
    options.host)
}

export interface ChangePasswordPageOptions {
  flowId: string
  email: string
  lang: PageLanguage
  host: string
  errorMessage?: string
}

export function changePasswordPage(options: ChangePasswordPageOptions): string {
  const zh = options.lang === 'zh'
  const t = (chinese: string, english: string): string => zh ? chinese : english
  const heading = t('修改初始密码', 'Change initial password')
  const lead = t('首次使用密码登录须设置新密码（' + options.email + '）', 'Set a new password before continuing (' + options.email + ')')
  const errorBox = options.errorMessage ? '<div class="alert-error" role="alert">' + escapeHtml(options.errorMessage) + '</div>' : ''
  const form = '<form method="post" action="/v1/auth/password/change" style="margin-top:20px">'
    + '<input type="hidden" name="flow" value="' + escapeHtml(options.flowId) + '">'
    + '<input name="new_password" type="password" required minlength="8" maxlength="128" placeholder="' + t('新密码（至少 8 位，含字母和数字）', 'New password (8+ chars, letters & numbers)') + '" autocomplete="new-password" aria-label="' + t('新密码', 'New password') + '" autofocus>'
    + '<input name="confirm_password" type="password" required minlength="8" maxlength="128" placeholder="' + t('确认新密码', 'Confirm new password') + '" autocomplete="new-password" aria-label="' + t('确认新密码', 'Confirm new password') + '">'
    + '<p class="help">' + t('密码需 8–128 位，且同时包含英文字母与数字。', 'Password must be 8–128 characters and contain both letters and numbers.') + '</p>'
    + '<button type="submit">' + t('保存并继续登录', 'Save and continue') + '</button></form>'
  return page(options.lang, heading,
    '<div class="identity">' + MARK + '</div>'
    + '<h1>' + escapeHtml(heading) + '</h1><p class="lead">' + escapeHtml(lead) + '</p>'
    + errorBox + form,
    options.host)
}

export interface MessageAction {
  label: string
  href: string
  primary?: boolean
}

/** A short notice when a browser step cannot go on. */
export function messagePage(lang: PageLanguage, title: string, message: string, host = '', actions: readonly MessageAction[] = []): string {
  const buttons = actions.length === 0 ? '' : '<div class="actions">' + actions.map(action =>
    '<a class="button' + (action.primary ? '' : ' secondary') + '" href="' + escapeHtml(action.href) + '">' + escapeHtml(action.label) + '</a>').join('') + '</div>'
  return page(lang, title,
    '<div class="identity"><span class="tile tile-alert">' + ALERT + '</span></div>'
    + '<h1>' + escapeHtml(title) + '</h1><p class="lead">' + escapeHtml(message) + '</p>' + buttons,
    host)
}
