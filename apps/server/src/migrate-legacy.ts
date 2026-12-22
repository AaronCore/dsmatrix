import { createDecipheriv, hkdfSync } from 'node:crypto'
import { existsSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createSealer } from './crypto.ts'
import { openDb, type Db } from './db.ts'
import { migrate } from './migrations.ts'
import { readRuntimeManifestPayloadFromZip } from './runtime-packs.ts'

const LEGACY_SALT = 'dsh-desktop-pro-server'
const LEGACY_SQLITE_FILENAME = 'dsh-server.sqlite'
const SQLITE_SIDECARS = ['-wal', '-shm', '-journal'] as const
const LEGACY_CREDENTIAL_NAME = 'DSH_ORG_GATEWAY_KEY'
const NEW_CREDENTIAL_NAME = 'DSMATRIX_ORG_GATEWAY_KEY'
const LEGACY_PRESET_INDEX_URL = 'https://bruc3van.com/dsh-plugins/index.json'
const NEW_PRESET_INDEX_URL = 'https://dsh-market-pro.com/index.json'
const LEGACY_RUNTIME_SCHEMA = 'dsh-desktop-pro/agent-runtime-manifest'
const SEALED_CONFIG_PREFIX = 'sealed:'

export interface MigrateLegacyOptions {
  readonly databaseUrl: string
  readonly secret: string
  readonly clientReleasesDir?: string
  readonly runtimePacksDir?: string
  readonly forceClearSessions?: boolean
  readonly onBeforeCommit?: (tx: Db) => Promise<void> | void
}

export interface LitellmRevocationHint {
  readonly tenantId: string
  readonly userId: string
  readonly deviceId: string
  readonly createdAt: number
  readonly keyPrefix: string
}

export interface MigrateLegacyResult {
  readonly sqliteRenamed: boolean
  readonly orgKeysReencrypted: number
  readonly upstreamsReencrypted: number
  readonly identitySettingsReencrypted: number
  readonly marketMcpsReencrypted: number
  readonly profilesUpdated: number
  readonly marketSourcesUpdated: number
  readonly devicesDeleted: number
  readonly sessionsDeleted: number
  readonly deviceKeysDeleted: number
  readonly kbDeviceTokensDeleted: number
  readonly proxyKeysDeleted: number
  readonly sessionsClearedSkipped: boolean
  readonly clientReleaseAssetsDeleted: number
  readonly clientReleasesDeleted: number
  readonly runtimePacksDeleted: number
  readonly missingRuntimePackFiles: number
  readonly affectedProfileIds: readonly string[]
  readonly diskFilesDeleted: number
  readonly litellmRevocations: readonly LitellmRevocationHint[]
}

function createLegacyOpener(secret: string): (sealed: string) => string {
  const key = Buffer.from(hkdfSync('sha256', secret, LEGACY_SALT, 'seal-v1', 32))
  return (sealed: string): string => {
    if (!sealed.startsWith('v1.')) throw new Error('unknown sealed value format')
    const raw = Buffer.from(sealed.slice(3), 'base64')
    if (raw.length < 28) throw new Error('invalid sealed value')
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  }
}

function defaultAssetDirs(databaseUrl: string, clientReleasesDir?: string, runtimePacksDir?: string): {
  releasesDir: string
  packsDir: string
} {
  let sqliteDir: string | undefined
  if (databaseUrl.startsWith('sqlite:')) {
    const dbPath = databaseUrl.slice('sqlite:'.length)
    if (dbPath !== '' && dbPath !== ':memory:') sqliteDir = dirname(dbPath)
  }
  return {
    releasesDir: resolve(clientReleasesDir ?? (sqliteDir !== undefined ? join(sqliteDir, 'client-releases') : './data/client-releases')),
    packsDir: resolve(runtimePacksDir ?? (sqliteDir !== undefined ? join(sqliteDir, 'runtime-packs') : './data/runtime-packs')),
  }
}

interface PendingSqliteRename {
  readonly from: string
  readonly to: string
}

