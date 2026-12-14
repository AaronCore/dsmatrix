# 基于官方 Desktop 源码重建 dsh-desktop-pro 客户端迁移方案

## 1. 背景与目标

当前 `dsh-desktop-pro` 采用独立 Electron 壳层启动官方 `dsh web`（`@deepseek-ai/dsh-web-app`）。自 DSH `0.3.0` 起，官方桌面客户端（`deepseek-harness/apps/desktop` 与 `apps/desktop-host`）新增了多项依赖 Electron 宿主壳层与打包期原生编译的能力：

- Computer Use 实时悬浮窗预览（`dsh-app-cast` + `native/shared-texture` GPU 帧转发）
- Computer Use 操作窗口边框与虚拟指针动画（`dsh-cua-animations`）
- 原生 GPU Office 只读帧转发预览（`dsh-client-ui-office-frame-forwarding` + LibreOffice Kit）
- 右侧栏 Electron `<webview>` 浏览器（`dsh-client-ui-sidebar-browser`）
- 原生文件拖出（`file-drag`）、本地 `@path` 引用（`__DSH_HOST_PATHS__`）、文件另存与全局快捷键录制

在旧的 `dsh web` 壳层上逐项手写兼容桥接，维护成本持续放大且滞后于上游演进。本方案将客户端底座整体切换为官方 `apps/desktop` + `apps/desktop-host`，完整继承官方桌面全部能力，并将 `dsh-desktop-pro` 的企业模式、工作台、离线 Python 运行时、内置市场与托管更新体系作为独立扩展层移植挂载。

---

## 2. 架构决策与产品取舍

1. **纯内置运行时**：放弃探测连接已有本地 `dsh web`（Probe）、连接自定义远程 URL（Connect）以及切换本机 `PATH`/`npx` 运行时的模式，客户端固定运行内置运行时与官方 `desktop-host` 私有 IPC 通道（`dsh-app://app` 自定义协议）。
2. **仓库组织方式（Overlay 模式）**：保留 `dsh-desktop-pro` 作为主仓库，将 `deepseek-harness` 作为只读 Git Submodule 锁定到官方发布 tag，通过少量边界清晰的补丁文件（`upstream-patches/*.patch`）在官方入口暴露钩子，将全部 Pro 业务逻辑留在 `src/pro/`。
   - 不采用单独拷贝/subtree `apps/desktop` 的原因：实测上游构建脚本直接依赖 monorepo 跨目录源码，包括 `apps/desktop/native/shared-texture/scripts/build.ts` 引用 `../../../../packages/shared-texture/frame-forwarding/native` 与 `../../../scripts/native-package-builds.mjs`，`apps/desktop/scripts/prepare-runtime.ts` 引用 `../../../packages/skill/tool-workspace-dependencies/src/index.ts`，`apps/desktop/scripts/prepare-dsh.ts` 引用 `../../../scripts/primary-runtime/prepare.ts` 与 `../../../scripts/libreoffice-packages.mjs`。
3. **官方非必要能力裁剪**：
   - 禁用 `desktop-product-telemetry`（OTLP）与 `product-analytics`。
   - 禁用 `apps/desktop-host/cordis.patch.yml` 中的 `@deepseek-ai/dsh-remote-config`。
   - 用 `dsh-desktop-pro` 的更新器（支持个人 GitHub 更新与企业托管/强制更新）替换官方 `DesktopUpdateCoordinator`。
   - 禁用官方欢迎窗与 DeepSeek 平台内嵌用量/充值视图（`dshPlatform`），按个人/企业模式走自有门禁与工作台入口。
4. **工具链与运行时跟随上游**：Electron、pnpm 与原生构建依赖版本直接跟随锁定的 `deepseek-harness` tag（以 `0.3.0-rc.2` 为例：Electron `44.11.5`、`pnpm 11.28.5`）。

---

## 3. 目标仓库结构与上游同步机制

### 3.1 目录布局

