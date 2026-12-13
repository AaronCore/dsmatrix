// Skill library: the organisation's skills, installed for everyone or chosen by each person in the client.
import { lang, t, tf } from './i18n.js'
import { api } from './api.js'
import { full } from './format.js'
import { presetDescription, presetSourceLabel, presetTitle } from './page-scene-packs.js'
import { SCENE_CATEGORIES } from './scene-packs.js'
import {
  badge, busy, button, callout, cardGrid, confirmAction, empty, field, h, icon, openDialog, pageHead, panel, resourceCard, safeHttpUrl, searchBox, setFieldError, timeCell, toast,
} from './ui.js'

export const DISTRIBUTION = {
  profile: { label: t('按场景包下发'), help: t('保存在 Skill 库中，仅下发给引用它的场景包，修改后自动同步') },
  everyone: { label: t('全员下发'), help: t('自动安装到每位员工的电脑，员工不可移除') },
  optional: { label: t('员工自选'), help: t('员工可在客户端「企业工作台 → 公司 Skill」中按需安装') },
}

const SKILL_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/

function starter(id, title) {
  return lang === 'en'
    ? '---\nname: ' + id + '\ndescription: One sentence on when to use this skill\n---\n\n# ' + title + '\n\n'
    : '---\nname: ' + id + '\ndescription: 一句话说明什么时候用它\n---\n\n# ' + title + '\n\n'
}

