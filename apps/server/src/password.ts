import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'

export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 128
export const MAX_FAILED_LOGIN_ATTEMPTS = 5
export const LOCKOUT_DURATION_MS = 15 * 60_000

const SCRYPT_N = 16_384
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_KEYLEN = 64
const MAX_CONCURRENT_SCRYPT = 8
const DUMMY_SALT = Buffer.from('dsmatrix-dummy-salt-0000', 'utf8')
const DUMMY_DERIVED = Buffer.alloc(SCRYPT_KEYLEN)

let activeScrypt = 0
const scryptWaiters: Array<() => void> = []

function acquireScryptSlot(): Promise<void> {
  if (activeScrypt < MAX_CONCURRENT_SCRYPT) {
    activeScrypt += 1
    return Promise.resolve()
  }
  return new Promise<void>(resolve => {
    scryptWaiters.push(() => {
      activeScrypt += 1
      resolve()
    })
  })
}

function releaseScryptSlot(): void {
  activeScrypt = Math.max(0, activeScrypt - 1)
  const next = scryptWaiters.shift()
  if (next !== undefined) next()
}

async function deriveScrypt(password: string, salt: Buffer, n = SCRYPT_N, r = SCRYPT_R, p = SCRYPT_P): Promise<Buffer> {
  await acquireScryptSlot()
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scryptCallback(password, salt, SCRYPT_KEYLEN, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (error, key) => {
        if (error !== null) reject(error)
        else resolve(key)
      })
    })
  } finally {
    releaseScryptSlot()
  }
}

export function validatePasswordStrength(password: unknown): { ok: true; value: string } | { ok: false; code: 'password_too_weak' } {
  if (typeof password !== 'string') return { ok: false, code: 'password_too_weak' }
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, code: 'password_too_weak' }
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return { ok: false, code: 'password_too_weak' }
  }
  return { ok: true, value: password }
}

export function generateInitialPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const lower = 'abcdefghijkmnopqrstuvwxyz'
  const digits = '23456789'
  const all = upper + lower + digits
  const target = Math.max(PASSWORD_MIN_LENGTH, Math.min(PASSWORD_MAX_LENGTH, length))
  const pick = (pool: string): string => {
    const limit = Math.floor(256 / pool.length) * pool.length
    while (true) {
      const byte = randomBytes(1)[0] ?? 0
      if (byte < limit) return pool[byte % pool.length] ?? pool[0] ?? 'A'
    }
  }
  const chars = [pick(upper), pick(lower), pick(digits)]
  while (chars.length < target) chars.push(pick(all))
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = (randomBytes(1)[0] ?? 0) % (i + 1)
    const tmp = chars[i]
    chars[i] = chars[j] ?? ''
    chars[j] = tmp ?? ''
  }
  return chars.join('')
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const derived = await deriveScrypt(password, salt)
  return `scrypt$${String(SCRYPT_N)}$${String(SCRYPT_R)}$${String(SCRYPT_P)}$${salt.toString('base64')}$${derived.toString('base64')}`
}

export async function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  if (password.length > PASSWORD_MAX_LENGTH) {
    await deriveScrypt('dsmatrix-dummy-overlong-password', DUMMY_SALT)
    timingSafeEqual(DUMMY_DERIVED, DUMMY_DERIVED)
    return false
  }
  if (typeof storedHash !== 'string' || storedHash === '') {
    await deriveScrypt(password, DUMMY_SALT)
    timingSafeEqual(DUMMY_DERIVED, DUMMY_DERIVED)
    return false
  }
  const parts = storedHash.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    await deriveScrypt(password, DUMMY_SALT)
    return false
  }
  const n = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  const salt = Buffer.from(parts[4] ?? '', 'base64')
  const expected = Buffer.from(parts[5] ?? '', 'base64')
  if (!Number.isSafeInteger(n) || n < 1024 || !Number.isSafeInteger(r) || r < 1 || !Number.isSafeInteger(p) || p < 1 || salt.length < 8 || expected.length !== SCRYPT_KEYLEN) {
    await deriveScrypt(password, DUMMY_SALT)
    return false
  }
  const derived = await deriveScrypt(password, salt, n, r, p)
  return derived.length === expected.length && timingSafeEqual(derived, expected)
}