```text
dsh-desktop-pro/
├── upstream/
│   └── deepseek-harness/              # Git Submodule，只读，锁定官方 release tag
├── upstream-patches/                  # 仅放极薄的接入钩子与裁剪补丁
│   ├── 01-trim-telemetry-and-remote-config.patch
│   ├── 02-desktop-host-pro-hooks.patch
│   ├── 03-desktop-project-manager-hooks.patch
│   ├── 04-desktop-main-pro-hooks.patch
│   ├── 05-desktop-preload-pro-bridge.patch
│   └── 06-plugin-manager-enterprise-guard.patch
├── scripts/
│   ├── upstream-apply.mjs             # 校验 submodule commit 并干净应用 upstream-patches
│   ├── upstream-check.mjs             # 验证补丁可逆、无脏修改、钩子契约完整
│   └── ...                            # 打包、签名、NSIS 目录安装器与回归测试脚本
├── src/
│   ├── pro/                           # dsh-desktop-pro 全部客户端扩展逻辑
│   │   ├── hooks.ts                   # 对接官方底座的统一扩展接口实现
│   │   ├── bootstrap.ts               # 应用标识、dsh-pro://join 协议、个人/企业模式路由
│   │   ├── enterprise/                # reconcile、managed-source、server-session、policy-plugin、plugin-sync
│   │   ├── agent-runtime/             # 离线签名 Python 3.12.16 运行时包、worker、验签、自愈
│   │   ├── bundled-market/            # dsh-market-pro 托管、peer 兼容校验与预置索引订阅
│   │   ├── network/                   # 代理配置（系统/自定义/直连）与个人插件 npm 源设置
│   │   ├── updater/                   # 企业托管/强制更新、GitHub 更新与目录换名 NSIS 安装器
│   │   ├── security/                  # macOS 钥匙串静默探测与防明文降级、空闲心跳、设备驱逐
│   │   ├── migration/                 # profiles/web → profiles/desktop 一次性迁移
│   │   └── pages/                     # 登录门禁、引导、错误页、更新弹窗
│   └── workbench-plugin/              # 企业工作台 / 桌面设置 UI 插件（通过 patchFiles 注入）
├── packages/
│   └── protocol/                      # desired-state 协议包（原样保留）
├── apps/
│   ├── server/                        # 企业服务端、LLM/MCP 网关、目录同步、审计（原样保留）
│   └── console/                       # 企业管理控制台（原样保留）
└── runtime-packs/                     # 离线签名 Python Agent Runtime 固定清单
```

### 3.2 最小化补丁职责边界

| 补丁文件 | 目标上游文件 | 职责 |
|---|---|---|
| `01-trim-telemetry-and-remote-config.patch` | `apps/desktop-host/cordis.patch.yml`、`packages/bundle/web-app/cordis.patch.yml` | 禁用 `@deepseek-ai/dsh-remote-config`、`desktop-product-telemetry`、`product-analytics`。 |
| `02-desktop-host-pro-hooks.patch` | `apps/desktop-host/src/index.ts` | 支持通过启动参数/环境变量传入额外 `patchFiles`（挂载 `workbench-plugin`），并支持 Host 启动前执行 Pro 侧 profile 准备钩子。 |
| `03-desktop-project-manager-hooks.patch` | `apps/desktop/src/project-manager.ts` | 在 `applyRelease()` 锁内暴露 `afterPrepareProfile` 钩子，用于执行旧数据迁移、内置 `dsh-market-pro` 落位、预置插件索引订阅与企业 `reconcile`。 |
| `04-desktop-main-pro-hooks.patch` | `apps/desktop/src/main.ts`、`apps/desktop/src/paths.ts` | 暴露统一 `ProDesktopHooks`：覆盖 `DSH_HOME` 解析（企业隔离目录）、注册 `dsh-pro://join` 协议、启动门禁拦截（未登录企业账号前不启 Host）、注入 Host 环境变量（Agent Runtime `PATH`、代理、企业策略路径）、接入托盘/品牌白标、替换更新器与主进程 IPC 注册。 |
| `05-desktop-preload-pro-bridge.patch` | `apps/desktop/src/preload-app.ts` | 在 `dsh-app://app` 顶层主文档同时暴露 `window.desktop`（供 `workbench-plugin` 消费）与 `window.dshDesktop`（保留官方全部原生桌面桥接）。 |
| `06-plugin-manager-enterprise-guard.patch` | `packages/host/plugin-manager` | 保护企业策略插件（`policy-plugin`）、受管 `mcp-manager` 以及企业必装/禁用插件子行不被用户卸载或绕过。 |

### 3.3 上游升级流程

1. 将 `upstream/deepseek-harness` 切换至目标官方 release tag。
2. 运行 `pnpm run upstream:apply`：对干净 submodule 依次应用 `upstream-patches/*.patch`；若有冲突仅在极薄的钩子位置手工解决并刷新对应 `.patch`。
3. 运行 `pnpm run upstream:check` 验证补丁完整且业务代码未侵入 `upstream/`。
4. 执行构建、原生编译、契约测试与打包冒烟验证。

---

## 4. 现有功能迁移与下线盘点

### 4.1 原样保留（零改动）