export async function renderList(ctx) {
  const [skills, profiles, office, presetCatalog, submissions] = await Promise.all([
    api('GET', '/admin/api/skills'),
    api('GET', '/admin/api/profiles'),
    api('GET', '/admin/api/office-skills'),
    api('GET', '/admin/api/preset-skills').catch(() => ({ skills: [] })),
    api('GET', '/admin/api/skill-submissions').catch(() => []),
  ])
  const writable = ctx.canWrite()
  const pendingSubmissions = (submissions ?? []).filter(item => item.status === 'pending')
  const tab = ctx.query?.get('tab') === 'submissions' ? 'submissions' : 'library'
  const usedIn = new Map()
  for (const profile of profiles) {
    const ids = new Set([
      ...(profile.spec?.skillLibrary ?? []),
      ...(profile.spec?.skills ?? []).map(skill => skill.name),
    ])
    for (const skillId of ids) {
      if (!usedIn.has(skillId)) usedIn.set(skillId, [])
      usedIn.get(skillId).push(profile)
    }
  }

  const missingOffice = office.skills.filter(item => item.status === 'missing')
  const customizedOffice = office.skills.filter(item => item.status === 'customized')
  const officeStatus = {
    missing: [t('未启用'), 'plain'],
    installed: [t('已启用'), 'ok'],
    customized: [t('同名自定义'), 'warn'],
  }
  let officePanel = null
  if (missingOffice.length > 0 || customizedOffice.length > 0) {
    const seed = missingOffice.length > 0 && writable
      ? button(tf('启用 {n} 个办公 Skill', { n: missingOffice.length }), { kind: 'primary', iconName: 'plus', onclick: () => busy(seed, async () => {
        const names = missingOffice.map(item => item.title).join('、')
        const confirmed = await confirmAction({
          title: t('启用内置办公安全核心包？'),
          text: tf('将把 {names} 以「全员下发」写入 Skill 库。已有同名 Skill 会保留，不会被覆盖；在线设备将在下次同步后自动安装。', { names }),
          confirmLabel: t('启用'),
          danger: false,
        })
        if (!confirmed) return
        const result = await api('POST', '/admin/api/office-skills/seed')
        toast(result.created.length > 0
          ? tf('已启用 {n} 个办公 Skill，在线设备将自动同步', { n: result.created.length })
          : t('没有可启用的缺失办公 Skill'))
        ctx.refresh()
      }) })
      : null
    const snapshotUrl = safeHttpUrl(office.source.repository + '/tree/' + office.source.commit)
    officePanel = panel({
      title: t('内置办公安全核心包'),
      description: tf('Anthropic 官方 Word、Excel、PowerPoint、PDF Skill，快照固定到上游提交 {commit} 并随服务端分发；启用时只创建缺失项，不覆盖同名 Skill。Skill 内脚本以文本下发，实际执行仍受场景包工具权限约束。', { commit: office.source.commit.slice(0, 8) }),
      actions: seed === null ? [] : [seed],
      body: [
        customizedOffice.length > 0 && callout('warn', tf('以下同名 Skill 已存在且与内置快照或默认分发设置不同，seed 不会覆盖：{names}', { names: customizedOffice.map(item => item.id).join('、') })),
        h('div', { class: 'state-grid' }, office.skills.map(item => h('div', { class: 'state-card' },
          h('div', { class: 'state-card-head' }, item.title, badge(officeStatus[item.status][0], officeStatus[item.status][1])),
          h('p', { class: 'muted' }, item.description),
          h('p', { class: 'muted' }, h('span', { class: 'mono' }, item.id), ' · ', tf('{n} 个文件', { n: full(item.fileCount) }),
            item.currentDistribution !== undefined && item.currentDistribution !== item.distribution && ' · ' + tf('当前：{distribution}', { distribution: DISTRIBUTION[item.currentDistribution]?.label ?? item.currentDistribution })),
        ))),
        h('p', { class: 'muted' },
          snapshotUrl && h('a', { href: snapshotUrl, target: '_blank', rel: 'noreferrer' }, t('查看上游快照')),
          snapshotUrl && ' · ',
          tf('许可证：{license}', { license: office.source.license }), ' · ', h('span', { class: 'mono' }, office.catalogVersion)),
      ],
    })
  }

  const hasPresetLibrary = (presetCatalog?.skills?.length ?? 0) > 0
  const tabBar = h('div', { class: 'filters' },
    h('div', { class: 'segmented', role: 'group', 'aria-label': t('Skill 视图') },
      h('a', { href: '#/skills', class: tab === 'library' ? 'active' : null, 'aria-current': tab === 'library' ? 'true' : null }, t('公司 Skill 库')),
      h('a', { href: '#/skills?tab=submissions', class: tab === 'submissions' ? 'active' : null, 'aria-current': tab === 'submissions' ? 'true' : null },
        t('员工投稿审核'),
        pendingSubmissions.length > 0 && [' ', badge(String(pendingSubmissions.length), 'warn')])))

  const submissionStatus = {
    pending: [t('待审核'), 'warn'],
    approved: [t('已上架'), 'ok'],
    rejected: [t('已驳回'), 'bad'],
  }

  const submissionsPanel = panel({
    title: t('员工 Skill 投稿'),
    description: t('员工可在客户端「企业工作台 → 公司 Skill」将打磨好的工作流提交审核，通过后即可发布到公司 Skill 库'),
    body: (submissions ?? []).length === 0
      ? empty({
          iconName: 'book',
          title: t('暂无员工投稿'),
          text: t('员工提交 Skill 分享申请后将显示在此处，供管理员预览 SKILL.md 并审核上架或驳回'),
        })
      : cardGrid(submissions, item => resourceCard({
          leading: h('span', { class: 'plugin-icon letter' }, icon('book')),
          title: item.title,
          titleExtras: [badge(submissionStatus[item.status]?.[0] ?? item.status, submissionStatus[item.status]?.[1] ?? 'plain')],
          subtitle: h('span', { class: 'mono' }, item.skillId),
          description: item.description || item.note || '',
          meta: [
            { label: t('投稿人'), value: item.userName || item.userId },
            { label: t('提交时间'), value: timeCell(item.createdAt) },
            item.reviewNote && { label: t('审核备注'), value: item.reviewNote },
          ].filter(Boolean),
          onclick: () => reviewSubmissionDialog(ctx, item, writable),
        })),
  })

  ctx.render([{ label: t('Skill 库') }], [
    pageHead({
      title: t('Skill 库'),
      actions: writable && skills.length > 0
        ? [
            hasPresetLibrary && button(t('从预置库导入'), { iconName: 'layers', onclick: () => presetCatalogDialog(ctx, presetCatalog) }),
            button(t('新建 Skill'), { kind: 'primary', iconName: 'plus', onclick: () => { location.hash = '#/skills/new' } }),
          ].filter(Boolean)
        : [],
    }),
    tabBar,
    tab === 'submissions' ? submissionsPanel : officePanel,
    tab === 'library' && panel({
      body: cardGrid(skills, skill => resourceCard({
        leading: h('span', { class: 'plugin-icon letter' }, icon('book')),
        title: skill.title,
        titleExtras: [badge(DISTRIBUTION[skill.distribution].label, 'plain')],
        subtitle: h('span', { class: 'mono' }, skill.id),
        description: skill.description,
        meta: [
          { label: t('安装范围'), value: skill.distribution === 'everyone' ? t('全员') : skill.distribution === 'profile' ? t('按场景包') : tf('{n} 人', { n: full(skill.subscribers) }) },
          { label: t('文件'), value: tf('{n} 个', { n: full(skill.files.length) }) },
          { label: t('场景包'), value: (usedIn.get(skill.id)?.length ?? 0) === 0
            ? '—'
            : usedIn.get(skill.id).map((profile, index) => [index > 0 && '、', h('a', { href: '#/profiles/' + profile.id }, profile.name)]) },
          { label: t('更新时间'), value: [h('span', { class: 'num' }, 'v' + String(skill.version)), lang === 'en' ? ', ' : '，', timeCell(skill.updatedAt)] },
        ],
        onclick: () => { location.hash = '#/skills/' + encodeURIComponent(skill.id) },
      }), {
        emptyState: empty({
          iconName: 'book',
          title: t('暂无 Skill'),
          text: t('将团队规范与工作流写成 SKILL.md，或从开源预置库一键导入，按全员、场景包或员工自选方式分发'),
          action: writable && h('div', { class: 'title-line' },
            hasPresetLibrary && button(t('从预置库导入'), { kind: 'primary', iconName: 'layers', onclick: () => presetCatalogDialog(ctx, presetCatalog) }),
            button(t('新建 Skill'), { kind: hasPresetLibrary ? '' : 'primary', iconName: 'plus', onclick: () => { location.hash = '#/skills/new' } })),
        }),
      }),
    }),
  ].filter(Boolean))
}

