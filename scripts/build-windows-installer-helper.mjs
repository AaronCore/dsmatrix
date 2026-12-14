/**
 * Compile the 32-bit x86 native helpers used by the Windows NSIS installer:
 *   - `installer-helper.dll`: kernel32-only process directory matcher
 *     (`InstallerFindProcess`) and Job-Object status-app launcher/stopper.
 *   - `restart-status.exe`: standalone Win32 status banner process for silent
 *     upgrades (dynamically loads dwmapi/dwrite/d2d1 from System32).
 *
 * Run directly with `--test` on Windows to compile both artifacts into a
 * temporary folder and exercise them through 32-bit Windows PowerShell.
 *
 * @module desktop/scripts/build-windows-installer-helper
 */

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const APP_DIR = fileURLToPath(new URL('..', import.meta.url))
export const HELPER_BUILD_SCRIPT = fileURLToPath(import.meta.url)
export const INSTALLER_HELPER_SOURCE = join(APP_DIR, 'scripts', 'installer', 'installer-helper.cpp')
export const RESTART_STATUS_SOURCE = join(APP_DIR, 'scripts', 'installer', 'restart-status.cpp')

function locateVcVars32() {
  const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const vswhere = join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  if (!existsSync(vswhere)) {
    throw new Error('Visual Studio Build Tools not found (missing ' + vswhere + '); install the MSVC x86 C++ build tools to build the Windows NSIS helpers.')
  }
  const installPath = execFileSync(vswhere, [
    '-latest',
    '-products', '*',
    '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-property', 'installationPath',
  ], { encoding: 'utf8' }).trim()
  if (installPath === '') {
    throw new Error('Visual Studio C++ x86 build tools (Microsoft.VisualStudio.Component.VC.Tools.x86.x64) are not installed.')
  }
  const vcvars32 = join(installPath, 'VC', 'Auxiliary', 'Build', 'vcvars32.bat')
  if (!existsSync(vcvars32)) {
    throw new Error('Expected MSVC x86 environment script at ' + vcvars32)
  }
  return vcvars32
}

/**
 * Compile `installer-helper.dll` and `restart-status.exe` (x86) into `outDir`.
 * @param {string} outDir
 * @returns {{ helperDll: string, statusExe: string }}
 */
export function buildWindowsInstallerHelpers(outDir) {
  if (process.platform !== 'win32') {
    throw new Error('buildWindowsInstallerHelpers can only run on Windows')
  }
  for (const source of [INSTALLER_HELPER_SOURCE, RESTART_STATUS_SOURCE]) {
    if (!existsSync(source)) throw new Error('Missing native helper source: ' + source)
  }
  mkdirSync(outDir, { recursive: true })
  const helperDll = join(outDir, 'installer-helper.dll')
  const statusExe = join(outDir, 'restart-status.exe')
  const objDir = join(outDir, 'obj')
  mkdirSync(objDir, { recursive: true })

  const vcvars32 = locateVcVars32()
  const buildBat = join(objDir, 'build.cmd')
  // Pass every path through environment variables under UTF-8 codepage so
  // non-ASCII workspace paths and '%' characters never corrupt batch expansion.
  writeFileSync(buildBat, [
    '@echo off',
    'chcp 65001 >nul',
    'call "%DSH_HELPER_VCVARS%" >nul',
    'if errorlevel 1 exit /b %errorlevel%',
    'cl.exe /nologo /LD /MT /O1 /W4 /WX /EHsc "%DSH_HELPER_DLL_SRC%" /Fe:"%DSH_HELPER_DLL_OUT%" /Fo:"%DSH_HELPER_DLL_OBJ%" /link /NOLOGO /IMPLIB:"%DSH_HELPER_DLL_LIB%" kernel32.lib',
    'if errorlevel 1 exit /b %errorlevel%',
    'cl.exe /nologo /MT /O1 /W4 /WX /EHsc "%DSH_STATUS_EXE_SRC%" /Fe:"%DSH_STATUS_EXE_OUT%" /Fo:"%DSH_STATUS_EXE_OBJ%" /link /NOLOGO /SUBSYSTEM:WINDOWS kernel32.lib user32.lib gdi32.lib shell32.lib advapi32.lib',
    'exit /b %errorlevel%',
  ].join('\r\n') + '\r\n', 'utf8')

  try {
    execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', buildBat], {
      env: {
        ...process.env,
        DSH_HELPER_VCVARS: vcvars32,
        DSH_HELPER_DLL_SRC: INSTALLER_HELPER_SOURCE,
        DSH_HELPER_DLL_OUT: helperDll,
        DSH_HELPER_DLL_OBJ: join(objDir, 'installer-helper.obj'),
        DSH_HELPER_DLL_LIB: join(objDir, 'installer-helper.lib'),
        DSH_STATUS_EXE_SRC: RESTART_STATUS_SOURCE,
        DSH_STATUS_EXE_OUT: statusExe,
        DSH_STATUS_EXE_OBJ: join(objDir, 'restart-status.obj'),
      },
      stdio: 'pipe',
      encoding: 'utf8',
      windowsHide: true,
    })
  } catch (error) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : ''
    const stderr = typeof error?.stderr === 'string' ? error.stderr.trim() : ''
    const details = [stdout, stderr].filter(Boolean).join('\n')
    throw new Error('Failed to compile Windows NSIS native helpers' + (details ? ':\n' + details : ''))
  }

  if (!existsSync(helperDll) || !existsSync(statusExe)) {
    throw new Error('MSVC finished without producing both ' + helperDll + ' and ' + statusExe)
  }
  return { helperDll, statusExe }
}

