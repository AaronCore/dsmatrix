// Enterprise knowledge base management console: spaces, documents, safe preview, permissions, settings, and submissions.
import { t, tf } from './i18n.js'
import { api, apiBinary, handleUnauthorized, mapApiError } from './api.js'
import { bytes, full, meter } from './format.js'
import { orgTreePicker } from './org-tree.js'
import {
  badge, busy, button, callout, confirmAction, empty, field, h, icon, openDialog, orgDisplayName, pageHead, panel,
  searchBox, select, setFieldError, table, tabs, timeCell, toast,
} from './ui.js'

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const RESERVED_SLUGS = new Set(['objects', 'ledger', 'attachments', 'desired-spaces'])
const IGNORED_UPLOAD_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const TEXT_EXTS = new Set([
  '.md', '.markdown', '.txt', '.log', '.csv', '.tsv', '.json', '.jsonl',
  '.yaml', '.yml', '.toml', '.ini', '.conf', '.env', '.cfg',
  '.html', '.htm', '.svg', '.xml', '.xhtml', '.mhtml',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.css', '.scss',
  '.py', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.hpp',
  '.rb', '.php', '.sh', '.bash', '.zsh', '.ps1', '.sql', '.graphql',
])
const CSV_MAX_ROWS = 500

function fileExt(path) {
  const name = String(path ?? '').split('/').pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot).toLowerCase() : ''
}

function fileNameOf(path) {
  return String(path ?? '').split('/').pop() ?? String(path ?? '')
}

function buildFolderTree(docs) {
  const dirs = new Set([''])
  for (const doc of docs) {
    const parts = doc.relPath.split('/')
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join('/'))
    }
  }
  return [...dirs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

function parseCsvRows(text, delimiter = ',') {
  const rows = []
  let row = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') { inQuotes = true; continue }
    if (ch === delimiter) { row.push(cell); cell = ''; continue }
    if (ch === '\r') continue
    if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      if (rows.length > CSV_MAX_ROWS + 1) break
      continue
    }
    cell += ch
  }
  if ((cell !== '' || row.length > 0) && rows.length <= CSV_MAX_ROWS + 1) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function renderSafeMarkdown(text) {
  const container = h('div', { class: 'kb-markdown' })
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let inCode = false
  let codeLines = []
  let listEl = null
  const flushList = () => { if (listEl !== null) { container.appendChild(listEl); listEl = null } }
  const renderInline = (line) => {
    const nodes = []
    const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g
    let last = 0
    for (const match of line.matchAll(pattern)) {
      const idx = match.index ?? 0
      if (idx > last) nodes.push(line.slice(last, idx))
      const token = match[0]
      if (token.startsWith('`')) nodes.push(h('code', {}, token.slice(1, -1)))
      else nodes.push(h('strong', {}, token.slice(2, -2)))
      last = idx + token.length
    }
    if (last < line.length) nodes.push(line.slice(last))
    return nodes
  }
  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      flushList()
      if (inCode) {
        container.appendChild(h('pre', { class: 'kb-code' }, h('code', {}, codeLines.join('\n'))))
        codeLines = []
        inCode = false
      } else {
        inCode = true
      }
      continue
    }
    if (inCode) { codeLines.push(line); continue }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading !== null) {
      flushList()
      const level = heading[1].length
      container.appendChild(h('h' + String(Math.min(4, level + 1)), {}, ...renderInline(heading[2])))
      continue
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (bullet !== null) {
      if (listEl === null) listEl = h('ul')
      listEl.appendChild(h('li', {}, ...renderInline(bullet[1])))
      continue
    }
    if (line.trim() === '') { flushList(); continue }
    flushList()
    container.appendChild(h('p', {}, ...renderInline(line)))
  }
  flushList()
  if (inCode && codeLines.length > 0) {
    container.appendChild(h('pre', { class: 'kb-code' }, h('code', {}, codeLines.join('\n'))))
  }
  return container
}

function renderCodeWithLines(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  return h('div', { class: 'kb-source-wrap' },
    h('pre', { class: 'kb-source-lines' }, lines.map((_, idx) => String(idx + 1)).join('\n')),
    h('pre', { class: 'kb-source-code' }, text))
}

