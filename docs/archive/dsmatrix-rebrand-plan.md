# DSMatrix（DS矩阵）全栈品牌重构方案

本文档为 `dsh-desktop-pro` 重构为 **DSMatrix（中文名：DS矩阵，域名：`dsmatrix.app`）** 的实施方案。本次重构采用破坏性更新：新版客户端与新版服务端不兼容任何旧版对端，存量数据通过一次性工具迁入。

---

## 一、核心决策

| 决策项 | 结论 |
| --- | --- |
| 品牌与域名 | 英文名 `DSMatrix`（slug `dsmatrix`），中文名 `DS矩阵`，官网域名 `dsmatrix.app`，App ID `app.dsmatrix.desktop`，自定义协议 `dsmatrix://` |
| 更新方式 | 破坏性更新。代码中不保留旧品牌的运行时兼容分支：无双协议头、双 Schema、双密钥、环境变量回退、Cookie 回退 |
| 兼容矩阵 | 新客户端仅连接新服务端；新服务端拒绝老客户端。客户端与服务端在同一时间窗口切换 |
| 数据目录 | 唯一独立数据目录 `~/.dsmatrix`，移除共享环境（`~/.dsh`）切换功能、故障回退逻辑及对应设置项 |
| 个人数据迁移 | 桌面端以全新应用安装。首次启动不自动迁移；提供手动入口“从旧版导入”，由用户确认后复制原个人数据，原目录保持不变 |
| 企业客户端切换 | 不迁移原 `enterprise/` 目录。员工安装后重新加入组织；MDM 由 IT 向新系统目录重新下发 `enrollment.json` |
| 服务端存量数据 | 提供一次性离线迁移脚本，在升级时执行一次。脚本不进入服务端运行时代码路径，在后续第三个次版本删除 |
| 仓库与镜像 | GitHub 仓库重命名为 `bruc3van/dsmatrix`（保留 star 与旧链接跳转）；原仓库名 `bruc3van/dsh-desktop-pro` 永久不再创建。服务端镜像更名为 `ghcr.io/bruc3van/dsmatrix-server`，旧镜像名停止更新 |
| 更新清单 | 新版桌面端使用 `dsmatrix-latest.json`，新 Release 不上传 `latest.json`。此项用于隔离老客户端：老客户端经仓库跳转请求 `latest.json` 得到 404，回退查询 GitHub API 后因资产前缀不匹配进入 `unsupportedPlatform`，不会下载新品牌安装包 |
| 存量用户通知 | 老客户端无应用内提示。存量企业客户逐个直接通知；个人用户通过 Release 说明与 README 告知 |
| 预置插件索引 | 默认预置插件索引变更为 `https://dsh-market-pro.com/index.json`（客户端与管理控制台同步）。原地址 `https://bruc3van.com/dsh-plugins/index.json` 保留至存量客户全部完成切换 |
| 原生菜单与退出弹窗 | 扩展 [upstream-patches/03-main-and-preload-pro-hooks.patch](../../upstream-patches/03-main-and-preload-pro-hooks.patch)，将上游原生菜单栏与退出确认框中的 `DeepSeek Harness` 替换为 `DS矩阵`（中文）/ `DSMatrix`（英文） |
| 图标资源 | 沿用现有 `resources/icon*` 与 `logo.svg` / `brand-mark.ts` 图形素材，仅替换文字与品牌标识 |

---

## 二、标识符映射与上游边界

### 1. 目标标识符清单

下表全部为直接替换，原值在新版代码中不再出现（第 2 小节的上游契约、第三节的导入模块与第四节的迁移脚本除外）。