function reviewSubmissionDialog(ctx, item, writable) {
  let distribution = 'optional'
  const noteInput = h('input', { type: 'text', placeholder: t('可选：填写给投稿员工的审核说明'), value: item.reviewNote ?? '' })
  const distSelect = h('select', {
    onchange: (event) => { distribution = event.target.value },
  },
  h('option', { value: 'optional', selected: true }, DISTRIBUTION.optional.label),
  h('option', { value: 'everyone' }, DISTRIBUTION.everyone.label),
  h('option', { value: 'profile' }, DISTRIBUTION.profile.label))
  const filesMap = item.files && typeof item.files === 'object' ? item.files : {}
  const skillContent = typeof filesMap['SKILL.md'] === 'string'
    ? filesMap['SKILL.md']
    : (Object.values(filesMap).find(val => typeof val === 'string') ?? '')

  return openDialog({
    title: item.title,
    wide: true,
    build: (close) => {
      const submitApprove = async (overwrite = false) => {
        await api('POST', '/admin/api/skill-submissions/' + encodeURIComponent(item.id) + '/approve', {
          distribution,
          reviewNote: noteInput.value.trim() || undefined,
          ...overwrite && { overwrite: true },
        })
        toast(t('已审核通过并发布到公司 Skill 库'))
        close(true)
        ctx.refresh()
      }
      const approveBtn = button(t('审核通过并上架'), {
        kind: 'primary',
        iconName: 'check',
        onclick: () => busy(approveBtn, async () => {
          try {
            await submitApprove(false)
          } catch (error) {
            if (error?.code === 'skill_already_exists') {
              const confirmed = await confirmAction({
                title: t('覆盖已有同名 Skill？'),
                text: tf('公司 Skill 库中已存在标识为「{id}」的 Skill。继续审核通过将替换其文件内容并按当前所选方式分发，是否覆盖？', { id: item.skillId }),
                confirmLabel: t('确认覆盖并上架'),
              })
              if (!confirmed) return
              await submitApprove(true)
              return
            }
            throw error
          }
        }),
      })
      const rejectBtn = button(t('驳回投稿'), {
        kind: 'danger',
        onclick: () => busy(rejectBtn, async () => {
          await api('POST', '/admin/api/skill-submissions/' + encodeURIComponent(item.id) + '/reject', {
            reviewNote: noteInput.value.trim() || undefined,
          })
          toast(t('已驳回该 Skill 投稿'))
          close(true)
          ctx.refresh()
        }),
      })
      return {
        body: [
          h('dl', { class: 'props' },
            h('dt', {}, t('Skill 标识')), h('dd', { class: 'mono' }, item.skillId),
            h('dt', {}, t('投稿人')), h('dd', {}, item.userName || item.userId),
            h('dt', {}, t('提交时间')), h('dd', {}, timeCell(item.createdAt)),
            item.description && [h('dt', {}, t('简介')), h('dd', {}, item.description)],
            item.note && [h('dt', {}, t('投稿说明')), h('dd', {}, item.note)],
            item.status !== 'pending' && item.reviewerName && [h('dt', {}, t('审核人')), h('dd', {}, item.reviewerName === 'bootstrap' ? t('初始管理员') : item.reviewerName)],
            item.status !== 'pending' && item.reviewedAt && [h('dt', {}, t('审核时间')), h('dd', {}, timeCell(item.reviewedAt))],
            item.status !== 'pending' && item.reviewNote && [h('dt', {}, t('审核备注')), h('dd', {}, item.reviewNote)]),
          h('h4', {}, 'SKILL.md'),
          h('pre', { class: 'code notice-text' }, skillContent),
          writable && item.status === 'pending' && field(t('上架分发方式'), distSelect, t('审核通过后将以此分发方式发布到公司 Skill 库')),
          writable && item.status === 'pending' && field(t('审核备注（可选）'), noteInput),
        ].filter(Boolean),
        actions: writable && item.status === 'pending'
          ? [button(t('关闭'), { onclick: () => close() }), rejectBtn, approveBtn]
          : [button(t('关闭'), { onclick: () => close() })],
      }
    },
  })
}

