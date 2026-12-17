/**
 * Trusted Ed25519 release public keys for offline Agent runtime packs.
 *
 * Multiple keys are supported so key rotation can ship a new public key before
 * switching the signing private key in GitHub Actions.
 * @module @dsmatrix/protocol/agent-runtime-keys
 */

import type { PublicKeyRecord } from './signing.ts'

export const AGENT_RUNTIME_PUBLIC_KEYS: readonly PublicKeyRecord[] = [
  {
    keyId: 'ed25519:hHZMEwCqFIabQSeU',
    publicKey: 'MCowBQYDK2VwAyEACfltQbbzYArZN6IU2XZmKpNf6JpFcEELxgSDTC+oc9E=',
  },
]
