import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { classifyChangedFiles } from './detect-ci-scope.mjs'
import { canExtendRuntimeOnHost } from './extend-primary-runtime.mjs'
import { assertMachOArch, readAsarHeader, readAsarText, resolveSmokeTarget, resolveSmokeTargetArch } from './smoke-upstream-desktop.mjs'
import { resolveSignatureTargetArgs } from './check-mac-signature.mjs'

assert.deepEqual(
  classifyChangedFiles(['docs/roadmap.md', 'AGENTS.md', 'README.md']),
  {
    docs_only: true,
    run_server: false,
    run_client_contracts: false,
    run_upstream_lint: false,
    run_desktop_package: false,
    changed_count: 3,
  },
)

assert.deepEqual(
  classifyChangedFiles(['NOTICE']),
  {
    docs_only: false,
    run_server: true,
    run_client_contracts: true,
    run_upstream_lint: false,
    run_desktop_package: true,
    changed_count: 1,
  },
)

assert.deepEqual(
  classifyChangedFiles(['apps/server/src/main.ts', 'apps/console/style.css']),
  {
    docs_only: false,
    run_server: true,
    run_client_contracts: false,
    run_upstream_lint: false,
    run_desktop_package: false,
    changed_count: 2,
  },
)

assert.deepEqual(
  classifyChangedFiles(['src/pro/extension.ts', 'packages/knowledge-plugin/src/host/index.ts']),
  {
    docs_only: false,
    run_server: true,
    run_client_contracts: true,
    run_upstream_lint: false,
    run_desktop_package: false,
    changed_count: 2,
  },
)

assert.deepEqual(
  classifyChangedFiles(['src/pro/preload-addon.ts']),
  {
    docs_only: false,
    run_server: true,
    run_client_contracts: true,
    run_upstream_lint: false,
    run_desktop_package: true,
    changed_count: 1,
  },
)

assert.deepEqual(
  classifyChangedFiles(['upstream-patches/03-main-and-preload-pro-hooks.patch']),
  {
    docs_only: false,
    run_server: true,
    run_client_contracts: true,
    run_upstream_lint: true,
    run_desktop_package: true,
    changed_count: 1,
  },
)

for (const pkgScript of [
  'scripts/build-workbench-plugin.mjs',
  'scripts/build-knowledge-plugin.mjs',
  'scripts/lib/verify-sandboxed-preload.mjs',
  'scripts/prepare-upstream-host.mjs',
]) {
  assert.equal(classifyChangedFiles([pkgScript]).run_desktop_package, true, `${pkgScript} must trigger desktop packaging`)
}

for (const fallbackScope of [
  classifyChangedFiles([]),
  classifyChangedFiles(['docs/roadmap.md'], { forceFull: true }),
]) {
  assert.equal(fallbackScope.docs_only, false)
  assert.equal(fallbackScope.run_server, true)
  assert.equal(fallbackScope.run_client_contracts, true)
  assert.equal(fallbackScope.run_upstream_lint, true)
  assert.equal(fallbackScope.run_desktop_package, true)
}

assert.deepEqual(canExtendRuntimeOnHost({ platform: 'darwin', arch: 'arm64' }, 'darwin', 'arm64'), {
  allowed: true,
  viaRosetta: false,
})
assert.deepEqual(canExtendRuntimeOnHost({ platform: 'darwin', arch: 'x64' }, 'darwin', 'arm64'), {
  allowed: true,
  viaRosetta: true,
})
assert.deepEqual(canExtendRuntimeOnHost({ platform: 'linux', arch: 'x64' }, 'darwin', 'arm64'), {
  allowed: false,
  viaRosetta: false,
})
assert.deepEqual(canExtendRuntimeOnHost({ platform: 'darwin', arch: 'arm64' }, 'darwin', 'x64'), {
  allowed: false,
  viaRosetta: false,
})

assert.deepEqual(resolveSmokeTarget(['--target', 'mac-x64'], {}, 'darwin', 'arm64'), { target: 'mac-x64', platform: 'darwin', arch: 'x64' })
assert.deepEqual(resolveSmokeTarget(['--target=win-x64'], {}, 'darwin', 'arm64'), { target: 'win-x64', platform: 'win32', arch: 'x64' })
assert.deepEqual(resolveSmokeTarget(['--target=linux-x64'], {}, 'darwin', 'arm64'), { target: 'linux-x64', platform: 'linux', arch: 'x64' })
assert.deepEqual(resolveSmokeTarget([], { DSH_DESKTOP_TARGET_PLATFORM: 'linux', DSH_DESKTOP_TARGET_ARCH: 'x64' }, 'darwin', 'arm64'), { target: 'linux-x64', platform: 'linux', arch: 'x64' })
assert.deepEqual(resolveSmokeTarget([], {}, 'win32', 'x64'), { target: 'win-x64', platform: 'win32', arch: 'x64' })
assert.throws(() => resolveSmokeTarget(['--target', 'freebsd-x64'], {}, 'linux', 'x64'))
assert.throws(() => resolveSmokeTarget(['--target'], {}, 'linux', 'x64'))