function openPreviewDrawer({ title, relPath, sizeBytes, mimeType, previewUrl, downloadUrl }) {
  const ext = fileExt(relPath)
  const contentHost = h('div', { class: 'kb-preview-body' }, h('p', { class: 'muted' }, t('正在加载预览…')))
  const controller = new AbortController()
  const showFallback = (msg) => {
    contentHost.replaceChildren(callout('warn', msg))
  }
  openDialog({
    title,
    wide: true,
    drawer: true,
    build: (close) => {
      const closeDrawer = () => {
        controller.abort()
        close()
      }
      const actions = [button(t('关闭'), { onclick: closeDrawer })]
      if (downloadUrl) {
        actions.unshift(h('a', { class: 'btn primary', href: downloadUrl, download: fileNameOf(relPath) }, icon('download'), t('下载')))
      }
      void (async () => {
        if (ext === '.pdf') {
          try {
            const headRes = await fetch(previewUrl, { method: 'HEAD', credentials: 'same-origin', signal: controller.signal })
            if (!headRes.ok) {
              const data = headRes.status === 401 ? { error: 'unauthorized' } : { error: 'kb_preview_unsupported' }
              if (headRes.status === 401) handleUnauthorized(previewUrl, 'unauthorized')
              throw mapApiError(data, headRes.status)
            }
            contentHost.replaceChildren(h('iframe', { class: 'kb-pdf-frame', src: previewUrl, title }))
          } catch (error) {
            if (error?.name === 'AbortError') return
            showFallback(error?.message || t('预览加载失败，请下载查看'))
          }
          return
        }
        if (IMAGE_EXTS.has(ext)) {
          const img = h('img', { class: 'kb-image-preview', src: previewUrl, alt: title })
          img.addEventListener('error', () => {
            showFallback(t('预览加载失败，请下载查看'))
          })
          contentHost.replaceChildren(h('div', { class: 'kb-image-wrap' }, img))
          return
        }
        if (TEXT_EXTS.has(ext) || ext === '') {
          if ((sizeBytes ?? 0) > 1024 * 1024) {
            showFallback(mapApiError({ error: 'kb_preview_too_large' }, 413).message)
            return
          }
          try {
            const response = await fetch(previewUrl, { credentials: 'same-origin', signal: controller.signal })
            if (!response.ok) {
              const data = await response.json().catch(() => null)
              if (response.status === 401) handleUnauthorized(previewUrl, data?.error)
              throw mapApiError(data, response.status)
            }
            const text = await response.text()
            if (ext === '.md' || ext === '.markdown') {
              contentHost.replaceChildren(renderSafeMarkdown(text))
            } else if (ext === '.csv' || ext === '.tsv') {
              const rows = parseCsvRows(text, ext === '.tsv' ? '\t' : ',')
              const header = rows[0] ?? []
              const bodyRows = rows.slice(1, CSV_MAX_ROWS + 1)
              const colCount = Math.max(header.length, ...bodyRows.map(r => r.length), 0)
              const colIndices = Array.from({ length: colCount }, (_, i) => i)
              contentHost.replaceChildren(...[
                h('div', { class: 'kb-csv-wrap' },
                  h('table', { class: 'data' },
                    h('thead', {}, h('tr', {}, colIndices.map(i => h('th', {}, header[i] ?? '')))),
                    h('tbody', {}, bodyRows.map(r => h('tr', {}, colIndices.map(i => h('td', {}, r[i] ?? ''))))))),
                rows.length > CSV_MAX_ROWS + 1 ? h('p', { class: 'muted' }, tf('仅展示前 {n} 行，完整内容请下载查看', { n: CSV_MAX_ROWS })) : null,
              ].filter(Boolean))
            } else {
              contentHost.replaceChildren(renderCodeWithLines(text))
            }
          } catch (error) {
            if (error?.name === 'AbortError') return
            showFallback(error?.message || t('该文件暂不支持在线预览，请下载查看'))
          }
          return
        }
        contentHost.replaceChildren(
          callout('info', t('Office 文档与二进制文件不在控制台直接渲染，请下载查看或在客户端右侧栏打开预览')),
          h('dl', { class: 'props' },
            h('dt', {}, t('相对路径')), h('dd', { class: 'mono' }, relPath),
            h('dt', {}, t('MIME 类型')), h('dd', { class: 'mono' }, mimeType || 'application/octet-stream'),
            h('dt', {}, t('文件大小')), h('dd', {}, bytes(sizeBytes ?? 0))),
        )
      })()
      return {
        body: [
          h('div', { class: 'kb-preview-meta muted mono' }, relPath, ' · ', bytes(sizeBytes ?? 0)),
          contentHost,
        ],
        actions,
      }
    },
  })
}

function openCreateSpaceDialog(onCreated) {
  openDialog({
    title: t('新建知识空间'),
    build: (close) => {
      const nameInput = h('input', { maxlength: 120, placeholder: t('例如：研发工程规范') })
      const slugInput = h('input', { maxlength: 64, class: 'mono', placeholder: 'engineering-specs' })
      const descInput = h('textarea', { rows: 2, maxlength: 500, placeholder: t('说明该空间存放哪类企业文档（选填）') })
      const syncSel = select([
        ['auto', t('自动同步（获授权成员自动下载到本地）')],
        ['optional', t('员工自选（员工按需开启本地同步）')],
      ], 'auto', () => {}, t('同步策略'))
      const contribCheck = h('input', { type: 'checkbox', checked: true })
      const nameErr = h('div', { class: 'error', role: 'alert' })
      const slugErr = h('div', { class: 'error', role: 'alert' })
      return {
        body: [
          field(t('空间名称'), nameInput, null, nameErr),
          field(t('空间标识（slug）'), slugInput, t('本地目录名，仅支持小写字母、数字和连字符，创建后不可修改'), slugErr),
          field(t('简介'), descInput),
          field(t('默认同步策略'), syncSel),
          h('label', { class: 'check-inline' }, contribCheck, t('允许获授权成员提交文档共享审核')),
        ],
        actions: [
          button(t('取消'), { onclick: () => close() }),
          button(t('创建'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
            const name = nameInput.value.trim()
            const slug = slugInput.value.trim().toLowerCase()
            const slugValid = SLUG_RE.test(slug) && !RESERVED_SLUGS.has(slug)
            setFieldError(nameInput, nameErr, name === '' ? t('请填写空间名称') : '')
            setFieldError(slugInput, slugErr, !slugValid ? t('空间标识（slug）格式不合法或使用了保留名称') : '')
            if (name === '' || !slugValid) return
            const created = await api('POST', '/admin/api/kb/spaces', {
              name,
              slug,
              description: descInput.value.trim(),
              syncPolicy: syncSel.value,
              allowContributions: contribCheck.checked,
            })
            toast(t('已创建知识空间'))
            close(true)
            onCreated(created)
          }) }),
        ],
      }
    },
  })
}

function openQuotaDialog(quota, onSaved) {
  openDialog({
    title: t('存储配额设置'),
    compact: true,
    build: (close) => {
      const quotaGb = h('input', { type: 'number', min: 1, max: 10000, value: String(Math.max(1, Math.round(quota.quotaBytes / (1024 ** 3)))) })
      const maxFileMb = h('input', { type: 'number', min: 1, max: 500, value: String(Math.max(1, Math.round(quota.maxFileBytes / (1024 ** 2)))) })
      return {
        body: [
          field(t('租户存储配额上限（GB）'), quotaGb, tf('当前物理去重占用 {used}', { used: bytes(quota.physicalUsedBytes) })),
          field(t('单文件大小上限（MB）'), maxFileMb, t('允许范围 1–500 MB')),
        ],
        actions: [
          button(t('取消'), { onclick: () => close() }),
          button(t('保存'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
            const qVal = Number(quotaGb.value)
            const fVal = Number(maxFileMb.value)
            if (!Number.isFinite(qVal) || qVal < 1) { toast(t('存储配额至少为 1 GB'), 'bad'); return }
            if (!Number.isFinite(fVal) || fVal < 1 || fVal > 500) { toast(t('单文件上限须在 1–500 MB 之间'), 'bad'); return }
            await api('PATCH', '/admin/api/kb/quota', {
              quotaBytes: Math.round(qVal) * 1024 * 1024 * 1024,
              maxFileBytes: Math.round(fVal) * 1024 * 1024,
            })
            toast(t('已更新存储配额'))
            close(true)
            onSaved()
          }) }),
        ],
      }
    },
  })
}

