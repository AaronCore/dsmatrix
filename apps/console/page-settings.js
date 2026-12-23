import { lang, t, tf } from './i18n.js'
import { api, apiDownload, guardDownload } from './api.js'
import { badge, busy, button, callout, confirmAction, copyButton, h, icon, openDialog, pageHead, panel, select, setFieldError, settingRow, switchControl, tabs, toast } from './ui.js'

const PLATFORMS = {
  macos: {
    label: 'macOS',
    dir: '/Library/Application Support/DSMatrix',
    steps: [
      t('通过 MDM（Jamf、Kandji、Intune 等）将 enrollment.json 推送至以下目录，或在安装包的 postinstall 脚本中写入'),
      t('该目录仅管理员可写，员工无法修改；客户端下次启动时将自动进入企业模式'),
    ],
    command: (file) => 'sudo mkdir -p "/Library/Application Support/DSMatrix" && sudo cp ' + file + ' "/Library/Application Support/DSMatrix/enrollment.json"',
  },
  windows: {
    label: 'Windows',
    dir: '%ProgramData%\\DSMatrix',
    steps: [
      t('通过 Intune、SCCM 或组策略将 enrollment.json 复制到以下目录'),
      t('普通用户对该目录仅有只读权限；客户端下次启动时将自动进入企业模式'),
    ],
    command: (file) => 'New-Item -ItemType Directory -Force "$env:ProgramData\\DSMatrix"; Copy-Item ' + file + ' "$env:ProgramData\\DSMatrix\\enrollment.json"',
  },
  linux: {
    label: 'Linux',
    dir: '/etc/dsmatrix',
    steps: [
      t('通过 Ansible、Salt 等配置管理工具，或在 DEB 安装后脚本中写入'),
      t('客户端下次启动时将自动进入企业模式'),
    ],
    command: (file) => 'sudo install -D -m 0644 ' + file + ' /etc/dsmatrix/enrollment.json',
  },
}

