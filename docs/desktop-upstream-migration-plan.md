# 基于官方 Desktop 源码重建 dsh-desktop-pro 客户端迁移方案

## 1. 背景与目标

当前 `dsh-desktop-pro` 采用独立 Electron 壳层启动官方 `dsh web`（`@deepseek-ai/dsh-web-app`）。自 DSH `0.3.0` 起，官方桌面客户端（`deepseek-harness/apps/desktop` 与 `apps/desktop-host`）新增了依赖 Electron 宿主壳层与打包期原生编译的桌面能力；在 `dsh-v0.3.0-rc.2` 中，Computer Use（`packages/computer-use/*`）与 `frame-forwarding`（`packages/shared-texture/frame-forwarding`）已从实验包毕业转正，并通过 `packages/bundle/web-app/cua.patch.yml` 默认编入 `@deepseek-ai/dsh-web-app`：

- Computer Use 实时悬浮窗预览（`dsh-app-cast` + `native/shared-texture` GPU 帧转发）
- Computer Use 操作窗口边框与虚拟指针动画（`dsh-cua-animations`）
- 原生 GPU Office 只读帧转发预览（`dsh-client-ui-office-frame-forwarding` + LibreOffice Kit）
- 右侧栏 Electron `<webview>` 浏览器（`dsh-client-ui-sidebar-browser`）
- 原生文件拖出（`file-drag`）、本地 `@path` 引用（`__DSH_HOST_PATHS__`）、文件另存与全局快捷键录制

本方案将客户端底座直接切换为官方 `apps/desktop`（保留 `main.ts` 主干与 `tsdown` 构建链路）与 `apps/desktop-host`，通过 6 处主进程扩展槽（Hooks）挂载预编译的纯 Pro 扩展库，承载企业模式、工作台插件、离线运行时、内置市场与托管更新体系，在复用官方全部桌面能力的同时收口并精简 Pro 定制层。

**许可证合规要求**：上游 `deepseek-harness` 采用 MIT 许可证，与当前仓库 Apache-2.0 许可证兼容。发布阶段须在仓库根目录及安装包随附的 `NOTICE` 文件中保留上游版权声明与 MIT 许可文本。

---

## 2. 架构决策与产品取舍

### 2.1 纯内置运行时与数据目录边界

1. 放弃探测连接已有本地 `dsh web`（Probe）、连接自定义远程 URL（Connect）以及切换本机 `PATH`/`npx` 运行时的模式，客户端固定运行内置运行时与官方 `desktop-host` 私有 IPC 通道（`dsh-app://app` 自定义协议）。
2. 保留对个人模式既有 `isolated` 数据目录（`<clientHome>/dsh`）的迁移与显式承接支持，避免既有隔离数据模式用户升级后丢失配置与会话引用。
3. 动态解析后的当前生效 `dshHome`（涵盖个人 `shared` 目录 `~/.dsh`、个人 `isolated` 目录 `<clientHome>/dsh` 及企业隔离根目录）统一传入 `DesktopProjectManager` 与 `DesktopFatalRecovery`，确保隔离目录场景下崩溃恢复操作落在正确的 `profiles/desktop`，避免无参调用 `resolveDesktopPaths()` 误写默认 `~/.dsh`。

### 2.2 仓库组织与集成方式（只读 Submodule + 上游 `main.ts` 扩展槽 + 纯 Pro 扩展库预编译隔离）

1. **只读 Submodule 精确锁定**：保留 `dsh-desktop-pro` 作为主仓库，将 `deepseek-harness` 作为只读 Git Submodule 挂载在 `upstream/deepseek-harness/`，精确锁定到目标发布 tag `dsh-v0.3.0-rc.2`（commit `3c8592f541`），不跟踪 `master` 分支，避免引入 `rc.2` 之后合入的未发布变更（例如 `@earendil-works/pi-ai` 升级至 `1.10.0` 导致的 `runtime-patch-policy.ts` 漂移）。
   - 不采用单独拷贝或 `git subtree` 抽离 `apps/desktop` 的原因：上游构建脚本直接依赖 monorepo 跨目录源码，包括 `apps/desktop/native/shared-texture/scripts/build.ts` 引用 `../../../../packages/shared-texture/frame-forwarding/native` 与 `../../../scripts/native-package-builds.mjs`，`apps/desktop/scripts/prepare-runtime.ts` 引用 `../../../packages/skill/tool-workspace-dependencies/src/index.ts`，`apps/desktop/scripts/prepare-dsh.ts` 引用 `../../../scripts/primary-runtime/prepare.ts` 与 `../../../scripts/libreoffice-packages.mjs`。
2. **保留上游 `apps/desktop/src/main.ts` 主干 + 6 处极薄 Pro 扩展槽**：
   - 上游 `apps/desktop/src/main.ts`（1,723 行）承载了 macOS `hiddenInset` + `vibrancy: 'sidebar'` 最小化恢复（`electron#25368`）、Windows `titleBarOverlay` 实时配色同步与自定义应用/编辑弹窗菜单、`dsh-app://` 与 WebSocket 鉴权及 `onBeforeSendHeaders` 源站重写、GPU 进程退出/跨文档导航/崩溃时的 `textures.reset()` 清理，以及各能力模块间的状态协调。独立重写主入口会复制并长期维护 700–900 行上游胶水代码。
   - 因此保留上游 `apps/desktop/src/main.ts` 主干，仅通过 `03-main-and-preload-pro-hooks.patch` 开出 6 处标准化 Hook 扩展槽（总 diff 控制在 50 行以内，只插单行回调、零业务逻辑），由 `src/pro/extension.ts` 实现回调：
     1. `singleInstance`：协议注册固定为 `dsh-pro://`，`second-instance` 透传 `argv` 解析 `dsh-pro://join?...` 深链。
     2. `beforeBoot`：执行 macOS 钥匙串静默探测、展示企业登录门禁页或首次角色分流页并解析动态 `dshHome`（同步注入 `DesktopProjectManager` 与 `DesktopFatalRecovery`）。
     3. `afterApplyRelease`：在 `DesktopProjectManager.applyRelease()` 锁内依次执行 `profiles/web` 到 `profiles/desktop` 迁移、内置市场落位与企业 `reconcile`。
     4. `hostLaunchOptions`：向 `DesktopHostProcess` 注入额外 `patchFiles`（挂载 `pro-overlay.patch.yml` 遥测禁用、`workbench-plugin` 与网络代理 overlay）及代理/`DSH_PRIMARY_RUNTIME` 环境变量。
     5. `updater`：关闭上游 `DesktopUpdateCoordinator`、`DesktopMandatoryUpdatePolicy`、`DesktopPolicyTestAuth` 与 `DesktopPlatformView`，接入 Pro 更新器并复用 `host.updateTasks` 与 `host.inspectQuit`。
     6. `brandingAndBridge`：设置 `DSH Desktop Pro` 品牌与企业白标热同步，挂载 macOS 鲸鱼托盘/Dock 菜单及 `window.desktop` 桥接。
