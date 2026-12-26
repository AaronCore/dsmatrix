/**
 * DingTalk: one internal app for both sign-in and the contact directory.
 *
 * - Sign-in: OAuth 2.0 at `login.dingtalk.com` with `scope=openid corpid`
 *   (no PKCE). The callback carries `authCode`; the user token response names
 *   the organisation the person chose, which must be ours; `contact/users/me`
 *   gives the `unionId`.
 * - Directory: the department tree from the root (`1`) through
 *   `topapi/v2/department/listsub`, then each department's members through
 *   `topapi/v2/user/list`. People who left are simply no longer listed.
 * - The person's key on both sides is the `unionId`.
 * @module @dsmatrix/server/identity/dingtalk
 */

import { cachedToken, callJson, IdentityError, mapWithConcurrency, MAX_DIRECTORY_DEPARTMENTS, MAX_DIRECTORY_USERS, type DirectoryConnector, type DirectoryDepartment, type DirectoryUser, type SignInConnector } from './types.ts'

export interface DingTalkConfig {
  /** The app's Client ID (AppKey). */
  clientId: string
  clientSecret: string
  /** The organisation's CorpId: sign-ins choosing another organisation are refused. */
  corpId: string
  /** `https://api.dingtalk.com` */
  apiUrl: string
  /** `https://oapi.dingtalk.com` */
  oapiUrl: string
  /** `https://login.dingtalk.com` */
  loginUrl: string
}

const ROOT = '1'