function runNativeHelperTest() {
  const work = mkdtempSync(join(tmpdir(), 'dsh-installer-helper-test-'))
  try {
    const { helperDll, statusExe } = buildWindowsInstallerHelpers(work)
    console.log('✓ compiled x86 installer-helper.dll (kernel32-only) and restart-status.exe with /W4 /WX')

    const sysWow64Ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'SysWOW64', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    if (!existsSync(sysWow64Ps)) {
      throw new Error('32-bit Windows PowerShell not found at ' + sysWow64Ps)
    }

    // Exercise special characters (spaces, parentheses, single quote, comma) in
    // the helper directory path, plus a separate directory rename lock check.
    const specialPluginsDir = join(work, "O'Brien (Work), Test")
    mkdirSync(specialPluginsDir, { recursive: true })
    const specialHelperDll = join(specialPluginsDir, 'dsh-installer-helper.dll')
    const specialStatusExe = join(specialPluginsDir, 'dsh-restart-status.exe')
    copyFileSync(helperDll, specialHelperDll)
    copyFileSync(statusExe, specialStatusExe)

    const nestedAppDir = join(work, 'app-root', 'sub')
    mkdirSync(nestedAppDir, { recursive: true })
    const nestedExe = join(nestedAppDir, 'child-node.exe')
    copyFileSync(process.execPath, nestedExe)

    const renameSrc = join(work, 'rename-check-dir')
    const renameDst = join(work, 'rename-check-dir-renamed')
    mkdirSync(renameSrc)

    const psScript = `
$ErrorActionPreference = 'Stop'
$dll = $env:DSH_TEST_DLL
$statusExe = $env:DSH_TEST_STATUS_EXE
$nodeExe = $env:DSH_TEST_NODE
$appRoot = $env:DSH_TEST_APP_ROOT
$nestedExe = $env:DSH_TEST_NESTED_EXE
$missingDir = $env:DSH_TEST_MISSING_DIR
$renameSrc = $env:DSH_TEST_RENAME_SRC
$renameDst = $env:DSH_TEST_RENAME_DST
$specialDir = $env:DSH_TEST_SPECIAL_DIR

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class HelperNative {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr LoadLibraryW(string path);

    [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
    public static extern IntPtr GetProcAddress(IntPtr module, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool FreeLibrary(IntPtr module);

    [UnmanagedFunctionPointer(CallingConvention.Cdecl, CharSet = CharSet.Unicode)]
    public delegate int FindProcessFn(string installDir, string mainExeName);

    [UnmanagedFunctionPointer(CallingConvention.Cdecl, CharSet = CharSet.Unicode)]
    public delegate IntPtr StartStatusFn(string helperExe, string installerExe, int language, string theme, string text);

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    public delegate void StopStatusFn(IntPtr job);

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    public delegate int SignalReadyFn();
}
"@

$module = [HelperNative]::LoadLibraryW($dll)
if ($module -eq [IntPtr]::Zero) { throw "LoadLibraryW failed for $dll" }
try {
    $findPtr = [HelperNative]::GetProcAddress($module, 'InstallerFindProcess')
    $startPtr = [HelperNative]::GetProcAddress($module, 'InstallerStartStatusApp')
    $stopPtr = [HelperNative]::GetProcAddress($module, 'InstallerStopStatusApp')
    $readyPtr = [HelperNative]::GetProcAddress($module, 'InstallerSignalReady')
    if ($findPtr -eq [IntPtr]::Zero -or $startPtr -eq [IntPtr]::Zero -or $stopPtr -eq [IntPtr]::Zero -or $readyPtr -eq [IntPtr]::Zero) {
        throw 'Missing expected export in installer-helper.dll'
    }
    $findFn = [Runtime.InteropServices.Marshal]::GetDelegateForFunctionPointer($findPtr, [HelperNative+FindProcessFn])
    $startFn = [Runtime.InteropServices.Marshal]::GetDelegateForFunctionPointer($startPtr, [HelperNative+StartStatusFn])
    $stopFn = [Runtime.InteropServices.Marshal]::GetDelegateForFunctionPointer($stopPtr, [HelperNative+StopStatusFn])
    $readyFn = [Runtime.InteropServices.Marshal]::GetDelegateForFunctionPointer($readyPtr, [HelperNative+SignalReadyFn])

    # Verify InstallerSignalReady parses --dsh-ready-file=<path> from process argv
    # (which survives UAC_RunElevated) and refuses to overwrite an existing file.
    $readyMarker = $env:DSH_TEST_READY_MARKER
    $firstSignal = $readyFn.Invoke()
    if ($firstSignal -ne 1) { throw "Expected InstallerSignalReady() == 1, got $firstSignal" }
    if ((Get-Content -LiteralPath $readyMarker -Raw) -ne '1') { throw "Unexpected ready marker content at $readyMarker" }
    Set-Content -LiteralPath $readyMarker -Value 'keep' -NoNewline
    $secondSignal = $readyFn.Invoke()
    if ($secondSignal -ne 0) { throw "Expected InstallerSignalReady() == 0 when marker exists, got $secondSignal" }
    if ((Get-Content -LiteralPath $readyMarker -Raw) -ne 'keep') { throw 'InstallerSignalReady overwrote an existing file' }

    # Match a child process running inside a subdirectory of $appRoot (with trailing backslash).
    $child = Start-Process -FilePath $nestedExe -ArgumentList @('-e', 'setInterval(()=>{}, 1000)') -PassThru -WindowStyle Hidden
    try {
        $matched = -1
        for ($i = 0; $i -lt 30; $i++) {
            $matched = $findFn.Invoke($appRoot + '\\', 'DSH Desktop Pro.exe')
            if ($matched -eq 0) { break }
            Start-Sleep -Milliseconds 100
        }
        if ($matched -ne 0) { throw "Expected InstallerFindProcess(appRoot\\) == 0 for subdirectory child, got $matched" }
    } finally {
        if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
    }

    $absentAfterExit = $findFn.Invoke($appRoot, 'DSH Desktop Pro.exe')
    if ($absentAfterExit -ne 1) { throw "Expected InstallerFindProcess(appRoot) == 1 after child exit, got $absentAfterExit" }

    $absentMissing = $findFn.Invoke($missingDir, 'DSH Desktop Pro.exe')
    if ($absentMissing -ne 1) { throw "Expected InstallerFindProcess(missingDir) == 1, got $absentMissing" }

    # Start the standalone status executable from a path with quotes, parens, and comma.
    Set-Location -LiteralPath $renameSrc
    $job = $startFn.Invoke($statusExe, $nodeExe, 2052, 'dark', '正在安装更新，更新完成后将自动重启应用。')
    if ($job -eq [IntPtr]::Zero) { throw 'InstallerStartStatusApp returned NULL' }

    $bannerPid = 0
    try {
        for ($i = 0; $i -lt 60; $i++) {
            $proc = Get-CimInstance Win32_Process -Filter "Name = 'dsh-restart-status.exe'" |
                Where-Object { $_.ExecutablePath -eq $statusExe } |
                Select-Object -First 1
            if ($proc) {
                $winProc = Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue
                if ($winProc -and $winProc.MainWindowHandle -ne [IntPtr]::Zero -and $winProc.MainWindowTitle -eq 'DSH Desktop Pro') {
                    $bannerPid = [int]$proc.ProcessId
                    break
                }
            }
            Start-Sleep -Milliseconds 100
        }
        if ($bannerPid -eq 0) { throw 'Standalone status window did not appear within 6s' }

        # Verify the status process did not inherit $renameSrc as its working directory.
        Set-Location -LiteralPath $env:TEMP
        [System.IO.Directory]::Move($renameSrc, $renameDst)
    } finally {
        $stopFn.Invoke($job)
    }

    $closed = $false
    for ($i = 0; $i -lt 50; $i++) {
        if (-not (Get-Process -Id $bannerPid -ErrorAction SilentlyContinue)) {
            $closed = $true
            break
        }
        Start-Sleep -Milliseconds 100
    }
    if (-not $closed) { throw "Status window process $bannerPid survived InstallerStopStatusApp" }
} finally {
    [void][HelperNative]::FreeLibrary($module)
}

# Prove neither DLL pin nor status process keeps $PLUGINSDIR locked on exit.
Remove-Item -LiteralPath $specialDir -Recurse -Force
if (Test-Path -LiteralPath $specialDir) { throw "Could not delete $specialDir after unloading helper" }
`

    const readyMarker = join(specialPluginsDir, 'ready marker.flag')
    const psScriptFile = join(work, 'test-helper.ps1')
    // Windows PowerShell 5.1 requires a UTF-8 BOM to decode non-ASCII .ps1 files reliably under GBK locales.
    writeFileSync(psScriptFile, '\uFEFF' + psScript, 'utf8')
    execFileSync(sysWow64Ps, [
      '-NoProfile',
      '-NonInteractive',
      '-File',
      psScriptFile,
      '--dsh-ready-file=' + readyMarker,
    ], {
      env: {
        ...process.env,
        DSH_TEST_DLL: specialHelperDll,
        DSH_TEST_STATUS_EXE: specialStatusExe,
        DSH_TEST_NODE: process.execPath,
        DSH_TEST_APP_ROOT: join(work, 'app-root'),
        DSH_TEST_NESTED_EXE: nestedExe,
        DSH_TEST_MISSING_DIR: join(work, 'nonexistent-dir'),
        DSH_TEST_RENAME_SRC: renameSrc,
        DSH_TEST_RENAME_DST: renameDst,
        DSH_TEST_SPECIAL_DIR: specialPluginsDir,
        DSH_TEST_READY_MARKER: readyMarker,
      },
      stdio: 'inherit',
    })
    if (!existsSync(renameDst)) {
      throw new Error('Expected directory rename check to succeed')
    }
    renameSync(renameDst, renameSrc)
    console.log('✓ InstallerSignalReady parses --dsh-ready-file from argv (with spaces/special chars) without overwriting')
    console.log('✓ InstallerFindProcess matches subdirectory processes under $INSTDIR (with trailing slash normalization)')
    console.log('✓ InstallerStartStatusApp + restart-status.exe handle special-char paths without locking $INSTDIR or $PLUGINSDIR')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--test')) {
    if (process.argv.includes('--if-windows') && process.platform !== 'win32') {
      console.log('✓ skipped Windows NSIS native helper test on ' + process.platform)
      process.exit(0)
    }
    runNativeHelperTest()
  } else {
    const outArg = process.argv.indexOf('--out-dir')
    const outDir = outArg >= 0 && process.argv[outArg + 1] ? process.argv[outArg + 1] : join(APP_DIR, '.build', 'nsis-helper')
    const built = buildWindowsInstallerHelpers(outDir)
    console.log(JSON.stringify(built))
  }
}
