import { connection } from './bridge.ts'
import { currentEnglish } from './language.ts'
import { visible } from '../settings-adapter.ts'

const CHAT_HINT_CLASS = 'dsh-desktop-managed-chat-hint'
const STYLE_ID = CHAT_HINT_CLASS + '-style'
const REFRESH_MS = 5_000
const ERROR_SIGNAL = /\b(?:TRANSPORT|ECONNREFUSED|ETIMEDOUT|AbortError)\b|Connection error\.|Request timed out|fetch failed/i

let managedMode: boolean | undefined
let lastFetchedAt = 0
let inFlight = false

function refreshManagedStatus(onDone: () => void): void {
  const now = Date.now()
  if (inFlight || now - lastFetchedAt < REFRESH_MS) return
  inFlight = true
  void connection.getStatus().then((status) => {
    const mode = status.enterprise?.mode
    managedMode = mode !== undefined && mode !== 'personal'
    lastFetchedAt = Date.now()
    onDone()
  }).catch(() => {
    // Keep last known state; retry on next refresh window.
  }).finally(() => {
    inFlight = false
  })
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID) !== null) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = '.' + CHAT_HINT_CLASS + '{margin:6px 0 0;font-size:12.5px;line-height:18px;'
    + 'color:var(--dsw-alias-label-secondary,rgb(97,102,107))}'
  document.head.appendChild(style)
}

/**
 * In enterprise mode, attach a readable Chinese/English hint pointing to
 * Desktop settings -> Organisation when chat surfaces a raw TRANSPORT or timeout error.
 */
export function injectManagedChatNotice(): void {
  const alerts = document.querySelectorAll('[role="alert"], [class*="error" i]')
  if (alerts.length === 0) return
  refreshManagedStatus(() => { injectManagedChatNotice() })
  if (managedMode !== true) {
    for (const stale of document.querySelectorAll('.' + CHAT_HINT_CLASS)) stale.remove()
    return
  }
  const english = currentEnglish()
  for (const el of alerts) {
    if (!(el instanceof HTMLElement) || !visible(el)) continue
    if (el.closest('.dsh-desktop-card, .' + CHAT_HINT_CLASS) !== null) continue
    if (el.querySelector('input, textarea, pre, code') !== null) continue
    const text = el.textContent ?? ''
    if (text.length > 400 || !ERROR_SIGNAL.test(text)) continue
    if (el.querySelector('.' + CHAT_HINT_CLASS) !== null) continue
    // Avoid attaching to an outer wrapper when an inner child already matches.
    const nested = [...el.querySelectorAll('[role="alert"], [class*="error" i]')]
      .some(child => child !== el && child instanceof HTMLElement && visible(child) && ERROR_SIGNAL.test(child.textContent ?? ''))
    if (nested) continue
    ensureStyle()
    const hint = document.createElement('p')
    hint.className = CHAT_HINT_CLASS
    hint.textContent = english
      ? 'Cannot reach the organisation server. Check your network or company VPN, or open Enterprise Workbench → Overview to check the connection status and retry.'
      : '连不上公司服务，请检查网络或公司 VPN，或打开「企业工作台 → 概览」查看连接状态后重试。'
    el.appendChild(hint)
  }
}
