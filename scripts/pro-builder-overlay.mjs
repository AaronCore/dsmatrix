import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const PRO_PACKAGE_JSON = join(ROOT_DIR, 'package.json')
const BUILD_DIR = join(ROOT_DIR, '.build')
const RESOURCES_DIR = join(ROOT_DIR, 'resources')

export function resolveProAppVersion(env = process.env) {
  const fromEnv = env.DSH_PRO_APP_VERSION?.trim()
  if (fromEnv) return fromEnv
  const manifest = JSON.parse(readFileSync(PRO_PACKAGE_JSON, 'utf8'))
  if (typeof manifest.version !== 'string' || !manifest.version) {
    throw new Error('pro-builder-overlay: root package.json has no version')
  }
  return manifest.version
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
  const proVersion = resolveProAppVersion(env)
  const unsigned = env.DSH_DESKTOP_UNSIGNED === '1'
  const releaseMode = env.DSH_PRO_RELEASE === '1'
  const artifactSuffix = releaseMode || !unsigned ? '' : '-unsigned'

  const proFiles = [
    ...(existsSync(join(BUILD_DIR, 'pro-extension.mjs'))
      ? [{ from: join(BUILD_DIR, 'pro-extension.mjs'), to: 'lib/pro-extension.mjs' }]
      : []),
    ...(existsSync(join(BUILD_DIR, 'pro-preload.cjs'))
      ? [{ from: join(BUILD_DIR, 'pro-preload.cjs'), to: 'lib/pro-preload.cjs' }]
      : []),
    ...(existsSync(join(BUILD_DIR, 'pro-shell-preload.cjs'))
      ? [{ from: join(BUILD_DIR, 'pro-shell-preload.cjs'), to: 'lib/pro-shell-preload.cjs' }]
      : []),
  ]

  const proExtraResources = [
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

  const proExtendInfo = {
    NSDesktopFolderUsageDescription:
      'Harness Agent 需要访问桌面上的文件来完成你交给它的任务。/ The Harness Agent needs Desktop files to carry out the tasks you give it.',
    NSDocumentsFolderUsageDescription:
      'Harness Agent 需要访问「文稿」中的文件来完成你交给它的任务。/ The Harness Agent needs Documents files to carry out the tasks you give it.',
    NSDownloadsFolderUsageDescription:
      'Harness Agent 需要访问「下载」中的文件来完成你交给它的任务。/ The Harness Agent needs Downloads files to carry out the tasks you give it.',
    NSRemovableVolumesUsageDescription:
      'Harness Agent 需要访问可移动磁盘上的项目文件。/ The Harness Agent needs project files stored on removable volumes.',
    NSNetworkVolumesUsageDescription:
      'Harness Agent 需要访问网络位置上的项目文件。/ The Harness Agent needs project files stored on network volumes.',
  }

  return {
    ...baseConfig,
    appId: 'io.github.bruc3van.dsh-desktop',
    productName: 'DSH Desktop Pro',
    copyright: `Copyright © ${new Date().getFullYear()} bruc3van`,
    protocols: [{ name: 'DSH Desktop Pro Join Link', schemes: ['dsh-pro'] }],
    electronLanguages: ['zh-CN', 'zh_CN', 'en-US', 'en'],
    artifactName: `dsh-desktop-pro-\${version}-\${os}-\${arch}${artifactSuffix}.\${ext}`,
    extraMetadata: {
      ...(baseConfig.extraMetadata ?? {}),
      version: proVersion,
      dshDesktopAppId: 'io.github.bruc3van.dsh-desktop',
      dshProAppVersion: proVersion,
    },
    files: [...normalizeExtraEntries(baseConfig.files), ...proFiles],
    extraResources: [...normalizeExtraEntries(baseConfig.extraResources), ...proExtraResources],
    mac: {
      ...(baseConfig.mac ?? {}),
      icon: join(RESOURCES_DIR, 'icon-mac.png'),
      identity: '-',
      sign: join(ROOT_DIR, 'scripts', 'sign-mac.mjs'),
      timestamp: 'none',
      hardenedRuntime: false,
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
      afterInstall: join(RESOURCES_DIR, 'deb-after-install.sh'),
      afterRemove: join(RESOURCES_DIR, 'deb-after-remove.sh'),
      fpm: [join(RESOURCES_DIR, 'dsh-desktop-deb.apparmor') + '=/etc/apparmor.d/dsh-desktop'],
    },
    publish: null,
  }
}