| 类别 | 原值 | 目标值 |
| --- | --- | --- |
| 中文展示名 | DSH Desktop Pro | `DS矩阵` |
| 英文展示名 / `productName` | `DSH Desktop Pro` | `DSMatrix` |
| 官网地址 / `homepage` | `https://github.com/bruc3van/dsh-desktop-pro#readme` | `https://dsmatrix.app` |
| GitHub 仓库 | `bruc3van/dsh-desktop-pro` | `bruc3van/dsmatrix` |
| GHCR 服务端镜像 | `ghcr.io/bruc3van/dsh-desktop-pro-server` | `ghcr.io/bruc3van/dsmatrix-server` |
| 在线更新清单文件名 | `latest.json` | `dsmatrix-latest.json` |
| Electron `appId` | `io.github.bruc3van.dsh-desktop` | `app.dsmatrix.desktop` |
| 根包名与 Workspace Scope | `dsh-desktop-pro`、`@dsh-desktop-pro/*` | `dsmatrix`、`@dsmatrix/protocol`、`@dsmatrix/server`、`@dsmatrix/console`、`@dsmatrix/workbench-plugin` |
| URL Scheme | `dsh-pro://` | `dsmatrix://` |
| 安装包文件名模板 | `dsh-desktop-pro-${version}-${os}-${arch}.${ext}` | `dsmatrix-${version}-${os}-${arch}.${ext}` |
| Linux 可执行文件 / deb 包 / `.desktop` / AppArmor | `dsh-desktop`、`dsh-desktop.desktop`、`dsh-desktop-deb.apparmor` | `dsmatrix`、`dsmatrix.desktop`、`dsmatrix-deb.apparmor`（安装目录 `/opt/DSMatrix`） |
| 客户端数据根目录 | `~/.bruc3van-dsh-desktop` | `~/.dsmatrix`（环境变量 `DSMATRIX_HOME` 覆盖） |
| MDM 系统级托管目录 | macOS: `/Library/Application Support/DSH Desktop Pro`<br>Win: `%ProgramData%\DSH Desktop Pro`<br>Linux: `/etc/dsh-desktop-pro` | macOS: `/Library/Application Support/DSMatrix`<br>Win: `%ProgramData%\DSMatrix`<br>Linux: `/etc/dsmatrix` |
| 协议 Schema | `dsh-desktop-pro/enrollment`<br>`dsh-desktop-pro/desired-state`<br>`dsh-desktop-pro/agent-runtime-manifest`<br>`dsh-desktop-pro/preset-skill-snapshot` | `dsmatrix/enrollment`<br>`dsmatrix/desired-state`<br>`dsmatrix/agent-runtime-manifest`<br>`dsmatrix/preset-skill-snapshot` |
| HTTP 协议头 | `x-dsh-device-id`、`x-dsh-device-proof`、`x-dsh-protocol`、`x-dsh-mcp-refused`、`x-dsh-fallback-model` | `x-dsmatrix-device-id`、`x-dsmatrix-device-proof`、`x-dsmatrix-protocol`、`x-dsmatrix-mcp-refused`、`x-dsmatrix-fallback-model` |
| OAuth `client_id` | `dsh-desktop-pro` | `dsmatrix` |
| 服务端环境变量前缀 | `DSH_*` | `DSMATRIX_*` |
| 网关默认凭据名 | `DSH_ORG_GATEWAY_KEY` | `DSMATRIX_ORG_GATEWAY_KEY` |
| 网关设备 Key 前缀 | `sk-dsh-` | `sk-dsmatrix-` |
| 服务端密文派生 salt | `dsh-desktop-pro-server` | `dsmatrix-server`（密文前缀保持 `v1.`） |
| 服务端默认 SQLite 文件 | `dsh-server.sqlite` | `dsmatrix-server.sqlite` |
| 服务端 Cookie | `dsh_console`、`dsh_auth_aud`、`dsh_auth_flow`、`dsh_lang` | `dsmatrix_console`、`dsmatrix_auth_aud`、`dsmatrix_auth_flow`、`dsmatrix_lang` |
| Console `localStorage` 键 | `dsh-console-lang`、`dsh-console-return-hash`、`dsh-profile-draft` | `dsmatrix-console-lang`、`dsmatrix-console-return-hash`、`dsmatrix-profile-draft` |
| 预置插件索引 URL | `https://bruc3van.com/dsh-plugins/index.json` | `https://dsh-market-pro.com/index.json` |
| 内置插件 ID 与标记 | `dsh-desktop-pro-policy`、`dsh-desktop-workbench`<br>`.dsh-desktop-pro-managed*`、`.dsh-desktop-seat.json`、`.dsh-desktop-market.json`、`.dsh-desktop-migrated-from-web.json` | `dsmatrix-policy`、`dsmatrix-workbench`<br>`.dsmatrix-managed*`、`.dsmatrix-seat.json`、`.dsmatrix-market.json`、`.dsmatrix-migrated-from-web.json` |
| 诊断与导出文件名前缀 | `dsh-enterprise-diagnostics-*`、`dsh-audit-*`<br>`dsh-mcp-usage-*`、`dsh-usage-*` | `dsmatrix-enterprise-diagnostics-*`、`dsmatrix-audit-*`<br>`dsmatrix-mcp-usage-*`、`dsmatrix-usage-*` |

### 2. 不可变上游契约

以下标识由上游内核或外部依赖决定，保持原样：

- 子模块目录 `upstream/deepseek-harness` 及上游 npm 包 `@deepseek-ai/*`；上游 `locale.ts` 原生菜单与退出弹窗文案通过扩展 [upstream-patches/03-main-and-preload-pro-hooks.patch](../../upstream-patches/03-main-and-preload-pro-hooks.patch) 注入应用名称覆写，不直接修改子模块源码提交。
- 子进程运行时环境变量 `DSH_HOME`、`DSH_CLIENT_VERSION`、`DSH_PRIMARY_RUNTIME`、`DSH_PTC_RUNTIME_NODE`。
- 上游桌面宿主原生 IPC 契约 `dsh-desktop:*`（[upstream-patches/desktop-ipc-contract.json](../../upstream-patches/desktop-ipc-contract.json)）。
- 独立发布的 npm 插件包名 `dsh-market-pro`（[scripts/stage-bundled-market.mjs](../../scripts/stage-bundled-market.mjs)）。
- SSO 防锁死哈希域前缀 `'dsh-identity-proof-v1'`（[apps/server/src/identity/fingerprint.ts](../../apps/server/src/identity/fingerprint.ts)）。该值参与 `auth_method_verifications.config_hash` 计算，修改后迁移脚本无法重算（需要管理员重新验证全部登录方式），因此保留。
- [apps/console/tokens.css](../../apps/console/tokens.css) 与 [src/pro/shell-pages/tokens.ts](../../src/pro/shell-pages/tokens.ts) 受 [scripts/check-console-tokens.mjs](../../scripts/check-console-tokens.mjs) 逐字符一致性校验，CSS Token 名保持不变。

### 3. 旧品牌标识的允许出现位置

旧品牌字符串在新版仓库中仅允许出现在以下三处，`check:identity` 对其余位置的残留报错：

1. 客户端导入模块 `src/pro/migration/legacy-import.ts`（第三节）。
2. 服务端迁移脚本 `apps/server/src/migrate-legacy.ts`（第四节）。
3. 说明旧版升级步骤的文档与 `CHANGELOG.md` 历史条目。

---

## 三、桌面端数据环境与“从旧版导入”

### 1. 目录结构与解析规则

