// The rollout bar: how many devices hold what their person should have now.
import { t, tf } from './i18n.js'
import { DEVICE_STATE, deviceState } from './api.js'
import { h } from './ui.js'

const ORDER = ['current', 'pending', 'attention', 'offline']

export function tally(devices) {
  const counts = { current: 0, pending: 0, attention: 0, offline: 0, revoked: 0, left: 0, personal: 0 }
  for (const device of devices) counts[deviceState(device)] += 1
  return counts
}

/** `compact` drops the headline figure, for use inside other pages. Accepts either a device list or a server rolloutSummary counts object. */
export function rolloutPanel(devicesOrCounts, revision, { compact = false, caption } = {}) {
  const counts = Array.isArray(devicesOrCounts)
    ? tally(devicesOrCounts)
    : { current: 0, pending: 0, attention: 0, offline: 0, revoked: 0, left: 0, personal: 0, ...devicesOrCounts }
  const total = ORDER.reduce((sum, state) => sum + counts[state], 0)
  const percent = total === 0 ? 0 : Math.round(counts.current / total * 100)
  const bar = h('div', { class: 'rollout-bar', role: 'img', 'aria-label': tf('已生效 {n} 台，共 {total} 台', { n: counts.current, total }) },
    ORDER.filter(state => counts[state] > 0).map(state => h('span', {
      class: DEVICE_STATE[state].segment,
      'data-grow': String(counts[state]),
      'data-tooltip': tf('{label} {n} 台', { label: DEVICE_STATE[state].label, n: counts[state] }),
    })))
  // Widths through flex-grow set from script: inline style attributes are blocked by the CSP.
  for (const span of bar.children) span.style.flexGrow = span.dataset.grow
  const legendItems = [
    ...ORDER,
    ...(counts.personal > 0 ? ['personal'] : []),
  ]
  const legend = h('div', { class: 'legend' }, legendItems.map(state => h('a', { href: '#/devices?state=' + state },
    h('span', { class: 'legend-dot ' + DEVICE_STATE[state].segment }), h('span', { class: 'legend-label' }, DEVICE_STATE[state].label), h('b', {}, counts[state]))))
  if (total === 0) {
    if (counts.personal > 0) {
      return h('div', { class: 'rollout' + (compact ? ' compact' : '') },
        h('div', { class: 'muted' }, tf('当前 {n} 台设备均处于个人模式，暂不应用组织配置', { n: counts.personal }), ' ', h('a', { href: '#/devices?state=personal' }, t('查看设备'))))
    }
    return h('div', { class: 'rollout' + (compact ? ' compact' : '') },
      h('div', { class: 'muted' }, t('暂无已接入设备'), ' ', h('a', { href: '#/distribution' }, t('配置员工接入'))))
  }
  return h('div', { class: 'rollout' + (compact ? ' compact' : '') },
    !compact && h('div', { class: 'rollout-top' },
      h('div', { class: 'rollout-figure' }, percent, h('small', {}, '%')),
      h('div', { class: 'rollout-caption' }, caption ?? tf('{n} / {total} 台设备已同步最新配置', { n: counts.current, total })),
      h('div', { class: 'rollout-revision', 'data-tooltip': 'r' + revision }, h('span', {}, t('配置版本')), h('b', {}, 'r' + revision))),
    compact && h('div', { class: 'muted' }, caption ?? tf('已同步 {n} / {total} 台', { n: counts.current, total })),
    bar, legend)
}