3. **跨 pnpm Workspace 构建隔离（纯 Pro 扩展库预编译）**：
   - 上游 `apps/desktop/tsdown.config.ts` 启用了 `packagedImportsPlugin` 校验，并依赖上游工作区包事先编译出的 `lib/` 与 `process.env.DSH_CLIENT_VERSION` 定义，同时通过 `import.meta.url` 定位同级产物（`lib/operation-report-worker.js`、`lib/command-manager-entry.js`、`lib/welcome/`）与 `lib/native/<platform>-<arch>/*.node`。
   - 隔离边界设计：主仓库 `src/pro/` **零导入上游源码**，仅导入 `@dsh-desktop-pro/protocol`、`js-yaml`、`electron` 与 Node 内置模块；构建阶段由主仓库 `esbuild` 将其预编译为 `.build/pro-extension.mjs`、`.build/pro-preload.cjs`、`.build/pro-shell-preload.cjs`、`.build/policy-plugin.mjs` 与 `.build/workbench-plugin/`（仅保留 `electron` 与 Node 内置模块为 external）。最终 Electron 主入口与 preload 仍由上游 `apps/desktop/tsdown.config.ts` 编译并引用上述预编译产物，天然通过 `packagedImportsPlugin` 校验且不破坏上游相对路径布局。
4. **上游工作区补丁闭环**：
   - 优先利用上游原生 `apps/desktop/scripts/prepare-runtime-patches.ts` 的 `scope: 'runtime-only'` 补丁与哈希校验机制承接 `plugin-manager` 等运行时依赖补丁；仅对 `apps/desktop-host`（private 包）及必需源码改动的上游包执行局部重编与 `package-set` tarball 闭环，使 `prepare-dsh.ts` 消费到修改后的构建产物。
5. **上游升级契约检查**：
   - `scripts/upstream-check.mjs` 验证补丁可逆性、禁止业务代码侵入 `upstream/`、校验 6 处 Hook 槽位签名，并静态比对 `apps/desktop/src/ipc.ts` 导出的 `DESKTOP_IPC` 键集合变化，升级 tag 时阻断未同步的新增通道。

### 2.3 重型基础设施收敛与轻量化减法

为消除重复载荷、降低维护成本并保护存量老用户高频习惯，在主方案中确立以下 4 项收敛与裁剪边界：

1. **离线 Python 运行时收敛与协议 v6 兼容**：
   - 上游 `scripts/primary-runtime/prepare.ts` 与 `lock.json` 已内置 Node `24.22.3`、Python `3.12.14` 及预装 wheel（`numpy`、`pandas`、`Pillow`、`lxml`、`python-docx`、`python-pptx`、`openpyxl`、`XlsxWriter`、`pypdf` 等），打包后仅保留这一套主 Python 环境。
   - 构建阶段在扩展上游 `primary-runtime` 时补齐 Pro 额外依赖包（`pdfplumber`、`reportlab`、`matplotlib`、`defusedxml` 及办公 Node 库），向 `skill-office` 与通用 Shell 暴露同一套 Python。
   - 保持企业运行时协议 v6（`/v1/runtime-packs`、`bundled`/`local-first` 策略与 `DeviceAgentRuntimeReport` 上报）对外契约完全兼容：内置源底层指向打包的 `resources/runtime/primary-runtime`。
   - 裁减原 3,458 行的 `src/main/agent-runtime.ts`：删除针对内置离线包的本地 ZIP 解压 worker（`agent-runtime-worker.ts`）与全树自愈状态机（主安装包完整性已由上游 `verifyDesktopRuntime` 保障），仅保留“企业自定义运行时按需下载、验签并覆盖 `DSH_PRIMARY_RUNTIME`”路径；升级后若检测到老版本残留的 `<clientHome>/runtimes/agent/`，提供一次性清理提示释放磁盘空间。
2. **Windows 目录换名 NSIS 安装器收敛**：
   - 上游 `apps/desktop/scripts/windows-directory-installer.mjs` 与 `apps/desktop/installer/` 已实现目录换名升级与重启状态窗，默认配置 `allowToChangeInstallationDirectory: false`。
   - 以复用上游 NSIS 安装器（仅定制品牌文案、`appId`、`dsh-pro://` 协议与静默升级参数）并淘汰 Pro 侧 1,200 余行自维护 C++/NSIS 代码为目标，并设立**硬前提**：阶段 0 Spike C 须实测上游 NSIS 能否通过注册表 `InstallLocation` 原地升级安装于自定义目录（如 `D:\`）的 `v0.13.1` 老用户，或以最小参数覆写兼容保留安装目录，避免升级后在 `C:\` 与 `D:\` 产生双份安装残留。
3. **下线独立原生设置窗口，收口至 `workbench-plugin` 并保留错误兜底**：
   - 放弃 Probe / Connect / 多运行时选择后，桌面端剩余设置（网络代理、npm 插件源、更新状态、数据目录切换、企业自定义运行时覆盖、企业工作台视图）全部收口至 `workbench-plugin` 并挂载到官方设置弹窗插槽。
   - 废弃独立的原生回环设置服务与页面（`settings-server.ts`、`settings-commands.ts`、`pages/settings.ts`、`pages/settings-script.ts`）。
   - 为覆盖用户配错代理或坏插件导致 `desktop-host` 启动失败的场景，`dsh-app://shell/error` 阻塞错误页固定提供 3 个救急操作：「重置代理为系统默认」「禁用第三方插件并重启」「导出诊断包 / 切换个人或企业模式」。
4. **窗口、托盘、菜单与首次引导的兼容保留与裁剪**：
   - **保留极简首次启动角色分流页**（`dsh-app://shell/onboarding`，约 150 行）：仅在无配置且未由 IT 预部署时提供一次性「个人使用 / 加入组织」二选一，选个人直接转交官方首次引导，选加入组织直达企业加入与登录，保障无 IT 预部署时企业新员工的直接入口。
   - **保留 macOS 菜单栏鲸鱼托盘图标（可配置开关）与 Dock 右键快捷菜单**（桌面设置、检查更新、切换个人/企业模式、导出诊断包，约 100 行纯 Electron `Tray` 与 `app.dock.setMenu` 实现，零上游侵入）。
   - 窗口生命周期管理及主菜单栏 Edit/File/快捷键构造交还上游 `main.ts` 维护，下线平行维护的 `window-state.ts`、`main-window.ts` 及 `native-menus.ts` 中的主菜单构造代码。

### 2.4 官方非必要能力裁剪、前端桥接契约与企业 CUA 管控