```text
~/.dsmatrix/
├── settings.json                   # 客户端设置
├── updates/                        # 安装包下载缓存
├── runtimes/                       # 离线/自定义 Agent Python 运行时
├── dsh/                            # 个人模式运行时数据目录（注入 DSH_HOME）
└── enterprise/                     # 企业模式隔离目录
    ├── enrollment.json
    ├── session.json
    ├── desired-state.json
    └── dsh/                        # 企业模式运行时数据目录（注入 DSH_HOME）
```

运行时 `DSH_HOME` 解析优先级：

1. 存在显式设置的 `process.env.DSH_HOME` 时使用该值。
2. 企业模式激活时使用 `~/.dsmatrix/enterprise/dsh`。
3. 其余情况使用 `~/.dsmatrix/dsh`。

[src/pro/data-home.ts](../../src/pro/data-home.ts) 的 `resolveClientHome` 仅读取 `DSMATRIX_HOME`，缺省返回 `~/.dsmatrix`。删除 `DshDataMode`、`dshHomeForMode`、`migrateLegacyClientHome`、`isLegacyClientHome` 与 `LEGACY_SETTING_KEYS`。

[src/pro/client-settings.ts](../../src/pro/client-settings.ts) 删除 `dshDataMode`、`dshDataFallback*` 字段，以及仅服务于历史版本设置文件的 `RawLegacySettings`、`hasDeprecatedFields`、`loadWithLegacyCheck`、`legacyConnectNoticeShown`、`legacyBundleNoticeShown`。新目录下的 `settings.json` 只由新版客户端或导入白名单写入，不会出现这些字段。

### 2. “从旧版导入”功能

导入逻辑集中在新模块 `src/pro/migration/legacy-import.ts`，旧品牌的目录名、标记名、索引 URL 常量只在该模块内定义。

#### 入口

| 入口 | 出现条件 | 行为 |
| --- | --- | --- |
| 首次启动引导页 | 探测到旧版安装，且企业模式未激活 | 在“个人使用”“加入组织”之外增加“从旧版导入”选项 |
| 桌面设置页 | 探测到旧版安装，且企业模式未激活 | “从旧版导入”按钮，确认后写入待导入请求并重启客户端 |

两个入口共用同一执行路径：导入在 `beforeBoot` 中、Agent 运行时启动之前执行，执行期间启动屏显示“正在导入旧版数据”。设置页入口通过写入 `~/.dsmatrix/.pending-legacy-import.json` 并重启进入该路径。

#### 旧版安装探测

`detectLegacyInstall(userHome)` 的判定与来源选择：

1. `~/.bruc3van-dsh-desktop/settings.json` 存在时判定为存在旧版安装。
2. 原设置 `dshDataMode === 'isolated'` 且 `~/.bruc3van-dsh-desktop/dsh` 存在时，数据来源为该目录。
3. 其余情况数据来源为 `~/.dsh`（原共享环境，旧版缺省值）；`~/.dsh` 不存在时仅导入设置。

确认对话框展示数据来源路径、预计占用空间，以及“现有个人数据将被备份后替换”的说明。对话框要求用户先退出旧版客户端和正在运行的 `dsh` CLI / Web。

#### 执行步骤

1. **清理残留**：删除上一次未完成导入留下的 `~/.dsmatrix/dsh.import-staging`。
2. **复制到暂存目录**：将数据来源异步复制到 `~/.dsmatrix/dsh.import-staging`（权限 `0700`），规则如下。
   - 顶层跳过：`dsh-runtimes`、`cache`、`tmp`、`logs`、`lock`、`.DS_Store`、`.dsh-desktop-preset.json`。
   - `profiles/` 下跳过：`profiles/node_modules`、`profiles/*/node_modules`、`.pnpm-store`、`pnpm-lock.yaml`、`lock`、`.DS_Store`。
   - 跳过 FIFO、socket 与悬空符号链接，并记录告警日志。
   - 其余条目全部复制，包含 `sessions/`（会话历史）、`attachments/`、`storages/`（工作区配置与状态）、`skills/`、`profiles/desktop/`、`profiles/web/`，以及用户放置在顶层的插件目录和配置文件。
   - 复制出错（含 Windows 文件占用）时终止导入，删除暂存目录，保留现有数据，弹窗提示关闭旧版客户端后重试。
3. **清洗暂存目录**：
   - 路径改写：`profiles/*/package.json` 的 `file:` 依赖与 `profiles/*/cordis.patch.yml` 中以数据来源目录为前缀的绝对路径，改写为 `~/.dsmatrix/dsh` 前缀。
   - 清洗 `profiles/desktop/package.json`：移除 `dsh-market-pro` 依赖及对应 `dsh.profile.bundles` 项，由 `seatBundledMarketForDesktop` 重新挂载内置市场。
   - 清洗 `profiles/desktop/cordis.patch.yml`：`plugin-market` 条目的 `config.indexes` 中的原预置源替换为 `https://dsh-market-pro.com/index.json`。
   - 清理历史企业托管数据：企业 `.credentials.yaml`、`skills/*/.dsh-desktop-pro-managed`、托管块 `# --- dsh-desktop-pro managed ... ---`、`.dsh-desktop-pro-managed.json` 账本。
   - 标记文件改名：`.dsh-desktop-market.json` → `.dsmatrix-market.json`，`.dsh-desktop-migrated-from-web.json` → `.dsmatrix-migrated-from-web.json`。