async function previewPresetSkillDialog(item) {
  const title = presetTitle(item)
  const desc = presetDescription(item)
  const upstreamUrl = safeHttpUrl(item.upstream?.url)
  const pre = h('pre', { class: 'code notice-text' }, t('正在加载…'))
  const fileList = h('p', { class: 'muted' }, tf('共 {n} 个文件', { n: full(item.fileCount) }))
  void api('GET', '/admin/api/preset-skills/' + encodeURIComponent(item.id) + '?preview=1')
    .then((detail) => {
      pre.textContent = detail.files?.['SKILL.md'] ?? ''
      const names = detail.fileNames ?? Object.keys(detail.files ?? {})
      fileList.textContent = tf('共 {n} 个文件：{files}', { n: names.length, files: names.slice(0, 8).join('、') + (names.length > 8 ? '…' : '') })
    })
    .catch(() => {
      pre.textContent = t('加载 Skill 预览失败')
    })
  return openDialog({
    title,
    drawer: true,
    build: (close) => ({
      body: [
        h('div', { class: 'title-line' },
          h('span', { class: 'mono muted' }, item.id),
          badge(presetSourceLabel(item), 'plain')),
        desc && h('p', { class: 'muted' }, desc),
        h('div', { class: 'title-line' },
          fileList,
          upstreamUrl && h('a', { href: upstreamUrl, target: '_blank', rel: 'noreferrer' }, t('查看来源 ↗'))),
        pre,
      ].filter(Boolean),
      actions: [button(t('关闭'), { onclick: () => close() })],
    }),
  })
}