async function openFolderRenameDialog(space, prefix, onDone) {
  openDialog({
    title: t('重命名文件夹'),
    compact: true,
    build: (close) => {
      const input = h('input', { class: 'mono', value: prefix })
      return {
        body: [field(t('目标目录前缀'), input, t('目录下的文档、目录授权和场景包引用会一起更新'))],
        actions: [
          button(t('取消'), { onclick: () => close() }),
          button(t('保存'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
            const toPrefix = input.value.trim()
            if (toPrefix === '' || toPrefix === prefix) return
            await api('POST', '/admin/api/kb/spaces/' + encodeURIComponent(space.id) + '/folders/rename', { fromPrefix: prefix, toPrefix })
            toast(t('已重命名文件夹'))
            close(true)
            onDone()
          }) }),
        ],
      }
    },
  })
}

async function openFolderPermissionDialog(space, prefix, ctx, onDone) {
  const [departments, users] = await Promise.all([
    api('GET', '/admin/api/departments').catch(() => []),
    api('GET', '/admin/api/users').catch(() => []),
  ])
  const rules = (space.permissions ?? []).filter(rule => (rule.pathPrefix ?? '') === prefix)
  const selected = (permission) => rules.filter(rule => rule.permission === permission).map(rule => ({ type: rule.targetType, id: rule.targetType === 'tenant' ? '' : rule.targetId }))
  const maintainPicker = orgTreePicker({ orgName: orgDisplayName(ctx.me.organization.name), departments, users: users.filter(user => user.status === 'active'), mode: 'multi', allowTenant: false, allowDepartment: true, allowUser: true, selected: selected('maintain'), showSelectedPane: true, showInheritance: true, onChange: () => {} })
  const readPicker = orgTreePicker({ orgName: orgDisplayName(ctx.me.organization.name), departments, users: users.filter(user => user.status === 'active'), mode: 'multi', allowTenant: true, allowDepartment: true, allowUser: true, selected: selected('read'), showSelectedPane: true, showInheritance: true, onChange: () => {} })
  openDialog({
    title: tf('授权目录：{prefix}', { prefix }),
    wide: true,
    build: (close) => ({
      body: [
        panel({ title: t('维护权限'), body: maintainPicker.element }),
        panel({ title: t('访问权限'), body: readPicker.element }),
      ],
      actions: [
        button(t('取消'), { onclick: () => close() }),
        button(t('保存'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
          const permissions = [
            ...maintainPicker.getSelected().map(item => ({ targetType: item.type, targetId: item.id, permission: 'maintain', pathPrefix: prefix })),
            ...readPicker.getSelected().map(item => ({ targetType: item.type, targetId: item.id, permission: 'read', pathPrefix: prefix })),
          ]
          await api('PUT', '/admin/api/kb/spaces/' + encodeURIComponent(space.id) + '/permissions', { pathPrefix: prefix, permissions })
          toast(t('已保存目录权限'))
          close(true)
          onDone()
        }) }),
      ],
    }),
  })
}

function openReviewDialog(sub, onDone) {
  openDialog({
    title: tf('审核投稿：{title}', { title: sub.title }),
    build: (close) => {
      const noteInput = h('textarea', { rows: 3, maxlength: 1000, placeholder: t('审核意见（驳回时建议填写原因）') })
      let submitting = false
      const rejectBtn = button(t('驳回'), { kind: 'danger-outline', onclick: (event) => busy(event.currentTarget, async () => {
        if (submitting) return
        submitting = true
        approveBtn.disabled = true
        try {
          await api('POST', '/admin/api/kb/submissions/' + encodeURIComponent(sub.id) + '/review', {
            decision: 'reject',
            reviewNote: noteInput.value.trim(),
          })
          toast(t('已驳回投稿'))
          close(true)
          onDone()
        } finally {
          submitting = false
          approveBtn.disabled = false
        }
      }) })
      const approveBtn = button(t('审核通过'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
        if (submitting) return
        submitting = true
        rejectBtn.disabled = true
        try {
          await api('POST', '/admin/api/kb/submissions/' + encodeURIComponent(sub.id) + '/review', {
            decision: 'approve',
            reviewNote: noteInput.value.trim(),
          })
          toast(t('已通过并入库，在线设备将自动同步'))
          close(true)
          onDone()
        } finally {
          submitting = false
          rejectBtn.disabled = false
        }
      }) })
      return {
        body: [
          h('dl', { class: 'props' },
            h('dt', {}, t('提交人')), h('dd', {}, sub.userName ?? sub.userId),
            h('dt', {}, t('目标空间')), h('dd', {}, sub.spaceName ?? sub.spaceId),
            h('dt', {}, t('目标路径')), h('dd', { class: 'mono' }, sub.relPath),
            h('dt', {}, t('文件大小')), h('dd', {}, bytes(sub.sizeBytes)),
            sub.note && h('dt', {}, t('投稿说明')), sub.note && h('dd', {}, sub.note)),
          field(t('审核意见'), noteInput),
        ],
        actions: [
          button(t('取消'), { onclick: () => close() }),
          rejectBtn,
          approveBtn,
        ],
      }
    },
  })
}

function openSubmissionDetailDialog(sub) {
  openDialog({
    title: sub.title,
    compact: true,
    build: (close) => ({
      body: [
        h('dl', { class: 'props' },
          h('dt', {}, t('提交人')), h('dd', {}, sub.userName ?? sub.userId),
          h('dt', {}, t('目标空间')), h('dd', {}, sub.spaceName ?? sub.spaceId),
          h('dt', {}, t('目标路径')), h('dd', { class: 'mono' }, sub.relPath),
          h('dt', {}, t('文件大小')), h('dd', {}, bytes(sub.sizeBytes)),
          sub.note && h('dt', {}, t('投稿说明')), sub.note && h('dd', {}, sub.note),
          sub.reviewNote && h('dt', {}, t('审核意见')), sub.reviewNote && h('dd', {}, sub.reviewNote),
          sub.reviewedAt && h('dt', {}, t('审核时间')), sub.reviewedAt && h('dd', {}, timeCell(Date.parse(sub.reviewedAt)))),
      ],
      actions: [button(t('关闭'), { onclick: () => close() })],
    }),
  })
}