4. **替换**：现有 `~/.dsmatrix/dsh` 存在时改名为 `~/.dsmatrix/dsh.backup-<时间戳>`，再将暂存目录改名为 `~/.dsmatrix/dsh`。
5. **导入设置**：从原 `settings.json` 读取白名单字段并合并写入新 `settings.json`：`networkProxyMode`、`networkProxyUrl`、`pluginRegistryMode`、`pluginRegistryUrl`、`trayIconEnabled`、`agentPythonSource`、`agentRuntimeAutoImportDisabled`、`bundledMarketDisabled`、`macFolderAccessHintDismissed`。写入 `onboardingCompleted = true`。
6. **结束**：删除 `.pending-legacy-import.json`。导入失败时同样删除该请求文件并弹窗报告原因，客户端以现有数据继续启动。

#### 状态一致性

- 步骤 4 的两次改名之间发生崩溃时，`.pending-legacy-import.json` 仍在，下次启动从步骤 1 重新执行，结果与一次成功导入相同。
- 导入不写完成标记，可重复执行；每次执行都产生一个新的 `dsh.backup-<时间戳>`，由用户自行删除，设置页展示其路径。
- `beforeBoot` 在读取设置和判定企业模式之前先处理待导入请求，导入完成后再加载 `settingsStore`。

### 3. 企业模式客户端切换

- 不导入原 `enterprise/` 目录。`session.json` 由 Electron `safeStorage` 加密，绑定原应用标识，新应用无法解密。
- 员工安装 DSMatrix 后粘贴管理员下发的加入地址（`https://<server>/#key=...` 或 `dsmatrix://join?...`）完成登录，客户端同步组织模型、Skill、MCP 与策略。
- MDM 部署的机器由 IT 从新版管理控制台重新下载 `enrollment.json`（Schema 为 `dsmatrix/enrollment`），下发到新的系统级托管目录。
- 管理员已分发的 `dsh-pro://join` 链接失效，需要重新分发。

---

## 四、服务端破坏性升级与一次性迁移脚本

### 1. 运行时不保留兼容分支

服务端按第二节清单直接替换全部标识符。升级后的行为：

- 老客户端的请求不带 `x-dsmatrix-protocol` 头且 `client_id` 为 `dsh-desktop-pro`，登录与设备接口返回 4xx。
- 原 `sk-dsh-` 设备 Key 被网关拒绝。
- 原管理员 Cookie 失效，管理员重新登录控制台一次。
- Console `localStorage` 中的语言选择与未保存的 Profile 草稿不继承。

### 2. 启动自检

为避免未迁移的部署以错误配置静默运行，[apps/server/src/config.ts](../../apps/server/src/config.ts) 与 [apps/server/src/main.ts](../../apps/server/src/main.ts) 在启动时执行两项检查，失败时退出并输出处理步骤：

1. 环境中存在任一已改名的 `DSH_*` 配置变量时，列出这些变量及对应的 `DSMATRIX_*` 名称。
2. 数据库中存在组织签名密钥但无法用当前密钥解密时，提示执行迁移脚本。

### 3. 迁移脚本

新增 `apps/server/src/migrate-legacy.ts`，随镜像发布，由运维在停机窗口执行一次：

```sh
docker compose run --rm server node src/migrate-legacy.ts
```

脚本读取与服务端相同的 `DATABASE_URL` 与 `DSMATRIX_SERVER_SECRET`，旧 salt 等旧品牌常量只在脚本内定义。执行内容：

| 步骤 | 内容 |
| --- | --- |
| SQLite 文件改名 | `DATABASE_URL` 指向的 `dsmatrix-server.sqlite` 不存在而同目录存在 `dsh-server.sqlite` 时，将后者改名为前者 |
| 密文重新加密 | 对全部密文列用旧 salt 派生的密钥解密，再用新密钥加密：`org_keys.private_key_sealed`、`upstreams.key_sealed`、`identity_settings.directory_sealed` / `oidc_sealed`、MCP 配置中带 `SEALED_CONFIG` 前缀的值 |
| 凭据名改写 | 已存储 Profile 中 `credential` 为 `DSH_ORG_GATEWAY_KEY` 的模型路由改写为 `DSMATRIX_ORG_GATEWAY_KEY` |
| 预置索引改写 | 已存储的市场源中的原预置索引 URL 改写为 `https://dsh-market-pro.com/index.json` |
| 旧设备清理 | 删除旧设备记录、设备会话与设备 Key（`device_keys`）；`litellm` 网关下输出待在 LiteLLM 侧吊销的 Key 别名清单 |
| 旧托管资产清理 | 删除 `client-releases` 中 `dsh-desktop-pro-*` / `dsh-desktop-*` 安装包记录与文件，以及 Schema 为 `dsh-desktop-pro/agent-runtime-manifest` 的运行时包；管理员升级后重新上传新版资产 |

脚本约束：

- 数据库改动在单个事务内完成，任一步失败则全部回滚。
- 可重复执行：每个密文先尝试用新密钥解密，成功则跳过（AES-GCM 认证标签保证判定可靠）。
- 结束时输出各步骤处理的行数。
- 用户、组织、Profile、Skill、MCP、配额、用量与审计数据不改动；组织签名密钥对保持不变。

### 4. 存量部署升级步骤

写入 [docs/enterprise.md](../enterprise.md) 与 [docs/enterprise.zh.md](../enterprise.zh.md)：

1. 停止服务，备份数据库与 `/data` 卷。
2. `.env` 中的 `DSH_*` 变量改名为 `DSMATRIX_*`；`DSMATRIX_SERVER_SECRET` 的值保持不变。
3. `.env` 中保留 `COMPOSE_PROJECT_NAME=dsh-desktop-pro`、`POSTGRES_USER=dsh`、`POSTGRES_DB=dsh`，使 Compose 继续挂载原有卷和数据库。
4. 镜像改为 `ghcr.io/bruc3van/dsmatrix-server`。
5. 执行迁移脚本，再启动服务。
6. 管理员登录控制台，重新上传客户端安装包与运行时包，下载新的 `enrollment.json`，分发新的加入地址。
7. 员工安装 DSMatrix 并重新加入组织。

