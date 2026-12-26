/**
 * WeCom (企业微信): one self-built app for both sign-in and the contact
 * directory.
 *
 * - Sign-in: the web login page at `login.work.weixin.qq.com` (CorpApp), then
 *   `auth/getuserinfo` with the app token. Only members of this organisation
 *   get a `userid`; anyone else gets an `openid` and is refused. The callback
 *   domain must be registered in WeCom as a trusted domain.
 * - Directory: `department/list`, then `user/list` per department, within the
 *   app's visible range. Apps created after 2022-06-20 no longer receive
 *   e-mail, which is fine: nobody is identified by it here.
 * - The person's key on both sides is the `userid`.
 * @module @dsmatrix/server/identity/wecom
 */

import { cachedToken, callJson, IdentityError, mapWithConcurrency, MAX_DIRECTORY_DEPARTMENTS, MAX_DIRECTORY_USERS, type DirectoryConnector, type DirectoryUser, type SignInConnector } from './types.ts'

export interface WeComConfig {
  corpId: string
  agentId: string
  /** The self-built app's Secret. */
  secret: string
  /** `https://qyapi.weixin.qq.com` */
  apiUrl: string
  /** `https://login.work.weixin.qq.com` */
  loginUrl: string
}

interface WeComAnswer { errcode?: number; errmsg?: string }