export async function renderList(ctx) {
  const view = ctx.query.get('view') === 'submissions' ? 'submissions' : 'spaces'
  const statusFilter = ctx.query.get('status') ?? 'pending'
  const [quota, spaces, subRes] = await Promise.all([
    api('GET', '/admin/api/kb/quota'),
    api('GET', '/admin/api/kb/spaces?includeArchived=1'),
    view === 'submissions'
      ? api('GET', '/admin/api/kb/submissions' + (statusFilter !== 'all' ? '?status=' + encodeURIComponent(statusFilter) : ''))
      : Promise.resolve({ submissions: [] }),
  ])
  const writable = ctx.canWrite()
  const pendingCount = view === 'submissions' && statusFilter === 'pending'
    ? (subRes.submissions ?? []).length
    : (ctx.counts?.kbPendingSubmissions ?? 0)

  const switcher = h('div', { class: 'segmented small' },
    h('a', { href: '#/knowledge', class: view === 'spaces' ? 'active' : '' }, t('企业知识库')),
    h('a', { href: '#/knowledge?view=submissions', class: view === 'submissions' ? 'active' : '' },
      t('员工共享审核'),
      pendingCount > 0 && [' ', badge(String(pendingCount), 'warn plain')]),
  )

  const quotaCard = panel({
    title: t('存储配额与去重占用'),
    actions: writable ? [button(t('调整配额'), { kind: 'small ghost', onclick: () => openQuotaDialog(quota, () => ctx.refresh()) })] : [],
    body: [
      h('div', { class: 'kb-quota-row' },
        h('div', { class: 'kb-quota-bar' }, meter(quota.physicalUsedBytes, quota.quotaBytes)),
        h('div', { class: 'kb-quota-meta' },
          h('span', {}, tf('物理去重占用：{used} / {total}', { used: bytes(quota.physicalUsedBytes), total: bytes(quota.quotaBytes) })),
          h('span', { class: 'muted' }, tf('活跃文档逻辑大小：{size}', { size: bytes(quota.logicalActiveBytes) })),
          h('span', { class: 'muted' }, tf('单文件上限：{size}', { size: bytes(quota.maxFileBytes) })))),
    ],
  })

  let mainPanel
  if (view === 'spaces') {
    mainPanel = panel({
      title: t('知识空间'),
      flush: true,
      body: table([
        { label: t('空间名称'), cell: (space) => h('div', {},
          h('a', { class: 'cell-title', href: '#/knowledge/' + encodeURIComponent(space.id) }, space.name),
          h('div', { class: 'cell-sub mono' }, space.slug)) },
        { label: t('同步策略'), cell: (space) => badge(space.syncPolicy === 'auto' ? t('自动同步') : t('员工自选'), space.syncPolicy === 'auto' ? 'accent plain' : 'plain') },
        { label: t('文件数'), cell: (space) => full(space.fileCount) },
        { label: t('逻辑容量'), cell: (space) => bytes(space.logicalBytes) },
        { label: t('触达人数'), cell: (space) => tf('{n} 人', { n: full(space.reachCount) }) },
        { label: t('状态'), cell: (space) => space.archivedAt !== null ? badge(t('已归档'), 'plain') : badge(t('启用中'), 'ok plain') },
        { label: t('更新时间'), cell: (space) => timeCell(space.updatedAt) },
        { label: '', className: 'right', cell: (space) => h('a', { class: 'btn small ghost', href: '#/knowledge/' + encodeURIComponent(space.id) }, t('管理')) },
      ], spaces, {
        emptyState: empty({
          iconName: 'folder',
          title: t('还没有知识空间'),
          text: t('创建知识空间后，可上传企业文档并按部门、成员或场景包受控分发'),
          action: writable && button(t('新建知识空间'), { kind: 'primary', iconName: 'plus', onclick: () => openCreateSpaceDialog((created) => { location.hash = '#/knowledge/' + encodeURIComponent(created.id) }) }),
        }),
      }),
    })
  } else {
    const statusSel = select([
      ['pending', t('待审核')],
      ['approved', t('已通过')],
      ['rejected', t('已驳回')],
      ['all', t('全部状态')],
    ], statusFilter, (val) => { location.hash = '#/knowledge?view=submissions&status=' + encodeURIComponent(val) }, t('状态筛选'))
    const statusLabel = { pending: [t('待审核'), 'warn plain'], approved: [t('已通过'), 'ok plain'], rejected: [t('已驳回'), 'bad plain'] }
    mainPanel = panel({
      title: t('员工共享审核'),
      actions: [statusSel],
      flush: true,
      body: table([
        { label: t('标题 / 路径'), cell: (sub) => h('div', {},
          h('div', { class: 'cell-title' }, sub.title),
          h('div', { class: 'cell-sub mono' }, sub.relPath)) },
        { label: t('目标空间'), cell: (sub) => sub.spaceName ?? sub.spaceId },
        { label: t('提交人'), cell: (sub) => sub.userName ?? sub.userId },
        { label: t('大小'), cell: (sub) => bytes(sub.sizeBytes) },
        { label: t('状态'), cell: (sub) => {
          const [text, tone] = statusLabel[sub.status] ?? [sub.status, 'plain']
          return badge(text, tone)
        } },
        { label: t('提交时间'), cell: (sub) => timeCell(Date.parse(sub.createdAt)) },
        { label: '', className: 'right', cell: (sub) => h('div', { class: 'kb-row-actions' },
          button(t('预览'), { kind: 'small ghost', onclick: () => openPreviewDrawer({
            title: sub.title,
            relPath: sub.relPath,
            sizeBytes: sub.sizeBytes,
            mimeType: sub.mimeType,
            previewUrl: '/admin/api/kb/submissions/' + encodeURIComponent(sub.id) + '/preview',
            downloadUrl: '/admin/api/kb/submissions/' + encodeURIComponent(sub.id) + '/download',
          }) }),
          (sub.note || sub.reviewNote || sub.reviewedAt) && button(t('审核信息'), { kind: 'small ghost', onclick: () => openSubmissionDetailDialog(sub) }),
          writable && sub.status === 'pending' && button(t('审核'), { kind: 'small primary', onclick: () => openReviewDialog(sub, () => ctx.refresh()) })) },
      ], subRes.submissions ?? [], {
        emptyState: empty({ iconName: 'checkCircle', title: t('暂无匹配投稿'), text: t('员工从客户端右键共享的产出物会进入此列表等待审核') }),
      }),
    })
  }

  ctx.render([{ label: t('知识库') }], [
    pageHead({
      title: t('知识库'),
      actions: [
        switcher,
        writable && button(t('新建知识空间'), { kind: 'primary', iconName: 'plus', onclick: () => openCreateSpaceDialog((created) => { location.hash = '#/knowledge/' + encodeURIComponent(created.id) }) }),
      ],
    }),
    quotaCard,
    mainPanel,
  ])
}