回滚方式为恢复步骤 1 的备份并使用旧镜像。

### 5. 容器与编排

- [apps/server/Dockerfile](../../apps/server/Dockerfile)：filter 改为 `@dsmatrix/server...`，`DATABASE_URL=sqlite:/data/dsmatrix-server.sqlite`，系统用户改名为 `dsmatrix`。`addgroup` / `adduser` 的创建顺序保持不变，使 UID/GID 与旧镜像一致，既有 `/data` 卷的属主继续有效。
- [deploy/docker-compose.yml](../../deploy/docker-compose.yml)：`name: dsmatrix`，PostgreSQL 用户名与库名改为 `${POSTGRES_USER:-dsmatrix}`、`${POSTGRES_DB:-dsmatrix}`，端口改为 `${DSMATRIX_PORT:-8080}`，环境变量改为 `DSMATRIX_*`。

---

## 五、分阶段文件级改动清单

文件内的改动位置以符号名标识。

### 阶段 0：准备（人工操作）

1. 在 GitHub 将仓库 `bruc3van/dsh-desktop-pro` 重命名为 `bruc3van/dsmatrix`。
2. 确认 `https://dsh-market-pro.com/index.json` 可访问并返回合法插件索引；部署 `https://dsmatrix.app` 主页（或先指向新仓库 README）。
3. 首次推送 `ghcr.io/bruc3van/dsmatrix-server` 后，在 GitHub Packages 将其可见性设置为 Public 并关联到 `bruc3van/dsmatrix`。
4. 在 macOS 上使用更新后的 [scripts/create-mac-signing-cert.mjs](../../scripts/create-mac-signing-cert.mjs) 签发 `DSMatrix Code Signing` 自签名 `.p12` 证书，更新 [scripts/mac-signing-cert.sha1](../../scripts/mac-signing-cert.sha1) 与 GitHub Secrets（`MAC_SIGN_P12_BASE64`、`MAC_SIGN_P12_PASSWORD`）。
5. 逐个通知存量企业客户切换时间窗口与第四节第 4 小节的升级步骤。

### 阶段 1：Monorepo 包名、协议层与打包签名层

- **包清单与锁文件**：
  - [package.json](../../package.json)：`name: "dsmatrix"`、`desktopName: "dsmatrix.desktop"`、`homepage: "https://dsmatrix.app"`、`repository.url`、`@dsmatrix/protocol`。
  - [packages/protocol/package.json](../../packages/protocol/package.json)、[apps/server/package.json](../../apps/server/package.json)、[apps/console/package.json](../../apps/console/package.json)：改为 `@dsmatrix/*`。
  - 重建 `pnpm-lock.yaml`，全仓替换 `@dsh-desktop-pro/protocol` 导入路径。
- **协议层**：
  - [packages/protocol/src/enrollment.ts](../../packages/protocol/src/enrollment.ts)、[packages/protocol/src/desired-state.ts](../../packages/protocol/src/desired-state.ts)、[packages/protocol/src/api.ts](../../packages/protocol/src/api.ts)、[packages/protocol/src/profile.ts](../../packages/protocol/src/profile.ts)：替换 `ENROLLMENT_SCHEMA`、`DESIRED_STATE_SCHEMA`、`DEVICE_ID_HEADER`、`DEVICE_PROOF_HEADER`、`PROTOCOL_HEADER` 的值；新增 `OAUTH_CLIENT_ID = 'dsmatrix'` 供客户端与服务端共用。
- **打包、上游补丁与构建脚本**：
  - [scripts/pro-builder-overlay.mjs](../../scripts/pro-builder-overlay.mjs)：`appId`、`productName`、`protocols`（`dsmatrix`）、`artifactName`、`extraMetadata`、`mac.extendInfo`、`linux.executableName`、`StartupWMClass`、`deb.packageName`、`deb.fpm`。
  - [scripts/package-desktop.mjs](../../scripts/package-desktop.mjs)：`DSH_PRO_PRODUCT_NAME: 'DSMatrix'`、`DSH_PRO_LINUX_EXECUTABLE: 'dsmatrix'`。
  - [scripts/setup-linux-ci.sh](../../scripts/setup-linux-ci.sh)：AppArmor 配置中的可执行文件名与 `AppImage` 路径。
  - [scripts/build-workbench-plugin.mjs](../../scripts/build-workbench-plugin.mjs)：`PLUGIN_PACKAGE_NAME = '@dsmatrix/workbench-plugin'`。
  - [scripts/lib/electron-env.mjs](../../scripts/lib/electron-env.mjs)：`isDiagnosticKnob` 清理列表加入 `DSMATRIX_*`。
  - [scripts/release-artifacts.mjs](../../scripts/release-artifacts.mjs)、[scripts/check-identity.mjs](../../scripts/check-identity.mjs)（加入第二节第 3 小节的旧品牌残留检查）、[scripts/write-update-feed.mjs](../../scripts/write-update-feed.mjs)、[scripts/write-release-notes.mjs](../../scripts/write-release-notes.mjs)、[scripts/write-console-release-notes.mjs](../../scripts/write-console-release-notes.mjs)、[scripts/org-key.mjs](../../scripts/org-key.mjs)、[scripts/sync-preset-skills.mjs](../../scripts/sync-preset-skills.mjs)。
  - [scripts/prepare-pro-windows-installer.ps1](../../scripts/prepare-pro-windows-installer.ps1)：删除 `$badgeLabel`（`PRO` 徽章）绘制分支，单标渲染 `DSMatrix`，更新 `strings.nsh` 替换目标。
  - [upstream-patches/03-main-and-preload-pro-hooks.patch](../../upstream-patches/03-main-and-preload-pro-hooks.patch)：深链拦截改为 `dsmatrix://`；注入应用名替换上游 `locale.ts` 的原生菜单栏与退出确认框文案。
  - [upstream-patches/04-packaging-pro-overlay.patch](../../upstream-patches/04-packaging-pro-overlay.patch)：默认值 `app.dsmatrix.desktop`、`DSMatrix`、`dsmatrix`、DMG 文件名；产品名改读 `targetEnv.DSH_PRO_PRODUCT_NAME`。
  - [upstream-patches/05-windows-installer-polish.patch](../../upstream-patches/05-windows-installer-polish.patch)：C++ 安装/卸载器标题与报告文本。
  - [resources/deb-after-install.sh](../../resources/deb-after-install.sh)、[resources/deb-after-remove.sh](../../resources/deb-after-remove.sh)；`resources/dsh-desktop-deb.apparmor` 改名为 `resources/dsmatrix-deb.apparmor`。
  - [scripts/create-mac-signing-cert.mjs](../../scripts/create-mac-signing-cert.mjs)、[scripts/check-mac-signature.mjs](../../scripts/check-mac-signature.mjs)、[scripts/smoke-upstream-desktop.mjs](../../scripts/smoke-upstream-desktop.mjs)。