export function createWeCom(config: WeComConfig, fetchImpl: typeof fetch = fetch): { signIn: SignInConnector; directory: DirectoryConnector } {
  const appToken = cachedToken(async () => {
    const body = await callJson<WeComAnswer & { access_token?: string; expires_in?: number }>(fetchImpl,
      config.apiUrl + '/cgi-bin/gettoken?corpid=' + encodeURIComponent(config.corpId) + '&corpsecret=' + encodeURIComponent(config.secret), { what: 'WeCom app token' })
    if (body.errcode !== 0 || typeof body.access_token !== 'string') throw new IdentityError('idp_error', 'WeCom app token failed: ' + String(body.errcode) + ' ' + (body.errmsg ?? ''), 502)
    return { token: body.access_token, expiresInSeconds: body.expires_in ?? 7200 }
  })

  async function get<T extends WeComAnswer>(path: string, query: Record<string, string>, what: string): Promise<T> {
    const url = new URL(config.apiUrl + path)
    url.searchParams.set('access_token', await appToken())
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
    const body = await callJson<T>(fetchImpl, url.href, { what })
    if (body.errcode !== 0) throw new IdentityError('idp_error', what + ' failed: ' + String(body.errcode) + ' ' + (body.errmsg ?? ''), 502)
    return body
  }

  /** Turn WeCom's common visible-range, API-permission and trusted-IP failures into the action IT has to take. */
  function explainDirectoryError(error: unknown): unknown {
    if (!(error instanceof IdentityError)) return error
    const text = error.message
    const code = /(?:failed|answered HTTP \d+):\s*(\d{4,6})\b/.exec(text)?.[1]
    let message: string | undefined
    if (code === '60011') {
      message = '企业微信通讯录可见范围不足（60011）：应用没有读取指定部门或成员的权限。请在企业微信管理后台把自建应用的「可见范围」设为全部成员，或至少覆盖整个组织架构，再重试同步。'
    } else if (code === '50002' || code === '60021') {
      message = '企业微信成员不在应用可见范围（' + code + '）：请把自建应用的「可见范围」设为全部成员，或至少覆盖需要同步的成员及其部门，再重试同步。'
    } else if (code === '60020') {
      message = '企业微信服务器出口 IP 不可信（60020）：请把 DSMatrix 服务端所在机器的公网出口 IP 加入企业微信应用的企业可信 IP / 可信 IP 配置，再重试同步。'
    } else if (code === '48001' || code === '48002' || code === '48008' || code === '48009') {
      message = '企业微信通讯录 API 权限不足（' + code + '）：请确认使用的是企业自建应用的 Secret，而不是「通讯录同步」Secret；自建应用应通过可见范围读取通讯录。'
    } else if (code === '40001' || code === '40013') {
      message = '企业微信应用凭证无效（' + code + '）：请核对 Corp ID 与自建应用 Secret 是否属于同一企业、同一个应用；Secret 重置后需要在控制台重新保存。'
    }
    if (message === undefined) return error
    return new IdentityError(error.code, message, error.status)
  }

  const signIn: SignInConnector = {
    id: 'wecom',
    label: { zh: '企业微信', en: 'WeCom' },
    async authorizeUrl(input) {
      const url = new URL(config.loginUrl + '/wwlogin/sso/login')
      url.searchParams.set('login_type', 'CorpApp')
      url.searchParams.set('appid', config.corpId)
      url.searchParams.set('agentid', config.agentId)
      url.searchParams.set('redirect_uri', input.redirectUri)
      url.searchParams.set('state', input.state)
      return url.href
    },
    async complete(params) {
      const code = params.get('code') ?? ''
      if (code === '') throw new IdentityError('idp_refused', 'WeCom did not complete the sign-in')
      const who = await get<WeComAnswer & { userid?: string; openid?: string }>('/cgi-bin/auth/getuserinfo', { code }, 'WeCom sign-in')
      // Someone outside the organisation gets an openid and no userid.
      if (typeof who.userid !== 'string' || who.userid === '') throw new IdentityError('wrong_organization', 'This WeCom account is not a member of the organisation', 403)
      return { provider: 'wecom', subject: who.userid, name: who.userid, emailVerified: false, directoryBound: true }
    },
    async test() {
      try {
        await appToken()
        await get<WeComAnswer & { department?: unknown[] }>('/cgi-bin/department/list', {}, 'WeCom departments')
        const summaries = {
          zh: '企业微信应用凭证与通讯录权限验证通过；尚未验证完整登录流程',
          en: 'WeCom app credentials and directory permissions verified; full sign-in flow has not been verified yet',
        }
        return { summary: summaries.zh, summaries }
      } catch (error) {
        throw explainDirectoryError(error)
      }
    },
  }

  const directory: DirectoryConnector = {
    source: 'wecom',
    async fetch() {
      try {
        const list = await get<WeComAnswer & { department?: Array<{ id?: number; name?: string; parentid?: number }> }>('/cgi-bin/department/list', {}, 'WeCom departments')
        const all = (list.department ?? []).filter(dep => dep.id !== undefined)
        if (all.length > MAX_DIRECTORY_DEPARTMENTS) {
          throw new IdentityError('directory_too_large', `WeCom directory exceeded maximum department count (${String(MAX_DIRECTORY_DEPARTMENTS)})`, 422)
        }
        const ids = new Set(all.map(dep => String(dep.id)))
        // The organisation itself is the department without a parent in the list; its children are top level here.
        const roots = new Set(all.filter(dep => dep.parentid === undefined || dep.parentid === 0 || !ids.has(String(dep.parentid))).map(dep => String(dep.id)))
        const departments = all.filter(dep => !roots.has(String(dep.id))).map(dep => ({
          externalId: String(dep.id),
          name: dep.name ?? String(dep.id),
          parentExternalId: roots.has(String(dep.parentid)) ? null : String(dep.parentid),
        }))
        const users = new Map<string, DirectoryUser>()
        await mapWithConcurrency(all, 4, async (department) => {
          const members = await get<WeComAnswer & { userlist?: Array<{ userid?: string; name?: string; email?: string; biz_mail?: string; department?: number[]; main_department?: number; status?: number }> }>(
            '/cgi-bin/user/list', { department_id: String(department.id) }, 'WeCom department members')
          for (const member of members.userlist ?? []) {
            const externalId = typeof member.userid === 'string' ? member.userid.trim() : ''
            if (externalId === '' || users.has(externalId)) continue
            if (users.size >= MAX_DIRECTORY_USERS) {
              throw new IdentityError('directory_too_large', `WeCom directory exceeded maximum user count (${String(MAX_DIRECTORY_USERS)})`, 422)
            }
            const primary = member.main_department ?? member.department?.[0]
            users.set(externalId, {
              externalId,
              name: member.name ?? externalId,
              email: (member.biz_mail || member.email || '').trim().toLowerCase() || null,
              // 1 active, 4 not yet activated: members. 2 disabled, 5 left: not.
              active: member.status !== 2 && member.status !== 5,
              departmentExternalId: primary === undefined || roots.has(String(primary)) ? null : String(primary),
            })
          }
        })
        return { departments, users: [...users.values()] }
      } catch (error) { throw explainDirectoryError(error) }
    },
  }

  return { signIn, directory }
}