async function collectDroppedFiles(dataTransfer) {
  const out = []
  const items = [...(dataTransfer?.items ?? [])]
  const readEntry = async (entry, prefix) => {
    if (!entry) return
    if (entry.isFile) {
      await new Promise((resolve) => {
        entry.file((file) => {
          if (!IGNORED_UPLOAD_NAMES.has(file.name.toLowerCase())) {
            out.push({ file, rel: prefix ? prefix + '/' + file.name : file.name })
          }
          resolve()
        }, () => resolve())
      })
      return
    }
    if (entry.isDirectory) {
      const reader = entry.createReader()
      const children = []
      for (;;) {
        const batch = await new Promise((resolve) => {
          reader.readEntries((entries) => resolve(entries), () => resolve([]))
        })
        if (!batch || batch.length === 0) break
        children.push(...batch)
      }
      const nextPrefix = prefix ? prefix + '/' + entry.name : entry.name
      for (const child of children) {
        await readEntry(child, nextPrefix)
      }
    }
  }
  const entries = items.map(item => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null)).filter(Boolean)
  if (entries.length > 0) {
    for (const entry of entries) await readEntry(entry, '')
    return out
  }
  for (const file of [...(dataTransfer?.files ?? [])]) {
    if (!IGNORED_UPLOAD_NAMES.has(file.name.toLowerCase())) {
      out.push({ file, rel: file.webkitRelativePath || file.name })
    }
  }
  return out
}

async function uploadBatchFiles(spaceId, fileItems, targetPrefix, onProgress, onDone) {
  const cleanPrefix = targetPrefix.trim().replace(/^\/+|\/+$/g, '')
  let uploaded = 0
  const failures = []
  let needsCommit = false
  try {
    for (let i = 0; i < fileItems.length; i += 1) {
      const { file, rel } = fileItems[i]
      onProgress?.(i, fileItems.length)
      const relPath = cleanPrefix ? cleanPrefix + '/' + rel : rel
      try {
        await apiBinary(
          'POST',
          '/admin/api/kb/spaces/' + encodeURIComponent(spaceId) + '/documents?batchCommit=0',
          file,
          'application/octet-stream',
          {
            'X-KB-Rel-Path': encodeURIComponent(relPath),
            'X-KB-Title': encodeURIComponent(file.name),
          },
        )
        uploaded += 1
        needsCommit = true
      } catch (error) {
        failures.push(`${rel}: ${error?.message || t('上传失败')}`)
      }
    }
  } finally {
    if (needsCommit) {
      await api('POST', '/admin/api/kb/spaces/' + encodeURIComponent(spaceId) + '/commit', {}).catch(() => {})
    }
    onProgress?.(fileItems.length, fileItems.length)
    if (uploaded > 0) onDone()
  }
  if (failures.length > 0) {
    toast(tf('已上传 {ok} 个，失败 {fail} 个：{detail}', { ok: uploaded, fail: failures.length, detail: failures.slice(0, 3).join('; ') }), 'bad')
  } else {
    toast(tf('已上传 {n} 个文档', { n: uploaded }))
  }
}

function openDocumentMetaDialog(doc, onDone) {
  openDialog({
    title: t('重命名 / 移动文档'),
    build: (close) => {
      const pathInput = h('input', { value: doc.relPath, class: 'mono' })
      const titleInput = h('input', { value: doc.title })
      const tagsInput = h('input', { value: (doc.tags ?? []).join(', '), placeholder: t('多个标签以逗号分隔') })
      return {
        body: [
          field(t('相对路径'), pathInput, t('支持调整目录前缀以实现移动')),
          field(t('显示标题'), titleInput),
          field(t('标签'), tagsInput),
        ],
        actions: [
          button(t('取消'), { onclick: () => close() }),
          button(t('保存'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
            await api('PATCH', '/admin/api/kb/documents/' + encodeURIComponent(doc.id), {
              relPath: pathInput.value.trim(),
              title: titleInput.value.trim(),
              tags: tagsInput.value.split(',').map(s => s.trim()).filter(Boolean),
              expectedVersion: doc.currentVersion,
            })
            toast(t('已更新文档信息'))
            close(true)
            onDone()
          }) }),
        ],
      }
    },
  })
}

async function openVersionsDrawer(doc, writable, onDone) {
  const detail = await api('GET', '/admin/api/kb/documents/' + encodeURIComponent(doc.id))
  openDialog({
    title: tf('版本历史：{title}', { title: doc.title }),
    wide: true,
    drawer: true,
    build: (close) => ({
      body: [
        h('div', { class: 'kb-preview-meta muted mono' }, detail.relPath),
        table([
          { label: t('版本'), cell: (v) => h('span', { class: 'mono' }, 'v' + String(v.version) + (v.version === detail.currentVersion ? ' · ' + t('当前') : '')) },
          { label: t('大小'), cell: (v) => bytes(v.sizeBytes) },
          { label: t('变更说明'), cell: (v) => v.changeNote || '—' },
          { label: t('时间'), cell: (v) => timeCell(v.createdAt) },
          { label: '', className: 'right', cell: (v) => writable && v.version !== detail.currentVersion && button(t('回滚到此版本'), { kind: 'small ghost', onclick: (event) => busy(event.currentTarget, async () => {
            await api('POST', '/admin/api/kb/documents/' + encodeURIComponent(doc.id) + '/rollback', {
              version: v.version,
              expectedVersion: detail.currentVersion,
            })
            toast(tf('已回滚至 v{n}', { n: v.version }))
            close(true)
            onDone()
          }) }) },
        ], detail.versions ?? []),
      ],
      actions: [button(t('关闭'), { onclick: () => close() })],
    }),
  })
}