### 阶段 2：桌面端数据环境与品牌替换

- **数据环境与导入**：
  - [src/pro/data-home.ts](../../src/pro/data-home.ts)、[src/pro/client-settings.ts](../../src/pro/client-settings.ts)：按第三节第 1 小节精简。
  - 新增 `src/pro/migration/legacy-import.ts`：`detectLegacyInstall`、`importLegacyData`。
  - [src/pro/ipc-channels.ts](../../src/pro/ipc-channels.ts)、[src/pro/preload-addon.ts](../../src/pro/preload-addon.ts)：删除 `connectionSetDataMode` / `setDshDataMode`；新增旧版安装探测与请求导入两个通道。
  - [src/pro/migration/web-to-desktop.ts](../../src/pro/migration/web-to-desktop.ts)：`MARKER_FILE` 改为 `.dsmatrix-migrated-from-web.json`，`WebToDesktopMigrationMode` 移除 `'personal-shared'`。
- **主进程、更新器、安全与工作台**：
  - [src/pro/extension.ts](../../src/pro/extension.ts)：移除 `connectionSetDataMode` handler 与数据模式分支；`join(userHome, '.dsh')` 回退全部替换为 `join(clientHome, 'dsh')`；`beforeBoot` 起始处处理待导入请求；引导页接入“从旧版导入”选项；`registerProtocol` 与 `onSecondInstance` 改为 `dsmatrix://`；`resolveBrandName()` 按 `isChineseLocale()` 返回 `'DS矩阵'` / `'DSMatrix'`；更新诊断导出文件名、弹窗与工作台插件 ID。
  - [src/pro/shell-pages/index.ts](../../src/pro/shell-pages/index.ts)：引导页增加“从旧版导入”选项与确认内容。
  - [src/pro/resources.ts](../../src/pro/resources.ts)：`PRO_WELCOME_BRAND_SVG` 改为单标 `DSMatrix` 并去除 `PRO` 徽章。
  - [src/pro/updater/index.ts](../../src/pro/updater/index.ts)、[src/pro/updater/feed.ts](../../src/pro/updater/feed.ts)：`DEFAULT_FEED_URL` 改为 `https://github.com/bruc3van/dsmatrix/releases/latest/download/dsmatrix-latest.json`；`DEFAULT_GITHUB_API_URL`、`RELEASES_PAGE_URL` 改为 `bruc3van/dsmatrix`；`user-agent` 改为 `dsmatrix/<version>`；`fallbackReleaseAssetName` 与 `checkForUpdates` 中的缺省文件名前缀改为 `dsmatrix-`；macOS 临时目录改为 `.dsmatrix-update-*`。
  - [src/pro/bundled-market/index.ts](../../src/pro/bundled-market/index.ts)：`PRESET_INDEX_URL = 'https://dsh-market-pro.com/index.json'`，更新 seat / preset / market 标记名。
  - [src/pro/tray-and-dock.ts](../../src/pro/tray-and-dock.ts)、[src/pro/shell-preload.ts](../../src/pro/shell-preload.ts)、[src/pro/network/index.ts](../../src/pro/network/index.ts)、[src/pro/agent-runtime/index.ts](../../src/pro/agent-runtime/index.ts)。
  - [src/pro/security/secret-codec.ts](../../src/pro/security/secret-codec.ts)、[src/pro/security/mac-folder-access.ts](../../src/pro/security/mac-folder-access.ts)（TCC 指引中的系统设置应用条目名为 `DSMatrix`，与 `CFBundleName` 一致）。
  - [src/pro/enterprise/managed-source.ts](../../src/pro/enterprise/managed-source.ts)（`systemManagedDir` 返回新目录）、[src/pro/enterprise/controller.ts](../../src/pro/enterprise/controller.ts)（`overlaySettings` 移除 `dshDataMode`；深链解析改为 `dsmatrix://`）、[src/pro/enterprise/server-session.ts](../../src/pro/enterprise/server-session.ts)（改用 `OAUTH_CLIENT_ID` 与新回调文案）、[src/pro/enterprise/reconcile.ts](../../src/pro/enterprise/reconcile.ts)（托管块、账本与技能标记改为新名称）、[src/pro/enterprise/policy-plugin.ts](../../src/pro/enterprise/policy-plugin.ts)（`name = 'dsmatrix-policy'` 及 Symbol 名）。
  - [src/workbench-plugin/index.ts](../../src/workbench-plugin/index.ts)：`name = 'dsmatrix-workbench'`。
  - [src/workbench-plugin/client/icons.tsx](../../src/workbench-plugin/client/icons.tsx)（个人模式品牌回退名）、[src/workbench-plugin/client/index.ts](../../src/workbench-plugin/client/index.ts)（仓库链接与 toast id）、[src/workbench-plugin/client/styles.ts](../../src/workbench-plugin/client/styles.ts)。
  - [src/workbench-plugin/client/components/DesktopSettingsTab.tsx](../../src/workbench-plugin/client/components/DesktopSettingsTab.tsx)：移除“共享环境 / 桌面端独立环境”分段按钮组及切换逻辑；保留只读路径展示与内置插件市场开关；新增“从旧版导入”按钮、确认对话框与备份目录路径展示。
  - [src/workbench-plugin/client/types.ts](../../src/workbench-plugin/client/types.ts)、[src/workbench-plugin/client/locales.ts](../../src/workbench-plugin/client/locales.ts)：更新类型及全部中英文品牌词条，移除共享环境及 `~/.dsh` 文案，新增导入相关词条。