export async function renderDistribution(ctx) {
  const orgAllowPersonal = ctx.me.organization.allowPersonal !== false
  const personal = ctx.query.get('personal') === '1'
  const reqOpts = ctx.signal ? { signal: ctx.signal } : undefined
  const [enrollment, joining, users, identity, bindings] = await Promise.all([
    api('GET', '/admin/api/enrollment' + (personal ? '?personal=1' : ''), undefined, reqOpts),
    api('GET', '/admin/api/join-address', undefined, reqOpts),
    api('GET', '/admin/api/users', undefined, reqOpts),
    api('GET', '/admin/api/identity', undefined, reqOpts),
    api('GET', '/admin/api/bindings', undefined, reqOpts),
  ])
  const writable = ctx.canManageSecurity()
  const threeAdminMode = ctx.me.organization.threeAdminMode === true
  const crossDeptAllowed = ctx.me.organization.kbSpaceManagerCrossDept === true
  const maxSpacesPerCreator = ctx.me.organization.kbMaxSpacesPerCreator ?? 10
  const roleCount = { admin: 0, sysadmin: 0, secadmin: 0, auditor: 0 }
  for (const user of users) {
    if (user.status === 'active' && user.role in roleCount) roleCount[user.role] += 1
  }
  const mode = ctx.query.get('mode') === 'mdm' ? 'mdm' : 'self'
  const platform = ctx.query.get('os') ?? 'macos'
  const here = (changes) => {
    const query = new URLSearchParams({ mode, os: platform, ...personal && { personal: '1' }, ...changes })
    if (query.get('personal') !== '1') query.delete('personal')
    if (query.get('mode') === 'self') query.delete('mode')
    return '#/distribution' + (query.toString() ? '?' + query.toString() : '')
  }
  const setOrgPersonal = (allowPersonal, node, setChecked) => busy(node, async () => {
    const updated = await api('PATCH', '/admin/api/organization', { allowPersonal })
    ctx.me.organization.allowPersonal = updated.allowPersonal
    ctx.me.organization.revision = updated.revision
    setChecked?.(updated.allowPersonal !== false)
    toast(allowPersonal ? t('已允许员工切换至个人模式') : t('已禁止切换个人模式，在线设备将自动同步'))
    await ctx.refresh()
  })
  let savingSecurity = false
  const updateOrgSecurity = async (patch, node, message, onCommitted) => {
    if (savingSecurity) return
    savingSecurity = true
    try {
      await busy(node, async () => {
        const updated = await api('PATCH', '/admin/api/organization', patch)
        ctx.me.organization.maxDevicesPerUser = updated.maxDevicesPerUser
        ctx.me.organization.deviceLimitPolicy = updated.deviceLimitPolicy
        ctx.me.organization.idleTimeoutEnabled = updated.idleTimeoutEnabled
        ctx.me.organization.idleTimeoutMinutes = updated.idleTimeoutMinutes
        ctx.me.organization.kbSpaceManagerCrossDept = updated.kbSpaceManagerCrossDept
        ctx.me.organization.revision = updated.revision
        onCommitted?.(updated)
        toast(message)
        await ctx.refresh()
      })
    } finally {
      savingSecurity = false
    }
  }

  const maxDevices = ctx.me.organization.maxDevicesPerUser ?? 1
  const limitPolicy = ctx.me.organization.deviceLimitPolicy ?? 'kick_oldest'
  const idleEnabled = ctx.me.organization.idleTimeoutEnabled === true
  const idleMinutes = ctx.me.organization.idleTimeoutMinutes ?? 120
  const customDeviceError = h('div', { class: 'error', role: 'alert' })
  const customDeviceInput = h('input', {
    type: 'number', min: 1, max: 100, value: maxDevices > 0 ? String(maxDevices) : '5', class: 'input-w-sm',
    'aria-label': t('单人同时在线设备上限'),
    oninput: () => setFieldError(customDeviceInput, customDeviceError, ''),
  })
  const customIdleError = h('div', { class: 'error', role: 'alert' })
  const customIdleInput = h('input', {
    type: 'number', min: 15, max: 1440, value: String(idleMinutes), class: 'input-w-md',
    'aria-label': t('静默超时时长（分钟）'),
    oninput: () => setFieldError(customIdleInput, customIdleError, ''),
  })
  const chosen = PLATFORMS[platform] ?? PLATFORMS.macos
  const command = chosen.command('enrollment.json')

  // Joining only helps when there is something to join into: people to sign in,
  // a way to sign in, and an assigned profile waiting for them.
  const gaps = []
  if (!users.some(user => user.status === 'active')) gaps.push(h('a', { href: '#/members' }, t('在职成员')))
  if (identity.signIn.length === 0) gaps.push(h('a', { href: '#/identity' }, t('登录方式')))
  if (bindings.length === 0) gaps.push(h('a', { href: '#/profiles' }, t('已分配的场景包')))

  const portalReady = joining.downloadPortal?.enabled === true && Boolean(joining.downloadPortal?.publishedVersion)
  const noticeText = portalReady
    ? tf('大家好：\n\n公司现已启用 DSMatrix 作为工作 AI 助手，请按以下步骤加入组织：\n\n1. 访问内网下载门户获取并安装 DSMatrix：{portalUrl}\n2. 首次启动在欢迎页直接点击「加入组织」（若已在使用个人模式，请打开左侧「桌面设置 → 企业组织」），粘贴以下加入地址：\n   {address}\n3. 使用公司账号登录。登录完成后，公司的模型、插件和 Skill 配置将自动同步到你的电脑（日常可在「企业工作台」查看模型、Skill、MCP 和额度）。\n\n如有疑问，请联系 IT 支持。', { portalUrl: joining.downloadPortal.url, address: joining.address })
    : tf('大家好：\n\n公司现已启用 DSMatrix 作为工作 AI 助手，请按以下步骤加入组织：\n\n1. 在电脑上安装并打开 DSMatrix。\n2. 首次启动在欢迎页直接点击「加入组织」（若已在使用个人模式，请打开左侧「桌面设置 → 企业组织」），粘贴以下加入地址：\n   {address}\n3. 使用公司账号登录。登录完成后，公司的模型、插件和 Skill 配置将自动同步到你的电脑（日常可在「企业工作台」查看模型、Skill、MCP 和额度）。\n\n如有疑问，请联系 IT 支持。', { address: joining.address })

  const modeSwitch = h('div', { class: 'filters' },
    h('div', { class: 'segmented', role: 'group', 'aria-label': t('接入方式') }, [
      ['self', t('员工自助加入（推荐）')],
      ['mdm', t('MDM 批量部署')],
    ].map(([id, label]) => h('a', { href: here({ mode: id }), class: id === mode ? 'active' : null, 'aria-current': id === mode ? 'true' : null }, label))))

  const selfView = [
    panel({
      title: t('加入地址'),
      description: t('新安装可在欢迎页直接点击「加入组织」；个人模式用户可在「桌面设置 → 企业组织」粘贴地址（支持整段通知消息或 dsmatrix://join 链接）'),
      body: [
        h('div', { class: 'title-line' }, h('code', { class: 'mono' }, joining.address), copyButton(joining.address)),
        gaps.length > 0 && h('div', { class: 'notice warn' }, icon('alert'), h('div', {},
          t('配置尚未就绪，员工加入后暂无法收到配置，缺少：'), gaps.flatMap((link, index) => (index === 0 ? [link] : [lang === 'en' ? ', ' : '、', link])))),
        h('p', { class: 'muted' }, t('地址末尾的校验码用于验证组织身份，请通过邮件或企业 IM 等可信渠道发送给员工')),
        !joining.downloadPortal?.enabled && h('p', { class: 'muted' },
          ctx.canWrite() ? t('如需向员工提供内网安装包下载页，可前往 ') : t('如需向员工提供内网安装包下载页，可由系统管理员前往 '),
          h('a', { href: '#/updates' }, t('客户端更新')),
          t(' 按需开启下载门户。')),
        ...joining.secure ? [] : [callout('warn', t('当前使用 HTTP 协议，员工必须通过含校验码的完整地址加入。为保障凭据传输安全，建议尽快启用 HTTPS'))],
        ...(joining.secure && joining.hasCustomCa === true) ? [callout('info', t('服务端已配置企业自定义 CA（DSMATRIX_TLS_CA_FILE）。员工粘贴上方含校验码的完整加入地址即可自动建立应用内信任，无需向操作系统导入根证书。'))] : [],
      ],
    }),
    panel({
      title: t('个人模式策略'),
      description: t('决定已接入设备是否允许员工切换回个人模式。个人模式下将使用个人密钥，不受企业策略与额度管控'),
      body: [
        settingRow({
          title: t('允许员工切换回个人模式'),
          description: t('关闭后在线设备将自动同步并锁定为企业模式'),
          controlText: orgAllowPersonal ? t('已允许') : t('已禁止'),
          control: switchControl({
            checked: orgAllowPersonal,
            disabled: !writable,
            label: t('允许员工切换回个人模式'),
            onchange: (next, event, setChecked) => setOrgPersonal(next, event.currentTarget, setChecked),
          }),
        }),
        callout(orgAllowPersonal ? 'info' : 'warn', orgAllowPersonal
          ? t('当前允许切换个人模式。如需公司设备全程受企业策略管控，请设为禁止，或通过 MDM 部署锁定配置。自助加入的员工仍可在客户端主动退出组织')
          : t('已禁止切换个人模式，在线设备将自动同步生效')),
      ],
    }),
    panel({
      title: t('员工通知模板'),
      actions: [copyButton(noticeText)],
      body: h('pre', { class: 'code notice-text' }, noticeText),
    }),
  ]

  const mdmView = [
    panel({
      title: t('配置文件 enrollment.json'),
      description: t('按设备归属选择个人模式权限，下载后部署至系统目录'),
      actions: [
        joining.hasCustomCa === true && h('a', {
          class: 'btn small',
          href: '/admin/api/tls-ca.pem',
          download: 'ca.pem',
          onclick: (event) => {
            event.preventDefault()
            void guardDownload(event.currentTarget, () => apiDownload('/admin/api/tls-ca.pem', 'ca.pem')).catch((error) => {
              if (error?.status !== 401) toast(error.message || t('下载失败'), 'bad')
            })
          },
        }, icon('download'), t('下载 ca.pem')),
        h('a', {
          class: 'btn primary small',
          href: '/admin/api/enrollment' + (personal ? '?personal=1' : ''),
          download: 'enrollment.json',
          onclick: (event) => {
            event.preventDefault()
            void guardDownload(event.currentTarget, () => apiDownload('/admin/api/enrollment' + (personal ? '?personal=1' : ''), 'enrollment.json')).catch((error) => {
              if (error?.status !== 401) toast(error.message || t('下载失败'), 'bad')
            })
          },
        }, icon('download'), t('下载 enrollment.json')),
      ].filter(Boolean),
      body: [
        h('div', { class: 'filters' },
          h('div', { class: 'segmented small', role: 'group', 'aria-label': t('个人模式权限') }, [
            ['0', t('禁止个人模式（公司设备）')],
            ['1', t('允许个人模式（个人设备）')],
          ].map(([value, label]) => h('a', { href: here({ personal: value }), class: (value === '1') === personal ? 'active' : null }, label)))),
        h('dl', { class: 'props' },
          h('dt', {}, t('服务地址')), h('dd', { class: 'mono' }, enrollment.server),
          h('dt', {}, t('组织')), h('dd', {}, enrollment.organization.name),
          h('dt', {}, t('个人模式')), h('dd', {}, personal ? t('允许') : t('禁止')),
          h('dt', {}, t('签名公钥')), h('dd', {}, tf('{n} 把', { n: enrollment.keys.length }), h('span', { class: 'faint mono' }, ' / ' + enrollment.keys.map(key => key.keyId).join(', ')))),
        joining.hasCustomCa === true && callout('info', t('已配置企业自定义 CA，请将下载的 ca.pem 与 enrollment.json 置于同一系统托管目录。')),
        h('details', { class: 'details-box' },
          h('summary', {}, t('查看 JSON 内容（不含密钥）')),
          h('pre', { class: 'code' }, JSON.stringify(enrollment, null, 2))),
      ],
    }),
    panel({
      title: t('系统目录与安装命令'),
      body: [
        tabs(Object.entries(PLATFORMS).map(([id, item]) => ({ id, label: item.label, href: here({ os: id }) })), platform),
        h('ol', { class: 'muted' }, chosen.steps.map(step => h('li', {}, step))),
        h('div', { class: 'field' }, h('div', { class: 'label' }, t('放置目录')), h('div', { class: 'title-line' }, h('code', { class: 'mono' }, chosen.dir), copyButton(chosen.dir))),
        h('div', { class: 'field' }, h('div', { class: 'label' }, t('安装命令')), h('pre', { class: 'code' }, command), h('div', { class: 'inline-add' }, copyButton(command))),
      ],
    }),
  ]

  const securityPanels = [
    panel({
      title: t('设备数量管控'),
      description: t('限制同一成员同时可保持登录并接入组织的设备数量'),
      body: [
        h('div', { class: 'field' },
          h('div', { class: 'label' }, t('单人同时在线设备上限')),
          writable
            ? h('div', { class: 'filters' },
              h('div', { class: 'segmented small', role: 'group', 'aria-label': t('单人同时在线设备上限') }, [
                [1, t('单设备（默认）')],
                [2, t('2 台')],
                [3, t('3 台')],
                [0, t('不限制')],
              ].map(([limit, label]) => button(label, {
                kind: maxDevices === limit ? 'active' : '',
                pressed: maxDevices === limit,
                onclick: (event) => maxDevices !== limit && updateOrgSecurity({ maxDevicesPerUser: limit }, event.currentTarget, limit === 0 ? t('已设为不限制设备数量') : tf('已设为最多 {n} 台设备', { n: limit })),
              }))),
              h('div', { class: 'title-line' },
                customDeviceInput,
                button(t('自定义台数'), {
                  kind: 'small',
                  onclick: (event) => {
                    const val = Number(customDeviceInput.value)
                    if (!Number.isInteger(val) || val < 1 || val > 100) {
                      setFieldError(customDeviceInput, customDeviceError, t('请输入 1–100 的整数'))
                      customDeviceInput.focus()
                      return
                    }
                    setFieldError(customDeviceInput, customDeviceError, '')
                    if (val === maxDevices) {
                      toast(t('当前配置已是该数值'))
                      return
                    }
                    return updateOrgSecurity({ maxDevicesPerUser: val }, event.currentTarget, tf('已设为最多 {n} 台设备', { n: val }))
                  },
                })))
            : h('p', { class: 'muted' }, maxDevices === 0 ? t('不限制') : tf('{n} 台', { n: maxDevices })),
          customDeviceError),
        maxDevices > 0 && h('div', { class: 'field' },
          h('div', { class: 'label' }, t('超出设备上限时的处理方式')),
          writable
            ? h('div', { class: 'filters' },
              h('div', { class: 'segmented small', role: 'group', 'aria-label': t('超限策略') }, [
                ['kick_oldest', t('踢出最旧设备（推荐）')],
                ['reject', t('拒绝新设备登录')],
              ].map(([policy, label]) => button(label, {
                kind: limitPolicy === policy ? 'active' : '',
                pressed: limitPolicy === policy,
                onclick: (event) => limitPolicy !== policy && updateOrgSecurity({ deviceLimitPolicy: policy }, event.currentTarget, t('已更新设备超限策略')),
              }))))
            : h('p', { class: 'muted' }, limitPolicy === 'reject' ? t('拒绝新设备登录') : t('踢出最旧设备（推荐）'))),
        callout('info', maxDevices === 0
          ? t('当前不限制同一成员同时在线的设备数量')
          : limitPolicy === 'reject'
            ? tf('当前限制每名成员最多 {n} 台在线设备，超出后新设备将被拒绝接入，需先解绑或退出旧设备', { n: maxDevices })
            : tf('当前限制每名成员最多 {n} 台在线设备，新设备登录时将自动下线最早活跃的旧设备', { n: maxDevices })),
      ].filter(Boolean),
    }),
    panel({
      title: t('静默超时退出'),
      description: t('成员持续无操作、锁屏且无模型或 MCP 调用达到设定时长后，自动失效登录会话并要求重新登录'),
      body: [
        settingRow({
          title: t('开启静默超时退出'),
          description: t('达到设定静默时长后自动失效会话，后台轮询不会续期'),
          controlText: idleEnabled ? t('已开启') : t('已关闭'),
          control: switchControl({
            checked: idleEnabled,
            disabled: !writable,
            label: t('开启静默超时退出'),
            onchange: (next, event, setChecked) => updateOrgSecurity({ idleTimeoutEnabled: next }, event.currentTarget, next ? t('已开启静默超时退出') : t('已关闭静默超时退出'), (updated) => setChecked(updated.idleTimeoutEnabled === true)),
          }),
        }),
        idleEnabled && h('div', { class: 'field' },
          h('div', { class: 'label' }, t('静默超时时长（分钟）')),
          writable
            ? h('div', { class: 'filters' },
              h('div', { class: 'segmented small', role: 'group', 'aria-label': t('静默超时时长') }, [
                [30, t('30 分钟')],
                [60, t('1 小时')],
                [120, t('2 小时（推荐）')],
                [480, t('8 小时')],
              ].map(([mins, label]) => button(label, {
                kind: idleMinutes === mins ? 'active' : '',
                pressed: idleMinutes === mins,
                onclick: (event) => idleMinutes !== mins && updateOrgSecurity({ idleTimeoutMinutes: mins }, event.currentTarget, tf('已将静默超时设为 {n} 分钟', { n: mins })),
              }))),
              h('div', { class: 'title-line' },
                customIdleInput,
                button(t('保存时长'), {
                  kind: 'small',
                  onclick: (event) => {
                    const val = Number(customIdleInput.value)
                    if (!Number.isInteger(val) || val < 15 || val > 1440) {
                      setFieldError(customIdleInput, customIdleError, t('请输入 15–1440 的整数分钟数'))
                      customIdleInput.focus()
                      return
                    }
                    setFieldError(customIdleInput, customIdleError, '')
                    if (val === idleMinutes) {
                      toast(t('当前配置已是该数值'))
                      return
                    }
                    return updateOrgSecurity({ idleTimeoutMinutes: val }, event.currentTarget, tf('已将静默超时设为 {n} 分钟', { n: val }))
                  },
                })))
            : h('p', { class: 'muted' }, tf('{n} 分钟', { n: idleMinutes })),
          customIdleError),
        callout('info', idleEnabled
          ? tf('已开启静默超时：客户端与控制台在无操作且无业务请求超过 {n} 分钟后将自动退出登录，后台轮询不会续期', { n: idleMinutes })
          : t('当前未开启静默超时退出，登录态在有效期内持续保持在线')),
      ].filter(Boolean),
    }),
    panel({
      title: t('三员分立治理模式'),
      description: t('开启后强制实施系统管理员、安全保密管理员与安全审计员三权分立互斥，禁用全权普通管理员角色'),
      actions: [
        badge(threeAdminMode ? t('已开启') : t('传统单管理员模式'), threeAdminMode ? 'ok plain' : 'plain'),
        writable && (!threeAdminMode
          ? button(t('开启三员分立'), { kind: 'small primary', onclick: () => openEnableThreeAdminDialog(ctx, roleCount) })
          : button(t('关闭三员分立'), { kind: 'small', onclick: (event) => busy(event.currentTarget, async () => {
            if (!await confirmAction({ title: t('关闭三员分立模式？'), text: t('关闭后将恢复传统模式，现有三员角色账号保持不变，可重新指定普通管理员'), confirmLabel: t('确定关闭') })) return
            await api('PATCH', '/admin/api/organization', { threeAdminMode: false })
            toast(t('已关闭三员分立模式'))
            ctx.refresh()
          }) })),
      ].filter(Boolean),
      body: [
        h('dl', { class: 'props' },
          h('dt', {}, t('在职系统管理员')), h('dd', { class: 'num' }, tf('{n} 人', { n: roleCount.sysadmin })),
          h('dt', {}, t('在职安全保密管理员')), h('dd', { class: 'num' }, tf('{n} 人', { n: roleCount.secadmin })),
          h('dt', {}, t('在职安全审计员')), h('dd', { class: 'num' }, tf('{n} 人', { n: roleCount.auditor })),
          roleCount.admin > 0 && h('dt', {}, t('在职普通管理员')),
          roleCount.admin > 0 && h('dd', { class: 'num' }, tf('{n} 人', { n: roleCount.admin }))),
        !threeAdminMode && callout('info', t('开启前须先在「成员与组织」中确保至少各有 1 位在职系统管理员、安全保密管理员和安全审计员。若当前账号为普通管理员，开启时可选择转换为系统管理员或安全保密管理员。')),
      ].filter(Boolean),
    }),
    (() => {
      const limitInput = h('input', {
        type: 'number', min: 0, max: 200, value: String(maxSpacesPerCreator), class: 'input-w-sm',
        disabled: !writable,
        'aria-label': t('单人自助创建空间上限'),
      })
      return panel({
        title: t('知识库委派治理策略'),
        description: t('控制获委派的知识库空间管理员权限边界，以及获授权成员可自助创建的空间数量上限'),
        body: [
          settingRow({
            title: t('允许空间管理员跨部门授权'),
            description: t('关闭时委派的知识库空间管理员仅可授权本部门及子部门'),
            controlText: crossDeptAllowed ? t('已允许') : t('仅限本部门'),
            control: switchControl({
              checked: crossDeptAllowed,
              disabled: !writable,
              label: t('允许空间管理员跨部门授权'),
              onchange: (next, event, setChecked) => updateOrgSecurity({ kbSpaceManagerCrossDept: next }, event.currentTarget, next ? t('已允许空间管理员跨部门授权') : t('已限制空间管理员仅可授权本部门及子部门'), (updated) => setChecked(updated.kbSpaceManagerCrossDept === true)),
            }),
          }),
          h('div', { class: 'field' },
            h('div', { class: 'label' }, t('单人自助创建知识空间上限')),
            h('div', { class: 'title-line' },
              limitInput,
              writable && button(t('保存上限'), { kind: 'small', onclick: (event) => {
                const rawVal = limitInput.value.trim()
                const val = rawVal === '' ? NaN : Number(rawVal)
                if (!Number.isInteger(val) || val < 0 || val > 200) {
                  toast(t('上限须为 0–200 的整数（0 表示不限）'), 'bad')
                  return
                }
                return updateOrgSecurity({ kbMaxSpacesPerCreator: val }, event.currentTarget, t('已更新自助建空间上限'))
              } }))),
          callout('info', t('设为 0 表示不限制数量。跨部门授权开关仅约束委派的知识库空间管理员，不影响全局安全保密管理员。')),
        ],
      })
    })(),
  ]

  ctx.render([{ label: t('设备与接入') }], [
    pageHead({
      title: t('设备与接入'),
    }),
    tabs([
      { id: 'devices', label: t('已接入设备'), href: '#/devices' },
      { id: 'distribution', label: t('员工接入'), href: '#/distribution' },
      { id: 'updates', label: t('客户端更新'), href: '#/updates' },
    ], 'distribution'),
    modeSwitch,
    ...(mode === 'mdm' ? mdmView : selfView),
    ...securityPanels,
  ])
}

