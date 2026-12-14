# 上游 Desktop 迁移阶段 0 Spike 验证报告

验证基线：`upstream/deepseek-harness` 锁定 `dsh-v0.3.0-rc.2`（`3c8592f5417a5cb74e52832ac656260f3a3b58ee`），宿主环境 macOS arm64，Node `v26.0.0`，pnpm `11.28.5`，Xcode `27.2`（Swift `6.4.2`）。

---

## Spike A：跨 pnpm Workspace 预编译隔离

- **验证目的**：确认主仓库 `src/pro/` 经 `esbuild` 预编译后引入上游 `apps/desktop`（`tsc-compat -b` + `tsdown` + `packagedImportsPlugin`）时能够通过构建与校验。
- **验证方法**：
  1. 在 `src/pro/` 下建立零上游导入的 `extension.ts`、`preload-addon.ts`、`shell-preload.ts`，使用 `scripts/build-pro.mjs` 产出 `.build/pro-extension.mjs`（ESM，external `electron` 与 `node:*`）、`.build/pro-preload.cjs`（CJS，external `electron`）、`.build/pro-shell-preload.cjs`（CJS，external `electron`）、`.build/policy-plugin.mjs` 与 `.build/workbench-plugin/`，并同步 stage 到 `upstream/deepseek-harness/apps/desktop/lib/`。
  2. 在 `apps/desktop/src/preload-app.ts` 通过 `require('./pro-preload.cjs')` 引入并内联，在 `apps/desktop/src/main.ts` 通过 `import(new URL('./pro-extension.mjs', import.meta.url).href)` 动态加载，执行 `pnpm run build`（`tsc-compat -b && pnpm run bundle`）。
- **验证结果**：
  - 使用 ESM `import ... from './pro-preload.cjs'` 会在 `tsc-compat -b` 阶段触发 `TS2307`（缺少 `.d.ts`）。
  - 改为 `require('./pro-preload.cjs')` 后，`tsc-compat -b` 与 `tsdown` 均通过；`packagedImportsPlugin` 未报错，产出的 `lib/preload-app.cjs` 已内联 `pro-preload.cjs`（体积由 `145.80 kB` 增至 `147.35 kB`），`lib/main.js` 保持对同级 `./pro-extension.mjs` 的按 URL 动态加载。
- **裁决**：路径可行。`preload-app.ts` 固定采用 `require('./pro-preload.cjs')` 由 `tsdown` 内联（满足 sandboxed preload 运行时 `require` polyfill 限制），`main.ts` 采用 `import(new URL('./pro-extension.mjs', import.meta.url).href)` 加载同级扩展产物，并由 `scripts/pro-builder-overlay.mjs` 将 `.build/pro-extension.mjs` 与 `.build/pro-shell-preload.cjs` 打入 `lib/`。

---

## Spike B：双版本解耦（`DSH_PRO_APP_VERSION`）

- **验证目的**：确认在保留上游 `0.3.0-rc.2` 用于 `prepare-dsh.ts`、`verifyDesktopRuntime` 校验的前提下，通过外置包装脚本将打包版本号与文件名解耦至 Pro 主版本（如 `0.14.0`）。
- **验证方法**：
  1. 对照执行 `validateDesktopBuildVersion('0.14.0', '0.3.0-rc.2')`；
  2. 在 `DSH_DESKTOP_UNSIGNED=1 DSH_DESKTOP_APP_ID=io.github.bruc3van.dsh-desktop DSH_PRO_APP_VERSION=0.14.0` 环境下执行 `applyProBuilderOverlay(createElectronBuilderConfig(process.env, 'darwin', 'arm64'), process.env)`。
- **验证结果**：
  - `validateDesktopBuildVersion('0.14.0', '0.3.0-rc.2')` 抛出主版本不匹配异常（符合预期）。
  - 外置覆写后，`base` 仍保留 `0.3.0-rc.2` 以通过上游检验；最终配置产出的 `appId` 为 `io.github.bruc3van.dsh-desktop`，`productName` 为 `DSH Desktop Pro`，`extraMetadata.version` 为 `0.14.0`，`artifactName` 为 `dsh-desktop-pro-${version}-${os}-${arch}-unsigned.${ext}`，`protocols[0].schemes` 为 `['dsh-pro']`，`publish` 为 `null`，`mac.signIgnore` 保留上游 `\\.pak$` 并追加排除 `app.asar.unpacked/dsh` 与 `runtime/primary-runtime`。
  - 注：`upstream/deepseek-harness/apps/desktop/scripts/desktop-build-paths.mjs` 的 `unpackedDesktopPaths()` 硬编码了 `DeepSeek Harness`，阶段 1 需通过 `04-packaging-pro-overlay.patch` 使之识别覆写后的 `productName` 与 Linux `executableName`。
