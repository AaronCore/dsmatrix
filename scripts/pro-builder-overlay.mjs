import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const ROOT_DIR = resolve(import.meta.dirname, '..')
const PRO_PACKAGE_JSON = join(ROOT_DIR, 'package.json')
const BUILD_DIR = join(ROOT_DIR, '.build')
const RESOURCES_DIR = join(ROOT_DIR, 'resources')
const PRO_WIN_INSTALLER_SCRIPT = join(ROOT_DIR, 'scripts', 'prepare-pro-windows-installer.ps1')
const PRO_TRAY_ICO = join(BUILD_DIR, 'tray-pro.ico')

function readProPackageManifest() {
  const manifest = JSON.parse(readFileSync(PRO_PACKAGE_JSON, 'utf8'))
  if (typeof manifest.version !== 'string' || !manifest.version) {
    throw new Error('pro-builder-overlay: root package.json has no version')
  }
  return manifest
}

export function resolveProAppVersion(env = process.env) {
  const fromEnv = env.DSH_PRO_APP_VERSION?.trim()
  if (fromEnv) return fromEnv
  return readProPackageManifest().version
}

function mergeSignIgnore(existing) {
  const patterns = Array.isArray(existing)
    ? [...existing]
    : typeof existing === 'string'
      ? [existing]
      : []
  const required = [
    '/Contents/Resources/app\\.asar\\.unpacked/dsh(?:/|$)',
    '/Contents/Resources/runtime/primary-runtime(?:/|$)',
  ]
  for (const pattern of required) {
    if (!patterns.includes(pattern)) patterns.push(pattern)
  }
  return patterns
}

function normalizeExtraEntries(existing) {
  return Array.isArray(existing) ? [...existing] : []
}

