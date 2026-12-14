import { linuxDownloadInstructions } from '../linux-update-copy.ts'
import { escapeHtml } from './html.ts'
import { hostTokensCss } from './tokens.ts'
import { releaseNotesCss, renderReleaseNotes } from '../release-notes.ts'
import type { UpdateInfo, UpdateState } from '../updater.ts'

// Runs only in the app-owned prompt. Keep state as JSON data and write textContent
// so download errors can never introduce markup or script into the page.
export function updatePromptStateScript(state: UpdateState, chinese: boolean, mandatory = false): string {
  return `(${paintUpdatePrompt.toString()})(${JSON.stringify(state)},${JSON.stringify(chinese)},${JSON.stringify(process.platform === 'linux')},${JSON.stringify(linuxDownloadInstructions(state.info?.fileName, chinese))},${JSON.stringify(mandatory)})`
}

function paintUpdatePrompt(state: UpdateState, chinese: boolean, linux: boolean, downloadedInstructions: string, mandatory: boolean): void {
  const status = document.getElementById('update-status')
  const progress = document.getElementById('update-progress') as HTMLProgressElement | null
  const download = document.getElementById('update-download')
  const percent = document.getElementById('update-percent')
  const details = document.getElementById('update-progress-detail')
  const install = document.getElementById('update-install')
  const ignore = document.getElementById('update-ignore')
  const later = document.getElementById('update-later')
  if (status === null || progress === null || download === null || percent === null || details === null
    || install === null || ignore === null || later === null) return
  const checking = state.phase === 'checking'
  const busy = ['checking', 'downloading', 'installing', 'restartRequired'].includes(state.phase)
  const downloading = state.phase === 'downloading'
  const downloaded = state.phase === 'downloaded'
  const unsupported = state.phase === 'unsupportedPlatform'
  const failed = state.error !== null
  const noInstaller = state.info === null || state.info.downloadUrl === ''
  status.classList.toggle('failed', failed || unsupported)
  status.hidden = !busy && !failed && !downloaded && !unsupported
  const statusText = failed ? (chinese ? '更新失败：' : 'Update failed: ') + state.error
    : unsupported ? (chinese ? '更新源暂未包含本平台的安装包，请联系 IT 管理员上传对应平台的安装包后重试。' : 'No installer for this platform is available in the update feed yet. Contact your IT administrator and retry.')
    : checking ? (chinese ? '正在检查更新…' : 'Checking for updates…')
    : downloaded ? downloadedInstructions
    : downloading ? (chinese ? '正在下载新版本…' : 'Downloading the new version…')
      : state.phase === 'restartRequired' ? (chinese ? '即将退出并自动重启…' : 'The app will quit and restart…')
        : (chinese ? '正在验证并准备安装…' : 'Verifying and preparing the installer…')
  if (status.textContent !== statusText) status.textContent = statusText
  download.hidden = !downloading
  progress.hidden = !downloading
  const p = state.progress
  const known = downloading && p !== null && p.total > 0
  percent.hidden = !known
  if (downloading) {
    if (known) progress.value = Math.max(0, Math.min(100, p.percent))
    else progress.removeAttribute('value')
    percent.textContent = known ? Math.floor(progress.value) + '%' : ''
    const bytes = (value: number) => (value / 1024 / 1024).toFixed(1) + ' MB'
    details.textContent = known
      ? bytes(p.downloaded) + ' / ' + bytes(p.total)
      : (chinese ? '已下载 ' : 'Downloaded ') + bytes(p?.downloaded ?? 0)
  }
  ignore.hidden = mandatory
  for (const button of [install, ignore]) {
    button.setAttribute('aria-disabled', String(busy))
    button.tabIndex = busy ? -1 : 0
    if (busy) button.removeAttribute('href')
    else if (button === install) button.setAttribute('href', noInstaller ? 'dsh-update-action:recheck' : 'dsh-update-action:install')
    else button.setAttribute('href', 'dsh-update-action:ignore')
  }
  install.textContent = checking ? (chinese ? '检查中…' : 'Checking…')
    : busy ? (chinese ? '更新中…' : 'Updating…')
    : noInstaller ? (chinese ? '重新检查' : 'Retry check')
    : downloaded ? (chinese ? '打开下载位置' : 'Show downloaded file')
    : failed ? (chinese ? '重试下载' : 'Retry download')
    : linux ? (chinese ? '下载新版本' : 'Download update') : (chinese ? '下载并安装' : 'Download and install')
  if (mandatory) {
    later.setAttribute('aria-disabled', String(busy))
    later.tabIndex = busy ? -1 : 0
    if (busy) later.removeAttribute('href')
    else later.setAttribute('href', 'dsh-update-action:quit')
    later.textContent = downloaded
      ? (chinese ? '退出以完成安装' : 'Quit to finish installing')
      : (chinese ? '退出应用' : 'Quit app')
  } else {
    later.textContent = busy
      ? (chinese ? '后台继续' : 'Continue in background') : (chinese ? '稍后' : 'Later')
  }
}

