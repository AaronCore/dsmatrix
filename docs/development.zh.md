# 开发指南

[English](development.md)

本文说明 `dsh-desktop-pro` 基于 `upstream/deepseek-harness` 子模块的源码初始化、构建与验证命令、平台打包及发布流程。桌面端架构与扩展边界见[桌面客户端架构](desktop-client-architecture.zh.md)。

## 从源码初始化与构建

源码开发需要 Node.js `^22.19.0 || >=24.0.0`、Corepack 管理的 [pnpm](https://pnpm.io/) 以及 Git 子模块支持。

```sh
git clone --recurse-submodules https://github.com/bruc3van/dsh-desktop-pro.git
cd dsh-desktop-pro
# 若已有仓库未初始化子模块：
git submodule update --init --recursive

pnpm install --frozen-lockfile
CI=true corepack pnpm --dir upstream/deepseek-harness install --frozen-lockfile

pnpm run upstream:apply
pnpm run upstream:check
pnpm run build
```

当上游包（如 `packages/boot/plugin-manager` 或 `apps/desktop`）包含补丁改动或首次打包前需要编译产物时，执行：

```sh
CI=true corepack pnpm --dir upstream/deepseek-harness run build
```

## 目录与职责边界

- `upstream/deepseek-harness`：固定 commit 的上游 `deepseek-harness` 子模块（包含 `apps/desktop`、`apps/desktop-host` 及官方运行时包）。
- `upstream-patches/`：按序号维护的最小化补丁层（`01-desktop-host-pro-hooks.patch` 至 `04-packaging-pro-overlay.patch`），由 `scripts/upstream-apply.mjs` 幂等应用，并由 `scripts/upstream-check.mjs` 校验 IPC 契约及 `apps/desktop/src/main.ts` 改动上限（<= 50 行）。
- `src/pro/`：独立的 Pro 主进程、Preload、企业模式、安全校验与数据迁移扩展，由 `scripts/build-pro.mjs` 使用 `esbuild` 编译至 `.build/`。`src/pro/` 禁止静态导入 `upstream/deepseek-harness` 或 `@deepseek-ai/*` 模块。
- `src/workbench-plugin/`：统一的企业工作台与桌面设置插件，由 `scripts/build-workbench-plugin.mjs` 构建至 `.build/workbench-plugin`。
- `packages/protocol/`、`apps/server/`、`apps/console/`：客户端与服务端共享的企业期望状态协议（含 `cua.disabled` 策略）、管理服务端、模型/MCP 代理网关及 Web 管理控制台。

## 验证命令

```sh
pnpm run upstream:apply                 # 应用上游补丁至子模块
pnpm run upstream:check                 # 校验补丁状态、IPC 契约与 main.ts diff 预算
pnpm run build                          # 编译 Pro 扩展与 workbench 插件
pnpm run typecheck                      # 全仓 TypeScript 类型检查
pnpm run lint                           # 全仓 oxlint 检查

pnpm run check:identity                 # 校验 appId、productName 与 NOTICE/文档身份约定
pnpm run check:pro                      # 校验 Pro 扩展静态隔离与核心行为
pnpm run check:web-to-desktop-migration # 验证 profiles/web -> profiles/desktop 幂等迁移
pnpm run check:workbench-plugin         # 验证 workbench 插件交互、文案与能力开关
pnpm run check:runtime-network          # 验证网络环境变量叠加与 NO_PROXY 规则
pnpm run check:mac-folder-access        # 验证 macOS 文件夹权限检查辅助逻辑

pnpm run check:protocol                 # 协议与 CUA 策略测试
pnpm run check:enterprise               # 企业对账器与插件策略缓存测试
pnpm run check:server                   # 服务端集成测试（默认 SQLite，可设 DSH_CHECK_DATABASE_URL）
pnpm run check:gateway                  # 模型网关代理测试
pnpm run check:mcp-gateway              # 远程 MCP 网关测试
pnpm run check:market                   # 私有插件市场测试
pnpm run check:office-catalog           # 办公 Skill 目录测试
pnpm run check:preset-catalog           # 预置 Skill 清单与许可证校验
pnpm run check:oidc                     # OIDC 登录集成测试
pnpm run check:directory                # 组织通讯录同步测试（飞书/钉钉/企业微信）
pnpm run check:role-workflows           # 岗位工作流模板测试
pnpm run check:security                 # 安全控制与企业策略插件测试
pnpm run check:console-tokens           # 控制台令牌测试
pnpm run check:console                  # Web 管理控制台构建与集成测试
```

## 打包与冒烟验证

打包流程通过 `scripts/package-desktop.mjs` 调用上游 `apps/desktop/scripts/package-target.ts`，并注入 `scripts/pro-builder-overlay.mjs`（Pro 身份、图标、扩展资源、更新配置覆盖）、`scripts/extend-primary-runtime.mjs`（注入企业策略与内置市场插件）以及 `scripts/stage-macos-cua-helper.mjs`（macOS CUA Helper 预备）。

```sh
# 为当前平台生成未签名解包目录，用于本地快速验证
DSH_DESKTOP_UNSIGNED=1 node scripts/package-desktop.mjs --dir

# 指定目标平台：mac-arm64 | mac-x64 | win-x64 | linux-x64
DSH_DESKTOP_UNSIGNED=1 node scripts/package-desktop.mjs mac-arm64 --dir

# 运行 macOS 打包产物与 desktop-host 启动冒烟验证
node scripts/smoke-upstream-desktop.mjs
```

### Linux x64

Linux 构建目标为 x64 AppImage 与 DEB（以 Ubuntu 24.04 为基准）。DEB 包自动安装 `/etc/apparmor.d/dsh-desktop`；若在启用了非特权用户命名空间限制的 Ubuntu 24.04 上直接运行位于 `~/Applications/` 的 AppImage，可手动安装 [resources/dsh-desktop.apparmor](../resources/dsh-desktop.apparmor)：

```sh
sudo install -m 0644 resources/dsh-desktop.apparmor /etc/apparmor.d/dsh-desktop
sudo apparmor_parser -r /etc/apparmor.d/dsh-desktop
```

### macOS 签名证书

正式发布由 `scripts/sign-mac.mjs` 作为 `electron-builder` 的 `mac.sign` 钩子执行签名，并通过 `scripts/mac-signing-cert.sha1` 固定证书指纹，确保更新后保留 macOS 文件夹隐私授权。CI 在设置 `DSH_MAC_SIGN_REQUIRED=1` 与 `DSH_MAC_SIGN_P12_BASE64` / `DSH_MAC_SIGN_P12_PASSWORD` 后自动使用固定证书签名；无证书的本地构建自动退回 ad-hoc 签名。签名校验命令：

```sh
pnpm run check:mac-signature
```

## 版本发布

推送 `v*` 标签将触发 `.github/workflows/release.yml`：自动完成源码校验、四平台（`mac-arm64`、`mac-x64`、`win-x64`、`linux-x64`）`node scripts/package-desktop.mjs <target> --release` 打包、macOS 签名校验与冒烟、生成 `SHA256SUMS.txt` 与 `latest.json` 在线更新清单并发布 GitHub Release。