1. **Host 层（零修改 `cordis.patch.yml`）**：不新增针对 `cordis.patch.yml` 的仓库源码补丁，改为利用上游 `desktop-host` `patchFiles` 位于最顶层、按 `id` 覆盖 bundle 行的规则，在 Pro 自有 `src/pro/pro-overlay.patch.yml` 中将 `remote-config`（`@deepseek-ai/dsh-remote-config`）、`desktop-product-telemetry` 与 `product-analytics` 设为 `disabled: true`，在阶段 1 实测确认顶层禁用生效。
2. **主进程层**：通过 Hook 关闭 `DesktopPlatformView`、`DesktopUpdateCoordinator`、`DesktopMandatoryUpdatePolicy`、`DesktopPolicyTestAuth`（飞书测试认证）与 `track()` 事件上报。个人模式**保留** `welcomeBackend.account.watch` 对 `attempt.phase === 'waiting-browser'` 调用 `shell.openExternal` 的逻辑（上游 `packages/client/ui-settings-account/src/client/index.ts` 在检测到 `'dshDesktop' in globalThis` 时跳过浏览器直开路径，完全依赖主进程打开授权链接，移除该监听会导致个人账号登录无响应）。
3. **Preload 与前端层**：
   - 上游 `apps/desktop/src/preload-app.ts` 保留官方全部桌面原生桥接能力（`fileActions`、`browser`、`fileDrag`、`deviceInfo`、`keyboard`、`shortcuts`、`textures`、`__DSH_DIRECTORY_PICKER__`、`__DSH_HOST_PATHS__`、`__DSH_LOCALE__`、`dshDesktopBoot`），并追加加载预编译的 `.build/pro-preload.cjs` 暴露 `window.desktop`。
   - **保留 `dshOnboarding` 桥接**：上游 `ui-settings-account` 在 `'dshDesktop' in globalThis` 为真时无条件挂载 `DesktopOnboardingController` 并通过 `readOnboardingApiKeyPresence()` 读取 `globalThis.dshOnboarding`，缺省会直接抛出 `desktop login bridge unavailable` 异常。
   - 不暴露 `dshPlatform` 与 `dshDesktop.updates.channels`（`packages/client/ui-settings-general/src/client/index.ts` 在 `updates.channels` 缺省时自动隐藏官方更新频道切换器），按 `DesktopUpdatePresentation` 协议可选桥接 `updates.{status,open,subscribe}` 到 Pro 更新器以复用侧栏更新角标。
4. **企业模式外联阻断与默认 CUA 管控**：
   - 企业模式继续由 `reconcile.ts` 的 `LOCKED_PATCH_IDS` 禁用 `ui-settings-account`、`deepseek-account`、`ui-account-notifications`，同时阻断官方账号登录、引导流与 `contactUs()` 问卷外联。
   - 针对 `dsh-v0.3.0-rc.2` 通过 `cua.patch.yml` 默认启用的 `ui-cua` 与 `cua-runtime` 组，在企业策略与 `reconcile.ts` 中新增企业 CUA 禁用开关，满足禁止屏幕捕获或模拟桌面输入的内网合规需求。

### 2.5 版本号解耦策略（引入独立 `DSH_PRO_APP_VERSION`）

- 上游 `apps/desktop/scripts/prepare-dsh.ts`、`package-target.ts` 与 `desktop-build-version.mjs` 中的 `validateDesktopBuildVersion()` 强制校验 `apps/desktop/package.json` 版本号、根 `package.json` 版本号与 `DSH_DESKTOP_BUILD_VERSION` 三者主版本一致（`build.compareMain(product) === 0`），直接向 `DSH_DESKTOP_BUILD_VERSION` 传入 Pro 的 `0.14.0` 会触发主版本不匹配异常。
- 采用独立环境变量实现双版本解耦：
  1. `dshRuntimeVersion` 固定取自锁定的 `upstream/deepseek-harness` tag（`0.3.0-rc.2`），用于 `prepare-dsh.ts`、runtime manifest 生成与 `verifyDesktopRuntime` 校验。
  2. `proAppVersion` 取自主仓库 `package.json`（如 `0.14.0`），通过新增环境变量 `DSH_PRO_APP_VERSION` 传入 `04-packaging-pro-overlay.patch` 关联的 `scripts/pro-builder-overlay.mjs`，仅覆写 `extraMetadata.version`、安装产物文件名、`app.getVersion()`、`latest.json` 及更新器版本比对逻辑。

### 2.6 跨平台发行与 macOS CUA 签名策略

1. **macOS CUA Helper 准备与签名边界**：
   - 核实上游 `0.3.0-rc.2` 源码树不含 `packages/computer-use/cua-macos/native/bin`，且 `package-target.ts` 在 macOS 目标不会自动编译 `DSH Computer Use.app`（其内部 `Contents/Helpers/dsh-app-cast-helper` 负责继承屏幕录制权限）；打包态运行在 `app.asar` 中时也不会触发本地 Swift 编译。
   - 经核验，npm 发布的 `@deepseek-ai/dsh-cua-macos@0.3.0-rc.2` tarball 已同时携带 `darwin-arm64` 与 `darwin-x64` 双架构的官方签名并经 Apple 公证的 `DSH Computer Use.app`（含 `Contents/CodeResources` 封条、`Contents/MacOS/dsh-cua-native` 与 `Contents/Helpers/dsh-app-cast-helper`）、`cua-helper.json` 与双架构 `current.json`。
   - **主路径（复用官方预公证 Helper）与无 Developer ID 自签名接管链路**：
     - 上游构建准备与打包流程统一传入 `DSH_DESKTOP_UNSIGNED=1`，跳过上游 `signMacOSRuntime()`、`verifyMacOSSignatureAfterSign()`、Apple 公证及 Windows 硬件令牌校验；
     - macOS 打包前置步骤通过 `scripts/stage-macos-cua-helper.mjs` 从 `@deepseek-ai/dsh-cua-macos` 提取官方预公证 `native/bin/` 与 `cua-helper.json` 至 `packages/computer-use/cua-macos/`（`build_app.py` 源码自编译仅作无法获取 npm 产物时的兜底预案）；
     - `scripts/pro-builder-overlay.mjs` 挂回 Pro 现有的 `mac.sign: scripts/sign-mac.mjs`（固定自签名证书 `scripts/mac-signing-cert.sha1`）并保持 `hardenedRuntime: false`（与 `v0.13.1` 一致，避免自签名证书在 Hardened Runtime 下触发库加载限制，同时确保老用户的文稿/桌面/下载文件夹授权与 macOS 钥匙串授权升级后不重置）；在 `extendInfo` 中合并保留现有 5 项文件夹用途说明并补齐上游的 `NSMicrophoneUsageDescription`；
     - 保留上游 `mac.signIgnore`（排除 `/Contents/Resources/app\.asar\.unpacked/dsh(?:/|$)` 与 `/Contents/Resources/runtime/primary-runtime(?:/|$)`）并确保 `scripts/sign-mac.mjs` 透传该过滤规则，形成**内外双签名隔离**：外层 `DSH Desktop Pro.app` 与自编 `shared-texture` `.node` 使用 Pro 固定自签名证书，内嵌 `DSH Computer Use.app` 完整保留官方 Developer ID 签名与 Apple 公证票据。
2. **Windows 原生编译与签名**：
   - 上游 `0.3.0-rc.2` 的 `package:win:x64` 已自包含 `cua-windows`（`dotnet publish --self-contained true`）、`app-cast`（MSVC）与 `cua-animations` 完整编译链，GitHub Actions `windows-latest` 公开 runner 可纯源码编译。打包配置跳过上游 `DSH_DESKTOP_WINDOWS_CER_FILE` 硬件令牌校验，走无签或 Pro 自有签名流程。