- `apps/server/`（企业服务端、模型与 MCP 网关、飞书/钉钉/企微/OIDC/独立密码认证、额度、链式审计）
- `apps/console/`（企业管理控制台前端）
- `packages/protocol/`（协议校验、Ed25519 验签、策略合并）
- `runtime-packs/agent/pin.json`（离线 Python 运行时签名清单）

### 4.2 整体平移与适配

| 现有模块 | 迁入位置 | 适配要点 |
|---|---|---|
| `src/workbench-plugin/` | `src/workbench-plugin/` | 移除连接模式（Probe/Connect/PATH/npx）设置页签，保留桌面设置、网络代理、插件源、Agent 运行环境、更新日志与企业工作台全部视图；通过 `desktop-host` 的 `patchFiles` 注入。 |
| `src/main/enterprise/*` | `src/pro/enterprise/` | 将 profile 目标路径从 `profiles/web` 切换为 `profiles/desktop`（支持参数化配置）；保留 DSH `0.3.0` 的 `policy-plugin.ts` scoped `tools.restrict()` 适配；将设备驱逐、静默超时与热同步挂接到 `DesktopBackendController`。 |
| `src/main/agent-runtime*` | `src/pro/agent-runtime/` | 原样平移解压、Ed25519 验签、树完整性校验与 worker 逻辑；通过 `DesktopHostProcess` 的 `environment` 注入 `PATH` 与运行时变量，不再修改官方的 primary-runtime 布局。 |
| `src/main/bundled-plugin.ts`、`bundled-market-boot.ts`、`preset-subscription*` | `src/pro/bundled-market/` | 接入 `DesktopProjectManager.applyRelease()` 后置钩子，面向 `profiles/desktop` 准备内置 `dsh-market-pro@1.28.0` 与预置插件索引；保留 `createRuntimeResolution()` 与 `compatibleMarketPeer()` 兼容逻辑。 |
| `src/main/runtime-network.ts`、`mac-keychain.ts`、`mac-folder-access.ts`、`locale-controller.ts` | `src/pro/network/`、`src/pro/security/` | 代理设置作用于 Electron session 与 `DesktopHostProcess` 子进程环境；保留 macOS 钥匙串静默探测与拒绝访问时不降级明文存储规则。 |
| `src/main/updater.ts`、`update-controller.ts`、`scripts/windows-directory-installer.mjs`、`installer-helper.dll` | `src/pro/updater/`、`scripts/` | 替换官方 `DesktopUpdateCoordinator`；在 `apps/desktop` 的 Windows 打包配置中复用目录换名 NSIS 安装器与退出前任务巡检（复用官方 `quit-inspection` 确认无活跃任务后再移交安装器）。 |

### 4.3 废弃下线模块

以下仅服务于旧 `dsh web` 壳层和多运行时探测的模块将在第四阶段移除：

- `dsh-runtime/`（独立运行时依赖声明与 `scripts/prepare-runtime.mjs` / `runtime-archive.mjs`）
- 旧 `patches/` 中 5 个 Electron 控制台/子进程/ACL/PTC 补丁（保留并转化 `dsh-plugin-manager` 补丁至 `upstream-patches/06-*`）
- `connection-controller.ts`、`connection-policy.ts`、`web-discovery.ts`、`smart-runtimes.ts`、`runtime-selection.ts`、`runtime-resolution.ts`、`runtime-spawn.ts`、`runtime-launcher.ts`、`dsh-cli.ts`、`dsh-cli-policy.ts`、`local-web-port.ts`、`dsh-browser-session.ts`、`browser-admission.ts`
- `src/main/preload/settings-observer.ts`、`connection-card.ts`、`update-card.ts` 等旧 DOM 注入逻辑

---

## 5. 老用户数据与配置迁移方案

现有 `dsh-desktop-pro`（`v0.13.1` 及以前）的运行时状态位于 `profiles/web`，而官方 Desktop 使用 `profiles/desktop` 与 `dsh-app://app` 源。升级后首次启动在 `DesktopProjectManager` 锁内执行一次性幂等迁移（`src/pro/migration/`）：

1. **迁移判定**：当目标 `DSH_HOME` 中不存在 `profiles/desktop/cordis.patch.yml`（且未写入 `.migrated-from-web` 标记），同时存在 `profiles/web` 时触发迁移。
2. **个人模式迁移**：
   - 将 `profiles/web` 下的 `cordis.patch.yml`、用户自行安装的插件清单与 `node_modules`（排除客户端自有旧 marker 管理的受管目录，由新底座按新版本重新落位）迁移到 `profiles/desktop`。
   - 保留 `DSH_HOME` 根目录下的会话数据、凭据、Skills 与 MCP 配置（`web` 与 `desktop` profile 共享同一 `DSH_HOME` 数据根，无需搬移会话库）。
   - 迁移过程先备份原 `profiles/web` 元数据，保留原目录只读不动，失败时可回退。