function openEnableThreeAdminDialog(ctx, roleCount) {
  const isLegacyAdmin = ctx.me.role === 'admin'
  openDialog({
    title: t('开启三员分立治理模式'),
    compact: true,
    build: (close) => {
      const selfRoleSel = isLegacyAdmin
        ? select([
          ['sysadmin', t('系统管理员（负责配置、模型、场景包与知识库空间）')],
          ['secadmin', t('安全保密管理员（负责角色、安全策略、身份与权限）')],
        ], 'secadmin', () => {}, t('当前账号转换角色'))
        : null
      return {
        body: [
          callout('info', t('开启后，系统管理员、安全保密管理员与安全审计员将严格职责互斥，普通全权管理员角色将被停用。')),
          h('dl', { class: 'props' },
            h('dt', {}, t('在职系统管理员')), h('dd', { class: 'num' }, tf('{n} 人', { n: roleCount.sysadmin })),
            h('dt', {}, t('在职安全保密管理员')), h('dd', { class: 'num' }, tf('{n} 人', { n: roleCount.secadmin })),
            h('dt', {}, t('在职安全审计员')), h('dd', { class: 'num' }, tf('{n} 人', { n: roleCount.auditor }))),
          selfRoleSel && h('div', { class: 'field' }, h('div', { class: 'label' }, t('将当前账号转换为')), selfRoleSel),
        ].filter(Boolean),
        actions: [
          button(t('取消'), { onclick: () => close() }),
          button(t('确认开启'), { kind: 'primary', onclick: (event) => busy(event.currentTarget, async () => {
            await api('PATCH', '/admin/api/organization', {
              threeAdminMode: true,
              ...(selfRoleSel !== null ? { selfRole: selfRoleSel.value } : {}),
            })
            toast(t('已开启三员分立治理模式'))
            close(true)
            ctx.refresh()
          }) }),
        ],
      }
    },
  })
}