3. **Linux `.deb` 保留**：
   - 上游 `electron-builder-config.mjs` 仅输出 `AppImage`。Pro 打包扩展层保留 `deb`（含 `resources/dsh-desktop-deb.apparmor`、`deb-after-install.sh` 与 `smoke:deb`）与 `AppImage` 双格式产出。

### 2.7 工具链与运行时跟随上游

Electron、pnpm 与原生构建依赖版本跟随锁定的 `dsh-v0.3.0-rc.2` tag（Electron `44.11.5`、`pnpm 11.28.5`、`Node 24`）。

---

## 3. 目标仓库结构、最小补丁集与上游同步机制

### 3.1 目录布局

```text
dsh-desktop-pro/
├── upstream/
│   └── deepseek-harness/              # Git Submodule，只读，锁定 dsh-v0.3.0-rc.2 (3c8592f541)
├── upstream-patches/                  # 仅放 4 个极薄的 Hook 槽位、防护与打包接入补丁
│   ├── 01-desktop-host-pro-hooks.patch
│   ├── 02-plugin-manager-and-recovery-enterprise-guard.patch
│   ├── 03-main-and-preload-pro-hooks.patch
│   └── 04-packaging-pro-overlay.patch
├── scripts/
│   ├── upstream-apply.mjs             # 校验 submodule commit 并干净应用 upstream-patches
│   ├── upstream-check.mjs             # 验证补丁可逆、无脏修改、6 处 Hook 与 DESKTOP_IPC 契约完整
│   ├── pro-builder-overlay.mjs        # 外置 electron-builder 配置对象包装器（品牌/双版本/deb/签名）
│   ├── stage-macos-cua-helper.mjs     # 提取并校验 @deepseek-ai/dsh-cua-macos 预公证 Helper（路径 A）
│   ├── build-pro.mjs                  # esbuild 预编译纯 Pro 扩展库与 workbench-plugin
│   └── ...                            # 打包、macOS 自签名与全量回归测试脚本
├── src/
│   ├── pro/                           # 纯 Pro 扩展与业务模块（零上游源码导入）
│   │   ├── extension.ts               # 实现上游 main.ts 6 处 Hook 回调的聚合入口
│   │   ├── preload-addon.ts           # 暴露 window.desktop 及受控更新桥接（编译为 pro-preload.cjs）
│   │   ├── pro-overlay.patch.yml      # 顶层禁用遥测与 remote-config、注入 workbench-plugin 配置
│   │   ├── tray-and-dock.ts           # macOS 菜单栏鲸鱼托盘与 Dock 右键快捷菜单
│   │   ├── enterprise/                # reconcile、managed-source、server-session、policy-plugin、plugin-sync
│   │   ├── agent-runtime/             # 精简版：企业自定义运行时覆盖、协议 v6 上报与旧目录清理提示
│   │   ├── bundled-market/            # dsh-market-pro 托管与预置索引订阅
│   │   ├── network/                   # 代理配置（系统/自定义/直连，含 guest session）与插件 npm 源
│   │   ├── updater/                   # 企业托管/强制更新、GitHub 更新、任务锁与安装移交
│   │   ├── security/                  # macOS 钥匙串静默探测与防明文降级、空闲心跳、设备驱逐
│   │   ├── migration/                 # profiles/web -> profiles/desktop（含 shared/isolated）一次性迁移
│   │   └── shell-pages/               # 基于 dsh-app://shell/ 的企业门禁、极简角色分流页、含 3 个救急操作的错误页及更新弹窗
│   └── workbench-plugin/              # 桌面设置（代理、插件源、数据目录、运行时、更新、企业工作台）插件
├── packages/
│   └── protocol/                      # desired-state 协议包（原样保留）
├── apps/
│   ├── server/                        # 企业服务端、LLM/MCP 网关、目录同步、审计（原样保留）
│   └── console/                       # 企业管理控制台（原样保留）
└── runtime-packs/                     # 扩展 primary-runtime 清单与企业自定义运行时策略定义
```

### 3.2 最小化补丁职责边界

| 补丁文件 | 目标文件 | 职责 |
|---|---|---|
| `01-desktop-host-pro-hooks.patch` | `upstream/deepseek-harness/apps/desktop-host/src/index.ts`、`apps/desktop/src/host-process.ts` | 在 `DesktopHostProcessOptions` 与 `desktop-host` 启动参数中透传额外 `patchFiles`（约 15 行改动，统一承载 `pro-overlay.patch.yml` 遥测禁用、`workbench-plugin` 与代理 overlay；后续可向上游提交 PR 争取归零）。 |
| `02-plugin-manager-and-recovery-enterprise-guard.patch` | `upstream/deepseek-harness/apps/desktop/src/project-manager.ts`、`packages/host/plugin-manager`（策略外置，通过 `prepare-runtime-patches.ts` `runtime-only` 机制注入） | 在 `project-manager.ts`（< 20 行）增加 `disableAllPlugins()` 受管白名单与 `applyRelease()` 后置回调，防止崩溃恢复禁用企业策略插件；`plugin-manager` 仅保留 4–5 行单行钩子调用保护企业必装/禁用插件与 `policy-plugin` 不被用户绕过。 |
| `03-main-and-preload-pro-hooks.patch` | `upstream/deepseek-harness/apps/desktop/src/main.ts`、`single-instance.ts`、`preload-app.ts` | 在 `main.ts`（总 diff 控制在 50 行以内，只插单行回调、零业务逻辑）接入 6 处 Hook 槽位并向 `DesktopFatalRecovery` 传入动态 `dshHome`；扩展 `claimDesktopSingleInstance` 透传 `argv`；在 `preload-app.ts` 挂载 `pro-preload.cjs`、关闭 `dshPlatform` 与 `updates.channels`（保留 `dshOnboarding`）。 |
| `04-packaging-pro-overlay.patch` | `upstream/deepseek-harness/apps/desktop/electron-builder.config.mjs`（5 行包装入口）、`tsdown.config.ts`、`scripts/package-target.ts`、`scripts/macos-runtime.ts`、`scripts/prepare-dsh.ts` | 通过外置 `scripts/pro-builder-overlay.mjs` 包裹 `electron-builder.config.mjs` 对配置对象做后置覆写（`productName`、`appId`、`dsh-pro://`、`DSH_PRO_APP_VERSION`、`linux.target`、`mac.sign`/`signIgnore`、预编译产物注入），避免深入修改 291 行的 `scripts/electron-builder-config.mjs`；其余构建脚本仅保留最小参数化接入。 |

### 3.3 上游升级流程

