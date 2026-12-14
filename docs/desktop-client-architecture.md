# Desktop client architecture

[中文](desktop-client-architecture.zh.md)

## Overview

`dsh-desktop-pro` builds its desktop client on top of the official `upstream/deepseek-harness` Electron shell (`apps/desktop`) and headless daemon host (`apps/desktop-host`), rather than maintaining an independent Electron shell or `dsh web` reverse-proxy wrapper. Enterprise governance, macOS privacy/keychain hardening, custom data paths, profile migration, Agent Python runtime wiring, built-in marketplace, in-app GitHub updater, and tray/dock controls live in a decoupled extension layer (`src/pro/` + `src/workbench-plugin/`) connected through four minimal, audited upstream patches (`upstream-patches/`).

```mermaid
flowchart LR
  U["upstream/deepseek-harness (apps/desktop + apps/desktop-host)"] -->|"4 minimal upstream-patches/"| H["Runtime Pro Hooks (.build/pro-extension.mjs)"]
  H --> P["src/pro/ (compiled with esbuild, zero @deepseek-ai/* imports)"]
  P --> E["Enterprise Reconciler & Managed Boot (profiles/desktop + CUA guard)"]
  P --> M["profiles/web -> profiles/desktop Idempotent Migration"]
  P --> W["src/workbench-plugin/ (Enterprise Workbench + Desktop Settings)"]
  R["upstream primary-runtime"] -->|"scripts/extend-primary-runtime.mjs"| E
```

## Architectural boundaries

1. **Upstream Submodule Base (`upstream/deepseek-harness`)**
   - `apps/desktop`: owns Electron window lifecycle, native frame-forwarding/shared-texture rendering, `desktop-host` child process supervision, local profile management (`profiles/desktop`), and cross-platform installer targets.
   - `apps/desktop-host`: owns the IPC/stdio host daemon and Cordis plugin container that boots the user profile and official Web UI.

2. **Minimal Patch Layer (`upstream-patches/`)**
   - `01-desktop-host-pro-hooks.patch`: adds `desktop-auth` extension handshake, bundled market / policy hooks inside `desktop-host`.
   - `02-plugin-manager-and-recovery-enterprise-guard.patch`: guards plugin installation, removal, recovery, and CUA enablement against the active `DSH_DESKTOP_PLUGIN_POLICY` cache in enterprise mode.
   - `03-main-and-preload-pro-hooks.patch`: exposes `ProExtensionHooks` via `apps/desktop/src/paths.ts`, single-instance/IPC/preload extension hooks, and keeps changes in `apps/desktop/src/main.ts` within 50 lines (verified automatically by `scripts/upstream-check.mjs`).
   - `04-packaging-pro-overlay.patch`: invokes `scripts/pro-builder-overlay.mjs`, `scripts/extend-primary-runtime.mjs`, and `scripts/stage-macos-cua-helper.mjs` during `apps/desktop` packaging.

3. **Compiled Pro Extensions (`src/pro/`)**
   - Bundled separately with `esbuild` into `.build/pro-extension.mjs`, `.build/pro-preload.cjs`, `.build/pro-shell-preload.cjs`, and `.build/policy-plugin.mjs`.
   - Must not statically import `upstream/deepseek-harness` or `@deepseek-ai/*` modules (`scripts/check-pro-extensions.mjs` enforces this boundary).
   - Owns:
     - `data-home.ts`, `client-settings.ts`, `tray-and-dock.ts`: Pro data directory defaults (`~/.bruc3van-dsh-desktop` or `DSH_DESKTOP_HOME`), tray toggle, dock/menu customization, and legacy runtime cleanup.
     - `migration/web-to-desktop.ts`: one-time idempotent migration from legacy `profiles/web` (preserving `.dsh-desktop-migrated-from-web` sentinel) to upstream's `profiles/desktop` layout, stripping stale pre-migration packages while preserving user workspace data and history.
     - `enterprise/` + `security/`: file/server/SSO desired-state reconciliation targeting `profiles/desktop`, `LOCKED_PATCH_IDS` including optional `cua.disabled` policy (`ui-cua` / `cua-runtime`), signed `DSH_DESKTOP_PLUGIN_POLICY` cache, `mac-keychain.ts` (blocking insecure plaintext fallback in enterprise mode), and `mac-folder-access.ts`.
     - `network/`, `agent-runtime/`, `bundled-market/`, `updater/`, `shell-pages/`: enterprise HTTP proxy/NO_PROXY injection, bundled Agent Python runtime setup, DSH Market Pro overlay, GitHub `latest.json` updater flow, and auxiliary shell pages.

4. **Single Extended Runtime (`primary-runtime`)**
   - Packaging uses one extended `primary-runtime` tree (populated with `policy-plugin.mjs`, `workbench-plugin`, and Pro overlay defaults via `scripts/extend-primary-runtime.mjs`) instead of duplicating runtime archives outside the Electron app bundle.