export function applyProBuilderOverlay(baseConfig, env = process.env) {
  const proManifest = readProPackageManifest()
  const proVersion = resolveProAppVersion(env)
  const unsigned = env.DSH_DESKTOP_UNSIGNED === '1'
  const releaseMode = env.DSH_PRO_RELEASE === '1'
  const artifactSuffix = releaseMode || !unsigned ? '' : '-unsigned'

  const proFileNames = ['pro-extension.mjs', 'pro-preload.cjs', 'pro-shell-preload.cjs']
    .filter((name) => existsSync(join(BUILD_DIR, name)))
  const proFiles = proFileNames.length > 0
    ? [{ from: BUILD_DIR, to: 'lib', filter: proFileNames }]
    : []

  const targetPlatform = env.DSH_DESKTOP_TARGET_PLATFORM ?? process.platform
  const baseExtraResources = normalizeExtraEntries(baseConfig.extraResources)
  const hasTrayIco = baseExtraResources.some((entry) => entry && typeof entry === 'object' && entry.to === 'tray.ico')
  const useProTrayIco = hasTrayIco && (targetPlatform === 'win32' || existsSync(PRO_TRAY_ICO))
  const filteredBaseExtraResources = baseExtraResources.filter(
    (entry) => !(entry && typeof entry === 'object' && (entry.to === 'icon.png' || (useProTrayIco && entry.to === 'tray.ico'))),
  )

  const proExtraResources = [
    { from: join(RESOURCES_DIR, 'icon-win.png'), to: 'icon.png' },
    ...(useProTrayIco ? [{ from: PRO_TRAY_ICO, to: 'tray.ico' }] : []),
    ...(existsSync(join(BUILD_DIR, 'policy-plugin.mjs'))
      ? [{ from: join(BUILD_DIR, 'policy-plugin.mjs'), to: 'policy-plugin.mjs' }]
      : []),
    ...(existsSync(join(BUILD_DIR, 'workbench-plugin'))
      ? [{ from: join(BUILD_DIR, 'workbench-plugin'), to: 'workbench-plugin', filter: ['**/*'] }]
      : []),
    ...(existsSync(join(BUILD_DIR, 'bundled-plugins'))
      ? [{ from: join(BUILD_DIR, 'bundled-plugins'), to: 'bundled-plugins', filter: ['**/*'] }]
      : []),
    ...(existsSync(join(ROOT_DIR, 'src', 'pro', 'pro-overlay.patch.yml'))
      ? [{ from: join(ROOT_DIR, 'src', 'pro', 'pro-overlay.patch.yml'), to: 'pro-overlay.patch.yml' }]
      : []),
    ...(existsSync(join(ROOT_DIR, 'NOTICE'))
      ? [{ from: join(ROOT_DIR, 'NOTICE'), to: 'NOTICE' }]
      : []),
    {
      from: RESOURCES_DIR,
      to: 'pro-icons',
      filter: ['iconMenuTemplate*.png', 'iconTray*.png'],
    },
  ]

  const baseBeforeBuild = typeof baseConfig.beforeBuild === 'function' ? baseConfig.beforeBuild : undefined
  const installerUiDir = typeof baseConfig.nsis?.installerSidebar === 'string'
    ? dirname(baseConfig.nsis.installerSidebar)
    : undefined

  const beforeBuild = async (...args) => {
    const result = baseBeforeBuild ? await baseBeforeBuild(...args) : true
    if (targetPlatform === 'win32' && installerUiDir !== undefined) {
      if (process.platform !== 'win32') {
        throw new Error(
          `[pro-builder-overlay] Windows installer branding requires a win32 host (current host: ${process.platform}).`,
        )
      }
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          PRO_WIN_INSTALLER_SCRIPT,
          '-OutputDirectory',
          installerUiDir,
          '-IconPath',
          join(RESOURCES_DIR, 'icon-win.png'),
          '-TrayIcoPath',
          PRO_TRAY_ICO,
        ],
        { windowsHide: true },
      )
    }
    return result
  }

  const proExtendInfo = {
    CFBundleLocalizations: ['en', 'zh_CN'],
    NSMicrophoneUsageDescription:
      'DSH Desktop Pro 需要访问麦克风以进行语音转文字输入。/ DSH Desktop Pro uses your microphone to transcribe speech into message drafts.',
    NSDesktopFolderUsageDescription:
      'DSH Desktop Pro 需要访问桌面上的文件来完成你交给它的任务。/ DSH Desktop Pro needs Desktop files to carry out the tasks you give it.',
    NSDocumentsFolderUsageDescription:
      'DSH Desktop Pro 需要访问「文稿」中的文件来完成你交给它的任务。/ DSH Desktop Pro needs Documents files to carry out the tasks you give it.',
    NSDownloadsFolderUsageDescription:
      'DSH Desktop Pro 需要访问「下载」中的文件来完成你交给它的任务。/ DSH Desktop Pro needs Downloads files to carry out the tasks you give it.',
    NSRemovableVolumesUsageDescription:
      'DSH Desktop Pro 需要访问可移动磁盘上的项目文件。/ DSH Desktop Pro needs project files stored on removable volumes.',
    NSNetworkVolumesUsageDescription:
      'DSH Desktop Pro 需要访问网络位置上的项目文件。/ DSH Desktop Pro needs project files stored on network volumes.',
  }

  return {
    ...baseConfig,
    appId: 'io.github.bruc3van.dsh-desktop',
    productName: 'DSH Desktop Pro',
    copyright: `Copyright © ${new Date().getFullYear()} bruc3van`,
    protocols: [{ name: 'DSH Desktop Pro Join Link', schemes: ['dsh-pro'] }],
    electronLanguages: ['zh-CN', 'zh_CN', 'en-US', 'en'],
    artifactName: `dsh-desktop-pro-\${version}-\${os}-\${arch}${artifactSuffix}.\${ext}`,
    // Distinct package name isolates userData and Electron single-instance lock from official DeepSeek Harness.
    extraMetadata: {
      ...(baseConfig.extraMetadata ?? {}),
      name: 'dsh-desktop-pro',
      productName: 'DSH Desktop Pro',
      version: proVersion,
      ...(typeof proManifest.description === 'string' ? { description: proManifest.description } : {}),
      ...(typeof proManifest.homepage === 'string' ? { homepage: proManifest.homepage } : {}),
      ...(proManifest.repository !== undefined ? { repository: proManifest.repository } : {}),
      ...(proManifest.author !== undefined ? { author: proManifest.author } : {}),
      ...(typeof proManifest.license === 'string' ? { license: proManifest.license } : {}),
      ...(typeof proManifest.desktopName === 'string' ? { desktopName: proManifest.desktopName } : {}),
      dshDesktopAppId: 'io.github.bruc3van.dsh-desktop',
      dshProAppVersion: proVersion,
    },
    beforeBuild,
    files: [...normalizeExtraEntries(baseConfig.files), ...proFiles],
    extraResources: [...filteredBaseExtraResources, ...proExtraResources],
    mac: {
      ...(baseConfig.mac ?? {}),
      icon: join(RESOURCES_DIR, 'icon-mac.png'),
      identity: '-',
      sign: join(ROOT_DIR, 'scripts', 'sign-mac.mjs'),
      timestamp: 'none',
      hardenedRuntime: false,
      entitlements: undefined,
      entitlementsInherit: undefined,
      signIgnore: mergeSignIgnore(baseConfig.mac?.signIgnore),
      extendInfo: {
        ...(baseConfig.mac?.extendInfo ?? {}),
        ...proExtendInfo,
      },
    },
    win: {
      ...(baseConfig.win ?? {}),
      icon: join(RESOURCES_DIR, 'icon-win.png'),
      forceCodeSigning: false,
    },
    linux: {
      ...(baseConfig.linux ?? {}),
      executableName: 'dsh-desktop',
      syncDesktopName: true,
      icon: join(RESOURCES_DIR, 'icon-app.png'),
      category: 'Development',
      target: ['AppImage', 'deb'],
      desktop: {
        entry: {
          StartupWMClass: 'dsh-desktop',
        },
      },
    },
    deb: {
      ...(baseConfig.deb ?? {}),
      packageName: 'dsh-desktop',
      maintainer: 'bruc3van',
      synopsis: 'Independent DeepSeek Harness desktop client',
      packageCategory: 'devel',
      recommends: ['libayatana-appindicator3-1'],
      depends: [
        'libgtk-3-0',
        'libnotify4',
        'libnss3',
        'libxss1',
        'libxtst6',
        'xdg-utils',
        'libatspi2.0-0',
        'libuuid1',
        'libsecret-1-0',
        'libasound2t64 | libasound2',
        'apparmor',
      ],
      afterInstall: join(RESOURCES_DIR, 'deb-after-install.sh'),
      afterRemove: join(RESOURCES_DIR, 'deb-after-remove.sh'),
      fpm: [
        join(RESOURCES_DIR, 'dsh-desktop-deb.apparmor') + '=/opt/DSH Desktop Pro/resources/apparmor-profile',
        join(RESOURCES_DIR, 'linux-package-type') + '=/opt/DSH Desktop Pro/resources/package-type',
      ],
    },
    appImage: {
      ...(baseConfig.appImage ?? {}),
      executableArgs: [],
    },
    publish: null,
  }
}