- **裁决**：路径可行。上游 `DSH_DESKTOP_BUILD_VERSION` 保持跟随上游 tag，`DSH_PRO_APP_VERSION` 仅由 `scripts/pro-builder-overlay.mjs` 消费。

---

## Spike C：`primary-runtime` 扩展与 Windows NSIS 自定义目录原地升级兼容性

### C.1 `primary-runtime` 办公库扩展
- **验证方法**：
  1. 执行上游 `prepare:primary-runtime`（带 `NODE_USE_ENV_PROXY=1` 通过本地代理完成下载）。
  2. 执行 `scripts/extend-primary-runtime.mjs`：读取 `primary-runtime/runtime.json` 的 `pythonPackages` 生成 `constraints.txt`，使用 `uv pip install --python <python3> --constraint <constraints.txt>` 安装 `defusedxml`、`pdfplumber`、`reportlab`、`matplotlib` 及其兼容传递依赖，并从 `runtime-packs/agent/package.json` 通过自带 Node + pnpm 安装 `docx`、`pdf-lib`、`pptxgenjs`、`react`、`react-dom`、`react-icons`、`sharp` 至 `dependencies/node/node_modules`，同步回写 `runtime.json`。
  3. 执行 `pip check`、全量 Python/Node `import` 检查及上游 `smokePrimaryRuntime()`。
- **验证结果**：
  - 安装 `16` 个 Python 包（含 `defusedxml==0.7.1`、`pdfplumber==0.11.10`、`reportlab==5.1.0`、`matplotlib==3.11.2`）未破坏上游锁定的 `numpy==2.3.5`、`pandas==3.0.1`、`Pillow==12.3.0`、`lxml==6.1.3`；`runtime.json` 扩展至 `30` 个 Python 分发；
  - `pip check`、Node 模块解析与上游 `smokePrimaryRuntime()` 全部通过，耗时 `24s`。

### C.2 Windows NSIS 自定义目录原地升级兼容性
- **检查对象**：本仓库 `app-builder-lib@26.15.3` 与上游 `app-builder-lib@26.17.0` 的 `NsisTarget.js`，以及上游 `apps/desktop/scripts/installer.nsh`、`apps/desktop/installer/path.nsh`、`apps/desktop/installer/pages.nsh`、`apps/desktop/scripts/windows-directory-installer.mjs`。
- **检查结论**：
  1. 两版本 `app-builder-lib` 计算 `APP_GUID` / `INSTALL_REGISTRY_KEY` 的逻辑完全一致：`UUID.v5(appInfo.id, ELECTRON_BUILDER_NS_UUID)`。只要保持 `appId: 'io.github.bruc3van.dsh-desktop'` 与 `productName: 'DSH Desktop Pro'`（对应 `${APP_EXECUTABLE_FILENAME}` 为 `DSH Desktop Pro.exe`），`v0.13.1` 老用户的注册表键值 `HKCU\${INSTALL_REGISTRY_KEY}\InstallLocation` 与可执行文件名均与新安装包一致。
  2. 上游 `installer.nsh` 在 `customInit` 读取 `HKCU`（via `initMultiUser`）后执行 `StrCpy $InstallerPath $INSTDIR`；`path.nsh` 的 `InstallerPreflight` 校验 `ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"`，当 `$0 == $INSTDIR` 且 `$INSTDIR\${APP_EXECUTABLE_FILENAME}` 存在时跳过空目录检查；`windows-directory-installer.mjs` 的 `uninstallOldVersion` 在 `$R4 == $INSTDIR` 时跳过旧卸载程序，由 `dshStageApplication` + `dshPromoteDirectories` 对原目录执行目录换名原地替换。
  3. 同时上游 `installer/pages.nsh` 已在欢迎页提供 `$(INSTALLER_CHOOSE_PATH)` 供新装用户选择自定义安装目录。
  4. 注意事项：上游 `electron-builder-config.mjs` 的 `packageTarget` 默认对非 `darwin`/`linux` 的 `unsigned` 构建仍检查 `.env.windows` 签名配置，阶段 1 需通过 `04-packaging-pro-overlay.patch` 允许 `win-x64` 在 `unsigned` 模式下走 `localUnsignedPackageEnvironment()` 并定制 `installer/locales` 与 `brand.bmp` 品牌资产。