assert.equal(resolveSmokeTargetArch(['--target', 'mac-x64'], {}, 'arm64'), 'x64')
assert.equal(resolveSmokeTargetArch(['--target=mac-arm64'], {}, 'x64'), 'arm64')
assert.equal(resolveSmokeTargetArch([], { DSH_DESKTOP_TARGET_ARCH: 'x64' }, 'arm64'), 'x64')
assert.equal(resolveSmokeTargetArch([], {}, 'arm64'), 'arm64')
assert.throws(() => resolveSmokeTargetArch(['--target', 'win-x64'], {}, 'arm64'))
assert.throws(() => resolveSmokeTargetArch(['--target'], {}, 'arm64'))

assert.deepEqual(resolveSignatureTargetArgs(['--target', 'mac-x64'], {}, 'arm64'), {
  targetArch: 'x64',
  explicitPath: undefined,
})
assert.deepEqual(resolveSignatureTargetArgs(['--target=mac-x64', '/tmp/DSMatrix.app'], {}, 'arm64'), {
  targetArch: 'x64',
  explicitPath: '/tmp/DSMatrix.app',
})
assert.deepEqual(resolveSignatureTargetArgs([], { DSH_DESKTOP_TARGET_ARCH: 'x64' }, 'arm64'), {
  targetArch: 'x64',
  explicitPath: undefined,
})
assert.deepEqual(resolveSignatureTargetArgs(['--', '/tmp/DSMatrix.app'], {}, 'arm64'), {
  targetArch: 'arm64',
  explicitPath: '/tmp/DSMatrix.app',
})
assert.throws(() => resolveSignatureTargetArgs(['--target', 'linux-x64'], {}, 'arm64'))

const work = mkdtempSync(join(tmpdir(), 'dsmatrix-ci-tooling-'))
try {
  const arm64Bin = join(work, 'arm64-bin')
  const arm64Header = Buffer.alloc(32)
  arm64Header.writeUInt32LE(0xfeedfacf, 0)
  arm64Header.writeUInt32LE(0x0100000c, 4)
  writeFileSync(arm64Bin, arm64Header)
  assertMachOArch(arm64Bin, 'arm64')
  assert.throws(() => assertMachOArch(arm64Bin, 'x64'), /Mach-O arch mismatch/u)

  const x64Bin = join(work, 'x64-bin')
  const x64Header = Buffer.alloc(32)
  x64Header.writeUInt32LE(0xfeedfacf, 0)
  x64Header.writeUInt32LE(0x01000007, 4)
  writeFileSync(x64Bin, x64Header)
  assertMachOArch(x64Bin, 'x64')
  assert.throws(() => assertMachOArch(x64Bin, 'arm64'), /Mach-O arch mismatch/u)

  const fatBin = join(work, 'fat-bin')
  const fatHeader = Buffer.alloc(8 + 2 * 20)
  fatHeader.writeUInt32BE(0xcafebabe, 0)
  fatHeader.writeUInt32BE(2, 4)
  fatHeader.writeUInt32BE(0x0100000c, 8)
  fatHeader.writeUInt32BE(0x01000007, 28)
  writeFileSync(fatBin, fatHeader)
  assertMachOArch(fatBin, 'arm64')
  assertMachOArch(fatBin, 'x64')

  // Verify Chromium Pickle 4-byte alignment across all headerSize % 4 remainders.
  const prevBytes = Buffer.from('}\n}\n', 'utf8')
  const preloadBytes = Buffer.from('//preload-start\nmodule.exports = {}\n', 'utf8')
  for (let pad = 0; pad < 4; pad++) {
    const headerObj = {
      files: {
        lib: {
          files: {
            'prev.js': { size: prevBytes.length, offset: '0' },
            'preload-app.cjs': { size: preloadBytes.length, offset: String(prevBytes.length) },
          },
        },
      },
    }
    const baseJson = JSON.stringify(headerObj)
    const rawHeader = Buffer.from(baseJson + ' '.repeat(pad), 'utf8')
    const alignedLen = (rawHeader.length + 3) & ~3
    const prefix = Buffer.alloc(16 + alignedLen)
    prefix.writeUInt32LE(4, 0)
    prefix.writeUInt32LE(alignedLen + 8, 4)
    prefix.writeUInt32LE(alignedLen + 4, 8)
    prefix.writeUInt32LE(rawHeader.length, 12)
    rawHeader.copy(prefix, 16)
    const asarPath = join(work, `aligned-${pad}.asar`)
    writeFileSync(asarPath, Buffer.concat([prefix, prevBytes, preloadBytes]))
    const asar = readAsarHeader(asarPath)
    assert.equal(readAsarText(asar, ['lib', 'preload-app.cjs']), preloadBytes.toString('utf8'))
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}

console.log('✓ check-ci-tooling passed')