1. 将 `upstream/deepseek-harness` 切换至目标官方 `dsh-v*` tag。
2. 运行 `pnpm run upstream:apply`：对干净 submodule 依次应用 `upstream-patches/*.patch`；若有冲突仅在补丁边界解决并刷新对应 `.patch`。
3. 重新构建受补丁影响的上游包（如 `apps/desktop-host`）并刷新 `package-set`（`runtime-only` patch 由 `prepare-runtime-patches.ts` 自动校验哈希）。
4. 运行 `pnpm run upstream:check`：验证补丁可逆、业务代码未侵入 `upstream/`、6 处 Hook 契约完整，并比对 `apps/desktop/src/ipc.ts` 的 `DESKTOP_IPC` 键集合变化；审阅 `git diff <old-tag>..<new-tag> -- apps/desktop/src/main.ts` 检查 Hook 上下文是否需要微调。
5. 执行 `build:pro`、原生编译、契约测试与全平台打包冒烟验证。
6. **定期上游能力吸收减法**：每次升级上游 tag 时盘点上游新增桌面能力（如后续官方补齐图形化代理设置、插件安装源管理等），主动淘汰 Pro 侧对应的重叠定制代码，持续聚焦企业治理核心。

---

## 4. 现有功能迁移、收敛与下线盘点

### 4.1 原样保留

- `apps/server/`（企业服务端、模型与 MCP 网关、飞书/钉钉/企微/OIDC/独立密码认证、额度、链式审计）
- `apps/console/`（企业管理控制台前端）
- `packages/protocol/`（协议校验、Ed25519 验签、策略合并）

### 4.2 精简平移与适配

| 模块 | 迁入位置 | 适配要点 |
|---|---|---|
| Hook 扩展聚合与 Preload | `src/pro/extension.ts`、`src/pro/preload-addon.ts` | 实现 `main.ts` 的 6 处 Hook 回调（单实例 `dsh-pro://join` `argv` 透传、动态 `dshHome` 注入、`applyRelease` 锁内回调、`hostLaunchOptions`、更新器替换与品牌/白标）；保留 `window.desktop` 与受控 `updates` 桥接。 |
| 轻量化壳层页面 | `src/pro/shell-pages/` | 将企业登录门禁页、极简首次角色分流页（个人/加入组织二选一）、阻塞错误页（含重置代理、禁用第三方插件重启、导出诊断包/切换模式 3 个救急操作）与更新弹窗迁至 `dsh-app://shell/*` 路由并配独立 sandboxed preload。 |
| macOS 托盘与 Dock 快捷菜单 | `src/pro/tray-and-dock.ts` | 以独立纯 Electron API 保留 macOS 菜单栏鲸鱼图标（可设置开关）与 Dock 右键菜单（桌面设置、检查更新、切换个人/企业模式、导出诊断包）；主菜单栏 Edit/File/快捷键交由上游管理。 |
| `src/workbench-plugin/` | `src/workbench-plugin/` | 移除连接模式（Probe/Connect/PATH/npx）设置页签，承接全部桌面设置（代理、npm 插件源、数据目录、企业自定义运行时、更新状态与企业工作台视图）；通过 `desktop-host` 的 `patchFiles` 注入。 |
| `src/main/enterprise/*` | `src/pro/enterprise/` | 目标 profile 切换为 `profiles/desktop`（支持参数化配置）；保留 DSH `0.3.0` 的 `policy-plugin.ts` scoped `tools.restrict()` 适配；新增 `cua.patch.yml`（`ui-cua`/`cua-runtime`）企业禁用开关；将设备驱逐、静默超时、品牌白标与热同步挂接至 `DesktopBackendController`；崩溃恢复白名单保护受管插件。 |
| Python 运行时 | `src/pro/agent-runtime/` | 主包依托上游扩展版 `primary-runtime` 提供单一 Python 环境并兼容协议 v6 对外上报契约；`src/pro/agent-runtime/` 仅保留企业自定义运行时按需下载、验签、覆盖 `DSH_PRIMARY_RUNTIME` 及旧 `<clientHome>/runtimes/agent/` 清理提示。 |
| `src/main/bundled-plugin.ts`、`bundled-market-boot.ts`、`preset-subscription*` | `src/pro/bundled-market/` | 接入 `afterApplyRelease` 锁内回调，面向 `profiles/desktop` 准备内置 `dsh-market-pro` 与预置插件索引；在 `v0.14.0` 发布前同步为自有仓库 `dsh-market-pro` 发布声明兼容 `0.3.x` 的版本，从根本上移除客户端内长期维护 `compatibleMarketPeer()` 的临时兼容逻辑。 |
| `src/main/runtime-network.ts`、`mac-keychain.ts`、`mac-folder-access.ts`、`locale-controller.ts` | `src/pro/network/`、`src/pro/security/` | 代理设置同时作用于 Electron `session.defaultSession`、`<webview>` guest session 与 `DesktopHostProcess` 子进程环境；保留 macOS 钥匙串静默探测与拒绝访问时不降级明文存储规则，以及工作区受限文件夹访问引导。 |
| `src/main/updater.ts`、`update-controller.ts` | `src/pro/updater/` | 替换官方更新器；利用上游 `host.updateTasks('inspect' \| 'lock' \| 'unlock')` 与 `host.inspectQuit()` 在安装移交前确认无活跃任务；使用上游 NSIS 安装器。 |

### 4.3 废弃下线模块

以下模块在阶段 4 统一移除（与 `ELECTRON_RUN_AS_NODE`、Windows 控制台和 Linux Landlock 相关的回归脚本保留至阶段 1 实测后裁决）：

- `dsh-runtime/`（独立运行时依赖声明与 `scripts/prepare-runtime.mjs`、`runtime-archive.mjs`）
- 旧 `patches/` 中 5 个 Electron 控制台/子进程/ACL/PTC 补丁（`dsh-plugin-manager` 补丁转化为 `02-plugin-manager-and-recovery-enterprise-guard.patch`；在阶段 1 实测确认上游 `packages/subprocess/subprocess/src/index.ts` 中 `scrubbedParentEnv()` 未移除 `ELECTRON_RUN_AS_NODE` 时，优先向上游 `deepseek-harness` 提交最小 PR 修复，合入前在 Pro 侧以 1 行 `runtime-only` patch 临时兜底；Windows 控制台继续采用上游 `STARTF_USESHOWWINDOW` + `SW_HIDE`）
- `connection-controller.ts`、`connection-policy.ts`、`web-discovery.ts`、`smart-runtimes.ts`、`runtime-selection.ts`、`runtime-resolution.ts`、`runtime-spawn.ts`、`runtime-launcher.ts`、`dsh-cli.ts`、`dsh-cli-policy.ts`、`local-web-port.ts`、`dsh-browser-session.ts`、`browser-admission.ts`
- 独立原生设置服务、冗余窗口与主菜单构造：`settings-server.ts`、`settings-commands.ts`、`pages/settings.ts`、`pages/settings-script.ts`、`window-state.ts`、`main-window.ts`，以及 `native-menus.ts` 中与上游重复的主菜单栏构造逻辑（精简保留的 macOS 托盘与 Dock 右键菜单迁至 `src/pro/tray-and-dock.ts`）
- 内置离线 Python ZIP 解压与修复子系统：`agent-runtime-worker.ts`、`agent-runtime-zip.ts` 及 `agent-runtime.ts` 中的内置包解包/自愈状态机
- 自维护 Windows NSIS 安装器（待阶段 0 Spike C 验证原地升级自定义目录兼容性后移除）：`scripts/windows-directory-installer.mjs`、`scripts/build-windows-installer-helper.mjs`、`resources/installer.nsh`
- `src/main/preload/settings-observer.ts`、`connection-card.ts`、`update-card.ts` 等旧 DOM 注入逻辑