function presetCatalogDialog(ctx, presetCatalog) {
  const allSkills = presetCatalog?.skills ?? []
  const selected = new Set()
  let distribution = 'profile'
  let query = ''
  let category = 'all'

  return openDialog({
    title: t('从预置库导入 Skill'),
    wide: true,
    isDirty: () => selected.size > 0,
    build: (close) => {
      const listHost = h('div', { class: 'preset-picker-list' })
      const catsHost = h('div', { class: 'preset-picker-cats' })
      const distHost = h('div')
      const importBtn = button(t('导入所选 Skill'), {
        kind: 'primary',
        disabled: true,
        onclick: async () => {
          if (selected.size === 0) return
          try {
            await busy(importBtn, async () => {
              const result = await api('POST', '/admin/api/preset-skills/seed', { ids: [...selected], distribution })
              const createdCount = result.created?.length ?? 0
              toast(createdCount > 0
                ? tf('已导入 {n} 个预置 Skill 到 Skill 库', { n: createdCount })
                : t('所选 Skill 在库中均已存在，未覆盖'))
              close(true)
              ctx.refresh()
            })
          } finally {
            updateBtn()
          }
        },
      })

      const updateBtn = () => {
        importBtn.disabled = selected.size === 0
        importBtn.textContent = selected.size === 0 ? t('导入所选 Skill') : tf('导入 {n} 个 Skill', { n: selected.size })
      }

      const drawCats = () => {
        const items = [{ id: 'all', label: t('全部') }, ...SCENE_CATEGORIES.map(c => ({ id: c.id, label: t(c.label) }))]
        catsHost.replaceChildren(...items.map(c => button(c.label, {
          kind: category === c.id ? 'small primary' : 'small ghost',
          onclick: () => { category = c.id; drawCats(); drawList() },
        })))
      }

      const drawDist = () => {
        distHost.replaceChildren(h('div', { class: 'checks three' }, Object.entries(DISTRIBUTION).map(([value, info]) => h('label', { class: 'check' + (distribution === value ? ' on' : '') },
          h('input', { type: 'radio', name: 'preset-dist', checked: distribution === value, onchange: () => { distribution = value; drawDist() } }),
          h('div', {}, h('div', { class: 'check-title' }, info.label), h('div', { class: 'check-desc' }, info.help))))))
      }

      const drawList = () => {
        const q = query.trim().toLowerCase()
        const matched = allSkills.filter((item) => {
          if (category !== 'all' && item.category !== category) return false
          if (q === '') return true
          return item.id.toLowerCase().includes(q)
            || item.title.toLowerCase().includes(q)
            || (item.description ?? '').toLowerCase().includes(q)
            || (item.titleEn ?? '').toLowerCase().includes(q)
            || (item.descriptionEn ?? '').toLowerCase().includes(q)
        })
        if (matched.length === 0) {
          listHost.replaceChildren(h('p', { class: 'muted' }, t('没有匹配的预置 Skill')))
          return
        }
        listHost.replaceChildren(h('div', { class: 'checks' }, matched.map((item) => {
          const exists = item.status !== 'missing'
          const on = selected.has(item.id)
          const title = presetTitle(item)
          const desc = presetDescription(item)
          return h('div', { class: 'check preset-card' + (on ? ' on' : '') + (exists ? ' disabled' : '') },
            h('label', { class: 'preset-card-main' },
              h('input', {
                type: 'checkbox',
                checked: on || exists,
                disabled: exists,
                onchange: (event) => {
                  if (event.target.checked) selected.add(item.id); else selected.delete(item.id)
                  event.target.closest('.preset-card').classList.toggle('on', event.target.checked)
                  updateBtn()
                },
              }),
              h('div', { class: 'preset-card-body' },
                h('div', { class: 'preset-card-title' },
                  title,
                  item.status === 'installed' && badge(t('已入库'), 'ok'),
                  item.status === 'customized' && badge(t('同名自定义'), 'warn')),
                h('div', { class: 'preset-card-desc', title: desc }, desc))),
            h('div', { class: 'preset-card-foot' },
              h('div', { class: 'preset-card-meta' },
                h('span', { class: 'mono preset-card-id', title: item.id }, item.id),
                badge(presetSourceLabel(item), 'plain'),
                h('span', {}, tf('{n} 个文件', { n: full(item.fileCount) }))),
              button(t('预览'), { kind: 'small ghost', onclick: () => void previewPresetSkillDialog(item) })))
        })))
      }

      const searchBar = h('div', { class: 'preset-picker-bar' },
        searchBox(t('搜索预置 Skill（名称、ID、简介）'), (value) => { query = value; drawList() }))
      drawCats()
      drawDist()
      drawList()
      updateBtn()
      return {
        body: [
          h('p', { class: 'muted' }, t('精选官方开源办公 IM 联动（飞书/钉钉/企业微信）及 skills.sh 高星开源岗位 Skill，导入后可按场景包、全员或员工自选分发；已有同名 Skill 不会被覆盖。')),
          searchBar,
          catsHost,
          listHost,
          field(t('导入后的下发方式'), distHost),
        ],
        actions: [button(t('取消'), { onclick: () => close() }), importBtn],
      }
    },
  })
}

