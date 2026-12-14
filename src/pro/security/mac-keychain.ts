import { createRequire } from 'node:module'
import { join } from 'node:path'

const interactionRequired = new Set([-25293, -25308, -25315])
const itemNotFound = -25300
const unlocked = 1

export function openMacKeychain(runtimeRoot: string) {
  const require = createRequire(join(runtimeRoot, 'package.json'))
  const koffi = require('koffi') as {
    load(libraryPath: string): { func(signature: string): (...args: unknown[]) => unknown }
  }
  const security = koffi.load('/System/Library/Frameworks/Security.framework/Security')
  const coreFoundation = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
  const getInteraction = security.func('int SecKeychainGetUserInteractionAllowed(_Out_ uint8_t *allowed)')
  const setInteraction = security.func('int SecKeychainSetUserInteractionAllowed(uint8_t allowed)')
  const find = security.func('int SecKeychainFindGenericPassword(void *keychains, uint32_t serviceLength, const char *service, uint32_t accountLength, const char *account, _Out_ uint32_t *length, _Out_ void **data, void *item)')
  const free = security.func('int SecKeychainItemFreeContent(void *attributes, void *data)')
  const defaultKeychain = security.func('int SecKeychainCopyDefault(_Out_ void **keychain)')
  const getStatus = security.func('int SecKeychainGetStatus(void *keychain, _Out_ uint32_t *status)')
  const release = coreFoundation.func('void CFRelease(void *reference)')

  function silently<T>(action: () => T): T {
    const allowed: [number] = [0]
    if (getInteraction(allowed) !== 0 || setInteraction(0) !== 0) throw new Error('Cannot check the login keychain without prompting')
    try {
      return action()
    } finally {
      setInteraction(allowed[0])
    }
  }

  function needsAuthorization(application: string): boolean {
    return silently(() => {
      const service = application + ' Safe Storage'
      const account = application + ' Key'
      const data: [bigint | null] = [null]
      const result = find(null, Buffer.byteLength(service), service, Buffer.byteLength(account), account, [0], data, null) as number
      if (data[0] !== null) free(null, data[0])
      if (result === 0) return false
      if (interactionRequired.has(result)) return true
      if (result !== itemNotFound) throw new Error('Cannot read the login keychain (' + result + ')')

      const keychain: [bigint | null] = [null]
      if (defaultKeychain(keychain) !== 0) throw new Error('Cannot find the login keychain')
      try {
        const status: [number] = [0]
        if (getStatus(keychain[0], status) !== 0) throw new Error('Cannot check the login keychain lock state')
        return (status[0] & unlocked) === 0
      } finally {
        release(keychain[0])
      }
    })
  }

  return { silently, needsAuthorization }
}
