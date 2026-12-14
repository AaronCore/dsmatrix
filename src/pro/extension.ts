export interface ProExtensionHooks {
  readonly version: string
}

export function createProExtension(): ProExtensionHooks {
  return { version: '0.14.0-alpha' }
}
