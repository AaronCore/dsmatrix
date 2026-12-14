# 桌面客户端架构

[English](desktop-client-architecture.md)

## 概述

`dsh-desktop-pro` 基于官方 `upstream/deepseek-harness` 桌面应用（`apps/desktop`）与宿主进程（`apps/desktop-host`）构建，不再自建独立 Electron 外壳或 `dsh web` 反向代理层。企业管控、macOS 钥匙串与文件夹权限加固、独立数据目录、`profiles/web -> profiles/desktop` 迁移、Agent Python 运行时、内置插件市场、应用内更新器以及托盘/Dock 控制均位于解耦的扩展层（`src/pro/` 与 `src/workbench-plugin/`），并通过四份受审计的最小补丁（`upstream-patches/`）接入官方外壳。

```mermaid
flowchart LR
  U["upstream/deepseek-harness (apps/desktop + apps/desktop-host)"] -->|"4 份最小化 upstream-patches/"| H["运行时 Pro 钩子 (.build/pro-extension.mjs)"]
  H --> P["src/pro/（esbuild 独立编译，零 @deepseek-ai/* 静态导入）"]
  P --> E["企业状态对账与启动策略 (profiles/desktop + CUA 策略管控)"]
  P --> M["profiles/web -> profiles/desktop 幂等迁移"]
  P --> W["src/workbench-plugin/（企业工作台 + 桌面设置）"]
  R["upstream primary-runtime"] -->|"scripts/extend-primary-runtime.mjs"| E
```

## 架构层次与边界

1. **上游子模块底座（`upstream/deepseek-harness`）**
   - `apps/desktop`：负责 Electron 窗口生命周期、原生渲染与帧转发、`desktop-host` 子进程监护、本地 `profiles/desktop` 初始化与跨平台安装包构建。
   - `apps/desktop-host`：负责通过受控 IPC/stdio 拉起 Cordis 插件容器并加载官方 Web UI。

2. **最小化补丁层（`upstream-patches/`）**
   - `01-desktop-host-pro-hooks.patch`：为 `desktop-host` 增加 `desktop-auth` 扩展握手以及内置市场 / 策略钩子支持。
   - `02-plugin-manager-and-recovery-enterprise-guard.patch`：在 `plugin-manager` 与恢复流中读取 `DSH_DESKTOP_PLUGIN_POLICY` 缓存，对企业锁定与禁用插件进行受控拦截。
   - `03-main-and-preload-pro-hooks.patch`：在 `apps/desktop/src/paths.ts` 暴露 `ProExtensionHooks`，挂载单实例、IPC 与 preload 扩展接口，并将 `apps/desktop/src/main.ts` 修改行数严格控制在 50 行以内（由 `scripts/upstream-check.mjs` 自动校验）。
   - `04-packaging-pro-overlay.patch`：在打包流程接入 `scripts/pro-builder-overlay.mjs`、`scripts/extend-primary-runtime.mjs` 与 `scripts/stage-macos-cua-helper.mjs`。

3. **独立编译的 Pro 扩展包（`src/pro/`）**
   - 通过 `esbuild` 编译为 `.build/pro-extension.mjs`、`.build/pro-preload.cjs`、`.build/pro-shell-preload.cjs` 与 `.build/policy-plugin.mjs`。
   - 禁止静态导入 `upstream/deepseek-harness` 或 `@deepseek-ai/*` 模块（由 `scripts/check-pro-extensions.mjs` 强制检查）。
   - 核心模块分工：
     - `data-home.ts`、`client-settings.ts`、`tray-and-dock.ts`：管理 Pro 默认数据目录（`~/.bruc3van-dsh-desktop` 或 `DSH_DESKTOP_HOME`）、托盘开关、Dock/菜单定制以及历史旧运行时残留清理。
     - `migration/web-to-desktop.ts`：执行从旧 `profiles/web` 到官方 `profiles/desktop` 的一次性幂等迁移（写入 `.dsh-desktop-migrated-from-web` 标记），保留用户工作区与历史会话并剥离过时预迁包。
     - `enterprise/` 与 `security/`：面向 `profiles/desktop` 的文件/服务端/SSO 企业期望状态对账，`LOCKED_PATCH_IDS` 支持可选 `cua.disabled` 策略（`ui-cua` / `cua-runtime`），生成 `DSH_DESKTOP_PLUGIN_POLICY` 缓存，并提供 `mac-keychain.ts`（企业模式禁止明文降级）与 `mac-folder-access.ts`。
     - `network/`、`agent-runtime/`、`bundled-market/`、`updater/`、`shell-pages/`：负责企业代理与 `NO_PROXY` 注入、Agent 离线 Python 运行时装配、DSH Market Pro 叠加、GitHub Release `latest.json` 更新流及扩展壳页面。

4. **单一扩展运行时（`primary-runtime`）**
   - 打包阶段通过 `scripts/extend-primary-runtime.mjs` 直接向单一 `primary-runtime` 注入 `policy-plugin.mjs`、`workbench-plugin` 与 `pro-overlay.patch.yml`，不再保留额外平行的旧版运行时压缩包。
