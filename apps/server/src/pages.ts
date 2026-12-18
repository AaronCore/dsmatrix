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

const BRAND_MARK_PATH = 'M4.94 4.625H7.06A0.94 0.94 0 0 1 8 5.565V7.685A0.94 0.94 0 0 1 7.06 8.625H4.94A0.94 0.94 0 0 1 4 7.685V5.565A0.94 0.94 0 0 1 4.94 4.625ZM10.94 4.625H13.06A0.94 0.94 0 0 1 14 5.565V7.685A0.94 0.94 0 0 1 13.06 8.625H10.94A0.94 0.94 0 0 1 10 7.685V5.565A0.94 0.94 0 0 1 10.94 4.625ZM16.94 4.625H19.06A0.94 0.94 0 0 1 20 5.565V7.685A0.94 0.94 0 0 1 19.06 8.625H16.94A0.94 0.94 0 0 1 16 7.685V5.565A0.94 0.94 0 0 1 16.94 4.625ZM4.94 10.625H7.06A0.94 0.94 0 0 1 8 11.565V13.685A0.94 0.94 0 0 1 7.06 14.625H4.94A0.94 0.94 0 0 1 4 13.685V11.565A0.94 0.94 0 0 1 4.94 10.625ZM10.94 10.625H13.06A0.94 0.94 0 0 1 14 11.565V13.685A0.94 0.94 0 0 1 13.06 14.625H10.94A0.94 0.94 0 0 1 10 13.685V11.565A0.94 0.94 0 0 1 10.94 10.625ZM16.94 10.625H19.06A0.94 0.94 0 0 1 20 11.565V13.685A0.94 0.94 0 0 1 19.06 14.625H16.94A0.94 0.94 0 0 1 16 13.685V11.565A0.94 0.94 0 0 1 16.94 10.625ZM4.94 16.625H7.06A0.94 0.94 0 0 1 8 17.565V19.685A0.94 0.94 0 0 1 7.06 20.625H4.94A0.94 0.94 0 0 1 4 19.685V17.565A0.94 0.94 0 0 1 4.94 16.625ZM10.94 16.625H13.06A0.94 0.94 0 0 1 14 17.565V19.685A0.94 0.94 0 0 1 13.06 20.625H10.94A0.94 0.94 0 0 1 10 19.685V17.565A0.94 0.94 0 0 1 10.94 16.625ZM16.94 16.625H19.06A0.94 0.94 0 0 1 20 17.565V19.685A0.94 0.94 0 0 1 19.06 20.625H16.94A0.94 0.94 0 0 1 16 19.685V17.565A0.94 0.94 0 0 1 16.94 16.625ZM5.655 30.716C5.628 30.738 5.633 30.777 5.645 30.806C8.387 34.707 12.723 37.368 17.358 38.299C17.403 38.310 17.455 38.310 17.492 38.280C16.882 37.477 16.270 36.670 15.659 35.869C12.715 34.877 10.017 33.103 8.004 30.716C7.221 30.716 6.438 30.716 5.655 30.716ZM1.090 30.738C4.770 37.805 12.616 42.426 20.536 42.466C20.584 42.467 20.634 42.452 20.670 42.420C20.179 41.766 19.651 41.117 19.148 40.473C12.732 39.959 6.651 36.272 3.283 30.738C2.560 30.701 1.810 30.701 1.090 30.738ZM38.236 29.150C35.148 32.897 30.732 35.509 25.996 36.422C26.252 36.936 26.710 37.359 27.048 37.832C31.682 36.549 35.863 33.331 38.236 29.150ZM40.228 26.733C38.591 32.195 34.301 36.850 28.972 38.904C28.705 39.046 28.394 39.094 28.144 39.264C28.476 39.703 28.793 40.165 29.151 40.585C34.282 38.360 38.519 33.807 39.970 28.366C40.075 27.826 40.226 27.286 40.228 26.733ZM31.926 15.320C31.918 15.708 31.931 16.128 31.926 16.529C31.926 16.790 31.926 17.051 31.926 17.312C31.907 18.378 32.509 19.394 33.358 20.018C34.764 20.779 36.223 21.446 37.632 22.190C38.423 20.972 39.120 19.699 39.937 18.498C39.295 17.660 38.269 17.196 37.252 16.998C36.084 16.904 34.893 16.977 33.716 16.954C33.090 16.448 32.558 15.797 31.926 15.320ZM47.210 16.954C46.598 16.954 45.986 16.954 45.375 16.954C44.943 16.968 44.504 16.925 44.077 16.977C43.720 16.993 43.368 17.072 43.025 17.171C42.401 17.331 41.840 17.661 41.347 18.072C39.232 20.253 38.626 23.907 35.551 25.116C35.121 25.312 34.654 25.437 34.186 25.479C33.698 25.534 33.203 25.525 32.709 25.524C32.105 25.524 31.501 25.524 30.897 25.524C29.957 25.524 29.016 25.526 28.077 25.523C28.021 25.517 27.978 25.475 27.943 25.435C27.942 24.309 27.943 23.178 27.943 22.056C25.586 23.145 23.279 24.401 20.916 25.518C15.420 25.532 9.921 25.523 4.424 25.522C4.275 25.548 4.126 25.560 3.976 25.576C3.462 25.701 2.957 25.889 2.522 26.198C1.633 26.840 1.066 27.881 1.000 28.971C1.021 28.999 1.057 29.011 1.090 29.018C2.432 29.012 3.775 29.017 5.117 29.015C5.938 29.015 6.759 29.015 7.579 29.015C9.371 28.965 11.262 28.940 12.793 30.015C13.299 30.352 13.737 30.773 14.160 31.208C16.145 33.744 18.027 36.352 20.015 38.884C21.717 41.601 24.402 43.759 27.562 44.440C28.414 44.632 29.312 44.784 30.180 44.680C29.924 44.230 29.537 43.844 29.251 43.404C28.912 42.955 28.548 42.524 28.227 42.062C26.904 40.445 25.743 38.702 24.382 37.119C23.450 36.202 22.274 35.586 21.028 35.236C21.035 35.196 21.078 35.167 21.117 35.167C28.790 35.236 36.802 31.383 40.539 24.450C40.767 24.072 41.058 23.733 41.369 23.420C43.297 21.841 45.757 21.162 47.836 19.829C48.005 19.698 48.132 19.524 48.278 19.371C49.239 18.215 48.900 16.657 49.000 15.276C48.367 15.785 47.829 16.423 47.210 16.954Z'