---

## 5. 老用户数据、身份标识与配置迁移方案

现有 `dsh-desktop-pro`（`v0.13.1` 及以前）的运行时状态位于 `profiles/web`，而官方 Desktop 使用 `profiles/desktop` 与 `dsh-app://app` 源。升级后须保障以下 5 项连续性：

1. **应用标识与加密身份一致**：
   - `appId` 固定为 `io.github.bruc3van.dsh-desktop`，`productName` 固定为 `DSH Desktop Pro`，确保 `app.getPath('userData')` 目录路径与 macOS Keychain Service Name（`DSH Desktop Pro Safe Storage`）与 `v0.13.1` 完全一致，已有企业登录态与本地安全存储凭据不失效。
2. **多形态 `DSH_HOME` 幂等迁移（`profiles/web` -> `profiles/desktop`）**：
   - 在 `DesktopProjectManager.applyRelease()` 锁内对当前生效的 `DSH_HOME` 执行一次性幂等迁移（涵盖个人 `shared` 目录 `~/.dsh`、个人 `isolated` 目录 `<clientHome>/dsh` 以及企业隔离根目录）：当目标不存在 `profiles/desktop/cordis.patch.yml`（且未写入 `.migrated-from-web` 标记）而存在 `profiles/web` 时触发。
   - **个人模式**：严禁整目录拷贝旧 `profiles/web/node_modules` 与旧 `pnpm-workspace.yaml` 覆写（防止 `0.2.x` 核心包混入 `0.3.0-rc.2` 底座导致 Host 启动崩溃）。迁移先调用上游 `createPluginProfile()` 重建包含 `@deepseek-ai/dsh-desktop-host` 的干净 `profiles/desktop` 结构，再提取并迁移 `profiles/web/cordis.patch.yml` 中的用户配置行与用户第三方插件清单，由新底座按新版本重新落位内置市场并同步用户插件；保留 `DSH_HOME` 根目录下的会话库、凭据、Skills 与 MCP 配置；原 `profiles/web` 保留只读备份。
   - **企业模式**：沿用既有企业隔离根目录与设备注册凭据、desired-state 缓存及待上报审计队列；目标 profile 切换为 `profiles/desktop`，首次启动由 `enterprise/reconcile.ts` 基于缓存或服务端下发文档完整重建托管 patch 层、策略插件与必装插件。
3. **Web Origin 切换边界（`http://127.0.0.1:<port>` -> `dsh-app://app/`）**：
   - 后端落盘的会话记录、凭据、Skills、MCP 配置、语言与主题设置均完整保留；存放在 Chromium `localStorage` 与 `IndexedDB` 中的纯前端临时界面状态（例如面板折叠态、未发送输入草稿）无法跨 Origin 继承，在升级说明中提前告知。
4. **协议注册与单实例兼容性**：
   - 客户端仅注册 `dsh-pro://`，避免与同机安装的官方客户端抢注 `dsh://`。
   - 单实例锁在 `second-instance` 事件中解析并转发 `argv` 中的 `dsh-pro://join?...` URL，保证 Windows 与 Linux 上已运行实例能正常响应外部加入链接。
5. **客户端设置与老旧运行目录兼容清理**：
   - 读取旧 `client-settings.json` 时，保留代理、插件源、运行时策略、内置市场开关、语言、托盘、更新设置与 `dshDataMode`；忽略并清理已废弃的 `connectionMode`、`smartRuntimes`、`customUrl`、`localWebPort` 字段。
   - 若检测到旧设置中 `connectionMode === 'connect'`，首次启动展示一次性说明通知（告知已切换为官方内置桌面运行时）。
   - 若检测到老版本遗留的 `<clientHome>/runtimes/agent/` 目录，提供一次性清理提示帮助老用户释放磁盘空间。

---

## 6. 分阶段实施计划与验收标准

**发布节奏与里程碑策略**：鉴于上游 `0.3.0-rc.*` 处于高频迭代期，在 `feat/upstream-desktop-base` 分支按 **2 批 7 次**独立可验收交付切片推进：`dsh-v0.3.0-rc.2` 阶段推进第 1 批（第 1 次完成阶段 0、第 2 次完成阶段 1，避免在 RC 期间因上游包重组重复 rebase 及大规模删改旧壳层代码）；待上游发布正式 `dsh-v0.3.0` tag 后，一次性切至正式版连续推进第 2 批（第 3–4 次分别完成阶段 2 前/后半、第 5–6 次分别完成阶段 3 前/后半、第 7 次完成阶段 4，并在正式推送 `v0.14.0` 前先发 `v0.14.0-rc.1` 灰度验证覆盖升级）。

### 阶段 0：仓库初始化、工具链预检与架构 Spike（硬门禁，基于 `rc.2` 推进）