3. **企业模式迁移**：
   - 沿用现有企业隔离根目录与设备注册凭据、desired-state 缓存及待上报审计队列。
   - 目标 profile 改为 `profiles/desktop`，首次启动由 `enterprise/reconcile.ts` 基于当前缓存或服务端下发文档完整重建托管 patch 层、策略插件与必装插件。
4. **客户端设置清理**：
   - 读取旧 `client-settings.json` 时，保留代理、插件源、离线 Python 策略、内置市场开关、语言、托盘与更新设置；忽略并清理已废弃的 `connectionMode` / `smartRuntimes` / `customUrl` / `localWebPort` 字段。

---

## 6. 分阶段实施计划与验收标准

### 阶段 0：仓库初始化与工具链预检

- **任务**：
  1. 新建迁移分支（如 `feat/upstream-desktop-base`）。
  2. 添加 `upstream/deepseek-harness` Git Submodule 并锁定到目标 tag（如 `v0.3.0-rc.2`）。
  3. 编写 `scripts/upstream-apply.mjs` 与 `scripts/upstream-check.mjs`，验证补丁应用/回滚流程。
  4. 核验本地与 CI 构建机工具链：Windows（MSVC + `.NET SDK` + Node 24 + pnpm）、macOS（Xcode / Swift 工具链 + 签名证书配置）。
- **验收标准**：干净检出后一条命令完成 submodule 初始化、补丁校验与官方 `apps/desktop` 基线 `build` 通过。

### 阶段 1：官方底座跑通与裁剪

- **任务**：
  1. 编写 `01-trim-telemetry-and-remote-config.patch`，关闭官方遥测与 `remote-config`。
  2. 在打包配置中接入 `DSH Desktop Pro` 产品名称、AppId、图标与 `dsh-pro://` 协议元数据，停用官方自动更新与官方欢迎窗。
  3. 跑通官方 `prepare:runtime`、`build:native`（`shared-texture`）、`prepare:dsh`（含 `dsh-app-cast` 与 `dsh-cua-animations` 编译）及 `package:win:x64:dir`。
- **验收标准**：
  - 产出的 Windows 客户端可冷启动进入 Web UI（`dsh-app://app`）。
  - 实机验证 5 项官方桌面增强能力全部可用：Computer Use 核心操作、实时悬浮窗预览（`dsh-app-cast`）、窗口蓝光边框与虚拟指针动画（`dsh-cua-animations`）、DOCX/XLSX/PPTX 原生 GPU 预览、右侧栏 `<webview>` 浏览器。
  - 抓包与日志确认无官方遥测 OTLP、无 `remote-config` 与官方更新源外联请求。

### 阶段 2：个人与通用增值能力移植

- **任务**：
  1. 编写 `02-desktop-host-pro-hooks.patch`、`03-desktop-project-manager-hooks.patch`、`04-desktop-main-pro-hooks.patch`、`05-desktop-preload-pro-bridge.patch`。
  2. 接入 `src/workbench-plugin/`（移除已废弃的连接模式卡片）与 `window.desktop` preload 桥接。
  3. 移植离线签名 Python Agent Runtime（`src/pro/agent-runtime/`）并在打包产物中保留 `runtime-packs/agent/pin.json` 与离线 ZIP。
  4. 移植内置 `dsh-market-pro@1.28.0` 与预置插件索引订阅（`src/pro/bundled-market/`）。
  5. 移植代理设置、个人 npm 插件源、自有更新器与 Windows 目录换名 NSIS 安装器。
- **验收标准**：
  - `check:agent-runtime`、`check:workbench-plugin`、`check:market-boot`（适配 `profiles/desktop`）、`check:preset-runtime`、`check:updater`、`check:nsis-installer`、`check:nsis-helper:win` 全部通过。
  - 打包后空白 `PATH` 冒烟测试验证：离线 Python 导入、内置市场 API、`dsh plugin add` 正常，且普通子进程无 `ELECTRON_RUN_AS_NODE` 泄漏。

### 阶段 3：企业模式全量对接与老用户迁移

- **任务**：
  1. 编写 `06-plugin-manager-enterprise-guard.patch`。
  2. 移植 `src/pro/enterprise/`（file/server 双模式、登录门禁、`dsh-pro://join` 智能识别、品牌白标热同步、设备并发与静默超时、工具禁用与 `policy-plugin`、MCP 合并与保护、必装/禁用插件账本）。
  3. 移植 `mac-keychain.ts` 防明文降级加固。
  4. 实现并测试 `src/pro/migration/`（模拟 `v0.13.1` 个人/企业目录升级到新客户端）。
