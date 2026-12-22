/**
 * Concurrency guard and token-bucket rate limiter for desktop client installer
 * downloads (shared by the download portal and in-app auto-updates).
 * @module @dsmatrix/server/download-throttle
 */

import { Transform } from 'node:stream'

const BYTES_PER_MB = 1024 * 1024
const CHUNK_SLICE_BYTES = 64 * 1024
const MIN_BURST_BYTES = 64 * 1024
const MAX_BURST_BYTES = 256 * 1024

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted === true) return Promise.resolve()
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface TokenBucket {
  setRate(bytesPerSecond: number): void
  getRate(): number
  consume(bytes: number, signal?: AbortSignal): Promise<void>
}

export function createTokenBucket(initialBytesPerSecond: number): TokenBucket {
  let rate = initialBytesPerSecond > 0 ? initialBytesPerSecond : 0
  let capacity = rate > 0 ? Math.max(MIN_BURST_BYTES, Math.min(rate, MAX_BURST_BYTES)) : 0
  let tokens = capacity
  let lastRefill = Date.now()

  function setRate(bytesPerSecond: number): void {
    const next = bytesPerSecond > 0 ? bytesPerSecond : 0
    if (next === rate) return
    const wasUnlimited = rate <= 0
    rate = next
    capacity = rate > 0 ? Math.max(MIN_BURST_BYTES, Math.min(rate, MAX_BURST_BYTES)) : 0
    if (wasUnlimited && capacity > 0) {
      tokens = capacity
    } else {
      tokens = Math.min(tokens, capacity)
    }
    lastRefill = Date.now()
  }

  function refill(): void {
    if (rate <= 0) return
    const now = Date.now()
    const elapsed = Math.max(0, now - lastRefill)
    if (elapsed === 0) return
    lastRefill = now
    tokens = Math.min(capacity, tokens + (elapsed / 1000) * rate)
  }

  async function consume(bytes: number, signal?: AbortSignal): Promise<void> {
    if (bytes <= 0 || rate <= 0) return
    let remaining = bytes
    while (remaining > 0 && rate > 0 && signal?.aborted !== true) {
      refill()
      if (tokens >= 1) {
        const take = Math.min(remaining, Math.floor(tokens))
        tokens -= take
        remaining -= take
        if (remaining <= 0) return
      }
      const deficit = Math.min(remaining, capacity) - tokens
      const delay = Math.max(10, Math.ceil((Math.max(1, deficit) / rate) * 1000))
      await waitMs(delay, signal)
    }
  }

  return { setRate, getRate: () => rate, consume }
}

export function createDownloadLimiter() {
  let active = 0
  let currentPerConnBps = 0
  let currentTotalBps = 0
  const totalBucket = createTokenBucket(0)
  const activePerConnBuckets = new Set<TokenBucket>()

  function updateLimits(options: { perConnectionMbPerSec: number; totalMbPerSec: number }): void {
    currentPerConnBps = options.perConnectionMbPerSec > 0 ? options.perConnectionMbPerSec * BYTES_PER_MB : 0
    currentTotalBps = options.totalMbPerSec > 0 ? options.totalMbPerSec * BYTES_PER_MB : 0
    totalBucket.setRate(currentTotalBps)
    for (const bucket of activePerConnBuckets) {
      bucket.setRate(currentPerConnBps)
    }
  }

  function tryAcquire(maxConcurrent: number): (() => void) | undefined {
    if (maxConcurrent > 0 && active >= maxConcurrent) return undefined
    active += 1
    let released = false
    return () => {
      if (released) return
      released = true
      active = Math.max(0, active - 1)
    }
  }

  function createThrottleStream(options: { perConnectionMbPerSec: number; totalMbPerSec: number }): Transform {
    updateLimits(options)
    const perConnBucket = createTokenBucket(currentPerConnBps)
    activePerConnBuckets.add(perConnBucket)
    const controller = new AbortController()
    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      activePerConnBuckets.delete(perConnBucket)
    }

    return new Transform({
      transform(rawChunk, _encoding, callback) {
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as Uint8Array)
        if (currentPerConnBps <= 0 && currentTotalBps <= 0) {
          this.push(chunk)
          callback()
          return
        }
        void (async () => {
          for (let offset = 0; offset < chunk.length; offset += CHUNK_SLICE_BYTES) {
            if (controller.signal.aborted) return
            const end = Math.min(chunk.length, offset + CHUNK_SLICE_BYTES)
            const slice = chunk.subarray(offset, end)
            if (perConnBucket.getRate() > 0) await perConnBucket.consume(slice.length, controller.signal)
            if (currentTotalBps > 0 && !controller.signal.aborted) await totalBucket.consume(slice.length, controller.signal)
            if (controller.signal.aborted) return
            this.push(slice)
          }
          if (!controller.signal.aborted) callback()
        })().catch((err: unknown) => {
          if (!controller.signal.aborted) {
            callback(err instanceof Error ? err : new Error(String(err)))
          }
        })
      },
      flush(callback) {
        cleanup()
        callback()
      },
      destroy(err, callback) {
        cleanup()
        controller.abort()
        callback(err)
      },
    })
  }

  return {
    activeCount: () => active,
    updateLimits,
    tryAcquire,
    createThrottleStream,
  }
}

export type DownloadLimiter = ReturnType<typeof createDownloadLimiter>
