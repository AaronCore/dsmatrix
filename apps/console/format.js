// Numbers, money and time in the console's language, plus the small bar pieces usage pages share.
import { lang, t } from './i18n.js'
import { h } from './ui.js'

const numberLocale = () => (lang === 'en' ? 'en-US' : 'zh-CN')
const numberFormatters = new Map()
function getNumberFormatter(key, options) {
  let fmt = numberFormatters.get(key)
  if (fmt === undefined) {
    fmt = new Intl.NumberFormat(numberLocale(), options)
    numberFormatters.set(key, fmt)
  }
  return fmt
}
const finite = (value) => (value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null)

/** 12,345 → 1.2万 / 12.3K; small numbers in full. */
export function compact(value) {
  const n = finite(value)
  if (n === null) return '—'
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  const fixed = (x) => (x >= 100 ? x.toFixed(0) : x.toFixed(1).replace(/\.0$/, ''))
  if (lang === 'zh') {
    if (abs >= 1e8) return sign + fixed(abs / 1e8) + '亿'
    if (abs >= 1e4) return sign + fixed(abs / 1e4) + '万'
    return getNumberFormatter(numberLocale() + '|plain').format(n)
  }
  if (abs >= 1e9) return sign + fixed(abs / 1e9) + 'B'
  if (abs >= 1e6) return sign + fixed(abs / 1e6) + 'M'
  if (abs >= 1e4) return sign + fixed(abs / 1e3) + 'K'
  return getNumberFormatter(numberLocale() + '|plain').format(n)
}

export const full = (value) => {
  const n = finite(value)
  return n === null ? '—' : getNumberFormatter(numberLocale() + '|plain').format(n)
}

/** Context window in standard K/M Token notation (e.g. 128000 → 128K Token). */
export function contextTokens(value) {
  const n = finite(value)
  if (n === null || n <= 0) return '—'
  const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1).replace(/\.0$/, ''))
  if (n >= 1e6) return fmt(n / 1e6) + 'M Token'
  if (n >= 1e3) return fmt(n / 1e3) + 'K Token'
  return full(n) + ' Token'
}

/** Micro-yuan → ¥12.34; amounts under a fen keep four decimals so small tests still show. */
export function yuan(micros) {
  const raw = finite(micros)
  if (raw === null) return '—'
  const value = raw / 1e6
  const abs = Math.abs(value)
  const digits = abs === 0 || abs >= 0.01 ? 2 : 4
  return (value < 0 ? '-¥' : '¥') + getNumberFormatter(numberLocale() + '|yuan|' + String(digits), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(abs)
}

/** Yuan per million tokens, as entered in the catalog. */
export const price = (value) => {
  const n = finite(value)
  if (n === null) return '—'
  return (n < 0 ? '-¥' : '¥') + getNumberFormatter(numberLocale() + '|price', { maximumFractionDigits: 4 }).format(Math.abs(n))
}

export function percent(part, whole) {
  const p = finite(part)
  const w = finite(whole)
  if (p === null || w === null || w <= 0) return '—'
  const value = p / w * 100
  if (value > 0 && value < 0.1) return '<0.1%'
  return (value >= 10 || value === 0 ? value.toFixed(0) : value.toFixed(1)) + '%'
}

export function duration(ms) {
  const n = finite(ms)
  if (n === null) return '—'
  return n >= 1000 ? (n / 1000).toFixed(n >= 10_000 ? 0 : 1) + ' s' : Math.round(n) + ' ms'
}

export function bytes(value) {
  const n = finite(value)
  if (n === null || n < 0) return '—'
  if (n < 1024) return Math.round(n) + ' B'
  if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB'
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB'
  if (n < 1024 * 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(1) + ' GB'
  return (n / (1024 * 1024 * 1024 * 1024)).toFixed(2) + ' TB'
}

/** A thin horizontal bar; widths go through the CSSOM because inline style attributes are blocked by the CSP. */
export function shareBar(part, whole, label) {
  const fill = h('span', { class: 'share-fill' })
  const p = finite(part) ?? 0
  const w = finite(whole) ?? 0
  fill.style.width = (w > 0 && p > 0 ? Math.max(1, Math.min(100, p / w * 100)) : 0) + '%'
  return h('div', { class: 'share' }, h('div', { class: 'share-track' }, fill), label !== undefined && h('span', { class: 'share-label' }, label))
}

/** Used against a limit, coloured at 80% and 100%. */
export function meter(used, amount) {
  const ratio = amount > 0 ? used / amount : 0
  const fill = h('span')
  fill.style.width = Math.min(100, ratio * 100) + '%'
  return h('div', { class: 'meter' + (ratio >= 1 ? ' bad' : ratio >= 0.8 ? ' warn' : ''), role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(amount), 'aria-valuenow': String(used) }, fill)
}

/** A limit's amount in its own unit. */
export function quotaAmount(metric, value) {
  if (metric === 'cost') return yuan(value)
  if (metric === 'tokens') return compact(value) + ' Token'
  return full(value) + ' ' + t('次')
}

export const PERIOD_LABEL = { minute: t('每分钟'), '5h': t('每 5 小时'), day: t('每天'), week: t('每周'), month: t('每月') }
export const METRIC_LABEL = { tokens: t('Token 数'), cost: t('费用'), requests: t('请求数') }

/** Move a YYYY-MM-DD day by a number of days. */
export function shiftDay(day, days) {
  return new Date(Date.parse(day + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10)
}