const MARK = '<span class="tile tile-app" aria-hidden="true"><svg viewBox="0 0 50 50"><path fill="currentColor" d="' + BRAND_MARK_PATH + '"/></svg></span>'
const LOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>'
const ALERT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8v5m0 3.2v.3M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'

const STYLE = ':root{color-scheme:light dark;--dsw-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",Helvetica,Arial,sans-serif;'
  + '--ds-ease-in-out:cubic-bezier(0.4,0,0.2,1);--ds-transition-duration-fast:0.1s;'
  + '--dsw-radius-sm:8px;--dsw-radius-md:12px;--dsw-radius-xl:20px;'
  + '--dsw-alias-label-primary:rgb(15,17,21);--dsw-alias-label-secondary:rgb(97,102,107);--dsw-alias-label-tertiary:rgb(129,133,140);--dsw-alias-label-caption:rgb(173,178,184);'
  + '--dsw-alias-label-primary-foreground:#fff;--dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-1:#fff;--dsw-alias-bg-layer-2:#fff;'
  + '--dsw-alias-bg-module-platform:rgb(245,246,247);--dsw-alias-border-l2:rgba(0,0,0,.1);--dsw-alias-border-l3:rgba(0,0,0,.12);--dsw-alias-border-l4:rgba(0,0,0,.16);'
  + '--dsw-alias-interactive-bg-hover:rgba(38,49,72,.06);--dsw-alias-interactive-bg-active:rgba(38,49,72,.1);--dsw-alias-interactive-bg-hover-danger:rgba(236,19,19,.05);'
  + '--dsw-alias-brand-primary:rgb(15,17,21);--dsw-alias-button-primary-fill:var(--dsw-alias-brand-primary);--dsw-alias-button-primary-hover:rgb(67,69,74);'
  + '--dsw-alias-state-business-primary:rgb(65,118,230);--dsw-alias-state-warn-primary:rgb(245,158,11);--dsw-alias-state-warn-label:rgb(221,134,41);--dsw-alias-state-warn-tertiary:rgb(254,245,231);--dsw-alias-state-error-primary:rgb(236,19,19)}'
  + '@media(prefers-color-scheme:dark){:root{--dsw-alias-label-primary:rgb(249,250,251);--dsw-alias-label-secondary:rgb(207,211,214);--dsw-alias-label-tertiary:rgb(173,178,184);--dsw-alias-label-caption:rgb(129,133,140);'
  + '--dsw-alias-label-primary-foreground:rgb(15,17,21);--dsw-alias-bg-base:rgb(21,21,23);--dsw-alias-bg-layer-1:rgb(35,35,36);--dsw-alias-bg-layer-2:rgb(44,44,46);'
  + '--dsw-alias-bg-module-platform:rgb(53,54,56);--dsw-alias-border-l2:rgba(255,255,255,.12);--dsw-alias-border-l3:rgba(255,255,255,.16);--dsw-alias-border-l4:rgba(255,255,255,.2);'
  + '--dsw-alias-interactive-bg-hover:rgba(255,255,255,.08);--dsw-alias-interactive-bg-active:rgba(255,255,255,.14);--dsw-alias-interactive-bg-hover-danger:rgba(242,90,90,.15);'
  + '--dsw-alias-brand-primary:rgb(249,250,251);--dsw-alias-button-primary-hover:rgb(235,238,242);'
  + '--dsw-alias-state-business-primary:rgb(122,170,255);--dsw-alias-state-warn-tertiary:rgb(39,36,31);--dsw-alias-state-error-primary:rgb(242,90,90)}}'
  + '@supports (corner-shape:superellipse(1.5)){*,*::before,*::after{corner-shape:superellipse(1.5)}}'
  + '*{box-sizing:border-box;margin:0;padding:0}'
  + 'body{font-family:var(--dsw-font-family);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 20px;-webkit-font-smoothing:antialiased}'
  + 'main{width:min(400px,100%);background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-xl);padding:28px 24px 24px}'
  + '.identity{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:20px}'
  + '.tile{width:40px;height:40px;border-radius:var(--dsw-radius-md);display:grid;place-items:center;flex:none}'
  + '.tile-app{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground);border:.5px solid var(--dsw-alias-border-l3)}.tile-app svg{width:26px;height:26px}'
  + '.tile-alert{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-state-warn-label);border:.5px solid var(--dsw-alias-border-l3)}.tile-alert svg{width:20px;height:20px}'
  + 'h1{font-size:20px;line-height:28px;font-weight:500;text-align:center;overflow-wrap:anywhere}'
  + '.lead{margin-top:6px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);text-align:center}'
  + '.methods{margin-top:24px;display:grid;gap:8px}'
  + '.form-block{margin-top:20px}'
  + '.button,button{display:flex;align-items:center;justify-content:center;width:100%;height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);border:0;font:inherit;font-size:14px;line-height:22px;font-weight:500;text-decoration:none;cursor:pointer;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out),opacity var(--ds-transition-duration-fast) var(--ds-ease-in-out)}'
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
  + '.alert-error{margin-top:16px;padding:10px 12px;border-radius:var(--dsw-radius-md);border:.5px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 18%,transparent);background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}'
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
    + '<footer>' + LOCK + '<span>' + escapeHtml(host !== '' ? host : 'DSMatrix') + '</span></footer>'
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
  const renderPasswordForm = (primary: boolean): string => (primary ? '<div class="form-block">' : '<div class="or">' + t('或', 'or') + '</div><div>')
    + '<div class="dev-head">' + t('账号密码登录', 'Sign in with password') + '</div>'
    + '<form method="post" action="/v1/auth/password"><input type="hidden" name="flow" value="' + escapeHtml(options.flowId) + '">'
    + '<input name="email" type="email" required value="' + escapeHtml(options.emailValue ?? '') + '" placeholder="name@example.com" autocomplete="email" aria-label="' + t('邮箱', 'Email') + '"' + (primary && !options.emailValue ? ' autofocus' : '') + '>'
    + '<input name="password" type="password" required placeholder="' + t('密码', 'Password') + '" autocomplete="current-password" aria-label="' + t('密码', 'Password') + '"' + (primary && options.emailValue ? ' autofocus' : '') + '>'
    + '<button type="submit">' + t('登录', 'Sign in') + '</button></form></div>'
  const renderDevForm = (primary: boolean): string => (primary ? '<div class="form-block">' : '<div class="or">' + t('或', 'or') + '</div><div>')
    + '<div class="dev-head">' + t('评估登录', 'Evaluation sign-in') + '</div>'
    + '<form method="post" action="/v1/auth/dev"><input type="hidden" name="flow" value="' + escapeHtml(options.flowId) + '">'
    + '<input name="email" type="email" required placeholder="name@example.com" autocomplete="email" aria-label="' + t('邮箱', 'Email') + '"' + (primary ? ' autofocus' : '') + '>'
    + '<button type="submit"' + (primary ? '' : ' class="secondary"') + '>' + t('继续', 'Continue') + '</button>'
    + '<p class="help">' + t('评估入口，正式使用前请启用企业 SSO 或账号密码登录，并将 DSMATRIX_DEV_LOGIN 设为 0 后重启服务', 'Evaluation sign-in. Enable company SSO or password sign-in, then set DSMATRIX_DEV_LOGIN=0 and restart before production use.') + '</p></form></div>'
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
  const form = '<form class="form-block" method="post" action="/v1/auth/password/change">'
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
