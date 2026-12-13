/**
 * Stable fingerprints of identity-provider configuration. A successful sign-in
 * proves only the exact configuration it used; changing a client secret,
 * issuer, app credential or claim mapping must require that proof again before
 * the server lets an administrator remove the password fallback.
 * @module @dsh-desktop-pro/server/identity/fingerprint
 */

import { sha256 } from '../crypto.ts'

function canonical(value: unknown): string {
  if (value === null || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(item => item === undefined ? 'null' : canonical(item)).join(',') + ']'
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => JSON.stringify(key) + ':' + canonical(entry))
    return '{' + entries.join(',') + '}'
  }
  return 'null'
}

/** Keyed by the server secret so stored fingerprints cannot be used to brute-force provider secrets. */
export function identityConfigFingerprint(secret: string, config: unknown): string {
  return sha256('dsh-identity-proof-v1\0' + String(secret.length) + ':' + secret + '\0' + canonical(config))
}