export function renderUpdatePromptPageUrl(info: UpdateInfo, chinese: boolean, icon: string, copy: { found: string; later: string; ignore: string; install: string }, platform: NodeJS.Platform = process.platform, mandatory = false): string {
  // The whole page travels as a data: URL, and Chromium caps how large such a
  // URL may be: an oversized changelog must not make the prompt fail to load
  // and close silently, with the user never learning an update exists. The
  // cap is far beyond any readable changelog.
  const notes = renderReleaseNotes((info.notes ?? '').slice(0, 32_000))
  const notesLabel = chinese ? '本次更新' : "What's new"
  const notesEmpty = chinese ? '此版本没有提供更新说明。' : 'No release notes were provided for this version.'
  const versionLabel = chinese ? '版本' : 'Version'
  const heading = mandatory ? (chinese ? '需要升级到新版本' : 'Update required') : copy.found
  const platformHint = platform === 'darwin'
    ? (chinese ? '下载并验证后，应用将自动更新并重启。这会中断本地正在运行的任务。' : 'The app will update and restart after verification. This interrupts running local tasks.')
    : platform === 'linux' ? (info.fileName?.toLowerCase().endsWith('.deb')
      ? (chinese ? '下载并校验 DEB 后，请退出客户端，用 sudo apt install ./文件名.deb 安装新版，再重新打开。下载不会中断任务。' : 'After downloading and verifying the DEB, quit, install it with sudo apt install ./filename.deb, then reopen. Downloading leaves tasks active.')
      : (chinese ? '下载并校验 AppImage 后，请退出客户端，手动替换原文件，再重新打开。下载不会中断正在运行的任务。' : 'After downloading and verifying the AppImage, quit, replace the original file manually, then reopen it. Downloading leaves running tasks active.'))
    : chinese ? '下载并验证后，应用将自动安装更新并重启。这会中断本地正在运行的任务。' : 'The app will install the update and restart automatically after verification. This interrupts running local tasks.'
  const hint = mandatory
    ? (chinese ? '组织管理员已启用强制升级，升级完成后方可继续使用。' : 'Your organisation requires this update before you can continue. ') + platformHint
    : platformHint
  const noInstaller = info.downloadUrl === ''
  const html = '<!doctype html><html lang="' + (chinese ? 'zh-CN' : 'en') + '"><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">'
    + '<meta name="color-scheme" content="light dark"><title>' + escapeHtml(heading) + '</title><style>'
    + hostTokensCss()
    + '*{box-sizing:border-box}body{margin:0;min-height:100vh;font-size:14px;line-height:22px}'
    + '[hidden]{display:none!important}main{min-height:100vh;max-height:100vh;padding:24px 24px 20px;display:flex;flex-direction:column}.intro{flex:none;display:flex;align-items:flex-start;gap:14px}'
    + '.mark{width:40px;height:40px;flex:0 0 auto;border-radius:10px;box-shadow:var(--dsw-elevation-panel)}'
    + '.heading{min-width:0}h1{margin:0;font-size:20px;line-height:28px;font-weight:500;color:var(--dsw-alias-label-primary)}'
    + '.hint{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px}'
    + '.version{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin:4px 0 8px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums}'
    + '.version-value.new{font-weight:600;color:var(--dsw-alias-label-primary)}'
    + '.release{display:flex;flex-direction:column;min-height:0;margin-top:22px}'
    + '.notes-label{flex:none;margin:0 0 9px;font-size:14px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}'
    + '.notes-empty{margin:0;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}'
    + releaseNotesCss('.notes', {
      text: 'var(--dsw-alias-label-secondary)',
      strong: 'var(--dsw-alias-label-primary)',
      border: 'var(--dsw-alias-border-l2)',
      surface: 'var(--dsw-alias-bg-module-platform)',
    })
    + '.notes{min-height:0;max-height:300px;margin:0;padding:2px 8px 3px 2px;font-size:14px;line-height:22px;overflow-wrap:anywhere;scrollbar-gutter:stable}'
    + '.notes li+li{margin-top:8px}.notes li::marker{color:var(--dsw-alias-label-tertiary)}.notes:focus-visible{outline-offset:-2px}'
    + '.footer{flex:none;margin-top:auto;padding-top:16px}.divider{border:0;border-top:1px solid var(--dsw-alias-border-l2);margin:0 0 14px}'
    + '.actions{display:flex;align-items:center;gap:8px}.spacer{flex:1}'
    + '.status-line{display:flex;justify-content:space-between;align-items:baseline;gap:12px}'
    + '.update-status{min-width:0;margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);font-weight:500;overflow-wrap:anywhere;max-height:80px;overflow:auto}'
    + '.update-status.failed{color:var(--dsw-alias-state-error-primary)}.status-line:has(.update-status:not([hidden])){margin-bottom:8px}'
    + '#update-percent{color:var(--dsw-alias-state-business-primary);font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}'
    + '.progress-track{position:relative;height:8px;overflow:hidden;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l2)}'
    + '#update-progress{appearance:none;display:block;width:100%;height:100%;border:0;background:transparent}'
    + '#update-progress::-webkit-progress-bar{background:transparent}'
    + '#update-progress::-webkit-progress-value,.progress-track:has(progress:indeterminate)::after{border-radius:999px;corner-shape:round;background:var(--dsw-alias-state-business-primary)}'
    + '.progress-track:has(progress:indeterminate)::after{content:"";position:absolute;inset:0 auto 0 0;width:32%;animation:download-sweep 1.5s var(--ds-ease-in-out) infinite}'
    + '@keyframes download-sweep{from{transform:translateX(-100%)}to{transform:translateX(313%)}}'
    + '@media(prefers-reduced-motion:reduce){.progress-track:has(progress:indeterminate)::after{width:100%;opacity:.45}}'
    + '#update-progress-detail{margin:6px 0 14px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}'
    + '.button[aria-disabled="true"]{opacity:.4;pointer-events:none}'
    + '.button{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 14px;white-space:nowrap;text-decoration:none;font:inherit;font-size:14px;line-height:22px;font-weight:400;'
    + 'border:0;box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-primary);background:transparent;transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out),opacity var(--ds-transition-duration-fast) var(--ds-ease-in-out)}'
    + '@media(hover:hover){.button:hover{background:var(--dsw-alias-interactive-bg-hover)}}'
    + '.button:active{background:var(--dsw-alias-interactive-bg-active)}'
    + '.button.ghost{box-shadow:none;color:var(--dsw-alias-label-secondary);padding:0 10px}'
    + '@media(hover:hover){.button.ghost:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}'
    + '.button.primary{background:var(--dsw-alias-button-primary-fill);box-shadow:none;color:var(--dsw-alias-label-primary-foreground);font-weight:500}'
    + '@media(hover:hover){.button.primary:hover{background:var(--dsw-alias-button-primary-hover)}}'
    + '.button.primary:active{background:var(--dsw-alias-button-primary-hover);opacity:.9}'
    + '</style></head><body><main><div class="intro">' + icon
    + '<div class="heading"><h1>' + escapeHtml(heading) + '</h1>'
    + '<div class="version"><span>' + escapeHtml(versionLabel) + '</span>'
    + '<span>v' + escapeHtml(info.currentVersion) + '</span><span>→</span>'
    + '<span class="version-value new">v' + escapeHtml(info.availableVersion) + '</span></div><p class="hint">' + escapeHtml(hint) + '</p></div></div>'
    + '<section class="release"><h2 id="update-notes-title" class="notes-label">' + escapeHtml(notesLabel) + '</h2>'
    + (notes === '' ? '<p class="notes-empty">' + escapeHtml(notesEmpty) + '</p>' : '<div class="notes" role="region" aria-labelledby="update-notes-title" tabindex="0">' + notes + '</div>')
    + '</section>'
    + '<div class="footer"><hr class="divider">'
    + '<div class="status-line"><p id="update-status" class="update-status" role="status" hidden></p><span id="update-percent" aria-hidden="true" hidden></span></div>'
    + '<div id="update-download" hidden><div class="progress-track"><progress id="update-progress" max="100" aria-label="' + (chinese ? '下载进度' : 'Download progress') + '" aria-describedby="update-progress-detail" hidden></progress></div>'
    + '<p id="update-progress-detail"></p></div><div class="actions">'
    + '<a id="update-later" class="button ghost" href="' + (mandatory ? 'dsh-update-action:quit' : 'dsh-update-action:later') + '" target="_blank">' + escapeHtml(mandatory ? (chinese ? '退出应用' : 'Quit app') : copy.later) + '</a><span class="spacer"></span>'
    + '<a id="update-ignore" class="button" href="dsh-update-action:ignore" target="_blank"' + (mandatory ? ' hidden' : '') + '>' + escapeHtml(copy.ignore) + '</a>'
    + '<a id="update-install" class="button primary" href="' + (noInstaller ? 'dsh-update-action:recheck' : 'dsh-update-action:install') + '" target="_blank">' + escapeHtml(noInstaller ? (chinese ? '重新检查' : 'Retry check') : copy.install) + '</a>'
    + '</div></div></main></body></html>'
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
}