export async function renderDetail(ctx, rawId) {
  const id = decodeURIComponent(rawId)
  const creating = id === 'new'
  const [skill, users] = await Promise.all([creating ? Promise.resolve(null) : api('GET', '/admin/api/skills/' + encodeURIComponent(id)), api('GET', '/admin/api/users')])
  const writable = ctx.canWrite()
  const people = new Map(users.map(user => [user.id, user.name]))
  const draft = skill
    ? { id: skill.id, title: skill.title, description: skill.description ?? '', distribution: skill.distribution, files: { ...skill.files } }
    : { id: '', title: '', description: '', distribution: 'optional', files: { 'SKILL.md': '' } }
  let current = 'SKILL.md'
  let touchedStarter = !creating
  let idEditedManually = !creating

  const host = h('div')
  const titleError = h('div', { class: 'error', role: 'alert' })
  const idError = h('div', { class: 'error', role: 'alert' })
  let titleInput = null
  let idInput = null
  const changed = () => ctx.setDirty(true)
  const save = button(creating ? t('新建') : t('保存'), { kind: 'primary', disabled: !writable, onclick: () => busy(save, async () => {
    const target = creating ? draft.id.trim() : skill.id
    let firstInvalid = null
    if (setFieldError(titleInput, titleError, draft.title.trim() === '' ? t('请填写名称') : '')) firstInvalid ??= titleInput
    if (creating && setFieldError(idInput, idError, !SKILL_ID.test(target) ? t('Skill ID 只能包含小写字母、数字和 . _ -，且以字母或数字开头') : '')) firstInvalid ??= idInput
    if (firstInvalid) { firstInvalid.focus(); return }
    const saved = await api('PUT', '/admin/api/skills/' + encodeURIComponent(target), {
      title: draft.title.trim(), description: draft.description, distribution: draft.distribution, files: draft.files,
      ...creating && { createOnly: true },
    }).catch(error => {
      if (error.code !== 'skill_id_taken') throw error
      setFieldError(idInput, idError, error.message)
      idInput.focus()
      return null
    })
    if (saved === null) return
    ctx.setDirty(false)
    toast(creating
      ? draft.distribution === 'everyone'
        ? t('已新建 Skill，在线设备将自动同步')
        : draft.distribution === 'profile'
          ? t('已新建 Skill，可在场景包的「插件、Skill 与 MCP」页签中引用下发')
          : t('已新建 Skill，员工可在客户端「设置 → 公司 Skill」中按需安装')
      : tf('已保存，当前版本 v{n}', { n: saved.version }))
    if (creating) location.hash = '#/skills/' + encodeURIComponent(saved.id)
    else ctx.refresh()
  }) })
  const remove = () => busy(null, async () => {
    const copies = (await api('GET', '/admin/api/profiles')).filter(profile => (profile.spec?.skills ?? []).some(item => item.name === skill.id))
    const text = copies.length > 0
      ? tf('删除后，所有引用此 Skill 的场景包将停止下发。以下场景包仍保留历史内嵌副本，如需彻底停用请单独移除：{profiles}', { profiles: copies.map(profile => profile.name).join('、') })
      : t('删除后，员工设备与引用此 Skill 的场景包将在下次同步时移除该 Skill')
    if (!await confirmAction({ title: tf('删除 Skill「{name}」？', { name: skill.title }), text, confirmLabel: t('删除') })) return
    await api('DELETE', '/admin/api/skills/' + encodeURIComponent(skill.id))
    ctx.setDirty(false)
    toast(t('已删除 Skill'))
    location.hash = '#/skills'
  })
  const addFile = async () => {
    const input = h('input', { autocomplete: 'off', placeholder: 'reference/checklist.md' })
    const error = h('div', { class: 'error', role: 'alert' })
    const path = await openDialog({
      title: t('添加文件'),
      isDirty: () => input.value.trim() !== '',
      build: (close) => {
        const save = button(t('添加'), { kind: 'primary', onclick: () => {
          const value = input.value.trim()
          if (!/^[\w./ -]{1,200}$/.test(value) || value.startsWith('/') || value.split('/').some(part => part === '' || part === '.' || part === '..')) {
            error.textContent = t('请填写 Skill 目录内的相对路径')
            input.focus()
            return
          }
          close(value)
        } })
        input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); save.click() } })
        return {
          body: [field(t('文件路径'), input, t('SKILL.md 之外的参考文档，模型会在需要时查阅；填写相对路径'), error)],
          actions: [button(t('取消'), { onclick: () => close() }), save],
        }
      },
    })
    if (path === undefined) return
    if (Object.hasOwn(draft.files, path)) { current = path; draw(); return }
    draft.files[path] = ''
    current = path
    changed()
    draw()
  }

  /** name/description from the SKILL.md frontmatter, and the first heading for a title. */
  const frontmatter = (content) => {
    const out = {}
    const block = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)
    if (block !== null) {
      for (const line of block[1].split('\n')) {
        const pair = line.match(/^(\w[\w-]*):\s*(.*)$/)
        if (pair) out[pair[1]] = pair[2].trim()
      }
    }
    const heading = content.match(/^#\s+(.+)$/m)
    if (heading !== null) out.heading = heading[1].trim()
    return out
  }

  const importFiles = async (list, asSkillMd = false) => {
    const files = [...list]
    if (files.length === 0) return
    let added = 0
    let importedSkillMd = false
    const skipped = []
    for (const file of files) {
      // Folder picks carry "root/sub/file"; the skill root is that first segment's child.
      const relative = asSkillMd ? 'SKILL.md' : file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name
      // ASCII-only is the protocol's rule for skill paths (the server refuses
      // anything else), so a Chinese folder name can only be skipped — say so.
      if (relative === '' || !/^[\w./ -]{1,200}$/.test(relative) || relative.split('/').some(part => part === '' || part === '.' || part === '..')) {
        skipped.push((relative === '' ? file.name : relative) + ' ' + t('（路径只能包含字母、数字和 . _ - /，跳过）'))
        continue
      }
      if (file.size > 512 * 1024) { skipped.push(relative + ' ' + t('（超过 512 KB，跳过）')); continue }
      const text = await file.text()
      if (text.includes('\0')) { skipped.push(relative + ' ' + t('（二进制文件，跳过）')); continue }
      // Never drop edits silently: a path already in the editor stays as it is.
      // Exceptions: the untouched starter SKILL.md, and a deliberate single-file
      // SKILL.md import — replacing it is the point of both.
      const deliberateReplace = relative === 'SKILL.md' && (asSkillMd || !touchedStarter)
      if (Object.hasOwn(draft.files, relative) && !deliberateReplace) { skipped.push(relative + ' ' + t('（已存在，跳过）')); continue }
      draft.files[relative] = text
      if (relative === 'SKILL.md') importedSkillMd = true
      added += 1
    }
    if (added === 0) {
      toast(skipped.length === 0
        ? t('没有可导入的文件。Skill 文件必须是文本。')
        : tf('没有导入任何文件，跳过 {m} 个：', { m: skipped.length }) + skipped.slice(0, 3).join('、') + (skipped.length > 3 ? '…' : ''), 'bad')
      return
    }
    if (importedSkillMd) {
      touchedStarter = true
      current = 'SKILL.md'
      // Frontmatter carries the skill's identity: offer it for the fields still empty.
      const meta = frontmatter(draft.files['SKILL.md'])
      if (creating && typeof meta['name'] === 'string' && SKILL_ID.test(meta['name']) && (draft.id.trim() === '' || !SKILL_ID.test(draft.id))) draft.id = meta['name']
      if (draft.title.trim() === '') draft.title = meta['heading'] ?? meta['name'] ?? draft.title
      if (draft.description.trim() === '' && typeof meta['description'] === 'string') draft.description = meta['description'].slice(0, 500)
    } else {
      current = Object.keys(draft.files).sort()[0] ?? current
    }
    changed()
    draw()
    toast(skipped.length === 0 ? tf('已导入 {n} 个文件', { n: added }) : tf('已导入 {n} 个文件，跳过 {m} 个：', { n: added, m: skipped.length }) + skipped.slice(0, 3).join('、') + (skipped.length > 3 ? '…' : ''))
  }

  const pickImport = (directory) => {
    const input = directory
      ? h('input', { type: 'file', multiple: true, webkitdirectory: true, onchange: () => { void importFiles([...input.files ?? []]) } })
      : h('input', { type: 'file', accept: '.md,text/markdown', onchange: () => { void importFiles([...input.files ?? []], true) } })
    input.click()
  }

  /**
   * Until someone edits SKILL.md, keep the starter in step with the ID and title.
   * The visible editor is updated in place: redrawing the form here would detach
   * the input being typed in and drop its focus on every keystroke.
   */
  const syncStarter = () => {
    if (touchedStarter) return
    draft.files['SKILL.md'] = SKILL_ID.test(draft.id) ? starter(draft.id, draft.title || draft.id) : ''
    if (current !== 'SKILL.md') return
    const editor = host.querySelector('textarea.skill')
    if (editor !== null && editor.value !== draft.files['SKILL.md']) editor.value = draft.files['SKILL.md']
  }

  const draw = () => {
    titleInput = h('input', { value: draft.title, disabled: !writable, placeholder: t('例如：周报格式'), oninput: (event) => {
      draft.title = event.target.value
      setFieldError(titleInput, titleError, '')
      if (creating && !idEditedManually) {
        const suggested = draft.title.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '').slice(0, 64)
        if (SKILL_ID.test(suggested)) {
          draft.id = suggested
          if (idInput) idInput.value = suggested
          setFieldError(idInput, idError, '')
        }
      }
      syncStarter()
      changed()
    } })
    idInput = h('input', { class: 'mono', value: draft.id, disabled: !creating || !writable, placeholder: 'weekly-report', oninput: (event) => {
      idEditedManually = true
      draft.id = event.target.value
      setFieldError(idInput, idError, '')
      syncStarter()
      changed()
    } })
    host.replaceChildren(...[
      panel({
        title: t('基本信息'),
        body: [
          h('div', { class: 'field-row' },
            field(t('名称'), titleInput, null, titleError),
            field('Skill ID', idInput, creating ? t('员工电脑上的目录名称，创建后不可修改') : null, idError)),
          field(t('一句话介绍'), h('input', { value: draft.description, disabled: !writable, placeholder: t('员工在客户端中看到的简介'), oninput: (event) => { draft.description = event.target.value; changed() } })),
          field(t('下发方式'), h('div', { class: 'checks two' }, Object.entries(DISTRIBUTION).map(([value, item]) => h('label', { class: 'check' + (draft.distribution === value ? ' on' : '') },
            h('input', { type: 'radio', name: 'distribution', value, checked: draft.distribution === value, disabled: !writable, onchange: () => { draft.distribution = value; changed(); draw() } }),
            h('div', {}, h('div', { class: 'check-title' }, item.label), h('div', { class: 'check-desc' }, item.help)))))),
        ],
      }),
      panel({
        title: t('文件'),
        description: t('必须包含 SKILL.md，可按需附带参考文档供模型查阅'),
        actions: writable ? [
          button(t('导入文件夹'), { kind: 'small', iconName: 'upload', onclick: () => pickImport(true) }),
          button(t('导入 SKILL.md'), { kind: 'small', iconName: 'upload', onclick: () => pickImport(false) }),
          button(t('添加文件'), { kind: 'small', iconName: 'plus', onclick: addFile }),
        ] : [],
        body: h('div', { class: 'file-editor' },
          h('div', { class: 'file-list', role: 'tablist' }, Object.keys(draft.files).sort((a, b) => (a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b))).map(path => h('button', {
            type: 'button', role: 'tab', class: 'file-tab' + (path === current ? ' active' : ''), 'aria-selected': path === current ? 'true' : 'false',
            onclick: () => { current = path; draw() },
          }, path))),
          h('div', { class: 'file-body' },
            h('div', { class: 'subsection-head' }, h('span', { class: 'mono' }, current),
              writable && current !== 'SKILL.md' && button(t('删除文件'), { kind: 'small ghost', onclick: () => { draft.files = Object.fromEntries(Object.entries(draft.files).filter(([path]) => path !== current)); current = 'SKILL.md'; changed(); draw() } })),
            h('textarea', { class: 'skill tall', disabled: !writable, spellcheck: 'false', 'aria-label': current, value: draft.files[current] ?? '', placeholder: creating && current === 'SKILL.md' ? t('填写 Skill ID 后将自动生成起始模板') : '', oninput: (event) => {
              draft.files[current] = event.target.value
              if (current === 'SKILL.md') touchedStarter = true
              changed()
            } }))),
      }),
      skill && skill.distribution === 'optional' && panel({
        title: tf('已安装的员工（{n}）', { n: skill.subscriberIds.length }),
        body: skill.subscriberIds.length === 0
          ? h('p', { class: 'muted' }, t('暂无人安装。员工可在客户端「设置 → 公司 Skill」中按需安装'))
          : h('div', { class: 'chips' }, skill.subscriberIds.map(userId => h('a', { class: 'chip', href: '#/members/' + encodeURIComponent(userId) }, people.get(userId) ?? userId))),
      }),
      h('div', { class: 'form-actions' }, writable && skill && button(t('删除 Skill'), { kind: 'danger ghost', onclick: remove }), h('span', { class: 'spacer' }),
        skill && h('span', { class: 'faint' }, tf('v{n} 更新于 ', { n: skill.version }), timeCell(skill.updatedAt)), save),
    ].filter(Boolean))
  }
  draw()

  ctx.render([{ label: t('Skill 库'), href: '#/skills' }, { label: creating ? t('新建 Skill') : skill.title }], [
    pageHead({
      title: creating ? t('新建 Skill') : skill.title,
      badges: skill ? [badge(DISTRIBUTION[skill.distribution].label, 'plain')] : [],
    }),
    host,
  ])
}
