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
const CREDENTIAL_SETTLE_RETRY_MS = 250
const JSON_META_MAX_BYTES = 2 * 1024 * 1024
const ERROR_BODY_MAX_BYTES = 64 * 1024

async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('aborted')
  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason instanceof Error ? signal.reason : new Error('aborted'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function readTextCapped(response: Response, maxBytes: number, label: string): Promise<string> {
  const declared = response.headers.get('content-length')
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared.trim()) > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`${label} exceeded maximum size of ${String(maxBytes)} bytes`)
  }
  if (response.body === null) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(`${label} exceeded maximum size of ${String(maxBytes)} bytes`)
    }
    return text
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error(`${label} exceeded maximum size of ${String(maxBytes)} bytes`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return chunks.length === 0 ? '' : Buffer.concat(chunks, total).toString('utf8')
}

async function readJsonCapped<T>(response: Response, maxBytes: number, label: string): Promise<T> {
  const text = await readTextCapped(response, maxBytes, label)
  return JSON.parse(text) as T
}

function combineSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  if (signal === undefined) return timeout
  return AbortSignal.any([signal, timeout])
}

async function parseError(response: Response): Promise<string> {
  const payload = await readJsonCapped<{ error?: unknown; message?: unknown }>(response, ERROR_BODY_MAX_BYTES, 'skill error').catch(() => undefined)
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
    let rawToken = await resolveToken()
    if (typeof rawToken !== 'string' || rawToken.trim() === '') {
      await sleepAbortable(CREDENTIAL_SETTLE_RETRY_MS, signal)
      rawToken = await resolveToken()
    }
    const token = typeof rawToken === 'string' ? rawToken.trim() : ''
    if (token === '') {
      throw new Error('skill_token_missing: DSMatrix skill submission credential is unavailable; sync with your organisation server and retry.')
    }
    let encodedBody: string | undefined
    if (body !== undefined) {
      encodedBody = JSON.stringify(body)
    }
    const send = (bearerToken: string): Promise<Response> => {
      const headers: Record<string, string> = {
        authorization: `Bearer ${bearerToken}`,
      }
      if (encodedBody !== undefined) {
        headers['content-type'] = 'application/json'
      }
      return fetch(`${origin}${path}`, {
        method,
        headers,
        ...(encodedBody !== undefined ? { body: encodedBody } : {}),
        signal: combineSignal(signal),
      })
    }
    let response = await send(token)
    if (response.status === 401) {
      let nextToken = ''
      try {
        await sleepAbortable(CREDENTIAL_SETTLE_RETRY_MS, signal)
        const nextRaw = await resolveToken()
        nextToken = typeof nextRaw === 'string' ? nextRaw.trim() : ''
      } catch (error) {
        await response.body?.cancel().catch(() => undefined)
        throw error
      }
      if (nextToken !== '' && nextToken !== token) {
        await response.body?.cancel().catch(() => undefined)
        response = await send(nextToken)
      }
    }
    if (!response.ok) {
      throw new Error(await parseError(response))
    }
    return response
  }

  return {
    async listCompanySkills(signal) {
      const response = await request('GET', '/v1/skills', undefined, signal)
      const data = await readJsonCapped<{ skills?: EnterpriseSkillSummary[] }>(response, JSON_META_MAX_BYTES, 'company skills')
      return Array.isArray(data?.skills) ? data.skills : []
    },
    async listMySubmissions(signal) {
      const response = await request('GET', '/v1/skills/submissions', undefined, signal)
      const data = await readJsonCapped<{ submissions?: EnterpriseSkillSubmissionSummary[] }>(response, JSON_META_MAX_BYTES, 'skill submissions')
      return Array.isArray(data?.submissions) ? data.submissions : []
    },
    async submitSkill(input, signal) {
      const response = await request('POST', '/v1/skills/submissions', input, signal)
      const data = await readJsonCapped<{ submission?: EnterpriseSkillSubmissionSummary }>(response, JSON_META_MAX_BYTES, 'submit skill response')
      if (data?.submission === undefined) {
        throw new Error('invalid_response: server did not return the created submission')
      }
      return data.submission
    },
  }
}