- **任务**：
  1. 新建迁移分支（如 `feat/upstream-desktop-base`），添加 `upstream/deepseek-harness` Git Submodule 并精确锁定到 `dsh-v0.3.0-rc.2`（`3c8592f541`）。
  2. 编写 `scripts/upstream-apply.mjs` 与 `scripts/upstream-check.mjs`（含 6 处 Hook 契约与 `DESKTOP_IPC` 键集合比对）。
  3. 核验本地与 CI 构建机工具链：Windows（MSVC + `.NET SDK` + Node 24 + pnpm `11.28.5`）、macOS（Xcode / Swift 工具链 + 自签名证书配置）、Linux（AppImage 与 `.deb` 构建依赖）。
  4. **执行 5 项验证性 Spike 并形成书面裁决**：
     - Spike A：验证主仓库 `esbuild` 预编译零上游依赖的 `.build/pro-extension.mjs` 与 `.build/pro-preload.cjs`，由上游 `apps/desktop/tsdown.config.ts` 引入编译并通过 `packagedImportsPlugin` 校验；
     - Spike B：验证通过 `scripts/pro-builder-overlay.mjs` 与独立环境变量 `DSH_PRO_APP_VERSION` 仅覆写 `extraMetadata.version` 与 `artifactName`，绕过 `validateDesktopBuildVersion()` 主版本校验；
     - Spike C：实测上游 `primary-runtime` 扩展 Pro 所需 Python/Node 办公包（`pdfplumber`、`reportlab`、`matplotlib`、`defusedxml`），以及**实测上游 NSIS 安装器读取旧注册表 `InstallLocation` 原地覆盖升级安装于自定义目录（如 `D:\`）的 `v0.13.1` 老用户的兼容性**；
     - Spike D：实测在 `DSH_DESKTOP_UNSIGNED=1` 下通过 `scripts/pro-builder-overlay.mjs` 接管 `scripts/sign-mac.mjs`（`hardenedRuntime: false` + `mac.signIgnore`），对从 npm `@deepseek-ai/dsh-cua-macos@0.3.0-rc.2` stage 的预公证 `DSH Computer Use.app` 与 Pro 自签名主应用执行内外双签名隔离后的签名校验、屏幕录制及辅助功能 TCC 授权表现（同时记录 `build_app.py` 兜底构建结果）；
     - Spike E：实测上游 `0.3.0-rc.2` 打包态下 `ELECTRON_RUN_AS_NODE` 对普通 Shell 子进程的传播行为，并评估三端在 GitHub Actions 公开 runner 上的构建时长与缓存方案。
- **验收标准**：干净检出后一条命令完成 submodule 初始化、补丁校验与上游基线构建；5 项 Spike 均有可复现验证记录，且 Windows 自定义目录原地升级路径明确可行。

### 阶段 1：官方底座跑通、顶层裁剪与无外联验证（基于 `rc.2` 推进）

- **任务**：
  1. 编写 `01-desktop-host-pro-hooks.patch` 与 `04-packaging-pro-overlay.patch` 雏形，编写 `src/pro/pro-overlay.patch.yml` 并实测其通过 `patchFiles` 在最顶层禁用 `remote-config`、`desktop-product-telemetry` 与 `product-analytics`。
  2. 落地 `scripts/stage-macos-cua-helper.mjs` 与三端构建流程，跑通 `prepare:runtime`、`build:native`（`shared-texture`）、Windows `cua-windows` / `app-cast` 编译、`prepare:dsh` 及目录打包。
  3. 执行 `check:runtime-env`、`check:win32-console` 与 Linux Landlock 回归验证；若确认存在 `ELECTRON_RUN_AS_NODE` 传播泄漏，向上游提交最小 PR 并在合入前以 1 行 `runtime-only` patch 临时兜底。
- **验收标准**：
  - 产出的客户端可冷启动进入 `dsh-app://app`。
  - macOS 双签名冒烟断言通过：主应用 `DSH Desktop Pro.app` 的签名证书指纹等于 `scripts/mac-signing-cert.sha1`，且内嵌 `DSH Computer Use.app` 通过 `codesign --verify --deep --strict` 与 `xcrun stapler validate`。
  - 实机验证 5 项官方桌面增强能力可用：Computer Use 核心操作、实时悬浮窗预览（`dsh-app-cast`）、窗口边框与虚拟指针动画（`dsh-cua-animations`）、DOCX/XLSX/PPTX 原生 GPU 预览、右侧栏 `<webview>` 浏览器。
  - 抓包与日志确认无官方遥测 OTLP、`remote-config`、官方更新源、飞书测试认证及官方问卷外联请求。

### 阶段 2：Hook 扩展接入与个人通用能力移植（切换 `dsh-v0.3.0` 正式 tag 后推进）

- **任务**：
  1. 将 submodule 切换至 `dsh-v0.3.0` 正式 tag 并同步补丁；编写 `03-main-and-preload-pro-hooks.patch`（`main.ts` diff ≤ 50 行），实现 `src/pro/extension.ts`、`src/pro/preload-addon.ts`、`src/pro/tray-and-dock.ts` 与轻量化 `src/pro/shell-pages/`（含极简首次角色分流页与带 3 个救急操作的阻塞错误页）。
  2. 将全部桌面设置收口至 `src/workbench-plugin/`（移除连接模式卡片），并通过 `hostLaunchOptions` 注入；验证个人模式保留 `dshOnboarding` 与 `welcomeBackend.account.watch` 外部登录拉起。
  3. 落地扩展版单一 `primary-runtime` 与协议 v6 兼容适配；同步为 `dsh-market-pro` 发布声明兼容 `0.3.x` 的新版本并接入 `src/pro/bundled-market/`，移除临时 peer 兼容分支。
  4. 移植代理设置（覆盖主 `session`、`<webview>` guest session 与 Host 环境）、个人 npm 插件源与自有更新器（接入 `host.updateTasks` 与 `host.inspectQuit`）。
- **验收标准**：
  - 全新个人用户通过首次角色分流页进入个人模式后，点击 DeepSeek 账号登录正常拉起外部浏览器，`dshOnboarding` 无报错；老旧 `connect` 模式升级用户收到一次性通知。
  - macOS 鲸鱼托盘图标与 Dock 右键菜单功能正常；阻塞错误页 3 个救急操作（重置代理、禁用第三方插件重启、导出诊断包/切换模式）均验证通过。
  - `check:agent-runtime`、`check:workbench-plugin`、`check:market-boot`（适配 `profiles/desktop`）、`check:preset-runtime`、`check:updater`、`check:nsis-installer` 通过。
  - 打包后空白 `PATH` 冒烟测试验证：单一 Python 运行时导入、内置市场 API、`dsh plugin add` 正常，普通子进程无 `ELECTRON_RUN_AS_NODE` 泄漏。

### 阶段 3：企业模式全量对接、安全边界加固与老用户迁移

- **任务**：
  1. 编写 `02-plugin-manager-and-recovery-enterprise-guard.patch`，保护受管插件列表不被绕过，并在 `DesktopFatalRecovery` 崩溃恢复白名单及动态 `dshHome` 路径注入中保护企业策略插件。
  2. 移植 `src/pro/enterprise/`（file/server 双模式、门禁页、单实例 `dsh-pro://join` `argv` 透传、品牌白标热同步、设备并发与静默超时、工具禁用与 `policy-plugin`、MCP 合并与保护、必装/禁用插件账本、企业 CUA 禁用开关）与 `mac-keychain.ts` 防明文降级加固。
  3. 实现并验证 `src/pro/migration/`（模拟 `v0.13.1` 个人 `shared`、个人 `isolated` 与企业目录升级迁移，确保不拷贝旧 `node_modules`、弹出旧 `<clientHome>/runtimes/agent/` 清理提示且 `userData` 与钥匙串服务名一致）。
- **验收标准**：
  - `check:protocol`、`check:enterprise`、`check:enterprise-file`、`check:enterprise-server`、`check:server`、`check:gateway`、`check:mcp-gateway`、`check:security`、`check:role-workflows`、`check:console` 全部通过。
  - 隔离目录场景下模拟崩溃恢复触发“禁用第三方插件并重启”后，企业 `policy-plugin` 与必装插件仍处于启用与受保护状态。
  - 企业禁用 CUA 策略下发后，`ui-cua` 与 `cua-runtime` 均停止加载。
  - 老版本 `profiles/web`（个人 `shared`/`isolated` 与企业）升级迁移集成测试通过。

### 阶段 4：旧壳层清理与全平台发布验证

- **任务**：
  1. 删除第 4.3 节列出的废弃旧壳层代码、独立原生设置页、自维护 NSIS 代码及已确认由上游覆盖的旧补丁。
  2. 更新 CI 工作流（Windows x64 + macOS arm64/x64 + Linux x64 AppImage & deb），传递 `DSH_PRO_APP_VERSION`，配置 `primary-runtime` 与原生构建缓存控制 CI 构建时长。
  3. 更新 `docs/desktop-client-architecture*.md`、`docs/development*.md`、`README*.md` 与 `NOTICE`。
