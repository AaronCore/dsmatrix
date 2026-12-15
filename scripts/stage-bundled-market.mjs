import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const CACHE_DIR = join(ROOT_DIR, '.build', 'downloads')
const DEFAULT_DEST_DIR = join(ROOT_DIR, '.build', 'bundled-plugins', 'dsh-market-pro')

const BUNDLED_MARKET_SPEC = {
  name: 'dsh-market-pro',
  version: '1.26.0',
  integrity: 'sha512-Wy7243tA6+pV4zdGKvc1ZbtRGntCdLctRR6NgYR5qbixyimVLtLP8T13/V0Qgv2e9I44+6OHgGyg7Mo3mxV5SA==',
}

function registryBaseUrl() {
  const raw = process.env.DSH_NPM_REGISTRY || process.env.npm_config_registry || 'https://registry.npmjs.org'
  return raw.replace(/\/+$/u, '')
}

function verifySha512(bytes, expectedIntegrity) {
  const expectedBase64 = expectedIntegrity.replace(/^sha512-/u, '')
  const actualBase64 = createHash('sha512').update(bytes).digest('base64')
  if (actualBase64 !== expectedBase64) {
    throw new Error(`dsh-market-pro integrity mismatch: expected ${expectedIntegrity}, got sha512-${actualBase64}`)
  }
}

async function ensureTarball() {
  mkdirSync(CACHE_DIR, { recursive: true })
  const tarballPath = join(CACHE_DIR, `${BUNDLED_MARKET_SPEC.name}-${BUNDLED_MARKET_SPEC.version}.tgz`)
  if (existsSync(tarballPath)) {
    const cached = readFileSync(tarballPath)
    try {
      verifySha512(cached, BUNDLED_MARKET_SPEC.integrity)
      return tarballPath
    } catch {
      rmSync(tarballPath, { force: true })
    }
  }

  const url = `${registryBaseUrl()}/${BUNDLED_MARKET_SPEC.name}/-/${BUNDLED_MARKET_SPEC.name}-${BUNDLED_MARKET_SPEC.version}.tgz`
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) {
    throw new Error(`failed to download ${url}: HTTP ${response.status}`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  verifySha512(bytes, BUNDLED_MARKET_SPEC.integrity)
  writeFileSync(tarballPath, bytes)
  return tarballPath
}

function findPnpmPackageDir(pkgName) {
  const roots = [
    join(ROOT_DIR, 'node_modules', '.pnpm'),
    join(ROOT_DIR, 'upstream', 'deepseek-harness', 'node_modules', '.pnpm'),
  ]
  const safePrefix = `${pkgName.replaceAll('/', '+')}@`
  for (const pnpmRoot of roots) {
    if (!existsSync(pnpmRoot)) continue
    for (const entry of readdirSync(pnpmRoot)) {
      if (!entry.startsWith(safePrefix)) continue
      const candidate = join(pnpmRoot, entry, 'node_modules', pkgName)
      if (existsSync(join(candidate, 'package.json'))) return candidate
    }
  }
  return undefined
}

function copyRuntimeDependencies(rootManifest, targetNodeModules) {
  const visited = new Set()
  const queue = Object.keys(rootManifest.dependencies ?? {})
  while (queue.length > 0) {
    const depName = queue.shift()
    if (!depName || visited.has(depName)) continue
    visited.add(depName)
    const dst = join(targetNodeModules, depName)
    if (existsSync(join(dst, 'package.json'))) {
      const existingManifest = JSON.parse(readFileSync(join(dst, 'package.json'), 'utf8'))
      for (const nested of Object.keys(existingManifest.dependencies ?? {})) {
        queue.push(nested)
      }
      continue
    }
    const src = findPnpmPackageDir(depName)
    if (!src) {
      throw new Error(`stage-bundled-market: missing dependency "${depName}" in workspace pnpm store`)
    }
    mkdirSync(join(dst, '..'), { recursive: true })
    cpSync(src, dst, { recursive: true, dereference: true })
    const depManifest = JSON.parse(readFileSync(join(dst, 'package.json'), 'utf8'))
    for (const nested of Object.keys(depManifest.dependencies ?? {})) {
      queue.push(nested)
    }
  }
}

function resolveTarCommand() {
  if (process.platform === 'win32') {
    const systemTar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    if (existsSync(systemTar)) return systemTar
  }
  return 'tar'
}

export async function stageBundledMarket({ destinationDir = DEFAULT_DEST_DIR } = {}) {
  const tarball = await ensureTarball()
  const staging = mkdtempSync(join(tmpdir(), 'dsh-market-stage-'))
  try {
    execFileSync(resolveTarCommand(), ['-xzf', tarball, '-C', staging], { stdio: 'pipe' })
    const unpackedRoot = join(staging, 'package')
    const manifestPath = join(unpackedRoot, 'package.json')
    if (!existsSync(manifestPath)) {
      throw new Error('dsh-market-pro tarball omits package.json')
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (manifest.name !== BUNDLED_MARKET_SPEC.name || manifest.version !== BUNDLED_MARKET_SPEC.version) {
      throw new Error(`unexpected dsh-market-pro manifest: ${manifest.name}@${manifest.version}`)
    }
    copyRuntimeDependencies(manifest, join(unpackedRoot, 'node_modules'))

    rmSync(destinationDir, { recursive: true, force: true })
    mkdirSync(join(destinationDir, '..'), { recursive: true })
    cpSync(unpackedRoot, destinationDir, { recursive: true, dereference: true })
    return { tarball, destinationDir, version: manifest.version }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const result = await stageBundledMarket()
  console.log(`stage-bundled-market ok (dir=${result.destinationDir}, version=${result.version})`)
}