- **裁决**：**允许在阶段 4 淘汰 Pro 侧自维护 NSIS 代码**（`scripts/windows-directory-installer.mjs`、`scripts/build-windows-installer-helper.mjs`、`resources/installer.nsh`），改用上游 NSIS 目录换名安装器，阶段 4 上线前发 `v0.14.0-rc.1` 在 Windows 实机执行 `D:\` 自定义目录覆盖升级点验。

---

## Spike D：macOS 内外双签名隔离与预公证 Helper

- **验证目的**：确认使用 `@deepseek-ai/dsh-cua-macos@0.3.0-rc.2` 的预公证 `DSH Computer Use.app` 时，外层主应用签名不破坏内嵌 Helper 的 Developer ID 签名与 Apple 公证票据。
- **验证方法**：
  1. 执行 `scripts/stage-macos-cua-helper.mjs` 从 npm 下载 `@deepseek-ai/dsh-cua-macos@0.3.0-rc.2` 并校验 SHA-512，提取 `cua-helper.json` 与 `native/bin/{darwin-arm64,darwin-x64}`。
  2. 构造含内嵌 `DSH Computer Use.app`（位于 `Contents/Resources/app.asar.unpacked/dsh/...`）的测试 `.app`，通过更新后的 `scripts/sign-mac.mjs` 传入 `hardenedRuntime: false` 与 `ignore` 回调（匹配 `mac.signIgnore`）执行签名。
- **验证结果**：
  - 双架构预公证 `DSH Computer Use.app` 均通过 `codesign --verify --deep --strict` 与 `xcrun stapler validate`（`Identifier=com.deepseek.harness.computer-use`, `TeamIdentifier=NAN929V4UM`）。
  - 对外层测试 `.app` 执行签名后，外层通过 `codesign --verify --strict`，内嵌 `DSH Computer Use.app` 的 `codesign -dv` 输出与签名前字节完全一致，且 `codesign --verify --deep --strict` 与 `xcrun stapler validate` 均通过。
  - 本机工具链已具备 `Swift 6.4.2`（`Xcode 27.2`）与 `Python 3.14.4`，`build_app.py` 源码编译兜底条件完整。
- **裁决**：路径可行。主路径使用 `scripts/stage-macos-cua-helper.mjs` 提取官方预公证 Helper，`scripts/sign-mac.mjs` 结合 `mac.signIgnore` 保证内外双签名隔离。

---

## Spike E：`ELECTRON_RUN_AS_NODE` 传播行为与 CI 耗时评估

- **验证目的**：实测上游 `scrubbedParentEnv()` 对 `ELECTRON_RUN_AS_NODE` 的处理并评估基准构建耗时。
- **验证结果**：
  1. 在 `ELECTRON_RUN_AS_NODE=1` 下直接调用 `upstream/deepseek-harness/packages/subprocess/subprocess/lib/index.js` 的 `scrubbedParentEnv()`，返回对象中仍包含 `ELECTRON_RUN_AS_NODE: "1"`（仅过滤 `SENSITIVE_ENV_PATTERN` 与 `DSH_` 前缀）。**裁决**：阶段 1 在 `upstream-patches/01-desktop-host-pro-hooks.patch` 中为 `scrubbedParentEnv()` 增加 1 行过滤 `key.toUpperCase() !== 'ELECTRON_RUN_AS_NODE'`（并向上游提交 PR 备选）。
  2. 上游基线构建实测耗时（macOS arm64，冷态）：
     - `pnpm run build:lib:host`：`1m37s`（包含 55 个 Typert 产物与全部 workspace host 库）
     - `prepare:primary-runtime`（冷下载）：`3m55s`（注意在代理环境下 Node `fetch()` 需显式设置 `NODE_USE_ENV_PROXY=1`）
     - `extend-primary-runtime.mjs`：`24s`
     - `stage-macos-cua-helper.mjs`：`10s`
  3. **CI 缓存策略**：GitHub Actions 缓存 `upstream/deepseek-harness/apps/desktop/.desktop-build/targets/<target>/downloads`（或 `DSH_DESKTOP_PACKAGE_CACHE_DIR` 下的 `downloads/` 与 `pnpm-store/`）以及 `pnpm store`、`~/.cache/electron`、`.build/downloads/`；对 `build:lib:host` 与原生编译仅在对应包源码或锁文件变更时执行全量重编。