### 阶段 3：服务端、管理控制台与 CI/CD

- **服务端**：
  - [apps/server/Dockerfile](../../apps/server/Dockerfile)：见第四节第 5 小节。
  - [apps/server/src/crypto.ts](../../apps/server/src/crypto.ts)：`createSealer` 的 salt 改为 `dsmatrix-server`；`open` 增加解码后长度不足 28 字节时抛 `invalid sealed value` 的校验。
  - [apps/server/src/config.ts](../../apps/server/src/config.ts)：全部 `DSH_*` 配置变量改为 `DSMATRIX_*`；默认凭据名改为 `DSMATRIX_ORG_GATEWAY_KEY`；默认数据库路径改为 `sqlite:./data/dsmatrix-server.sqlite`；加入第四节第 2 小节的环境变量检查。
  - [apps/server/src/main.ts](../../apps/server/src/main.ts)：启动日志中的变量名；加入组织签名密钥解密检查。
  - 新增 `apps/server/src/migrate-legacy.ts`：见第四节第 3 小节。
  - [apps/server/src/app.ts](../../apps/server/src/app.ts)（Cookie 常量、`client_id` 校验）、[apps/server/src/auth.ts](../../apps/server/src/auth.ts)（`client_id` 校验与审计 `detail.client`）、[apps/server/src/gateway.ts](../../apps/server/src/gateway.ts)（`sk-dsmatrix-` 前缀、`key_alias`、`issued_by`）、[apps/server/src/proxy.ts](../../apps/server/src/proxy.ts)（Key 前缀校验、`x-dsmatrix-fallback-model`）、[apps/server/src/mcp-proxy.ts](../../apps/server/src/mcp-proxy.ts)（`x-dsmatrix-mcp-refused`）、[apps/server/src/client-releases.ts](../../apps/server/src/client-releases.ts)（仅识别 `dsmatrix-` 前缀）、[apps/server/src/runtime-packs.ts](../../apps/server/src/runtime-packs.ts)、[apps/server/src/preset-skills-catalog.ts](../../apps/server/src/preset-skills-catalog.ts)、[apps/server/preset-skills/manifest.json](../../apps/server/preset-skills/manifest.json)、[apps/server/office-skills/manifest.json](../../apps/server/office-skills/manifest.json)（Schema 字面量）。
  - [apps/server/src/compose.ts](../../apps/server/src/compose.ts)、[apps/server/src/pages.ts](../../apps/server/src/pages.ts)、[apps/server/src/metering.ts](../../apps/server/src/metering.ts)、[apps/server/src/market.ts](../../apps/server/src/market.ts)、[apps/server/src/migrations.ts](../../apps/server/src/migrations.ts)、[apps/server/src/retention.ts](../../apps/server/src/retention.ts)、[apps/server/src/password.ts](../../apps/server/src/password.ts)（`DUMMY_SALT`）、[apps/server/src/identity/dingtalk.ts](../../apps/server/src/identity/dingtalk.ts)、[apps/server/src/identity/wecom.ts](../../apps/server/src/identity/wecom.ts)：品牌字符串、环境变量名与注释。[apps/server/src/identity/fingerprint.ts](../../apps/server/src/identity/fingerprint.ts) 不改动。
- **管理控制台**：
  - [apps/console/index.html](../../apps/console/index.html)、[apps/console/app.js](../../apps/console/app.js)、[apps/console/i18n.js](../../apps/console/i18n.js)、[apps/console/i18n-en.js](../../apps/console/i18n-en.js)、[apps/console/api.js](../../apps/console/api.js)、[apps/console/page-settings.js](../../apps/console/page-settings.js)（加入地址说明改为 `dsmatrix://join`）、[apps/console/page-updates.js](../../apps/console/page-updates.js)、[apps/console/page-profiles.js](../../apps/console/page-profiles.js)（默认凭据名、草稿键）、[apps/console/page-market.js](../../apps/console/page-market.js)（`COMMUNITY_INDEX`）、[apps/console/page-identity.js](../../apps/console/page-identity.js)、[apps/console/page-models.js](../../apps/console/page-models.js)、[apps/console/page-mcps.js](../../apps/console/page-mcps.js)、[apps/console/page-quotas.js](../../apps/console/page-quotas.js)、[apps/console/page-usage.js](../../apps/console/page-usage.js)、[apps/console/page-branding.js](../../apps/console/page-branding.js)。