export async function renderDetail(ctx, spaceId, rawTab = 'documents') {
  const tab = rawTab === 'permissions' || rawTab === 'settings' ? rawTab : 'documents'
  const [space, docs, departments, users, allProfiles] = await Promise.all([
    api('GET', '/admin/api/kb/spaces/' + encodeURIComponent(spaceId)),
    tab === 'documents' ? api('GET', '/admin/api/kb/spaces/' + encodeURIComponent(spaceId) + '/documents') : Promise.resolve([]),
    tab === 'permissions' ? api('GET', '/admin/api/departments').catch(() => []) : Promise.resolve([]),
    tab === 'permissions' ? api('GET', '/admin/api/users').catch(() => []) : Promise.resolve([]),
    tab === 'permissions' ? api('GET', '/admin/api/profiles').catch(() => []) : Promise.resolve([]),
  ])
  const writable = ctx.canWrite() && space.archivedAt === null
  const scope = '#/knowledge/' + encodeURIComponent(space.id)

  const navTabs = tabs([
    { id: 'documents', label: t('文档管理'), href: scope + '/documents', count: space.fileCount },
    { id: 'permissions', label: t('访问与维护权限'), href: scope + '/permissions' },
    { id: 'settings', label: t('空间设置'), href: scope + '/settings' },
  ], tab)

  let body
  if (tab === 'documents') {
    let selectedFolder = ''
    let searchText = ''
    const folders = buildFolderTree(docs)
    const folderListHost = h('div', { class: 'kb-folder-tree' })
    const docTableHost = h('div')
    const fileInput = h('input', { type: 'file', multiple: true, class: 'visually-hidden' })
    const dirInput = h('input', { type: 'file', multiple: true, class: 'visually-hidden' })
    dirInput.setAttribute('webkitdirectory', '')
    const prefixInput = h('input', { class: 'mono', placeholder: t('上传目标目录前缀（选填）'), value: selectedFolder })

    const drawFolders = () => {
      folderListHost.replaceChildren(
        ...folders.map(folder => h('div', { class: 'kb-folder-row' },
          h('button', {
            type: 'button',
            class: 'kb-folder-item' + (selectedFolder === folder ? ' active' : ''),
            onclick: () => { selectedFolder = folder; prefixInput.value = folder; drawFolders(); drawDocs() },
          }, icon('folder'), folder === '' ? t('根目录') : folder),
          writable && folder !== '' && h('span', { class: 'kb-folder-actions' },
            button(t('授权'), { kind: 'small ghost', onclick: () => void openFolderPermissionDialog(space, folder, ctx, () => ctx.refresh()) }),
            button(t('重命名'), { kind: 'small ghost', onclick: () => void openFolderRenameDialog(space, folder, () => ctx.refresh()) }),
          ),
        )),
      )
    }

    const drawDocs = () => {
      const q = searchText.trim().toLowerCase()
      const filtered = docs.filter((doc) => {
        if (selectedFolder !== '' && doc.relPath !== selectedFolder && !doc.relPath.startsWith(selectedFolder + '/')) return false
        if (q !== '' && !doc.relPath.toLowerCase().includes(q) && !doc.title.toLowerCase().includes(q)) return false
        return true
      })
      docTableHost.replaceChildren(table([
        { label: t('文档'), cell: (doc) => h('div', {},
          h('div', { class: 'cell-title' }, doc.title),
          h('div', { class: 'cell-sub mono' }, doc.relPath)) },
        { label: t('版本'), cell: (doc) => badge('v' + String(doc.currentVersion), 'plain') },
        { label: t('大小'), cell: (doc) => bytes(doc.sizeBytes) },
        { label: t('更新时间'), cell: (doc) => timeCell(doc.updatedAt) },
        { label: '', className: 'right', cell: (doc) => h('div', { class: 'kb-row-actions' },
          button(t('预览'), { kind: 'small ghost', onclick: () => openPreviewDrawer({
            title: doc.title,
            relPath: doc.relPath,
            sizeBytes: doc.sizeBytes,
            mimeType: doc.mimeType,
            previewUrl: '/admin/api/kb/documents/' + encodeURIComponent(doc.id) + '/preview',
            downloadUrl: '/admin/api/kb/documents/' + encodeURIComponent(doc.id) + '/download',
          }) }),
          h('a', { class: 'btn small ghost', href: '/admin/api/kb/documents/' + encodeURIComponent(doc.id) + '/download', download: fileNameOf(doc.relPath) }, t('下载')),
          button(t('版本'), { kind: 'small ghost', onclick: (event) => busy(event.currentTarget, () => openVersionsDrawer(doc, writable, () => ctx.refresh())) }),
          writable && button(t('编辑'), { kind: 'small ghost', onclick: () => openDocumentMetaDialog(doc, () => ctx.refresh()) }),
          writable && button(t('删除'), { kind: 'small ghost', onclick: (event) => busy(event.currentTarget, async () => {
            if (!await confirmAction({ title: tf('删除「{name}」？', { name: doc.title }), text: t('文档将进入软删除保留期，客户端下次同步时自动移除'), confirmLabel: t('删除') })) return
            await api('DELETE', '/admin/api/kb/documents/' + encodeURIComponent(doc.id) + '?expectedVersion=' + encodeURIComponent(String(doc.currentVersion)), undefined)
            toast(t('已删除文档'))
            ctx.refresh()
          }) })) },
      ], filtered, {
        emptyState: empty({
          iconName: 'book',
          title: t('当前目录暂无文档'),
          text: writable ? t('拖入文件或点击上方「上传文档」添加到此空间') : t('该目录暂无文档'),
        }),
      }))
    }

    let uploading = false
    const uploadStatus = h('span', { class: 'muted' })
    const triggerUpload = async (fileItems) => {
      if (!writable || uploading) return
      const valid = fileItems.filter(item => item.file && !IGNORED_UPLOAD_NAMES.has(item.file.name.toLowerCase()))
      if (valid.length === 0) {
        toast(t('没有可上传的文件'), 'bad')
        return
      }
      uploading = true
      try {
        await uploadBatchFiles(
          space.id,
          valid,
          prefixInput.value,
          (done, total) => {
            uploadStatus.textContent = done < total ? tf('正在上传 {done}/{total}…', { done: done + 1, total }) : ''
          },
          () => ctx.refresh(),
        )
      } catch (error) {
        toast(error.message || t('上传失败'), 'bad')
      } finally {
        uploading = false
        uploadStatus.textContent = ''
      }
    }
    fileInput.addEventListener('change', () => {
      const items = [...(fileInput.files ?? [])].map(file => ({ file, rel: file.name }))
      fileInput.value = ''
      void triggerUpload(items)
    })
    dirInput.addEventListener('change', () => {
      const items = [...(dirInput.files ?? [])].map(file => ({ file, rel: file.webkitRelativePath || file.name }))
      dirInput.value = ''
      void triggerUpload(items)
    })

    const dropZone = h('div', {
      class: 'kb-dropzone',
      ondragover: (event) => {
        if (!writable) return
        event.preventDefault()
        dropZone.classList.add('dragover')
      },
      ondragleave: () => { dropZone.classList.remove('dragover') },
      ondrop: (event) => {
        event.preventDefault()
        dropZone.classList.remove('dragover')
        if (!writable) return
        void collectDroppedFiles(event.dataTransfer).then(items => triggerUpload(items))
      },
    }, docTableHost)

    drawFolders()
    drawDocs()

    body = panel({
      title: t('文档列表'),
      actions: [
        searchBox(t('搜索文件名或路径'), (val) => { searchText = val; drawDocs() }),
        writable && button(t('新建目录前缀'), { kind: 'small ghost', iconName: 'plus', onclick: () => {
          openDialog({
            title: t('设置新目录前缀'),
            compact: true,
            build: (close) => {
              const input = h('input', { class: 'mono', placeholder: 'policy/2026' })
              return {
                body: [field(t('目录前缀'), input, t('空目录不单独落库，设置后上传文件时将自动归入该路径'))],
                actions: [
                  button(t('取消'), { onclick: () => close() }),
                  button(t('应用'), { kind: 'primary', onclick: () => {
                    const clean = input.value.trim().replace(/^\/+|\/+$/g, '')
                    if (clean !== '' && !folders.includes(clean)) folders.push(clean)
                    selectedFolder = clean
                    prefixInput.value = clean
                    drawFolders()
                    drawDocs()
                    close(true)
                  } }),
                ],
              }
            },
          })
        } }),
        writable && button(t('上传文件夹'), { kind: 'small', iconName: 'upload', onclick: () => dirInput.click() }),
        writable && button(t('上传文档'), { kind: 'small primary', iconName: 'upload', onclick: () => fileInput.click() }),
      ],
      body: [
        fileInput,
        dirInput,
        writable && h('div', { class: 'kb-upload-prefix' }, h('span', { class: 'muted' }, t('上传目标路径：')), prefixInput, uploadStatus),
        h('div', { class: 'kb-doc-layout' }, folderListHost, dropZone),
      ],
    })
  } else if (tab === 'permissions') {
    const activeUsers = users.filter(u => u.status === 'active')
    const userById = new Map(users.map(u => [u.id, u]))
    const depById = new Map(departments.map(d => [d.id, d]))
    const existing = space.permissions ?? []
    const rootRules = existing.filter(rule => (rule.pathPrefix ?? '') === '')
    const extraSelected = existing
      .filter(p => p.targetType === 'user' && userById.has(p.targetId) && userById.get(p.targetId).status !== 'active')
      .map(p => {
        const u = userById.get(p.targetId)
        return { type: 'user', id: p.targetId, label: u.name + (u.email ? ` (${u.email})` : '') }
      })
    const maintainSelected = rootRules
      .filter(p => p.permission === 'maintain')
      .map(p => ({ type: p.targetType, id: p.targetType === 'tenant' ? '' : p.targetId }))
    const readSelected = rootRules
      .filter(p => p.permission === 'read')
      .map(p => ({ type: p.targetType, id: p.targetType === 'tenant' ? '' : p.targetId }))
    const linkedProfiles = (space.profileIds ?? []).map(pid => allProfiles.find(p => p.id === pid)?.name ?? pid)

    const formatRuleLabel = (rule) => {
      if (rule.targetType === 'tenant') return t('全员')
      if (rule.targetType === 'department') return `${t('部门')}: ${depById.get(rule.targetId)?.name ?? rule.targetId}`
      const u = userById.get(rule.targetId)
      return `${t('成员')}: ${u ? u.name : rule.targetId}`
    }

    if (!writable) {
      body = [
        callout('info', tf('已授予有效触达总人数：{n} 人', { n: full(space.reachCount ?? 0) })),
        linkedProfiles.length > 0 && callout('info', tf('该空间同时被以下场景包关联（命中成员自动获得访问与自动同步权限）：{names}', { names: linkedProfiles.join('、') })),
        panel({
          title: t('访问与维护权限'),
          body: existing.length === 0
            ? h('p', { class: 'muted' }, t('尚未配置任何授权规则'))
            : table([
              { label: t('授权对象'), cell: (rule) => formatRuleLabel(rule) },
              { label: t('权限级别'), cell: (rule) => badge(rule.permission === 'maintain' ? t('维护权限') : t('访问权限'), rule.permission === 'maintain' ? 'accent plain' : 'plain') },
            ], existing),
        }),
      ]
    } else {
      const maintainPicker = orgTreePicker({
        orgName: orgDisplayName(ctx.me.organization.name),
        departments,
        users: activeUsers,
        extraSelected,
        mode: 'multi',
        allowTenant: false,
        allowDepartment: true,
        allowUser: true,
        selected: maintainSelected,
        showSelectedPane: true,
        showInheritance: true,
        onChange: () => {},
      })
      const readPicker = orgTreePicker({
        orgName: orgDisplayName(ctx.me.organization.name),
        departments,
        users: activeUsers,
        extraSelected,
        mode: 'multi',
        allowTenant: true,
        allowDepartment: true,
        allowUser: true,
        selected: readSelected,
        showSelectedPane: true,
        showInheritance: true,
        onChange: () => {},
      })

      body = [
        callout('info', tf('已授予有效触达总人数：{n} 人', { n: full(space.reachCount ?? 0) })),
        linkedProfiles.length > 0 && callout('info', tf('该空间同时被以下场景包关联（命中成员自动获得访问与自动同步权限）：{names}', { names: linkedProfiles.join('、') })),
        panel({
          title: t('维护权限（部门 / 成员）'),
          description: t('可上传、覆盖、移动、删除本空间文档，并审核提交至本空间的员工共享投稿'),
          body: maintainPicker.element,
        }),
        panel({
          title: t('访问权限（全员 / 部门 / 成员）'),
          description: t('可同步、预览与在对话中引用本空间文档；空间允许投稿时可提交共享审核'),
          actions: [button(t('保存权限设置'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
            const rules = [
              ...maintainPicker.getSelected().map(item => ({ targetType: item.type, targetId: item.id, permission: 'maintain' })),
              ...readPicker.getSelected().map(item => ({ targetType: item.type, targetId: item.id, permission: 'read' })),
            ]
            await api('PUT', '/admin/api/kb/spaces/' + encodeURIComponent(space.id) + '/permissions', { pathPrefix: '', permissions: rules })
            toast(t('已保存权限设置，在线设备将自动同步'))
            ctx.refresh()
          }) })],
          body: readPicker.element,
        }),
        existing.some(rule => (rule.pathPrefix ?? '') !== '') && panel({
          title: t('子目录专项授权'),
          body: table([
            { label: t('文件夹前缀'), cell: rule => h('span', { class: 'mono' }, rule.pathPrefix) },
            { label: t('授权对象'), cell: rule => formatRuleLabel(rule) },
            { label: t('权限级别'), cell: rule => badge(rule.permission === 'maintain' ? t('维护权限') : t('访问权限'), rule.permission === 'maintain' ? 'accent plain' : 'plain') },
            { label: '', className: 'right', cell: rule => button(t('编辑'), { kind: 'small ghost', onclick: () => void openFolderPermissionDialog(space, rule.pathPrefix, ctx, () => ctx.refresh()) }) },
          ], existing.filter(rule => (rule.pathPrefix ?? '') !== '')),
        }),
      ]
    }
  } else {
    const nameInput = h('input', { value: space.name, disabled: !writable, maxlength: 120 })
    const descInput = h('textarea', { value: space.description ?? '', disabled: !writable, rows: 3, maxlength: 500 })
    const syncSel = select([
      ['auto', t('自动同步')],
      ['optional', t('员工自选')],
    ], space.syncPolicy, () => {}, t('默认同步策略'))
    if (!writable) syncSel.disabled = true
    const contribCheck = h('input', { type: 'checkbox', checked: space.allowContributions, disabled: !writable })
    body = [
      panel({
        title: t('基础设置'),
        actions: writable ? [button(t('保存设置'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
          await api('PATCH', '/admin/api/kb/spaces/' + encodeURIComponent(space.id), {
            name: nameInput.value.trim(),
            description: descInput.value.trim(),
            syncPolicy: syncSel.value,
            allowContributions: contribCheck.checked,
          })
          toast(t('已保存空间设置'))
          ctx.refresh()
        }) })] : [],
        body: [
          field(t('空间名称'), nameInput),
          field(t('空间标识（slug）'), h('div', { class: 'mono muted' }, space.slug)),
          field(t('简介'), descInput),
          field(t('默认同步策略'), syncSel, t('切换为自动同步将清理该空间的员工自选订阅记录')),
          h('label', { class: 'check-inline' }, contribCheck, t('允许获授权成员提交文档共享审核')),
        ],
      }),
      ctx.canWrite() && panel({
        title: space.archivedAt === null ? t('归档空间') : t('恢复空间'),
        description: space.archivedAt === null
          ? t('归档后空间停止分发但保留历史记录；若被活跃场景包引用需先解除关联')
          : t('恢复后该空间将重新参与权限分发与客户端同步'),
        body: space.archivedAt === null
          ? button(t('归档空间'), { kind: 'danger-outline', onclick: (event) => busy(event.currentTarget, async () => {
            if (!await confirmAction({ title: tf('归档「{name}」？', { name: space.name }), text: t('归档后客户端下次同步将移除该空间本地副本'), confirmLabel: t('归档') })) return
            try {
              await api('POST', '/admin/api/kb/spaces/' + encodeURIComponent(space.id) + '/archive', {})
              toast(t('已归档知识空间'))
              ctx.refresh()
            } catch (error) {
              if (error.code === 'kb_space_in_use' && Array.isArray(error.profiles) && error.profiles.length > 0) {
                const names = error.profiles.map(p => (typeof p === 'object' && p !== null ? (p.name ?? p.id) : String(p)))
                toast(tf('无法归档：仍被场景包引用（{profiles}）', { profiles: names.join(', ') }), 'bad')
                return
              }
              throw error
            }
          }) })
          : button(t('恢复空间'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
            await api('POST', '/admin/api/kb/spaces/' + encodeURIComponent(space.id) + '/restore', {})
            toast(t('已恢复知识空间'))
            ctx.refresh()
          }) }),
      }),
    ]
  }

  ctx.render([{ label: t('知识库'), href: '#/knowledge' }, { label: space.name }], [
    pageHead({
      title: space.name,
      badges: [
        badge(space.slug, 'plain'),
        badge(space.syncPolicy === 'auto' ? t('自动同步') : t('员工自选'), space.syncPolicy === 'auto' ? 'accent plain' : 'plain'),
        space.archivedAt !== null && badge(t('已归档'), 'warn plain'),
      ].filter(Boolean),
    }),
    navTabs,
    body,
  ])
}