function inspectSqliteTarget(databaseUrl: string): { openUrl: string; pendingRename?: PendingSqliteRename } {
  if (!databaseUrl.startsWith('sqlite:')) return { openUrl: databaseUrl }
  const dbPath = databaseUrl.slice('sqlite:'.length)
  if (dbPath === '' || dbPath === ':memory:' || existsSync(dbPath)) {
    return { openUrl: databaseUrl }
  }
  const orphanSidecars = SQLITE_SIDECARS.map((suffix) => dbPath + suffix).filter((path) => existsSync(path))
  if (orphanSidecars.length > 0) {
    throw new Error(
      `Refusing to open missing SQLite database ${dbPath} while orphan sidecar files exist: ${orphanSidecars.join(', ')}.`,
    )
  }
  const legacyPath = join(dirname(dbPath), LEGACY_SQLITE_FILENAME)
  if (!existsSync(legacyPath)) {
    return { openUrl: databaseUrl }
  }
  return {
    openUrl: 'sqlite:' + legacyPath,
    pendingRename: { from: legacyPath, to: dbPath },
  }
}

function renameSqliteFilesAtomically(pending: PendingSqliteRename): void {
  const moved: Array<{ from: string; to: string }> = []
  const candidates: Array<{ from: string; to: string }> = [
    { from: pending.from, to: pending.to },
    ...SQLITE_SIDECARS
      .map((suffix) => ({ from: pending.from + suffix, to: pending.to + suffix }))
      .filter(({ from }) => existsSync(from)),
  ]
  try {
    for (const pair of candidates) {
      renameSync(pair.from, pair.to)
      moved.push(pair)
    }
  } catch (error) {
    for (let i = moved.length - 1; i >= 0; i -= 1) {
      const pair = moved[i]
      if (pair !== undefined && existsSync(pair.to)) {
        try { renameSync(pair.to, pair.from) } catch { /* best-effort rollback */ }
      }
    }
    throw error
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isLegacyInstallerFilename(filename: string): boolean {
  const lower = filename.toLowerCase()
  return lower.startsWith('dsh-desktop-pro-') || lower.startsWith('dsh-desktop-')
}

export async function migrateLegacy(options: MigrateLegacyOptions): Promise<MigrateLegacyResult> {
  const secret = options.secret.trim()
  if (Buffer.byteLength(secret) < 32) {
    throw new Error('DSMATRIX_SERVER_SECRET must be at least 32 characters')
  }
  const { openUrl, pendingRename } = inspectSqliteTarget(options.databaseUrl)
  const { releasesDir, packsDir } = defaultAssetDirs(options.databaseUrl, options.clientReleasesDir, options.runtimePacksDir)
  const db = await openDb(openUrl)
  let dbClosed = false
  const newSealer = createSealer(secret)
  const openLegacy = createLegacyOpener(secret)

  const reencrypt = (sealed: string): { changed: boolean; value: string } => {
    try {
      newSealer.open(sealed)
      return { changed: false, value: sealed }
    } catch {
      const plain = openLegacy(sealed)
      return { changed: true, value: newSealer.seal(plain) }
    }
  }

  const filesToDelete = new Set<string>()
  const litellmRevocations: LitellmRevocationHint[] = []

  try {
    await migrate(db)
    const counts = await db.transaction(async (tx) => {
      let orgKeysReencrypted = 0
      const orgKeyRows = await tx.all<{ tenant_id: string; key_id: string; private_key_sealed: string }>(
        'SELECT tenant_id, key_id, private_key_sealed FROM org_keys',
      )
      for (const row of orgKeyRows) {
        const res = reencrypt(row.private_key_sealed)
        if (!res.changed) continue
        await tx.run(
          'UPDATE org_keys SET private_key_sealed = $1 WHERE tenant_id = $2 AND key_id = $3',
          [res.value, row.tenant_id, row.key_id],
        )
        orgKeysReencrypted += 1
      }

      let upstreamsReencrypted = 0
      const upstreamRows = await tx.all<{ id: string; key_sealed: string | null }>(
        'SELECT id, key_sealed FROM upstreams WHERE key_sealed IS NOT NULL',
      )
      for (const row of upstreamRows) {
        if (row.key_sealed === null) continue
        const res = reencrypt(row.key_sealed)
        if (!res.changed) continue
        await tx.run('UPDATE upstreams SET key_sealed = $1 WHERE id = $2', [res.value, row.id])
        upstreamsReencrypted += 1
      }

      let identitySettingsReencrypted = 0
      const identityRows = await tx.all<{ tenant_id: string; directory_sealed: string | null; oidc_sealed: string | null }>(
        'SELECT tenant_id, directory_sealed, oidc_sealed FROM identity_settings',
      )
      for (const row of identityRows) {
        let nextDir = row.directory_sealed
        let nextOidc = row.oidc_sealed
        let dirty = false
        if (row.directory_sealed !== null) {
          const res = reencrypt(row.directory_sealed)
          if (res.changed) { nextDir = res.value; dirty = true }
        }
        if (row.oidc_sealed !== null) {
          const res = reencrypt(row.oidc_sealed)
          if (res.changed) { nextOidc = res.value; dirty = true }
        }
        if (!dirty) continue
        await tx.run(
          'UPDATE identity_settings SET directory_sealed = $1, oidc_sealed = $2 WHERE tenant_id = $3',
          [nextDir, nextOidc, row.tenant_id],
        )
        identitySettingsReencrypted += 1
      }

      let marketMcpsReencrypted = 0
      const mcpRows = await tx.all<{ tenant_id: string; id: string; config: string }>(
        'SELECT tenant_id, id, config FROM market_mcps',
      )
      for (const row of mcpRows) {
        if (!row.config.startsWith(SEALED_CONFIG_PREFIX)) continue
        const res = reencrypt(row.config.slice(SEALED_CONFIG_PREFIX.length))
        if (!res.changed) continue
        await tx.run(
          'UPDATE market_mcps SET config = $1 WHERE tenant_id = $2 AND id = $3',
          [SEALED_CONFIG_PREFIX + res.value, row.tenant_id, row.id],
        )
        marketMcpsReencrypted += 1
      }

      // Inspect legacy runtime packs before scanning profiles so dangling sha256 references can be pruned.
      let runtimePacksDeleted = 0
      let missingRuntimePackFiles = 0
      const deletedRuntimePacks = new Set<string>()
      const runtimeRows = await tx.all<{ tenant_id: string; sha256: string }>(
        'SELECT tenant_id, sha256 FROM agent_runtime_packages',
      )
      for (const pack of runtimeRows) {
        const shaLower = pack.sha256.toLowerCase()
        const zipPath = join(packsDir, pack.tenant_id, shaLower + '.zip')
        if (!existsSync(zipPath)) {
          missingRuntimePackFiles += 1
          continue
        }
        try {
          const { payload } = await readRuntimeManifestPayloadFromZip(zipPath)
          if (payload['schema'] !== LEGACY_RUNTIME_SCHEMA) continue
        } catch {
          continue
        }
        runtimePacksDeleted += await tx.run(
          'DELETE FROM agent_runtime_packages WHERE tenant_id = $1 AND sha256 = $2',
          [pack.tenant_id, pack.sha256],
        )
        deletedRuntimePacks.add(`${pack.tenant_id}\0${shaLower}`)
        filesToDelete.add(zipPath)
      }
      if (missingRuntimePackFiles > 0) {
        console.warn(
          `[migrate-legacy] ${missingRuntimePackFiles} agent_runtime_packages file(s) missing on disk under ${packsDir}; verify DSMATRIX_RUNTIME_PACKS_DIR.`,
        )
      }

      let profilesUpdated = 0
      const affectedProfileIdSet = new Set<string>()
      const profileVersionRows = await tx.all<{ tenant_id: string; profile_id: string; version: number; spec: string }>(
        'SELECT tenant_id, profile_id, version, spec FROM profile_versions',
      )
      for (const row of profileVersionRows) {
        let parsed: unknown
        try {
          parsed = JSON.parse(row.spec) as unknown
        } catch {
          continue
        }
        if (!isRecord(parsed)) continue
        let dirty = false
        if (isRecord(parsed['models']) && isRecord(parsed['models']['providers'])) {
          for (const route of Object.values(parsed['models']['providers'])) {
            if (isRecord(route) && route['credential'] === LEGACY_CREDENTIAL_NAME) {
              route['credential'] = NEW_CREDENTIAL_NAME
              dirty = true
            }
          }
        }
        if (isRecord(parsed['credentials']) && Object.hasOwn(parsed['credentials'], LEGACY_CREDENTIAL_NAME)) {
          const val = parsed['credentials'][LEGACY_CREDENTIAL_NAME]
          Reflect.deleteProperty(parsed['credentials'], LEGACY_CREDENTIAL_NAME)
          if (!Object.hasOwn(parsed['credentials'], NEW_CREDENTIAL_NAME)) {
            parsed['credentials'][NEW_CREDENTIAL_NAME] = val
          }
          dirty = true
        }
        if (isRecord(parsed['plugins']) && Array.isArray(parsed['plugins']['indexes'])) {
          let indexesDirty = false
          const nextIndexes = parsed['plugins']['indexes'].map((url) => {
            if (url === LEGACY_PRESET_INDEX_URL) {
              indexesDirty = true
              return NEW_PRESET_INDEX_URL
            }
            return url
          })
          if (indexesDirty) {
            parsed['plugins']['indexes'] = nextIndexes
            dirty = true
          }
        }
        if (deletedRuntimePacks.size > 0 && isRecord(parsed['agentRuntime']) && isRecord(parsed['agentRuntime']['packages'])) {
          const packages = parsed['agentRuntime']['packages']
          let runtimeDirty = false
          for (const [platform, entry] of Object.entries(packages)) {
            const sha = isRecord(entry) && typeof entry['sha256'] === 'string'
              ? entry['sha256'].toLowerCase()
              : typeof entry === 'string'
                ? entry.toLowerCase()
                : undefined
            if (sha !== undefined && deletedRuntimePacks.has(`${row.tenant_id}\0${sha}`)) {
              Reflect.deleteProperty(packages, platform)
              runtimeDirty = true
            }
          }
          if (runtimeDirty) {
            if (Object.keys(packages).length === 0) {
              Reflect.deleteProperty(parsed['agentRuntime'], 'packages')
            }
            if (Object.keys(parsed['agentRuntime']).length === 0) {
              Reflect.deleteProperty(parsed, 'agentRuntime')
            }
            affectedProfileIdSet.add(row.profile_id)
            dirty = true
          }
        }
        if (!dirty) continue
        await tx.run(
          'UPDATE profile_versions SET spec = $1 WHERE profile_id = $2 AND version = $3',
          [JSON.stringify(parsed), row.profile_id, row.version],
        )
        profilesUpdated += 1
      }

      let marketSourcesUpdated = 0
      const legacySources = await tx.all<{ id: string; tenant_id: string; url: string }>(
        'SELECT id, tenant_id, url FROM market_sources WHERE url = $1',
        [LEGACY_PRESET_INDEX_URL],
      )
      for (const source of legacySources) {
        const existingNew = await tx.get<{ id: string }>(
          'SELECT id FROM market_sources WHERE tenant_id = $1 AND url = $2',
          [source.tenant_id, NEW_PRESET_INDEX_URL],
        )
        if (existingNew !== undefined) {
          await tx.run(
            'UPDATE market_plugins SET source_id = $1 WHERE tenant_id = $2 AND source_id = $3',
            [existingNew.id, source.tenant_id, source.id],
          )
          await tx.run('DELETE FROM market_sources WHERE id = $1', [source.id])
        } else {
          await tx.run(
            'UPDATE market_sources SET url = $1 WHERE id = $2',
            [NEW_PRESET_INDEX_URL, source.id],
          )
        }
        marketSourcesUpdated += 1
      }

      let clientReleaseAssetsDeleted = 0
      let clientReleasesDeleted = 0
      const allAssets = await tx.all<{ tenant_id: string; version: string; platform: string; filename: string; sha256: string }>(
        'SELECT tenant_id, version, platform, filename, sha256 FROM client_release_assets',
      )
      const touchedReleases = new Set<string>()
      const candidateAssetFiles: Array<{ tenantId: string; sha256: string }> = []
      for (const asset of allAssets) {
        if (!isLegacyInstallerFilename(asset.filename)) continue
        clientReleaseAssetsDeleted += await tx.run(
          'DELETE FROM client_release_assets WHERE tenant_id = $1 AND version = $2 AND platform = $3',
          [asset.tenant_id, asset.version, asset.platform],
        )
        touchedReleases.add(`${asset.tenant_id}\0${asset.version}`)
        candidateAssetFiles.push({ tenantId: asset.tenant_id, sha256: asset.sha256.toLowerCase() })
      }
      for (const key of touchedReleases) {
        const [tenantId, version] = key.split('\0')
        if (tenantId === undefined || version === undefined) continue
        const remaining = await tx.get<{ n: number }>(
          'SELECT COUNT(*) AS n FROM client_release_assets WHERE tenant_id = $1 AND version = $2',
          [tenantId, version],
        )
        if (Number(remaining?.n ?? 0) === 0) {
          clientReleasesDeleted += await tx.run(
            'DELETE FROM client_releases WHERE tenant_id = $1 AND version = $2',
            [tenantId, version],
          )
        }
      }
      for (const candidate of candidateAssetFiles) {
        const ref = await tx.get<{ n: number }>(
          'SELECT COUNT(*) AS n FROM client_release_assets WHERE tenant_id = $1 AND LOWER(sha256) = $2',
          [candidate.tenantId, candidate.sha256],
        )
        if (Number(ref?.n ?? 0) === 0) {
          filesToDelete.add(join(releasesDir, candidate.tenantId, candidate.sha256 + '.bin'))
        }
      }

      const deviceKeyRows = await tx.all<{ key_sealed: string }>('SELECT key_sealed FROM device_keys')
      let hasLegacyDeviceKeys = false
      for (const row of deviceKeyRows) {
        try {
          newSealer.open(row.key_sealed)
        } catch {
          hasLegacyDeviceKeys = true
          break
        }
      }
      if (!hasLegacyDeviceKeys) {
        const kbTokenRows = await tx.all<{ token_sealed: string }>('SELECT token_sealed FROM kb_device_tokens')
        for (const row of kbTokenRows) {
          try {
            newSealer.open(row.token_sealed)
          } catch {
            hasLegacyDeviceKeys = true
            break
          }
        }
      }

      const hadLegacyWork = pendingRename !== undefined
        || orgKeysReencrypted > 0
        || upstreamsReencrypted > 0
        || identitySettingsReencrypted > 0
        || marketMcpsReencrypted > 0
        || profilesUpdated > 0
        || marketSourcesUpdated > 0
        || clientReleaseAssetsDeleted > 0
        || runtimePacksDeleted > 0
        || hasLegacyDeviceKeys

      let deviceKeysDeleted = 0
      let kbDeviceTokensDeleted = 0
      let proxyKeysDeleted = 0
      let sessionsDeleted = 0
      let devicesDeleted = 0
      let sessionsClearedSkipped = false

      const shouldClearSessions = hadLegacyWork || options.forceClearSessions === true
      if (!shouldClearSessions) {
        const existingDevices = await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM devices')
        const existingSessions = await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')
        if (Number(existingDevices?.n ?? 0) > 0 || Number(existingSessions?.n ?? 0) > 0) {
          sessionsClearedSkipped = true
          console.warn(
            '[migrate-legacy] No legacy records detected; skipping device/session cleanup to avoid wiping active DSMatrix sessions. Pass --force-clear-sessions to override.',
          )
        }
      }

      if (shouldClearSessions) {
        const litellmRows = await tx.all<{
          tenant_id: string
          user_id: string
          device_id: string
          key_sealed: string
          created_at: number
        }>(
          "SELECT tenant_id, user_id, device_id, key_sealed, created_at FROM device_keys WHERE gateway = 'litellm'",
        )
        for (const row of litellmRows) {
          let keyPrefix = 'unknown'
          try {
            let plain: string
            try {
              plain = newSealer.open(row.key_sealed)
            } catch {
              plain = openLegacy(row.key_sealed)
            }
            keyPrefix = plain.slice(0, 8) + '...'
          } catch {
            // Record hint even when key cannot be opened.
          }
          litellmRevocations.push({
            tenantId: row.tenant_id,
            userId: row.user_id,
            deviceId: row.device_id,
            createdAt: Number(row.created_at),
            keyPrefix,
          })
        }

        deviceKeysDeleted = await tx.run('DELETE FROM device_keys')
        kbDeviceTokensDeleted = await tx.run('DELETE FROM kb_device_tokens')
        await tx.run('DELETE FROM skill_device_tokens')
        proxyKeysDeleted = await tx.run('DELETE FROM proxy_keys')
        await tx.run('DELETE FROM access_tokens')
        await tx.run('DELETE FROM auth_codes')
        await tx.run('DELETE FROM login_flows')
        sessionsDeleted = await tx.run('DELETE FROM sessions')
        devicesDeleted = await tx.run('DELETE FROM devices')
      }

      if (options.onBeforeCommit !== undefined) {
        await options.onBeforeCommit(tx)
      }

      return {
        orgKeysReencrypted,
        upstreamsReencrypted,
        identitySettingsReencrypted,
        marketMcpsReencrypted,
        profilesUpdated,
        marketSourcesUpdated,
        devicesDeleted,
        sessionsDeleted,
        deviceKeysDeleted,
        kbDeviceTokensDeleted,
        proxyKeysDeleted,
        sessionsClearedSkipped,
        clientReleaseAssetsDeleted,
        clientReleasesDeleted,
        runtimePacksDeleted,
        missingRuntimePackFiles,
        affectedProfileIds: [...affectedProfileIdSet].sort(),
      }
    })

    let sqliteRenamed = false
    if (pendingRename !== undefined) {
      await db.run('PRAGMA wal_checkpoint(TRUNCATE)')
      await db.close()
      dbClosed = true
      renameSqliteFilesAtomically(pendingRename)
      sqliteRenamed = true
    }

    let diskFilesDeleted = 0
    for (const file of filesToDelete) {
      if (existsSync(file)) {
        rmSync(file, { force: true })
        diskFilesDeleted += 1
      }
    }

    return {
      sqliteRenamed,
      ...counts,
      diskFilesDeleted,
      litellmRevocations,
    }
  } finally {
    if (!dbClosed) await db.close()
  }
}

function isDirectCliRun(): boolean {
  const entry = process.argv[1]
  if (entry === undefined) return false
  let resolvedPath: string
  try {
    resolvedPath = realpathSync(entry)
  } catch {
    resolvedPath = resolve(entry)
  }
  return import.meta.url === pathToFileURL(resolvedPath).href
}

if (isDirectCliRun()) {
  const databaseUrl = process.env['DATABASE_URL'] ?? 'sqlite:./data/dsmatrix-server.sqlite'
  const secret = (process.env['DSMATRIX_SERVER_SECRET'] ?? '').trim()
  if (secret === '') {
    console.error('DSMATRIX_SERVER_SECRET is required')
    process.exit(1)
  }
  const forceClearSessions = process.argv.slice(2).includes('--force-clear-sessions')
  const result = await migrateLegacy({
    databaseUrl,
    secret,
    forceClearSessions,
    ...(process.env['DSMATRIX_CLIENT_RELEASES_DIR']?.trim()
      ? { clientReleasesDir: process.env['DSMATRIX_CLIENT_RELEASES_DIR'].trim() }
      : {}),
    ...(process.env['DSMATRIX_RUNTIME_PACKS_DIR']?.trim()
      ? { runtimePacksDir: process.env['DSMATRIX_RUNTIME_PACKS_DIR'].trim() }
      : {}),
  })
  console.log('[migrate-legacy] completed:', JSON.stringify({
    sqliteRenamed: result.sqliteRenamed,
    orgKeysReencrypted: result.orgKeysReencrypted,
    upstreamsReencrypted: result.upstreamsReencrypted,
    identitySettingsReencrypted: result.identitySettingsReencrypted,
    marketMcpsReencrypted: result.marketMcpsReencrypted,
    profilesUpdated: result.profilesUpdated,
    marketSourcesUpdated: result.marketSourcesUpdated,
    devicesDeleted: result.devicesDeleted,
    sessionsDeleted: result.sessionsDeleted,
    deviceKeysDeleted: result.deviceKeysDeleted,
    kbDeviceTokensDeleted: result.kbDeviceTokensDeleted,
    proxyKeysDeleted: result.proxyKeysDeleted,
    sessionsClearedSkipped: result.sessionsClearedSkipped,
    clientReleaseAssetsDeleted: result.clientReleaseAssetsDeleted,
    clientReleasesDeleted: result.clientReleasesDeleted,
    runtimePacksDeleted: result.runtimePacksDeleted,
    missingRuntimePackFiles: result.missingRuntimePackFiles,
    affectedProfileIds: result.affectedProfileIds,
    diskFilesDeleted: result.diskFilesDeleted,
  }))
  if (result.affectedProfileIds.length > 0) {
    console.log(
      `[migrate-legacy] Removed legacy runtime package references from profile(s): ${result.affectedProfileIds.join(', ')}. Upload DSMatrix runtime packs and re-bind them in the console.`,
    )
  }
  if (result.litellmRevocations.length > 0) {
    console.log('[migrate-legacy] LiteLLM virtual keys issued by legacy server must be revoked on LiteLLM (filter metadata.issued_by="dsh-desktop-pro-server" or key_alias prefix "dsh-desktop-pro-"):')
    for (const item of result.litellmRevocations) {
      console.log(`  tenant=${item.tenantId} user=${item.userId} device=${item.deviceId} key=${item.keyPrefix} createdAt=${new Date(item.createdAt).toISOString()}`)
    }
  }
}
