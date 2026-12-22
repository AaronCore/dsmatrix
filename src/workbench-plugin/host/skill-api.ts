/**
 * Minimal HTTP client for enterprise skill listing and submissions using the
 * device-scoped `DSMATRIX_SKILL_TOKEN` resolved dynamically via `ctx.credentials`.
 */

export interface EnterpriseSkillSummary {
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly distribution: 'everyone' | 'optional' | 'profile'
  readonly sourceProfiles?: string[]
  readonly version: number
  readonly updatedAt: string
  readonly installed: boolean
}

export interface EnterpriseSkillSubmissionSummary {
  readonly id: string
  readonly skillId: string
  readonly title: string
  readonly description?: string
  readonly note?: string
  readonly fileCount?: number
  readonly scriptCount?: number
  readonly status: 'pending' | 'approved' | 'rejected'
  readonly reviewNote?: string
  readonly createdAt: string
  readonly reviewedAt?: string
}

export interface SubmitSkillInput {
  readonly skillId: string
  readonly title: string
  readonly description?: string
  readonly files: Record<string, string>
  readonly note?: string
}

export interface EnterpriseSkillApi {
  listCompanySkills(signal?: AbortSignal): Promise<EnterpriseSkillSummary[]>
  listMySubmissions(signal?: AbortSignal): Promise<EnterpriseSkillSubmissionSummary[]>
  submitSkill(input: SubmitSkillInput, signal?: AbortSignal): Promise<EnterpriseSkillSubmissionSummary>
}

const REQUEST_TIMEOUT_MS = 20_000

function combineSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  if (signal === undefined) return timeout
  return AbortSignal.any([signal, timeout])
}

async function parseError(response: Response): Promise<string> {
  const payload = await response.json().catch(() => undefined) as { error?: unknown; message?: unknown } | undefined
  const code = typeof payload?.error === 'string' && payload.error !== '' ? payload.error : `http_${String(response.status)}`
  const message = typeof payload?.message === 'string' && payload.message !== '' ? payload.message : ''
  return message !== '' && message !== code ? `${code}: ${message}` : code
}

export function createEnterpriseSkillApi(
  serverUrl: string,
  resolveToken: () => Promise<string | undefined>,
): EnterpriseSkillApi {
  const origin = serverUrl.replace(/\/+$/, '')

  async function request(method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const token = await resolveToken()
    if (typeof token !== 'string' || token.trim() === '') {
      throw new Error('skill_token_missing: DSMatrix skill submission credential is unavailable; sync with your organisation server and retry.')
    }
    const headers: Record<string, string> = {
      authorization: `Bearer ${token.trim()}`,
    }
    let encodedBody: string | undefined
    if (body !== undefined) {
      headers['content-type'] = 'application/json'
      encodedBody = JSON.stringify(body)
    }
    const response = await fetch(`${origin}${path}`, {
      method,
      headers,
      ...(encodedBody !== undefined ? { body: encodedBody } : {}),
      signal: combineSignal(signal),
    })
    if (!response.ok) {
      throw new Error(await parseError(response))
    }
    return response
  }

  return {
    async listCompanySkills(signal) {
      const response = await request('GET', '/v1/skills', undefined, signal)
      const data = await response.json() as { skills?: EnterpriseSkillSummary[] }
      return Array.isArray(data?.skills) ? data.skills : []
    },
    async listMySubmissions(signal) {
      const response = await request('GET', '/v1/skills/submissions', undefined, signal)
      const data = await response.json() as { submissions?: EnterpriseSkillSubmissionSummary[] }
      return Array.isArray(data?.submissions) ? data.submissions : []
    },
    async submitSkill(input, signal) {
      const response = await request('POST', '/v1/skills/submissions', input, signal)
      const data = await response.json() as { submission?: EnterpriseSkillSubmissionSummary }
      if (data?.submission === undefined) {
        throw new Error('invalid_response: server did not return the created submission')
      }
      return data.submission
    },
  }
}