- **验收标准**：
  - `typecheck`、`lint`、`upstream:check`、全量自动化回归套件与完整安装包构建通过。
  - Windows（含自定义 `D:\` 目录）/ macOS / Linux 实机完成安装、从 `v0.13.1` 覆盖升级、卸载、`dsh-pro://join` 深链唤醒及 Computer Use 长任务取消与后台常驻点验。

---

## 7. 构建环境要求与主要风险

### 7.1 构建环境要求

- **Windows x64**：Visual Studio / MSVC（编译 `shared-texture`、`app-cast`）、`.NET SDK`（`dotnet publish --self-contained true` 编译 `cua-windows` 与 `cua-animations`）、Node 24、pnpm `11.28.5`；公开 `windows-latest` runner 可纯源码编译，打包脚本跳过上游硬件令牌强制检查。
- **macOS arm64 / x64**：Xcode 与 Swift 工具链（编译 `shared-texture` 及兜底路径）；上游构建传 `DSH_DESKTOP_UNSIGNED=1`，通过 `scripts/stage-macos-cua-helper.mjs` 提取双架构预公证 Helper，并由 `scripts/pro-builder-overlay.mjs` 挂回 `scripts/sign-mac.mjs`（固定自签名证书、`hardenedRuntime: false`、`mac.signIgnore` 保护 Helper 封条、合并 `extendInfo` 权限说明）。
- **Linux x64**：支持构建静态 AppImage 与 `.deb`（含 `dpkg` / `fpm` 及 AppArmor profile 打包依赖）。

### 7.2 风险与缓解措施

| 风险 | 影响 | 缓解措施 |
|---|---|---|
| 跨 pnpm workspace 编译混淆或漏编受补丁上游包 | 打包产物缺少补丁或触发 `packagedImportsPlugin` / `import.meta.url` 路径失败 | 主仓库 `esbuild` 仅预编译零上游依赖的纯 Pro 扩展产物，最终入口仍由上游 `tsdown` 编译；`plugin-manager` 优先走 `runtime-only` patch 校验。 |
| `DSH_DESKTOP_BUILD_VERSION` 主版本校验与 Pro 版本冲突 | 打包在 `validateDesktopBuildVersion()` 抛出异常中止 | 通过 `scripts/pro-builder-overlay.mjs` 读取独立 `DSH_PRO_APP_VERSION` 仅覆写 `extraMetadata.version` 与 `artifactName`，与 `dshRuntimeVersion` 隔离。 |
| Windows 老用户自定义安装目录（如 `D:\`）升级双份残留 | 原装于 `D:\` 的 `v0.13.1` 用户升级后装进 `C:\`，旧目录残留无法卸载 | 阶段 0 Spike C 实测上游 NSIS 基于注册表 `InstallLocation` 原地升级非默认盘符目录，不达标则保持目录选择兼容性后再切换。 |
| 裁剪 `dshOnboarding` 或移除 `welcomeBackend` 登录监听 | 个人模式抛出 `desktop login bridge unavailable` 或点击账号登录无响应 | 个人模式保留 `dshOnboarding` 与 `welcomeBackend.account.watch` 外部拉起；企业模式统一通过 `reconcile.ts` 禁用官方账号模块。 |
| macOS 缺失 `DSH Computer Use.app` 或自签名破坏官方公证封条 | macOS CUA 与 `dsh-app-cast` 失效或每次升级重置 TCC 授权 | 阶段 0 Spike D 验证以 `DSH_DESKTOP_UNSIGNED=1` + `scripts/sign-mac.mjs`（`hardenedRuntime: false` + `mac.signIgnore`）保留预公证 Helper 封条；冒烟测试强制执行主应用指纹 + 内嵌 `DSH Computer Use.app` `codesign --verify --deep --strict` 与 `xcrun stapler validate` 双签名断言。 |
| 上游 `scrubbedParentEnv()` 未清除 `ELECTRON_RUN_AS_NODE` | Shell 子进程启动外部 Electron 应用误入 Node 模式 | 阶段 1 实测后向上游提 PR 修复，合入前以 1 行 `runtime-only` patch 临时清理。 |
| `dsh-v0.3.0-rc.2` 默认启用 `cua.patch.yml` | 内网企业客户在无管控开关下直接获得屏幕捕获与控制能力 | 在企业策略协议与 `reconcile.ts` 中新增 `ui-cua` 与 `cua-runtime` 禁用开关。 |
| 升级上游 tag 后 Hook 槽位失效或遗漏 `DESKTOP_IPC` 通道 | 新版本桌面能力失效 | `upstream:check` 校验 `DESKTOP_IPC` 键集合与 6 处 Hook 契约，升级时审阅 `apps/desktop/src/main.ts` diff。 |
| 老用户 `profiles/web` 迁移整拷旧 `node_modules` | `0.2.x` 核心包与 `0.3.0` 混用导致 Host 启动崩溃 | 禁止整目录拷贝 `node_modules`，先用 `createPluginProfile()` 重建干净 `profiles/desktop` 再迁移用户配置与第三方插件清单。 |
| `dsh-market-pro@1.28.0` 清单声明 peer 范围为 `<0.3.0` | 内置市场在严格 semver 校验下被拒载 | 在 `v0.14.0` 发布前同步升级自有仓库 `dsh-market-pro` 声明兼容 `0.3.x`，避免客户端保留长期兼容逻辑。 |

---

## 8. 当前未提交 `0.3.0-rc.2` 改动的处置建议

路线切换后，当前工作区未提交改动按以下两类处理：

1. **直接撤销（新路线不再使用）**：
   - `dsh-runtime/package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`
   - `patches/` 下 5 个旧壳层 Electron 控制台/子进程/ACL/PTC 补丁
   - `scripts/check-win32-picker.mjs`、`docs/windows-console-patch.md`、`README*.md`
   - 注：`scripts/check-runtime-env.mjs` 与 `scripts/check-win32-console.mjs` 暂保留至阶段 1 完成上游 `0.3.0-rc.2` 原生层等价回归验证后再清理。
2. **新路线直接复用的 4 项修复（通过 `git stash` 或独立补丁保留，待阶段 2/3 迁移时合入）**：
   - `src/main/enterprise/policy-plugin.ts`：DSH `0.3.0` 的 `tools.restrict()` scoped agent context 适配。
   - `src/main/bundled-market-boot.ts` 与 `scripts/check-bundled-market-boot.mjs`：DSH `0.3.0` 的 `createRuntimeResolution()` 适配（`compatibleMarketPeer()` 仅作为 `dsh-market-pro` 发布 `0.3.x` 兼容版前的过渡参考）。
   - `scripts/check-enterprise-reconcile.mjs` 与 `scripts/lib/open-official-settings.mjs`：Cordis `4.2.0` 服务上下文修复与新版 Web UI 弹窗选择器适配。
   - `patches/@deepseek-ai__dsh-plugin-manager@0.3.0-rc.2.patch`：已解决 `0.3.0-rc.2` 变量名冲突的企业策略插件保护逻辑（作为 `upstream-patches/02-plugin-manager-and-recovery-enterprise-guard.patch` 或 `runtime-only` patch 的基线）。