- **验收标准**：
  - `check:protocol`、`check:enterprise`、`check:enterprise-file`、`check:enterprise-server`、`check:server`、`check:gateway`、`check:mcp-gateway`、`check:security`、`check:role-workflows`、`check:console` 全部通过。
  - 老版本 `profiles/web` 升级迁移集成测试通过，会话、凭据、个人插件与企业注册态完整保留。

### 阶段 4：旧壳层清理与全平台发布验证

- **任务**：
  1. 删除第 4.3 节列出的废弃 `dsh web` 壳层代码与过时脚本。
  2. 更新 CI 工作流（Windows x64 + macOS arm64/x64 + Linux x64 的原生工具链与缓存）。
  3. 更新 `docs/desktop-client-architecture*.md`、`docs/development*.md`、`README*.md`。
- **验收标准**：
  - `typecheck`、`lint`、全量自动化回归套件与完整安装包构建通过。
  - Windows / macOS 实机完成安装、覆盖升级、卸载及 Computer Use 长任务取消与后台常驻点验。

---

## 7. 构建环境要求与主要风险

### 7.1 构建环境要求

- **Windows x64**：Visual Studio / MSVC（编译 `shared-texture`、`dsh-app-cast`）、`.NET SDK`（编译 `dsh-cua-animations`）、Node 24、pnpm（版本与上游一致）、代码签名工具与证书。
- **macOS arm64 / x64**：Xcode 与 Swift 工具链；正式发布版须使用同一 Apple Developer Team 证书签署主应用、`DSH Computer Use.app` 及内嵌 `app-cast` 采集子进程，以确保屏幕录制权限归属一致。

### 7.2 风险与缓解措施

| 风险 | 影响 | 缓解措施 |
|---|---|---|
| 上游 `apps/desktop` 内部重构导致补丁冲突 | 升级新版本时需手工调整补丁 | 严格遵守“补丁只放钩子、业务全部在 `src/pro/`”约束，将每个补丁行数控制在最小范围，并用 `upstream:check` 在 CI 强制校验。 |
| `dsh-market-pro@1.28.0` 清单声明的 peer 范围仍为 `<0.3.0` | 内置市场在严格 semver 校验下被拒载 | 保留 `compatibleMarketPeer()` 兼容分支，待上游市场发布正式 `0.3.x` 兼容版本后再收窄。 |
| macOS 正式版缺少同团队签名证书 | Computer Use 实时预览（`dsh-app-cast`）提示权限/签名错误 | 在 macOS 打包检查脚本中校验签名团队一致；在无签名开发构建中明确标记预览受限状态，核心 CUA 操作保持可用。 |
| 企业内网环境残留官方外联地址 | 违反内网隐私或触发无效报错 | 阶段 1 通过 `01-trim-telemetry-and-remote-config.patch` 彻底禁用遥测与 `remote-config`，并增加无外网环境的启动回归断言。 |

---

## 8. 当前未提交 `0.3.0-rc.2` 改动的处置建议

路线切换后，当前工作区未提交改动建议按以下两类处理：

1. **直接撤销（新路线不再使用）**：
   - `dsh-runtime/package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`
   - `patches/` 下 5 个旧壳层 Electron 控制台/子进程/ACL/PTC 补丁
   - `scripts/check-win32-picker.mjs`、`scripts/check-win32-console.mjs`、`scripts/check-runtime-env.mjs`、`docs/windows-console-patch.md`、`README*.md`
2. **新路线直接复用的 4 项修复（建议通过 `git stash` 或独立补丁保留，待阶段 2/3 迁移时合入）**：
   - `src/main/enterprise/policy-plugin.ts`：DSH `0.3.0` 的 `tools.restrict()` scoped agent context 适配。
   - `src/main/bundled-market-boot.ts` 与 `scripts/check-bundled-market-boot.mjs`：DSH `0.3.0` 的 `createRuntimeResolution()` 适配与 `dsh-market-pro@1.28.0` 的 `compatibleMarketPeer()` 逻辑。
   - `scripts/check-enterprise-reconcile.mjs` 与 `scripts/lib/open-official-settings.mjs`：Cordis `4.2.0` 服务上下文修复与新版 Web UI 弹窗选择器适配。
   - `patches/@deepseek-ai__dsh-plugin-manager@0.3.0-rc.2.patch`：已解决 `0.3.0-rc.2` 变量名冲突的企业策略插件保护逻辑（直接作为 `upstream-patches/06-plugin-manager-enterprise-guard.patch` 基线）。
