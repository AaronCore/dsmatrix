export type LegacyImportScope = 'personal' | 'enterprise'
export type LegacySourceKind = 'legacy-enterprise' | 'legacy-isolated' | 'legacy-shared'

export interface LegacySourceCandidate {
  readonly kind: LegacySourceKind
  readonly sourceDataDir: string
  readonly estimatedBytes: number
}

export interface LegacyImportDetection {
  readonly scope: LegacyImportScope
  readonly settingsPath: string | null
  readonly candidates: readonly LegacySourceCandidate[]
  readonly sourceDataDir: string | null
  readonly sourceMode: LegacySourceKind | 'settings-only'
  readonly settingsOnly: boolean
  readonly estimatedBytes: number
}

export interface RemovedLegacyPluginEntry {
  readonly name: string
  readonly reason: 'blocked' | 'install_failed'
}