export function createDingTalk(config: DingTalkConfig, fetchImpl: typeof fetch = fetch): { signIn: SignInConnector; directory: DirectoryConnector } {
  const appToken = cachedToken(async () => {
    const body = await callJson<{ accessToken?: string; expireIn?: number }>(fetchImpl, config.apiUrl + '/v1.0/oauth2/accessToken', {
      what: 'DingTalk app token', method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ appKey: config.clientId, appSecret: config.clientSecret }),
    })
    if (typeof body.accessToken !== 'string') throw new IdentityError('idp_error', 'DingTalk issued no app token', 502)
    return { token: body.accessToken, expiresInSeconds: body.expireIn ?? 7200 }
  })

  async function topapi<T>(path: string, body: Record<string, unknown>, what: string): Promise<T> {
    const answer = await callJson<{ errcode: number; errmsg?: string; sub_code?: string | number; sub_msg?: string; request_id?: string; result?: T }>(fetchImpl, config.oapiUrl + path + '?access_token=' + encodeURIComponent(await appToken()), {
      what, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    if (answer.errcode !== 0 || answer.result === undefined) {
      const detail = [String(answer.errcode), answer.errmsg, answer.sub_code !== undefined ? 'sub_code: ' + String(answer.sub_code) : undefined, answer.sub_msg, answer.request_id !== undefined ? 'request_id: ' + answer.request_id : undefined].filter(Boolean).join(' ')
      throw new IdentityError('idp_error', what + ' failed: ' + detail, 502)
    }
    return answer.result
  }

  /** Turn DingTalk's common contacts-scope and permission failures into the action IT has to take. */
  function explainDirectoryError(error: unknown): unknown {
    if (!(error instanceof IdentityError)) return error
    const text = error.message
    const subCode = /subcode\s*=\s*(\d+)/i.exec(text)?.[1] ?? /sub_code:\s*(\d+)/i.exec(text)?.[1]
    const code = subCode ?? /(?:failed|answered HTTP \d+):\s*(\d{4,6})\b/.exec(text)?.[1]
    const requestId = /request_id:\s*(\S+)/i.exec(text)?.[1]
    let message: string | undefined
    if (code === '60011' || text.includes('没有调用该接口的权限')) {
      message = '钉钉接口权限不足（60011）：应用还没有开通读取组织架构或成员的权限。请在钉钉开放平台「应用详情 → 开发配置 → 权限管理」开通「通讯录部门信息读权限」「通讯录部门成员读权限」，并创建、发布新版本后重试同步。'
    } else if (code === '50004') {
      message = '钉钉部门不在授权范围（50004）：应用读取不到根部门或部分部门。请在「权限管理 → 通讯录权限 → 授权范围」设为全部员工，至少也要包含根部门及全部下级部门；同时确认应用可使用范围覆盖全员。修改并发布后重试同步。'
    } else if (code === '50002') {
      message = '钉钉成员不在授权范围（50002）：应用读取不到部分成员。请在「权限管理 → 通讯录权限 → 授权范围」设为全部员工，并确认应用可使用范围覆盖全员；修改并发布后重试同步。'
    } else if (code === '60020') {
      message = '钉钉服务器出口 IP 不在白名单（60020）：请把 DSMatrix 服务端所在机器的公网出口 IP 加入钉钉应用的服务器出口 IP / 安全设置，再重试同步。'
    }
    if (message === undefined) return error
    return new IdentityError(error.code, message + (requestId === undefined ? '' : ' request_id: ' + requestId), error.status)
  }

  const signIn: SignInConnector = {
    id: 'dingtalk',
    label: { zh: '钉钉', en: 'DingTalk' },
    async authorizeUrl(input) {
      const url = new URL(config.loginUrl + '/oauth2/auth')
      url.searchParams.set('client_id', config.clientId)
      url.searchParams.set('redirect_uri', input.redirectUri)
      url.searchParams.set('response_type', 'code')
      url.searchParams.set('scope', 'openid corpid')
      url.searchParams.set('corpId', config.corpId)
      url.searchParams.set('state', input.state)
      url.searchParams.set('prompt', 'consent')
      return url.href
    },
    async complete(params) {
      if (params.get('error') !== null) throw new IdentityError('idp_refused', 'DingTalk did not complete the sign-in: ' + (params.get('error') ?? ''))
      const code = params.get('authCode') ?? params.get('code') ?? ''
      const token = await callJson<{ accessToken?: string; corpId?: string }>(fetchImpl, config.apiUrl + '/v1.0/oauth2/userAccessToken', {
        what: 'DingTalk sign-in', method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: config.clientId, clientSecret: config.clientSecret, code, grantType: 'authorization_code' }),
      })
      if (typeof token.accessToken !== 'string') throw new IdentityError('idp_token', 'DingTalk did not issue a token', 502)
      // The person picks an organisation on DingTalk's page; only ours signs in.
      if (token.corpId !== config.corpId) throw new IdentityError('wrong_organization', 'This DingTalk organisation is not the one this server serves', 403)
      const me = await callJson<{ unionId?: string; nick?: string; email?: string }>(fetchImpl, config.apiUrl + '/v1.0/contact/users/me', {
        what: 'DingTalk user info', headers: { 'x-acs-dingtalk-access-token': token.accessToken },
      })
      if (typeof me.unionId !== 'string' || me.unionId === '') throw new IdentityError('idp_token', 'DingTalk returned no unionId', 502)
      return { provider: 'dingtalk', subject: me.unionId, name: me.nick ?? me.unionId, ...me.email ? { email: me.email } : {}, emailVerified: false, directoryBound: true }
    },
    async test() {
      try {
        await appToken()
        await topapi<unknown[]>('/topapi/v2/department/listsub', { dept_id: Number(ROOT) }, 'DingTalk departments')
        const summaries = {
          zh: '钉钉应用凭证与通讯录权限验证通过；尚未验证完整登录流程',
          en: 'DingTalk app credentials and directory permissions verified; full sign-in flow has not been verified yet',
        }
        return { summary: summaries.zh, summaries }
      } catch (error) {
        throw explainDirectoryError(error)
      }
    },
  }

  const directory: DirectoryConnector = {
    source: 'dingtalk',
    async fetch() {
      try {
        // listsub returns one level; walk the tree breadth first with bounded concurrency per level.
        const departments: DirectoryDepartment[] = []
        let level = [ROOT]
        const seen = new Set(level)
        while (level.length > 0) {
          const parents = level
          const results = await mapWithConcurrency(parents, 4, parent =>
            topapi<Array<{ dept_id?: number; name?: string; parent_id?: number }>>('/topapi/v2/department/listsub', { dept_id: Number(parent) }, 'DingTalk departments'))
          const nextLevel: string[] = []
          for (let i = 0; i < parents.length; i += 1) {
            const parent = parents[i] as string
            const children = results[i] ?? []
            for (const child of children) {
              if (child.dept_id === undefined) continue
              const id = String(child.dept_id)
              if (seen.has(id)) continue
              seen.add(id)
              nextLevel.push(id)
              if (departments.length >= MAX_DIRECTORY_DEPARTMENTS) {
                throw new IdentityError('directory_too_large', `DingTalk directory exceeded maximum department count (${String(MAX_DIRECTORY_DEPARTMENTS)})`, 422)
              }
              departments.push({ externalId: id, name: child.name ?? id, parentExternalId: parent === ROOT ? null : parent })
            }
          }
          level = nextLevel
        }
        const users = new Map<string, DirectoryUser>()
        const departmentIds = [ROOT, ...departments.map(dep => dep.externalId)]
        await mapWithConcurrency(departmentIds, 4, async (departmentId) => {
          let cursor = 0
          const seenCursors = new Set<number>([cursor])
          let completed = false
          for (let page = 0; page < 10_000; page += 1) {
            const result = await topapi<{ has_more?: boolean; next_cursor?: number; list?: Array<{ unionid?: string; name?: string; email?: string; org_email?: string; dept_id_list?: number[] }> }>(
              '/topapi/v2/user/list', { dept_id: Number(departmentId), cursor, size: 50 }, 'DingTalk department members')
            for (const member of result.list ?? []) {
              const externalId = typeof member.unionid === 'string' ? member.unionid.trim() : ''
              if (externalId === '' || users.has(externalId)) continue
              if (users.size >= MAX_DIRECTORY_USERS) {
                throw new IdentityError('directory_too_large', `DingTalk directory exceeded maximum user count (${String(MAX_DIRECTORY_USERS)})`, 422)
              }
              const primary = member.dept_id_list?.map(String).find(id => id !== ROOT) ?? null
              users.set(externalId, {
                externalId,
                name: member.name ?? externalId,
                email: (member.org_email || member.email || '').trim().toLowerCase() || null,
                // Listed means still in the organisation; leaving removes them from the list.
                active: true,
                departmentExternalId: primary,
              })
            }
            if (result.has_more !== true) {
              completed = true
              break
            }
            if (result.next_cursor === undefined || seenCursors.has(result.next_cursor)) {
              throw new IdentityError('idp_error', 'DingTalk department members answered an incomplete or repeated page cursor', 502)
            }
            seenCursors.add(result.next_cursor)
            cursor = result.next_cursor
          }
          if (!completed) {
            throw new IdentityError('idp_error', 'DingTalk department members did not stop paging', 502)
          }
        })
        return { departments, users: [...users.values()] }
      } catch (error) { throw explainDirectoryError(error) }
    },
  }

  return { signIn, directory }
}