- **部署与工作流**：
  - [deploy/docker-compose.yml](../../deploy/docker-compose.yml)、`deploy/.env.example`。
  - [.github/workflows/ci.yml](../../.github/workflows/ci.yml)（数据库测试变量改名）、[.github/workflows/release.yml](../../.github/workflows/release.yml)（生成并上传 `dsmatrix-latest.json`，不上传 `latest.json`；更新 Release 标题、cache key 与失败产物名）、[.github/workflows/release-console.yml](../../.github/workflows/release-console.yml)（镜像名、Release 标题与数据库测试变量）。

### 阶段 4：测试脚本、文档与验证

- 更新全部 **25 个** `scripts/check-*.mjs` 中的品牌、环境变量、Cookie、Schema 与断言，并新增两组集成用例：
  1. **导入**（新增 `scripts/check-legacy-import.mjs`，接入 `package.json` 的 `check:legacy-import`）：
     - 共享环境来源（`~/.dsh`）与独立环境来源（`~/.bruc3van-dsh-desktop/dsh`）两种旧版目录。
     - 跳过清单生效（`dsh-runtimes`、`cache`、`profiles/node_modules` 不出现在目标目录）。
     - `file:` 依赖与 `cordis.patch.yml` 绝对路径改写到新目录。
     - 预置索引替换、标记文件改名、历史企业托管数据清理、设置白名单。
     - 现有 `dsh/` 被改名为备份目录；复制失败时现有数据保持不变且请求文件被删除。
     - 两次改名之间中断后重新启动得到完整结果；重复导入结果一致。
     - 仅存在 `~/.dsh`、不存在 `~/.bruc3van-dsh-desktop` 时不显示入口。
  2. **服务端迁移脚本**（并入 [scripts/check-server.mjs](../../scripts/check-server.mjs)，SQLite 与 PostgreSQL 各一次）：
     - 用旧 salt 构造含全部密文列的数据库，执行脚本后新版服务端正常启动并能解密。
     - 脚本重复执行结果不变；中途失败时数据库保持原状。
     - 凭据名与预置索引改写、旧设备与旧托管资产清理。
     - 未迁移的数据库与残留 `DSH_*` 变量分别触发启动自检失败。
     - 携带 `x-dsh-*` 头与 `client_id=dsh-desktop-pro` 的请求被拒绝。
- 更新 [README.md](../../README.md)、[README_EN.md](../../README_EN.md)、[NOTICE](../../NOTICE)、[CONTRIBUTING.md](../../CONTRIBUTING.md)、[CHANGELOG.md](../../CHANGELOG.md) 及 `docs/` 下全部中英文文档。新增内容：破坏性变更说明、第四节第 4 小节的服务端升级步骤、“从旧版导入”使用说明、老客户端卸载指引。

---

## 六、发布前验证与切换检查表

1. **静态与补丁校验**：
   - `pnpm run upstream:apply && pnpm run upstream:check`
   - `pnpm run check:identity`（含旧品牌残留检查、`check-console-tokens` 与 `release-artifacts` 模板一致校验）
   - `pnpm run build && pnpm run typecheck && pnpm run lint`
2. **集成测试（SQLite + PostgreSQL）**：
   - 全部 `scripts/check-*.mjs` 通过，含新增的导入与服务端迁移脚本用例。
3. **跨平台打包与实机验证**：
   - Windows / macOS（arm64 + x64）/ Linux（deb + AppImage）产物文件名符合 `dsmatrix-<version>-<os>-<arch>.<ext>`；Release 包含 `dsmatrix-latest.json`，不包含 `latest.json`。
   - macOS 通过 `pnpm run check:mac-signature` 与 `pnpm run smoke:upstream-desktop`，原生菜单与退出确认框显示 `DS矩阵` / `DSMatrix`。
   - Windows 安装向导品牌图（无 `PRO` 徽章）与安装路径显示 `DSMatrix`。
   - 在装有旧版客户端的机器上安装新版：引导页出现“从旧版导入”，导入后会话、技能与第三方插件可用，设置页无共享环境切换器。
   - 取一份存量服务端数据库副本，按第四节第 4 小节完成升级，新版客户端加入组织并同步成功。
   - 老客户端在新 Release 发布后检查更新，状态为无可用更新，不下载新品牌安装包。
4. **发布切换顺序**：
   - 发布新版服务端镜像（`console-v*`），将新 GHCR 包设为 Public。
   - 发布新版桌面端（`v*`，携带 `dsmatrix-latest.json`）。
   - 存量企业客户在约定的时间窗口内完成服务端升级，并通知员工安装 DSMatrix、重新加入组织、卸载原版 DSH Desktop Pro。
   - 个人用户安装 DSMatrix 后通过“从旧版导入”继承数据，随后卸载原版。
   - 存量客户全部切换后，下线 `https://bruc3van.com/dsh-plugins/index.json`。

---

## 七、实施时需核对的事项

以下内容依据当前代码推定，实施对应步骤时核对：

- 迁移脚本涉及的设备、设备会话、市场源、托管安装包的具体表名与存储形式。
- 上游运行时对 `DSH_HOME` 下 `lock` 文件的持有方式，用于在导入前检测旧版客户端或 `dsh` CLI 是否仍在运行。
- 导入后第三方插件依赖由运行时重新安装的行为；若存在无法重装的依赖，在首次进入工作台时列出被移除的插件。
