/**
 * Bounded HTTP response readers shared by enterprise API calls, CA sync, and
 * updater feeds so malformed or hostile responses cannot exhaust process RAM.
 * Pure Node (no Electron import).
 * @module dsmatrix/enterprise/bounded-fetch
 */

export class ResponseTooLargeError extends Error {
  readonly maxBytes: number
  constructor(label: string, maxBytes: number) {
    super(`${label} exceeded maximum size of ${String(maxBytes)} bytes`)
    this.name = 'ResponseTooLargeError'
    this.maxBytes = maxBytes
  }
}

export async function readTextCapped(response: Response, maxBytes: number, label: string): Promise<string> {
  const declared = response.headers.get('content-length')
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared.trim()) > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new ResponseTooLargeError(label, maxBytes)
  }
  if (response.body === null) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new ResponseTooLargeError(label, maxBytes)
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
        throw new ResponseTooLargeError(label, maxBytes)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (chunks.length === 0) return ''
  return Buffer.concat(chunks, total).toString('utf8')
}

export async function readJsonCapped<T = unknown>(response: Response, maxBytes: number, label: string): Promise<T> {
  const text = await readTextCapped(response, maxBytes, label)
  return JSON.parse(text) as T
}
