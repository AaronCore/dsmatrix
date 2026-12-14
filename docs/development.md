# Development guide

[中文](development.zh.md)

This document covers source setup, upstream submodule workflow, verification commands, platform packaging, and releases for `dsh-desktop-pro`. For the client architecture and boundary between the upstream shell and Pro extensions see [Desktop client architecture](desktop-client-architecture.md).

## Source setup

Source development requires Node.js `^22.19.0 || >=24.0.0`, [pnpm](https://pnpm.io/) (via Corepack), and Git with submodules.

```sh
git clone --recurse-submodules https://github.com/bruc3van/dsh-desktop-pro.git
cd dsh-desktop-pro
# Or on an existing clone:
git submodule update --init --recursive

pnpm install --frozen-lockfile
CI=true corepack pnpm --dir upstream/deepseek-harness install --frozen-lockfile

pnpm run upstream:apply
pnpm run upstream:check
pnpm run build
```

If upstream source packages (`packages/boot/plugin-manager`, `apps/desktop`, etc.) need rebuilding after applying `upstream-patches/`:

```sh
CI=true corepack pnpm --dir upstream/deepseek-harness run build
```

## Repository structure

- `upstream/deepseek-harness`: pinned upstream `deepseek-harness` submodule (`apps/desktop`, `apps/desktop-host`, official runtime packages).
- `upstream-patches/`: ordered minimal integration patches (`01-desktop-host-pro-hooks.patch` through `04-packaging-pro-overlay.patch`) applied by `scripts/upstream-apply.mjs` and verified by `scripts/upstream-check.mjs` (including IPC contract alignment and the `<= 50` line diff budget on `apps/desktop/src/main.ts`).
- `src/pro/`: standalone Pro main/preload/enterprise/security/migration extensions compiled with `esbuild` via `scripts/build-pro.mjs` into `.build/`. `src/pro/` never statically imports `upstream/deepseek-harness` or `@deepseek-ai/*` internals.
- `src/workbench-plugin/`: unified Enterprise Workbench & Desktop Settings UI plugin built via `scripts/build-workbench-plugin.mjs` into `.build/workbench-plugin`.
- `packages/protocol/`, `apps/server/`, `apps/console/`: shared enterprise desire-state protocol (including optional `cua.disabled` policy), management server, LLM/MCP proxy, and Web Admin Console.

## Verification

```sh
pnpm run upstream:apply                 # apply patches into upstream/deepseek-harness
pnpm run upstream:check                 # verify patches, IPC contract, and diff budget
pnpm run build                          # compile Pro extensions and workbench plugin
pnpm run typecheck                      # TypeScript check across server, console, pro, workbench
pnpm run lint                           # oxlint check across scripts and source

pnpm run check:identity                 # appId, productName, NOTICE / license alignment
pnpm run check:pro                      # Pro extension static boundary and behavior checks
pnpm run check:web-to-desktop-migration # idempotent profiles/web -> profiles/desktop migration
pnpm run check:workbench-plugin         # workbench plugin UI, locales, and capabilities
pnpm run check:runtime-network          # upstream/enterprise network override and bypass list
pnpm run check:mac-folder-access        # macOS folder access check helpers

pnpm run check:protocol                 # shared protocol & CUA policy tests
pnpm run check:enterprise               # enterprise reconciler and plugin policy cache tests
pnpm run check:server                   # server integration suite (SQLite or DSH_CHECK_DATABASE_URL)
pnpm run check:gateway                  # LLM gateway proxy tests
pnpm run check:mcp-gateway              # remote MCP gateway tests
pnpm run check:market                   # private plugin market tests
pnpm run check:office-catalog           # office skill catalog tests
pnpm run check:preset-catalog           # preset skills manifest & license tests
pnpm run check:oidc                     # OIDC sign-in tests
pnpm run check:directory                # directory sync tests (Feishu / DingTalk / WeCom)
pnpm run check:role-workflows           # role workflow templates tests
pnpm run check:security                 # security controls & enterprise policy plugin tests
pnpm run check:console-tokens           # console UI tokens tests
pnpm run check:console                  # admin console build & integration tests
```

## Packaging and smoke verification

Packaging delegates to the upstream target pipeline (`upstream/deepseek-harness/apps/desktop/scripts/package-target.ts`) wrapped with `scripts/pro-builder-overlay.mjs` and extended with the Pro runtime (`scripts/extend-primary-runtime.mjs`) and macOS CUA helper staging (`scripts/stage-macos-cua-helper.mjs`):

```sh
# Build unpacked directory for the current platform (unsigned local smoke)
DSH_DESKTOP_UNSIGNED=1 node scripts/package-desktop.mjs --dir

# Explicit target: mac-arm64 | mac-x64 | win-x64 | linux-x64
DSH_DESKTOP_UNSIGNED=1 node scripts/package-desktop.mjs mac-arm64 --dir

# macOS packaged desktop host + Pro extension smoke
node scripts/smoke-upstream-desktop.mjs
```

### Linux x64

Linux builds target x64 AppImage and DEB on Ubuntu 24.04. Ubuntu 24.04 restricts unprivileged user namespaces by default; DEB installs `/etc/apparmor.d/dsh-desktop` for `/opt/DSH Desktop Pro/`, while AppImage users placing binaries in `~/Applications/` can install [resources/dsh-desktop.apparmor](../resources/dsh-desktop.apparmor).

```sh
sudo install -m 0644 resources/dsh-desktop.apparmor /etc/apparmor.d/dsh-desktop
sudo apparmor_parser -r /etc/apparmor.d/dsh-desktop
```

### macOS signing certificate

Release macOS builds use `scripts/sign-mac.mjs` as the `electron-builder` `mac.sign` hook to sign with a pinned self-signed certificate (`scripts/mac-signing-cert.sha1`) passed via `DSH_MAC_SIGN_P12_BASE64` and `DSH_MAC_SIGN_P12_PASSWORD` with `DSH_MAC_SIGN_REQUIRED=1`, preserving macOS privacy grants across updates. Verify a packaged `.app` with:

```sh
pnpm run check:mac-signature
```

## Releasing a version

Push a `v*` tag to trigger `.github/workflows/release.yml`, which validates the tag, builds and tests all four targets (`mac-arm64`, `mac-x64`, `win-x64`, `linux-x64`) using `node scripts/package-desktop.mjs <target> --release`, generates `SHA256SUMS.txt` and `latest.json`, and publishes the GitHub Release.
