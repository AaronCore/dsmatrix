import type { SecretCodec } from '../enterprise/server-session.ts'
import { openMacKeychain } from './mac-keychain.ts'

export class MacKeychainAccessError extends Error {}

export interface KeychainProbe {
  silently<T>(action: () => T): T
  needsAuthorization(application: string): boolean
}

export interface SecretCodecDependencies {
  readonly platform: NodeJS.Platform
  readonly isEncryptionAvailable: () => boolean
  readonly encryptString: (plain: string) => Buffer
  readonly decryptString: (cipher: Buffer) => string
  readonly applicationName: string
  readonly chinese: () => boolean
  readonly openKeychain?: () => KeychainProbe
  readonly confirmAuthorization?: (options: {
    readonly title: string
    readonly message: string
    readonly detail: string
    readonly buttons: readonly string[]
    readonly defaultId: number
    readonly cancelId: number
  }) => Promise<number>
}

export function createPlatformSecretCodecManager(deps: SecretCodecDependencies): () => Promise<SecretCodec> | SecretCodec {
  const encryptedCodec: SecretCodec = {
    encrypted: true,
    seal: (plain) => deps.encryptString(plain).toString('base64'),
    open: (sealed) => deps.decryptString(Buffer.from(sealed, 'base64')),
  }
  const plainCodec: SecretCodec = {
    encrypted: false,
    seal: (plain) => plain,
    open: (sealed) => sealed,
  }

  let inFlight: Promise<SecretCodec> | undefined
  let restartRequired = false

  async function authorizeMacKeychain(): Promise<SecretCodec> {
    const zh = deps.chinese()
    const retryAfterRestart = zh
      ? '客户端未获得钥匙串访问权限。请重新启动客户端并重试，再在 macOS 弹窗中点按「允许」。'
      : 'Keychain access was not granted. Restart the client and try again, then choose Allow in the macOS dialog.'
    if (restartRequired) throw new MacKeychainAccessError(retryAfterRestart)

    if (!deps.openKeychain) {
      throw new MacKeychainAccessError(zh
        ? '无法加载登录钥匙串检测模块，已阻止明文降级存储。'
        : 'Login keychain probe is unavailable; refusing plaintext fallback.')
    }

    let keychain: KeychainProbe
    let needsAuthorization: boolean
    try {
      keychain = deps.openKeychain()
      needsAuthorization = keychain.needsAuthorization(deps.applicationName)
    } catch {
      throw new MacKeychainAccessError(zh
        ? '无法访问登录钥匙串。请在「钥匙串访问」中确认已设置并解锁登录钥匙串，再重试。'
        : 'The login keychain is unavailable. In Keychain Access, check that the login keychain is present and unlocked, then try again.')
    }

    if (needsAuthorization && deps.confirmAuthorization) {
      const answer = await deps.confirmAuthorization({
        title: 'DSH Desktop Pro',
        message: zh ? '允许访问钥匙串' : 'Allow Keychain access',
        detail: (zh
          ? '客户端需要加密保存在本机的企业登录凭据。'
          : 'The client needs to encrypt your organisation sign-in credentials on this Mac. ')
          + (zh
            ? `macOS 将请求访问「${deps.applicationName} Safe Storage」这一项。请在系统弹窗中点按「允许」。`
            : `macOS will request access to the "${deps.applicationName} Safe Storage" item. Choose Allow in the system dialog.`),
        buttons: zh ? ['稍后', '继续'] : ['Not Now', 'Continue'],
        defaultId: 0,
        cancelId: 0,
      })
      if (answer !== 1) {
        throw new MacKeychainAccessError(zh ? '已取消钥匙串授权。需要时可重试。' : 'Keychain authorisation was cancelled. You can try again when ready.')
      }
    }

    const available = needsAuthorization
      ? deps.isEncryptionAvailable()
      : keychain.silently(() => deps.isEncryptionAvailable())
    if (available) return encryptedCodec

    restartRequired = true
    throw new MacKeychainAccessError(retryAfterRestart)
  }

  return () => {
    if (deps.platform !== 'darwin') {
      return deps.isEncryptionAvailable() ? encryptedCodec : plainCodec
    }
    inFlight ??= authorizeMacKeychain().catch((error: unknown) => {
      inFlight = undefined
      throw error
    })
    return inFlight
  }
}

export function defaultOpenMacKeychain(runtimeRoot: string): KeychainProbe {
  return openMacKeychain(runtimeRoot)
}
