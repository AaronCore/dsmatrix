# 统一执行节点、Web 工作台与自主任务调度技术设计

- 日期：2026-12-22
- 状态：修订定稿（已完成源码契约核查与安全评审修订）
- 基线协议版本：`PROTOCOL_VERSION = 9`（当前最新迁移为 `Migration 27`）
- 关联文档：[ADR-0002](adr/0002-desired-state-reconciliation.md)、[ADR-0003](adr/0003-signatures-and-device-proof.md)、[ADR-0004](adr/0004-hard-and-soft-controls.md)、[ADR-0005](adr/0005-portable-storage-tenant-id.md)、[ADR-0010](adr/0010-agent-runtime-pack.md)、[enterprise-knowledge-base-design.md](enterprise-knowledge-base-design.md)、[user-requirements-2026-12-18.md](user-requirements-2026-12-18.md)

---

## 1. 背景、需求范围与架构原则

### 1.1 目标场景与非目标边界

本设计统一覆盖三类企业落地场景：

1. **服务端定时调度与无头批处理**：由管理服务端按计划触发 `dsh --profile headless` 执行无人值守任务，归档交付文件，并在管理控制台提供完整步骤日志、耗时、额度消耗与工具拦截记录。
2. **Web 工作台登录与跨端配置共用**：支持无图形桌面 Linux 服务器及普通浏览器用户登录使用企业工作台，同一成员在桌面客户端与 Web 工作台共用场景包与个人偏好配置。
3. **持久化虚拟电脑与真实电脑自主执行**：在云端持久化 Linux 虚拟桌面容器或企业授权物理主机上持续运行多步骤任务与例行任务，支持浏览器自动化、桌面 GUI 操作、关键操作人工审批以及第三方系统登录或验证码挑战的人工接管。

**非目标与范围说明**：

1. [user-requirements-2026-12-18.md](user-requirements-2026-12-18.md) 第 1 节涉及的商业多租户 SaaS 运营能力（租户级套餐、租户/终端席位上限、租户独立管理后台、按部门自定义客户端品牌名称与视觉区分、国产数据库方言适配）归属独立的多租户治理方案，不在本设计交付范围内。
2. 面向普通员工反复派单的业务应用层「数字员工 / 专家模板」能力（人设模板目录、结构化表单 `input_schema_json` 渲染、输出契约、跨角色委托派单 RBAC 与发起人级结果隔离）归属独立的企业应用中心设计，不在本设计阶段一实现；本设计在 `task_runs` 预留可空 `job_id`、`triggered_by`、单任务并发上限与运行级权限收窄快照，供上层模板直接编译派发，避免与既有 `profiles`（场景包）、`skills` 及上游 `@deepseek-ai/dsh-persona` 重复建模。
3. 本设计聚焦执行节点运行时、Web 工作台入口与自主任务调度链路；关于“网页端会话记忆统一存后端”的需求边界详见第 3.4 节。

### 1.2 架构原则

1. **零新增上游源码补丁**：保持 `upstream/deepseek-harness` 只读子模块策略（`upstream-patches/` 新增补丁数为 0）。桌面客户端通过 `desktop-host --patch-file` 运行 `profiles/desktop`；无头批处理采用 `dsh --profile headless --patch <locked-overlay.yml>`；Web 工作台与云端 Linux 虚拟桌面容器统一采用 `dsh --profile web --patch <locked-overlay.yml>`（云端虚拟桌面叠加 CUA/浏览器与按需 noVNC 层，弃用缺少 `webServer` 与 `sessionController` 的 `profiles/sdk`）；存量 Windows/macOS 专职执行节点运行桌面客户端 `profiles/desktop`。
2. **全量 Cordis 插件化与零静态依赖**：所有运行期扩展封装为独立 Cordis 插件包（`packages/*-plugin`），遵循 `@dsmatrix/plugin-knowledge` 已验证的架构范式，通过运行时鸭子类型访问 `ctx` 服务，禁止静态导入 `@deepseek-ai/*` 或 `zod`，由 `scripts/check-architecture-boundaries.mjs` 静态门禁检查。
3. **控制面、编排面与执行面物理隔离**：管理服务端（`apps/server`）负责认证鉴权、期望状态合成、模型与 MCP 代理计量、任务队列调度、审批状态流转与审计存储；单用户 Web 与虚拟桌面容器启停由独立最小权限编排代理（`packages/orchestrator`）或 Kubernetes API 执行，管理服务端禁止直接挂载 `/var/run/docker.sock`；包含 `bash`、Python 与 CUA 的任务统一在独立进程或容器中的节点引导进程（`dsmatrix-runner`）内以单向出站拉取（Pull-based）模式执行。
4. **用户配置、终端设备与共享执行节点三元分离**：配置按账号（`user_id`，包含自然人与服务账号）聚合组织/部门/个人场景包与个人偏好；归属单一用户的客户端与持久个人工作区登记于 `devices` 表（通过 `device_kind` 区分 `'desktop' | 'web_cli' | 'web_managed' | 'computer_node'`，仅 `device_kind = 'desktop'` 计入 `maxDevicesPerUser` 并发配额）；跨服务账号复用的无头 Worker 节点独立登记于 `runners` 表，按单次 `TaskRun` 动态签发绑定 `(run_id, user_id)` 的短期网关与知识库凭据，消除共享节点间的凭据串用。
5. **三阶段同构演进**：阶段一沉淀的通用协调器（`@dsmatrix/runtime-reconciler`）、薄引导宿主（`@dsmatrix/runner`）与遥测插件（`@dsmatrix/plugin-run-telemetry`）构成阶段二单用户 Web 容器基础镜像；阶段二的持久容器（`profiles/web`）与企业认证插件叠加无 `cuaEnabled` 依赖的 CUA/浏览器组合包与远程审批插件演进为阶段三云端虚拟桌面节点。

### 1.3 总体架构

```mermaid
flowchart TB
  subgraph CP["控制平面 (apps/server + apps/console)"]
    AUTH["统一认证 (SSO / OIDC / 账号密码 / 设备码)"]
    CFG["期望状态合成 (场景包 + 个人偏好层)"]
    SCHED["调度与编排 (Cron 队列 / TaskRun 账本 / 审批中心)"]
    GW["模型与 MCP 代理网关 (运行级归因 + 链式审计)"]
    DB["PostgreSQL / SQLite"]
    KB_CAS["知识库 CAS (kb_blobs)"]
    ART_CAS["运行产物与截图 CAS (artifact_blobs)"]
    ORCH["容器编排隔离代理 (packages/orchestrator)"]
    AUTH --> CFG
    CFG --> DB
    SCHED --> DB
    GW --> DB
    SCHED --> KB_CAS
    SCHED --> ART_CAS
    SCHED --> ORCH
  end

  subgraph EP["执行平面 (共享 @dsmatrix/runtime-reconciler 与本地控制桥)"]
    N1["桌面客户端 (Electron + profiles/desktop)"]
    N2["无头执行节点池 (dsmatrix-runner + profiles/headless)"]
    N3["Web 工作台实例 (dsmatrix-runner + profiles/web)"]
    N4["自主电脑节点 (云端虚拟桌面 profiles/web 或授权物理机 profiles/desktop)"]
  end

  subgraph PLUG["标准 Cordis 插件层 (零 @deepseek-ai/* 静态导入)"]
    P1["@dsmatrix/plugin-workbench"]
    P2["@dsmatrix/plugin-auth-enterprise"]
    P3["@dsmatrix/plugin-run-telemetry"]
    P4["@dsmatrix/plugin-schedule-sync"]
    P5["@dsmatrix/plugin-remote-approval"]
    P6["@dsmatrix/plugin-knowledge"]
  end

  CFG -->|"签名 DesiredState + 短期单次运行凭据"| EP
  SCHED <-->|"出站拉取任务 / 租约令牌回传事件与交付物"| N2
  ORCH -->|"白名单镜像与持久卷配额"| N3
  ORCH -->|"白名单镜像与持久卷配额"| N4
  SCHED <-->|"审批请求 / 人工结果 / 鉴权 noVNC 代理"| N4
  EP -->|"sk-dsmatrix-* 调用 (含 run_id 绑定)"| GW
  EP --- PLUG
```

---

## 2. 上游能力复用与 Cordis 插件矩阵设计

### 2.1 上游能力复用映射

| 能力域 | 上游已有包与服务接口 | DSMatrix 模块或插件包 | 职责划分 |
|---|---|---|---|
| 多 Profile 期望状态对账 | `dsh --patch`、`desktop-host --patch-file` 与 `cordis.patch.yml` | `@dsmatrix/runtime-reconciler` | 参数化写入指定 Profile 目录、托管凭据、插件 `- insert:` 声明与锁定策略覆盖文件 |
| 节点生命周期与子进程监护 | `apps/cli` (`dsh --profile <headless\|web>`) | `@dsmatrix/runner` | 节点注册、心跳、任务拉取、无密钥环凭据密封、本地控制桥与 `dsh` 子进程监护 |
| 跨桌面/Web 企业工作台 | `@deepseek-ai/dsh-typert` (`ctx.typert`)、`@deepseek-ai/dsh-api-gateway` (`ctx.remote`)、`ctx.slots` | `@dsmatrix/plugin-workbench` | 提供品牌白标、场景包状态、自选 Skill/MCP/插件订阅、投稿与额度查询的双端接口与界面 |
| Web 登录认证与设备登记 | `'connection'`、`'connection.authentication'`、`ctx.deviceHub`、`ctx.webServer` | `@dsmatrix/plugin-auth-enterprise` | 在 `'webserver/request'` 签发会话 Cookie，同步校验 Cookie 并将登录连接登记至 `deviceHub` |
| 运行记录采集与交付物归档 | `session/*` 事件、`agent/error`、`'session-telemetry/record'` 瀑布、`@deepseek-ai/dsh-tool-present` | `@dsmatrix/plugin-run-telemetry` | 禁用 `session-telemetry-otel` 后直接采集并脱敏会话事件流、落盘重传队列并上传显式交付文件 |
| 定时任务管理与跨端汇总 | `@deepseek-ai/dsh-schedule` (`ctx.schedule`)、`tool-schedule`、`ui-schedule` | `@dsmatrix/plugin-schedule-sync` | 常驻 `web` 与 `desktop` 节点同步全部 7 类定时任务规则与投递回执；支持管理台远程暂停与审计 |
| 高危动作审批与人工接管 | `@deepseek-ai/dsh-user-approval` (`'approval/request'`)、`@deepseek-ai/dsh-user-questions` (`'user-questions/request'`) | `@dsmatrix/plugin-remote-approval` | 关联工具参数与截图挂起轮次，接管原生 CUA 权限确认，并提供 `request_human_takeover` 接管工具 |
| 虚拟/物理电脑与浏览器操作 | `packages/computer-use/*`、`@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp`、`experimental/browser-use-*` | 由 `@dsmatrix/runtime-reconciler` 按策略装配 | 物理机沿用原生 CUA；Linux 虚拟桌面容器独立插入 `dsh-computer-use` 与 `cua-driver-mcp` |
| 跨业务服务器沙箱执行 | `@deepseek-ai/dsh-exec-host`、`exec-host-ssh` | 由 `@dsmatrix/runtime-reconciler` 按白名单装配 | 允许授权节点经 SSH 连接远端目标主机守护进程执行工具函数 |
| 跨端实时观摩与 IM/Webhook | `@deepseek-ai/dsh-api-remote-access` (`ctx.remoteAccess`)、`experimental/liveshare`、`experimental/im`、`experimental/webhook` | 按场景包按需启用并扩展钉钉/企微适配器 | 基于多 Peer 权限裁剪提供观摩与干预能力，复用组织 IM 凭据接入外部触发事件 |

### 2.2 模块与插件契约

#### 1. `@dsmatrix/runtime-reconciler`（`packages/runtime-reconciler`）

由 `src/pro/enterprise/reconcile.ts`、`src/pro/enterprise/plugin-sync.ts`、`src/pro/enterprise/policy-plugin.ts` 与 YAML `!js` `PATCH_SCHEMA`（原位于 `src/pro/bundled-market/index.ts`）抽离而成，保持零 Electron 依赖且无对 `src/pro/` 的反向依赖，供桌面主进程与 `@dsmatrix/runner` 共用。

- 将原固定常量 `DESKTOP_PROFILE` 参数化为显式入参 `targetProfile: 'desktop' | 'headless' | 'web'`；对账台账按 Profile 分桶存储为 `<dshHome>/.dsmatrix-managed.<profile>.json`，避免同一 `$DSH_HOME` 下切换 Profile 时误删插件或 Bundle 台账。
- 统一接管全部内置 `@dsmatrix/*-plugin` 包（`knowledge`、`workbench`、`run-telemetry`、`auth-enterprise`、`schedule-sync`、`remote-approval`）构建产物入口路径解析与 `- insert:` 声明生成，替代原先位于 Electron 主进程 `src/pro/extension.ts` 与 `src/pro/resources.ts` 中的注入逻辑。
- 凭据对账写入 `$DSH_HOME/.credentials.yaml` 前过滤空字符串引用值（防止上游 `parseRefs` 遇到空串抛出启动错误）并强制 `0600` 文件权限，适配上游 `@deepseek-ai/dsh-credentials-local` 的 `assertOwnerOnly` 校验要求。
- **`targetProfile === 'headless'` 覆盖策略**：输出数组项 `[{ id: 'credentials', disabled: false }, { id: 'authorization', disabled: false }, { id: 'session-telemetry-otel', disabled: true }]`，恢复上游 `headless` 默认关闭的托管凭据读取能力并切断官方 OTel 上报；由于上游 `headless` 默认未挂载 MCP 与交付工具，协调器必须通过 `- insert:` 显式插入 `@deepseek-ai/dsh-mcp-manager`、`@deepseek-ai/dsh-tool-present`、`@deepseek-ai/dsh-file-reference-local`、`@deepseek-ai/dsh-deliverable-file-references`、`@deepseek-ai/dsh-office-kit`、`@deepseek-ai/dsh-tool-document` 与 `@deepseek-ai/dsh-skill-office`。
- **`targetProfile === 'web'` 覆盖策略**：禁用 `session-telemetry-otel` 与默认 `authentication-token`（防止通过启动日志 Token 绕过企业认证）；中心化托管模式下同步禁用 `remote-connection` 二维码/配对码入口；在策略插件 `deny` 列表中默认拦截模型侧 `tool-plugin-manager`（上游 `web` 的 `standard` Preset 默认向模型暴露插件管理工具）；关闭个人定时任务能力时在 Host 层设置 `schedule` 与 `ui-schedule` 为 `disabled: true`。Linux 虚拟桌面容器启用 CUA 时，独立 `- insert:` 一条不依赖 `cuaEnabled` 的 `@deepseek-ai/dsh-computer-use` 服务行及容器预装的 `@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp`（规避上游 Linux 禁用 `ui-cua` 导致的 `cuaEnabled` 缺失）。
- 成对生成并向子进程环境变量导出 `DSH_DESKTOP_PLUGIN_POLICY`（策略 JSON 文件路径）与 `DSH_DESKTOP_PLUGIN_POLICY_KEY`（32 字节 hex HMAC-SHA256 密钥），使既有补丁 `02-plugin-manager-and-recovery-enterprise-guard.patch` 在 `headless` 与 `web` 模式下同步通过验签生效。

#### 2. `@dsmatrix/runner`（`packages/runner`）

薄启动引导器承担四项职责：

1. **节点注册、轮询与无密钥环凭据密封**：
   - 共享无头 Worker 使用一次性 `runner_tokens` 注册令牌调用 `/v1/runner/register`，向服务端 `runners` 表登记节点 Ed25519 公钥并获取 `runner_id`；通过携带 Ed25519 请求签名的 `/v1/runner/poll` 维持心跳并领取 `TaskRun`（响应载荷直接内嵌该任务所属 `user_id` 的签名 `DesiredState` 及绑定 `run_id` 的短期网关与知识库凭据）。
   - 单用户 `web` 与虚拟桌面节点登记于 `devices` 表（`device_kind = 'web_cli' | 'web_managed' | 'computer_node'`）。
   - 在无 GNOME Keyring / KWallet 与 Electron `safeStorage` 的 Linux 服务器及容器环境中，衔接 [ADR-0003](adr/0003-signatures-and-device-proof.md) fail-closed 要求：容器节点从外部挂载 Secret 或环境变量读取种子凭据与 32 字节主密钥，长期节点私钥以 AES-256-GCM 密封落盘，单次运行级短期凭据仅驻留内存与 `0600` 临时运行目录；Linux 自托管 CLI 支持 `systemd-creds`、`libsecret` 或显式环境变量主密钥加密持久化。
2. **父进程本地控制桥（Local Control Bridge）**：
   - `@dsmatrix/runner` 与 Electron 主进程实现同一协议的本地控制桥，仅监听 `127.0.0.1` 随机端口或权限 `0600` 的 Unix Domain Socket，通过环境变量向 `dsh` 子进程注入进程级随机 Bearer Secret。
   - 代理 `@dsmatrix/plugin-workbench` Host 插件发起的企业服务端读写请求，集中完成 Ed25519 设备证明签名、串行 OAuth `refresh_token` 轮换（杜绝父子进程并发刷新触发服务端重放熔断），并在订阅变更后立即执行 `checkNow()` 对账与 `dsh plugin` 包同步。
3. **运行目录隔离与对账**：
   - 为每次无头 `TaskRun` 在 `$DSH_HOME` 目录树之外创建独立工作目录 `<runnerWorkRoot>/<runId>`（满足 `packages/knowledge-plugin` 路径围栏要求，防止交付文件因位于 `$DSH_HOME` 内被拒绝上传）。
   - 调用 `@dsmatrix/runtime-reconciler` 将签名 `DesiredState`、运行级凭据与插件 `- insert:` 条目幂等对账至指定 `$DSH_HOME`。
4. **`dsh` 子进程监护与退出判定**：
   - 拉起官方构建产物 `dsh --profile <headless|web> --patch <enterprise-locked.patch.yml>`；无头模式下通过 `spawn({ cwd: workDir })` 指定工作目录，首次运行省略 `--session-id`（上游 `--session-id` 拒绝不存在的新会话 ID），经 `stdin` 写入 Prompt 并传入 `--json` 与 `--permission-mode`，从 stdout 首行 `{ type: 'session', sessionId }` 提取 `dsh_session_id`。
   - 上游 `dsh` 捕获 `SIGTERM` 后会在排空阶段以退出码 `0` 正常退出；`@dsmatrix/runner` 在内部维护显式超时终止标志位，超时触发 `SIGTERM`（宽限 5 秒后必要时 `SIGKILL`）时强制上报状态 `'timed_out'`，完成后清理临时工作目录与运行级凭据。

#### 3. `@dsmatrix/plugin-workbench`（`packages/workbench-plugin`）

自 `src/workbench-plugin` 重构迁移，对齐 `packages/knowledge-plugin` 的 `src/host`、`src/client`、`src/shared` 目录结构。

- **Host 侧**：运行于 `dsh` 子进程内，通过 `ctx.typert.register` 注册 `dsmatrixWorkbench` 远程服务。Host 侧零直接读取 `session.json`、零持有设备 Ed25519 私钥，全部场景包摘要查询、自选 Skill/MCP/手动插件订阅、员工 Skill 投稿、额度快照读取、`user_preferences` 同步与立即对账操作统一经父进程本地控制桥（Bearer Secret 鉴权）转发执行。
- **Client 侧**：移除原 `getDesktopBridge()` 在非 Electron 环境直接退出的逻辑，通过 `ctx.remote.$mount` 绑定远程服务，在桌面端与纯浏览器 `dsh --profile web` 中呈现一致的「企业工作台」与品牌白标。系统托盘开关、钥匙串权限探测与桌面安装包更新功能通过特性检测按需调用可选的 `window.desktop`。

#### 4. `@dsmatrix/plugin-auth-enterprise`（`packages/auth-enterprise-plugin`）

声明 `inject = ['connection', 'connection.authentication']`，并通过 `ctx.inject(['webServer'], ...)` 与 `ctx.inject(['deviceHub'], ...)` 接入宿主服务。

- **响应拦截与 Cookie 签发**：上游 `AuthenticationProvider.authenticate(request)` 为纯同步接口且无 `ServerResponse` 写句柄；插件在 `'webserver/request'` 瀑布中处理授权回调或校验管理服务端反向代理注入的短期 HMAC 身份票据（核验 `user_id`、`workspace_id` 与有效期）并写入签名会话 Cookie，避免注册已被上游 `remote-connection` 占用的精确路由 `'/'`。
- **同步身份准入**：在 `ctx.connection.authentication.register` 的同步 `authenticate(request)` 回调中仅执行纯内存 HMAC Cookie 验签与有效期检查，校验通过后返回对应 `PeerScope`。
- **设备目录登记**：校验通过后使用稳定的 `login.id` 幂等调用 `ctx.deviceHub.bindLogin(peer, login)`（避免同一 `PeerScope` 更换 `login.id` 触发 `DEVICE_HUB_DUPLICATE` 异常），维护当前 `dsh web` 进程内的浏览器在线设备目录。

#### 5. `@dsmatrix/plugin-run-telemetry`（`packages/run-telemetry-plugin`）

在受管覆盖层禁用内置 `session-telemetry-otel` 的前提下，保持零 `@deepseek-ai/*` 静态导入，直接基于标准 Cordis 运行时事件采集：

- 订阅 `session/created`、`session/event`、`session/flush`、`session/disposed` 与 `agent/error`，构建统一记录结构（含 `channel: 'ledger' | 'ops'`、`severity: 'info' | 'warn' | 'error'` 及属性键 `'session.id'`、`'session.format_version'`、`'event.type'`、`'event.seq'`）。
- 同步触发上游连字符事件名 `'session-telemetry/record'` 瀑布对敏感凭据与令牌执行外发脱敏（监听抛出异常时 fail-closed 丢弃单条记录，不阻塞 Agent 主循环）。
- 统一采集进程内 `ctx.tools.guard` 工具拦截计数（关联当前 `dsh_session_id` 与 `run_id`）及不经过服务端 MCP 代理的本地 `stdio` MCP 调用计数。
- **可靠性机制**：使用 `<dshHome>/.dsmatrix-telemetry-spool/` 本地追加文件队列缓存待发送批次，在 `session/flush` 与 Fiber dispose 阶段完成排空与退避重试；携带当前任务 `lease_token` 上报 `/v1/runner/runs/:id/events`，服务端按唯一约束幂等入库。
- **交付物捕获**：识别会话事件流中由 `@deepseek-ai/dsh-tool-present` 写入的 `'deliverables/presented'` 事件，提取已由上游 `ctx.fs.resolve` 解析的 `PresentedFile` 宿主机绝对路径，经真实路径围栏与敏感文件过滤校验后，流式上传至服务端独立产物存储池（`artifact_blobs`）。

#### 6. `@dsmatrix/plugin-schedule-sync`（`packages/schedule-sync-plugin`）

在常驻 `web` 与 `desktop` 节点上启用上游 `@deepseek-ai/dsh-schedule`、`@deepseek-ai/dsh-tool-schedule` 与 `@deepseek-ai/dsh-client-ui-schedule`。

- 监听 `'schedule/changed'` 事件，调用无分页的 `ctx.schedule.catalog()`（替代默认 `limit = 100` 的 `list()` 防止遗漏）采集全部 7 类规则（`'after' | 'at' | 'every' | 'daily' | 'weekly' | 'cron' | 'rrule'`）、下一次触发毫秒时间戳 `next_run_at` 及 `lastDelivery` 回执，增量同步至管理服务端 `scheduled_jobs`（标记 `source_kind = 'personal_synced'`），供管理服务端在容器休眠期间执行定时唤醒。
- 收到管理员在管理控制台发起的紧急停用指令时，调用 `ctx.schedule.edit({ id, action: 'update', patch: { active: false } })`，显式检查返回对象是否包含 `code` 错误字段（如 `schedule_not_found` 或 `schedule_conflict`），并将执行结果回写审计状态。

#### 7. `@dsmatrix/plugin-remote-approval`（`packages/remote-approval-plugin`）

监听 `session/event` 按 `callId` 缓存当前轮次 `tool/call` 事件的入参 `arguments`（上游 `ApprovalRequestEvent` 自身不含工具参数字段）。

- **高危工具审批（`'approval/request'` 瀑布）**：拦截待审批调用，结合缓存的 `arguments` 与节点当前窗口截图（上传至 `artifact_blobs`）创建 `approval_requests` 记录并长轮询等待人工决策；批准返回 `'allowed-once'`，拒绝返回 `'rejected'`，超时、网络失联或节点下线按 fail-closed 策略返回 `'unavailable'`。
- **提问与原生 CUA 权限确认（`'user-questions/request'` 瀑布）**：统一接管模型提问与上游原生 CUA 授权卡片（`question.intent?.kind === 'approval'`）；人工回复后返回 `AskUserQuestionAnswer`；超时或失联时抛出非 `NO_PROVIDER` / `ASK_TIMED_OUT` 的拒绝错误以阻断轮次（防止定时提问被上游静默转为后台 `continued` 状态）。
- **登录与人机验证强制接管**：注册显式模型工具 `request_human_takeover`，并通过 `ctx.systemPrompt.context` 注入高优先级企业合规指令，覆盖上游内置 `computer-use.md` 中关于图形验证码免确认操作的默认描述。模型遇到账号登录、扫码、双因素认证或任何图形/滑块/点选验证码时，必须调用 `request_human_takeover` 挂起执行、上传现场截图并将任务置为 `awaiting_takeover`，待人工完成并确认后恢复轮次。

---

## 3. 核心业务决策与运行机制

### 3.1 服务账号全链路隔离治理

1. **账号模型与字段约束**：在 `users` 表引入 `account_kind`（`'human' | 'service'`）与 `owner_user_id`。创建 `account_kind = 'service'` 账号时强制约束：`email = NULL`、`password_hash = NULL`、`source = NULL`、`external_id = NULL`、`role = 'member'`，禁止交互式登录与管理台提权。服务账号必须绑定在职自然人责任人（`owner_user_id`），独立分配场景包、最小化工具策略与周期预算额度。
2. **既有全表查询隔离清单**：以下 7 类路径显式限定 `account_kind = 'human'`：
   - OIDC 与账号密码登录（`resolvePerson`、`OIDC_MATCH_ATTRIBUTE` 属性匹配、`passwordLogin`）；
   - 通讯录目录同步的本地账号接管与 `removesLastAdmin` 判断；
   - 管理员应急恢复 CLI（`recover-admin`）；
   - 管理台普通成员列表、CSV 导入映射、改密与角色变更接口（`/admin/api/users/*`）；
   - 侧栏在职成员数（`counts.members`）与知识空间触达人数（`reachCount`）；
   - 默认员工配额规则回退（`scopeType = 'member_default'`，防止批处理作业被交互式短周期限额误拦截）；
   - 全员可见市场资源自动继承（`market.forPerson` 与 `mcp-proxy.ts` 的 `personCanUseMcp` 对 `account_kind = 'service'` 不自动下发 `distribution = 'everyone'` 的 MCP 与 Skill；服务账号仍经 `store.profilesFor` 继承组织级 `target_type = 'tenant'` 场景包，确保全局 `tools.deny`、`plugins.blocked` 等禁用约束 fail-closed 生效，所需业务 MCP/Skill 由显式绑定的场景包授予）。
3. **责任人离职级联策略**：自然人责任人执行 `offboard` 停用前若未预先将名下服务账号移交其他在职成员，服务端自动暂停该服务账号关联的全部 `scheduled_jobs`（`enabled = 0`）、将其待决审批单转交租户管理员，并写入哈希链审计日志。
4. **个人定时任务**：员工个人日常提醒与例行脚本通过场景包开关放行上游 `@deepseek-ai/dsh-schedule`，由 `@dsmatrix/plugin-schedule-sync` 汇总至管理控制台统一展示、审计与紧急停用。

### 3.2 出站拉取式 Worker 池、运行级归因与独立产物存储

1. **隔离部署拓扑与引导机制**：`deploy/docker-compose.yml` 通过独立服务容器定义 `dsmatrix-runner`（置于可选 Compose `profile` 或支持环境变量 `DSMATRIX_RUNNER_BOOTSTRAP_TOKEN` 首次启动自动注册），仅持有节点级接入凭据与模型/MCP 网关地址，与持有 `DSMATRIX_SERVER_SECRET` 及数据库凭据的 `apps/server` 物理隔离。业务部门可在自有 Linux 服务器上运行 `dsmatrix-runner` 并配置标签（`runner_labels`，例如 `["finance-intranet", "gpu"]`），单向出站领取标签匹配的定时任务。
2. **运行级凭据、任务级最小权限收窄与精确归因**：
   - **双层交集收窄（解决共享服务账号横向越权）**：当部门将同一服务账号复用于多个不同风险等级的定时任务（例如无外部权限的“写周报”与带财务 MCP 的“查财务”）时，单纯按 `user_id` 鉴权会导致低风险任务发生 Prompt Injection 后越权调用该服务账号场景包中的全部模型、MCP 与知识空间。为此，`scheduled_jobs` 与 `task_runs` 支持声明任务级范围收窄字段（`allowed_models_json`、`default_model`、`allowed_mcp_ids_json` 默认 `'[]'`、`allowed_skill_ids_json`、`allowed_kb_space_ids_json` 默认 `'[]'`）。任务范围严格按**只缩不扩（交集）**规则生效，以服务账号有效场景包权限及全局 `tools.deny` / `plugins.blocked` 为上限，禁止反向提权或绕过禁用策略：
     - **执行面裁剪**：服务端在 `/v1/runner/poll` 合成单次运行级 `DesiredState` 时，按任务范围对 `models`、`mcp`（同时涵盖代理型 MCP 与本地 `stdio` MCP）、`skills` 与 `knowledge.spaces` 取交集裁剪；若配置了 `default_model` 且位于有效模型交集内则覆盖写入 `models.default`；若有效模型交集为空则 fail-closed 拒绝派发并将运行置为 `failed`；若有效知识空间交集为空则省略 `state.knowledge` 且不签发知识库令牌。
     - **控制面硬拦截**：服务端按 `(tenant_id, user_id, run_id)` 签发短期运行级 `sk-dsmatrix-*` 网关密钥时，将交集后的 `allowed_models_json` 与 `allowed_mcp_ids_json` 固化写入 `proxy_keys`（交互式桌面/Web 设备密钥两列为 `NULL`，沿用账号全量授权；运行级密钥显式写入交集数组，例如无 MCP 任务写入 `'[]'`）。`proxy.ts`（`authenticateDeviceKey` 单次查询直接带出，`GET /llm/v1/models` 与模型转发入口前置校验）与 `mcp-proxy.ts`（`authorize` 入口校验）对超出密钥交集范围的请求直接硬拒绝（`400 model_not_allowed` / `403 mcp_not_allowed`）并携带 `run_id` 记入拒绝审计；LiteLLM 模式下同步向 `gateway.issue` 传入裁剪后的模型白名单。运行级知识库访问凭据独立存于 `kb_run_tokens`（规避 `kb_device_tokens` 主键强绑定 `device_id` 的约束）并绑定 `allowed_space_ids_json`，知识库接口按该白名单执行二次交集校验。
   - **生命周期与计量归因**：上述运行级网关密钥与知识库令牌在任务结束、取消或租约回收时立即吊销。模型网关与 MCP 代理网关对绑定活跃 `TaskRun` 租约的运行级令牌免除交互式 `sessions` 空闲检查，直接将 `input_tokens`、`cache_read_tokens`、`output_tokens`、`cost_micros`、`mcp_calls` 写入带 `run_id` 的请求账本并在任务收尾排空计量队列后汇总至 `task_runs`。本地 `stdio` MCP 调用次数与 `ctx.tools.guard` 工具拦截次数（`denial_count`）由 `@dsmatrix/plugin-run-telemetry` 随事件流上报汇总。
3. **独立产物 CAS 池与知识空间归档**：
   - 运行交付物（`task_run_artifacts`）与审批现场截图（`approval_requests.screenshot_sha256`）统一存储于独立 CAS 表 `artifact_blobs` 及对应存储目录，与企业知识库 `kb_blobs` 物理隔离，避免被知识库延迟 1 小时孤儿 GC（`knowledge-store.ts` 的 `runRetention`）物理删除，也不占用企业知识库空间配额 `kb_storage_quota_bytes`；`artifact_blobs` 随运行记录与审批记录保留周期独立清理。
   - 定时任务配置 `archive_kb_space_id` 与 `archive_kb_prefix` 时，在管理台保存任务阶段校验操作管理员对该前缀具备 `maintain` 权限；任务成功后服务端将目标文件同步登记至 `kb_blobs`，默认按 `<archive_kb_prefix>/<YYYY-MM-DD>/<run_id>/<rel_path>` 写入知识空间避免同名覆写冲突并触发授权客户端增量同步。
4. **告警策略**：飞书/钉钉/企业微信通知默认采用 `on_failure` 策略（仅执行失败、超时或触发工具拦截时告警），按任务可选切换为 `always`（附加完成摘要与鉴权下载链接）。

### 3.3 Web 工作台两步演进与 `/app/:workspaceId/*` 反向代理规范

- **步骤 2.1（Linux 无桌面服务端 CLI）**：发布 Linux 版 `dsmatrix` CLI，支持在无 GUI 的服务器上执行 `dsmatrix login`（设备码或浏览器授权链接接入，经 `systemd-creds` / `libsecret` / 外部主密钥密封凭据）与 `dsmatrix web`（启动受 `@dsmatrix/runtime-reconciler` 与 `@dsmatrix/plugin-auth-enterprise` 托管的 `dsh --profile web` 实例）。
- **步骤 2.2（中心化按需容器托管网关）**：
  - **编排特权隔离与可配置 OCI Runtime**：管理服务端不直接挂载 `/var/run/docker.sock`，通过独立的最小权限编排代理服务（`packages/orchestrator`，白名单限定镜像、内部网络与持久卷前缀）或 Kubernetes API 动态启停单用户 `dsmatrix web` 容器。编排代理支持可配置 OCI Runtime 参数 `DSMATRIX_CONTAINER_RUNTIME`（默认 `runc`，多员工共享宿主机生产环境推荐配置为 `runsc` 即 `gVisor` 用户态内核），在保持容器密度与免嵌套虚拟化的前提下，隔离网页 Prompt Injection 或不可信代码触发共享宿主机内核逃逸的风险。
  - **持久卷配额前提**：单用户持久卷默认配额 `2–5 GiB`（`disk_quota_bytes`）；Docker 部署环境要求底层存储启用 XFS `pquota` 或对应块存储配额，Kubernetes 部署使用带容量上限的 PVC，同时由编排代理定期巡检目录用量并对超限工作区执行写入告警与停机保护。
  - **静默回收与事件驱动唤醒**：实例连续静默超时且无活跃 `TaskRun`、未处于定时唤醒窗口期时，自动停止容器并保留持久化磁盘卷（状态置为 `sleeping`），下次用户登录时按需重建唤醒（Scale-to-Zero）。由于容器停止后进程内 `ctx.schedule` 计时器与直连 IM 连接随之停止，管理服务端调度器定期扫描 `scheduled_jobs`（复用 `scheduled_jobs_due` 与 `web_workspaces_user` 索引），对关联 `sleeping` 工作区且 `source_kind = 'personal_synced'`、距离到期 `30–60` 秒以内的任务，以及由控制面统一接收的外部 IM/Webhook 事件，主动调用 `packages/orchestrator` 唤醒对应用户容器，使容器内 `ctx.schedule` 完成到期补偿投递或接收转发事件。
  - **`/app/:workspaceId/*` 反向代理 6 项硬性规则**（对齐上游 `public-deployments.md` 与 `webserver` 约束）：
    1. 转发至容器前剥离 `/app/:workspaceId` 路径前缀，容器内部仅接收 `/`、`/api`、`/api/remote.mux`、`/plugins` 等根路径；
    2. 浏览器访问裸路径 `/app/:workspaceId`（无末尾 `/`）时返回 `308` 重定向至 `/app/:workspaceId/`，确保 `<base href="./">` 正确解析静态资源与接口路径；
    3. 原样保留浏览器原始 `Host` 头，并在容器启动参数显式传入 `--trusted-host <external-host>`（避免触发上游 `Connection` 围栏 403 拒绝）；
    4. 对剥离前缀后的 `/api/remote.mux` 透传 `Upgrade` 与 `Connection` 头支持 WebSocket；
    5. 将容器响应中 `Set-Cookie` 的 `Path=/` 重写为 `Path=/app/:workspaceId/`（HTTPS 入口同步补齐 `Secure`），隔离同域名下多用户会话 Cookie；
    6. 容器内 `dsh --profile web` 启动须绑定容器网卡具体 IP 字面量或 `127.0.0.1`（上游 `WebServer` 显式拒绝通配地址 `0.0.0.0` 与 `::`）。

### 3.4 跨端共用数据三层边界

1. **配置层实时同步**：企业下发场景包与成员个人偏好跨桌面客户端与 Web 工作台保持一致，涵盖既有 `skill_subscriptions`、`mcp_subscriptions`、`kb_subscriptions` 及新增 `user_preferences`（手动插件订阅、默认模型与推理等级）。
2. **文件层显式共享**：跨端流转的输入材料与产出文件统一通过 `@dsmatrix/plugin-knowledge` 企业知识空间存储与分发，复用既有 CAS 去重与目录级权限体系。
3. **会话层访问拓扑边界**：
   - **云端托管容器节点**（Web 工作台与云端虚拟桌面容器）：与管理服务端处于受控内部网络，经 `/app/:workspaceId/` 反向代理直接支持跨设备实时访问会话与追加指令，不受员工本地电脑开关机影响。
   - **NAT / 防火墙后节点**（员工桌面客户端与内网专职物理主机）：不开放入站端口；节点在线时通过主动维持的出站任务队列/控制通道接收跨端远程指令并回传事件流；节点离线时用户统一通过管理服务端的 `task_runs`、`task_run_events` 与 `task_run_artifacts` 查阅历史运行记录与交付物。

### 3.5 自主电脑节点双形态与桌面接管合规设计

1. **云端标准 Linux 虚拟桌面容器**：统一维护单套基础镜像（推荐单实例 `1–2 vCPU / 2–4 GiB RAM`），复用 `packages/orchestrator` 的 `DSMATRIX_CONTAINER_RUNTIME` 配置（生产环境推荐 `runsc`），运行 `dsh --profile web`（具备完整 `webServer`、`sessionController` 与 `ui-schedule` 能力），内置 Ubuntu、Xvfb、轻量窗口管理器、持久化 Chromium Profile、LibreOffice、`Python 3.12` 与 Node 办公依赖、预装 `@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp`、仅监听 `127.0.0.1` 的 X11VNC/websockify 以及 `@dsmatrix/runner`。
2. **存量 Windows/macOS 主机接入**：对于依赖 Windows 或 macOS 原生客户端软件的业务场景，在企业闲置物理机或已有云桌面虚拟机上安装 DSMatrix 客户端（`profiles/desktop`）并开启「专职执行节点模式」，沿用宿主原有内网权限与办公材料，调用上游 `cua-windows` / `cua-macos`。若在员工日常办公电脑启用远程任务执行，强制使用 `approval-required` 策略、启用上游 `cua-animations` 受控窗口边框提示，并提供本地全局快捷键一键中断执行。
3. **GUI 串行互斥与人工介入安全闭环**：
   - 每个图形桌面节点同一时刻仅允许执行单个 CUA 任务，其余任务进入该节点的 FIFO 串行队列。
   - **业务风险审批**：涉及外发消息、文件删除、表单提交等敏感工具调用时，由 `@dsmatrix/plugin-remote-approval` 关联 `tool/call` 参数与现场截图创建审批单，推送至 Web 工作台与企业 IM 审批卡片，人工批准或拒绝后恢复执行。
   - **登录与验证码人工接管**：目标站点或业务系统触发账号登录、扫码、双因素认证或任何图形/滑块/点选人机验证时，Agent 调用 `request_human_takeover` 挂起并将运行状态置为 `awaiting_takeover`。云端 Linux 虚拟桌面容器按需启动受服务端鉴权保护的 HTML5 noVNC WebSocket 代理流（`/v1/computer-nodes/:id/vnc`），仅限任务发起人或授权审批人在 `awaiting_takeover` 有效期内接入；接管开始、结束、操作人与异常中断均写入 `audit.ts` 哈希链审计；人工完成并确认恢复执行或超时后，服务端立即断开 WebSocket 并强制关闭容器内 VNC 会话。真实物理电脑节点仅回传只读步骤截图并通知机主在本地或企业既有堡垒机完成后点击恢复，客户端与服务端均不提供物理机反向键鼠远控注入功能。

---

## 4. 数据模型迁移与协议扩展

数据库迁移严格遵循 [ADR-0005](adr/0005-portable-storage-tenant-id.md) 规范：租户域业务表全表包含 `tenant_id`，兼容 PostgreSQL 与 SQLite SQL 子集，时间戳统一采用 `BIGINT` 毫秒值，布尔值采用 `INTEGER (0/1)`，结构化数组与对象采用 JSON 文本列。

### 4.1 Migration 28（阶段一：服务账号、独立执行节点池、运行级归因与产物 CAS）

```sql
ALTER TABLE users
  ADD COLUMN account_kind TEXT NOT NULL DEFAULT 'human';

ALTER TABLE users
  ADD COLUMN owner_user_id TEXT;

ALTER TABLE devices
  ADD COLUMN device_kind TEXT NOT NULL DEFAULT 'desktop';

CREATE TABLE IF NOT EXISTS runners (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  labels_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',       -- 'active' | 'disabled' | 'revoked'
  version TEXT,
  last_seen_at BIGINT,
  created_at BIGINT NOT NULL,
  revoked_at BIGINT
);
CREATE INDEX IF NOT EXISTS runners_tenant_status ON runners (tenant_id, status, last_seen_at);

CREATE TABLE IF NOT EXISTS runner_tokens (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  labels_json TEXT NOT NULL DEFAULT '[]',
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at BIGINT,
  created_by TEXT,
  created_at BIGINT NOT NULL,
  revoked_at BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS runner_tokens_hash ON runner_tokens (token_hash);
CREATE INDEX IF NOT EXISTS runner_tokens_tenant ON runner_tokens (tenant_id, created_at);

CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  source_kind TEXT NOT NULL,                   -- 'managed' | 'personal_synced'
  owner_user_id TEXT NOT NULL,                 -- 组织级任务绑定 service 账号，同步任务绑定成员
  source_device_id TEXT,
  external_schedule_id TEXT,
  prompt TEXT NOT NULL,
  schedule_kind TEXT NOT NULL,                 -- 'after' | 'at' | 'every' | 'daily' | 'weekly' | 'cron' | 'rrule'
  schedule_expr TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  runner_labels_json TEXT NOT NULL DEFAULT '[]',
  allowed_models_json TEXT,                    -- NULL 沿用账号可用模型；非空 JSON 数组时与账号模型取交集
  default_model TEXT,                          -- 可选；锁定本次运行默认模型（须位于有效模型交集内）
  allowed_mcp_ids_json TEXT NOT NULL DEFAULT '[]',       -- 默认空集（零 MCP）；与账号 MCP 取交集
  allowed_skill_ids_json TEXT,                 -- NULL 沿用账号可用 Skill；非空 JSON 数组时取交集
  allowed_kb_space_ids_json TEXT NOT NULL DEFAULT '[]',  -- 默认空集（不挂载知识空间）；与账号空间取交集
  permission_mode TEXT NOT NULL,
  max_concurrency INTEGER NOT NULL DEFAULT 1,  -- 单任务最大同时在途运行数
  overlap_policy TEXT NOT NULL DEFAULT 'skip', -- 'skip' | 'queue'（达到并发上限时的触发策略）
  timeout_seconds INTEGER NOT NULL DEFAULT 1800,
  archive_kb_space_id TEXT,
  archive_kb_prefix TEXT,
  notify_policy TEXT NOT NULL DEFAULT 'on_failure', -- 'on_failure' | 'always'
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at BIGINT,
  last_run_at BIGINT,
  last_run_status TEXT,
  created_by TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS scheduled_jobs_due ON scheduled_jobs (tenant_id, enabled, next_run_at);
CREATE INDEX IF NOT EXISTS scheduled_jobs_owner ON scheduled_jobs (tenant_id, owner_user_id);

CREATE TABLE IF NOT EXISTS task_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  job_id TEXT,
  trigger_kind TEXT NOT NULL,                  -- 'schedule' | 'manual' | 'remote'
  triggered_by TEXT,                           -- 触发操作的自然人 user_id（定时触发为 NULL），与执行账号 user_id 区分
  user_id TEXT NOT NULL,
  runner_id TEXT,
  device_id TEXT,
  required_labels_json TEXT NOT NULL DEFAULT '[]',
  allowed_models_json TEXT,                    -- 运行创建时固化的任务范围快照（交集收窄）
  default_model TEXT,
  allowed_mcp_ids_json TEXT,
  allowed_skill_ids_json TEXT,
  allowed_kb_space_ids_json TEXT,
  dsh_session_id TEXT,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL,                        -- 'queued' | 'leased' | 'running' | 'awaiting_approval' | 'awaiting_takeover' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled'
  attempt INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_expires_at BIGINT,
  lease_heartbeat_at BIGINT,
  exit_code INTEGER,
  final_reason TEXT,
  error_summary TEXT,
  queued_at BIGINT NOT NULL,
  started_at BIGINT,
  finished_at BIGINT,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  cache_read_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  cost_micros BIGINT NOT NULL DEFAULT 0,
  mcp_calls INTEGER NOT NULL DEFAULT 0,
  denial_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS task_runs_tenant_status ON task_runs (tenant_id, status, queued_at);
CREATE INDEX IF NOT EXISTS task_runs_job_time ON task_runs (tenant_id, job_id, queued_at);
CREATE INDEX IF NOT EXISTS task_runs_user_time ON task_runs (tenant_id, user_id, queued_at);

ALTER TABLE proxy_keys
  ADD COLUMN run_id TEXT;
ALTER TABLE proxy_keys
  ADD COLUMN allowed_models_json TEXT;         -- NULL 表示不额外收窄（交互式设备密钥）；非空 JSON 数组用于运行级硬校验
ALTER TABLE proxy_keys
  ADD COLUMN allowed_mcp_ids_json TEXT;        -- NULL 表示不额外收窄；'[]' 表示显式禁止调用任何代理 MCP
CREATE INDEX IF NOT EXISTS proxy_keys_run ON proxy_keys (tenant_id, run_id);

CREATE TABLE IF NOT EXISTS kb_run_tokens (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  allowed_space_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS kb_run_tokens_hash ON kb_run_tokens (token_hash);
CREATE INDEX IF NOT EXISTS kb_run_tokens_tenant_user ON kb_run_tokens (tenant_id, user_id);

ALTER TABLE gateway_requests
  ADD COLUMN run_id TEXT;
CREATE INDEX IF NOT EXISTS gateway_requests_run ON gateway_requests (tenant_id, run_id);

ALTER TABLE mcp_requests
  ADD COLUMN run_id TEXT;
CREATE INDEX IF NOT EXISTS mcp_requests_run ON mcp_requests (tenant_id, run_id);

CREATE TABLE IF NOT EXISTS task_run_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  dsh_session_id TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'ledger',      -- 'ledger' | 'ops'
  format_version INTEGER,                      -- 'ledger' 必填；'ops' 允许为空
  seq BIGINT,                                  -- 'ledger' 必填；'ops' 允许为空
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,                      -- 'info' | 'warn' | 'error'
  payload_json TEXT NOT NULL,
  occurred_at BIGINT NOT NULL,
  received_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS task_run_events_idem
  ON task_run_events (tenant_id, dsh_session_id, channel, format_version, seq);
CREATE INDEX IF NOT EXISTS task_run_events_run_time
  ON task_run_events (tenant_id, run_id, occurred_at);

CREATE TABLE IF NOT EXISTS artifact_blobs (
  tenant_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_key TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, sha256)
);

CREATE TABLE IF NOT EXISTS task_run_artifacts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,                        -- 指向 artifact_blobs
  size_bytes BIGINT NOT NULL,
  mime_type TEXT,
  kb_space_id TEXT,
  kb_document_id TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS task_run_artifacts_run ON task_run_artifacts (tenant_id, run_id);
CREATE INDEX IF NOT EXISTS task_run_artifacts_sha ON task_run_artifacts (tenant_id, sha256);
```

**并发调度与租约控制规范**：

1. 在线桌面并发数管控（`maxDevicesPerUser`）过滤条件限定为 `device_kind = 'desktop'`，用户个人账号修改密码吊销会话时，默认保留已授权 `computer_node` 与托管 `web_managed` 实例并支持在账号设备列表中显式吊销。
2. `apps/server/src/db.ts` 的 `db.transaction()` 在 PostgreSQL 下默认采用 `SERIALIZABLE`；多 Worker 并发调用 `/v1/runner/poll` 抢占队列与定时任务派发时，必须显式传入 `{ isolation: 'read_committed' }`。标签子集匹配在应用层完成后，执行带状态及过期条件的单条原子 `UPDATE`（递增 `attempt` 并写入新 `lease_token`），受影响行数等于 `1` 视为抢占成功；到期 `scheduled_jobs` 派发采用条件乐观锁（`WHERE id = $1 AND next_run_at = $2`）或 PostgreSQL 事务级 advisory lock 防止重复派生。
3. 所有 `/v1/runner/runs/:id/*` 事件、产物与完成状态回写接口必须校验当前 `lease_token`，防止租约超时重派后旧 Worker 迟到请求覆写新运行记录。
4. `TaskRun` 处于 `awaiting_approval` 或 `awaiting_takeover` 挂起状态期间，节点继续周期性上报心跳刷新 `lease_heartbeat_at` 与 `lease_expires_at`，挂起超时回收独立依据 `approval_requests.expires_at` 执行，避免僵尸任务回收器误判重跑。
5. **单任务并发上限与重叠策略**：每个 `scheduled_jobs` 通过 `max_concurrency`（默认 `1`）与 `overlap_policy`（`'skip' | 'queue'`，默认 `'skip'`）约束同一任务的并行实例数。Cron 到期派生时，若 `overlap_policy = 'skip'` 且该 `job_id` 存在活跃运行数（`status IN ('queued', 'leased', 'running', 'awaiting_approval', 'awaiting_takeover')`）已达 `max_concurrency`，调度器跳过本次派生、正常推进 `next_run_at` 并写入审计日志；若 `overlap_policy = 'queue'` 或管理员显式手动补跑导致多条运行处于 `queued` 态，`/v1/runner/poll` 抢占租约时在事务内校验该 `job_id` 当前在途运行数（`status IN ('leased', 'running', 'awaiting_approval', 'awaiting_takeover')`）严格小于 `max_concurrency`（PostgreSQL 下按 `job_id` 加事务级 advisory lock 防止并发超发），保证同一任务不会突破并发上限或挤占全部 Worker 槽位。

### 4.2 Migration 29（阶段二：个人偏好同步与托管 Web 实例）

```sql
CREATE TABLE IF NOT EXISTS user_preferences (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  manual_plugins_json TEXT NOT NULL DEFAULT '[]',
  default_model_json TEXT,
  ui_prefs_json TEXT NOT NULL DEFAULT '{}',
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS web_workspaces (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_id TEXT,
  status TEXT NOT NULL,                        -- 'starting' | 'running' | 'sleeping' | 'error'
  volume_ref TEXT NOT NULL,
  disk_quota_bytes BIGINT NOT NULL,
  internal_endpoint TEXT,
  last_active_at BIGINT,
  started_at BIGINT,
  stopped_at BIGINT,
  updated_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS web_workspaces_user ON web_workspaces (tenant_id, user_id);
```

### 4.3 Migration 30（阶段三：远程审批与人工接管）

```sql
CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT,
  user_id TEXT NOT NULL,
  device_id TEXT,
  runner_id TEXT,
  kind TEXT NOT NULL,                          -- 'tool_approval' | 'user_question' | 'desktop_takeover'
  tool_name TEXT,
  reason TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  screenshot_sha256 TEXT,                      -- 指向 artifact_blobs
  status TEXT NOT NULL,                        -- 'pending' | 'approved' | 'denied' | 'answered' | 'expired' | 'cancelled'
  decision_json TEXT,
  decided_by TEXT,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  decided_at BIGINT
);
CREATE INDEX IF NOT EXISTS approval_requests_tenant_status
  ON approval_requests (tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS approval_requests_user_status
  ON approval_requests (tenant_id, user_id, status);
CREATE INDEX IF NOT EXISTS approval_requests_screenshot
  ON approval_requests (tenant_id, screenshot_sha256);
```

### 4.4 协议版本与新增接口规划

| 协议版本 | 对应阶段 | `DesiredState` / `ProfileSpec` 扩展 | 新增服务端 API 路由 |
|---|---|---|---|
| `PROTOCOL_VERSION = 10` | 阶段一 | `DesiredState.telemetry`（上报端点与批量策略） | `/v1/runner/register`、`/v1/runner/poll`、`/v1/runner/runs/:id/heartbeat`、`/v1/runner/runs/:id/events`、`/v1/runner/runs/:id/artifacts`、`/v1/artifacts/:id`、`/admin/api/service-accounts/*`、`/admin/api/runners/*`、`/admin/api/schedules/*`、`/admin/api/runs/*` |
| `PROTOCOL_VERSION = 11` | 阶段二 | `DesiredState.preferences`（手动插件、默认模型与 UI 偏好快照） | `/v1/auth/device-code`、`/v1/preferences`、`/app/:workspaceId/*`（托管 Web 实例认证反向代理入口） |
| `PROTOCOL_VERSION = 12` | 阶段三 | `DesiredState.cua.mode`（`'disabled' \| 'approval-required' \| 'enabled'`）、`ProfileSpec.schedule`（个人定时任务授权开关） | `/v1/approvals/*`、`/v1/approvals/:id/screenshot`、`/admin/api/approvals/*`、`/v1/computer-nodes/:id/vnc`（云端虚拟桌面鉴权 WebSocket 代理） |

**向后兼容裁剪规则（`ComposeCapabilities`）**：

- 客户端 `packages/protocol/src/desired-state.ts` 对顶层与 `cua` 子对象均执行 `onlyKeys` 闭世界校验。`apps/server/src/compose.ts` 对 `protocol < 10` 剥离 `telemetry`；对 `protocol < 11` 剥离 `preferences`；对 `protocol < 12` 剥离 `cua.mode` 并将 `'disabled'` 降级映射为 `{ disabled: true }`。
- `ProfileSpec.schedule` 在 `packages/protocol/src/profile.ts` 的 `validateProfileSpec()` 中参照 `knowledgeLibrary` 单独解构校验，作为服务端合成开关决定是否启用个人定时任务插件。

---

## 5. 仓库包结构、分阶段交付计划与测试策略

### 5.1 新增工作区包与部署镜像规划

| 路径 | 类型 | 所属阶段 | 主要职责 |
|---|---|---|---|
| `packages/runtime-reconciler` | 纯 Node 库 | 阶段一 | 多 Profile 期望状态对账、凭据过滤覆盖、插件 `- insert:` 注入与 YAML `!js` 策略解析 |
| `packages/runner` | 纯 Node CLI / 服务 | 阶段一 | 节点注册、心跳、任务拉取、无密钥环凭据密封、父进程本地控制桥与 `dsh` 子进程监护 |
| `packages/run-telemetry-plugin` | Cordis Host 插件 | 阶段一 | 直接监听会话事件流、`'session-telemetry/record'` 脱敏瀑布、本地磁盘队列与 `artifact_blobs` 交付物上传 |
| `packages/workbench-plugin` | Cordis Host+Client 插件 | 阶段二 | 重构 `src/workbench-plugin` 为双端 Typert 插件，Host 经本地控制桥访问父进程 |
| `packages/auth-enterprise-plugin` | Cordis Host 插件 | 阶段二 | 对接 `'connection.authentication'`、`'webserver/request'` 与 `ctx.deviceHub`，支持 CLI OAuth 与反向代理票据 |
| `packages/orchestrator` | 独立最小权限代理服务 | 阶段二 | 隔离容器运行时特权，按白名单镜像、网络、卷配额与可配置 OCI Runtime（`runc` / `runsc`）启停单用户 Web 与虚拟桌面容器 |
| `packages/schedule-sync-plugin` | Cordis Host 插件 | 阶段二 / 三 | 对接 `ctx.schedule.catalog()` 与 `edit()`，同步 7 类定时任务与投递回执至管理台 |
| `packages/remote-approval-plugin` | Cordis Host 插件 | 阶段三 | 挂载 `'approval/request'` 与 `'user-questions/request'` 瀑布，提供 `request_human_takeover` 工具与合规指令注入 |
| `deploy/Dockerfile.runner` | 容器镜像 | 阶段一 | 基于应用 7 份 `upstream-patches/` 的 `dsh` 构建产物打包（配独立 `deploy/Dockerfile.runner.dockerignore`），锁定安装 `Python 3.12`（`requirements.lock`）与 Node 办公依赖（`package.json` + `pnpm-lock.yaml`，配置 `NODE_PATH`） |
| `deploy/Dockerfile.virtual-desktop` | 容器镜像 | 阶段三 | 基于 `Dockerfile.runner` 运行 `profiles/web`，叠加 Xvfb、轻量窗口管理器、Chromium、LibreOffice、预装 `@deepseek-ai/dsh-experimental-computer-use-cua-driver-mcp` 与仅绑定 `127.0.0.1` 的 X11VNC/websockify |

**镜像构建说明**：公有 npm 包 `@deepseek-ai/dsh` 不含本仓 `upstream-patches/02-plugin-manager-and-recovery-enterprise-guard.patch`，`deploy/Dockerfile.runner` 必须基于应用本仓补丁后的构建产物构建（构建期兼容无 `.git/modules` 环境校验补丁）。CI 预构建并发布官方 `dsmatrix-runner` 镜像供 `deploy/docker-compose.yml` 默认拉取。

### 5.2 分阶段交付清单与验收条件

| 阶段 | 交付范围 | 验收条件 |
|---|---|---|
| **阶段一：定时调度与无头执行链路** | 1. Migration 28 与 `PROTOCOL_VERSION = 10`（含 `runners`、`artifact_blobs`、`kb_run_tokens`、`proxy_keys` 运行级交集收窄列、`scheduled_jobs` 并发上限与重叠策略、以及服务账号全链路过滤）；<br>2. 管理台服务账号、Runner 令牌、定时任务（含模型/MCP/知识空间收窄与 `max_concurrency` 配置）与运行记录视图；<br>3. `packages/runtime-reconciler`、`packages/runner`、`packages/run-telemetry-plugin`；<br>4. `deploy/Dockerfile.runner`（含 Python + Node 双栈办公依赖）并合入 `deploy/docker-compose.yml`；<br>5. 交付物上传至 `artifact_blobs`（可选按日期/`run_id` 前缀发布至知识空间）与 `on_failure` IM 告警。 | 无桌面客户端在线时，管理台创建绑定服务账号的 Cron 任务，隔离的 `dsmatrix-runner` 容器经 `runners` 表拉取任务并执行带 `- insert:` MCP/`present`/办公插件的 `dsh --profile headless`，模型与 MCP 调用按 `run_id` 精确归因至 `task_runs` 并计入服务账号额度；共用同一服务账号的多任务受 `allowed_models_json` / `allowed_mcp_ids_json` / `allowed_kb_space_ids_json` 双层交集拦截，无 MCP 任务无法在执行面或直连网关越权调用同账号下其他 MCP；达到 `max_concurrency` 时按 `overlap_policy` 准确跳过或排队；超时终止经 `SIGTERM` 排空后正确标记 `timed_out`；运行交付物在知识库 1 小时 GC 后仍可鉴权下载。 |
| **阶段二（2.1）：无桌面服务器 Web CLI** | 1. Migration 29 中 `user_preferences` 与 `PROTOCOL_VERSION = 11`；<br>2. 设备码登录流（`/v1/auth/device-code`）与 Linux 无密钥环凭据密封；<br>3. `packages/workbench-plugin`（经父进程控制桥通讯）、`packages/auth-enterprise-plugin`；<br>4. 桌面客户端接入 `user_preferences` 同步。 | 在无 GUI Linux 服务器执行 `dsmatrix login` 与 `dsmatrix web` 后，通过浏览器完成企业身份验证进入官方 Web UI 与原生「企业工作台」；并发操作订阅切换与刷新令牌时不触发 `session.refresh_reused`；同一账号桌面端与 Web 端配置实时收敛。 |
| **阶段二（2.2）：中心化按需托管 Web 平台** | 1. Migration 29 中 `web_workspaces` 与 `packages/orchestrator` 最小权限编排代理（支持 `DSMATRIX_CONTAINER_RUNTIME` 配置 `runc` / `runsc`）；<br>2. `/app/:workspaceId/*` 认证反向代理（满足 6 项路径、头、Cookie 与监听约束）；<br>3. 单用户持久卷配额、静默超时 Scale-to-Zero 回收及休眠工作区定时/IM 主动唤醒联动；<br>4. 挂载 `packages/schedule-sync-plugin` 同步全部 7 类个人定时任务及 `next_run_at`。 | 管理服务端不挂载 `docker.sock`，员工经 SSO 登录后自动拉起隔离的 `dsh --profile web` 容器（支持切换 `runsc` 运行时校验）并挂载配额持久卷；子路径访问、WebSocket 长连接与同域多用户 Cookie 均隔离正常；闲置超期停止容器保留磁盘数据，重新访问可恢复进入工作区；工作区处于 `sleeping` 休眠态时，服务端依据 `personal_synced` 的 `next_run_at` 与外部 IM 事件自动唤醒容器并完成定时任务投递。 |
| **阶段三：自主电脑节点与人工审批接管** | 1. Migration 30 与 `PROTOCOL_VERSION = 12`（含 `cua.mode` 兼容裁剪）；<br>2. `deploy/Dockerfile.virtual-desktop`（`profiles/web` + `cua-driver-mcp`）与鉴权审计 noVNC 代理；<br>3. 桌面客户端「专职执行节点模式」与日常办公机保护策略；<br>4. `packages/remote-approval-plugin` 与 Web/IM 带截图审批卡片。 | 用户向云端 Linux 虚拟桌面容器或绑定的 Windows/macOS 主机下发多步骤任务或例行任务，关闭网页后云端节点持续执行；高危工具与原生 CUA 权限确认挂起并在 Web/IM 推送带参数及截图的审批卡片；遇到登录或图形验证码时模型调用 `request_human_takeover` 进入 `awaiting_takeover`，经鉴权 noVNC 人工完成后恢复执行并强制断开画面流、落盘审计记录。 |

### 5.3 自动化测试与上游升级门禁

测试遵循仓库既有集成测试规范，禁用 Mock，统一启动真实辅助服务与真实 Loader 树：

1. **上游 Cordis 服务契约集成检查（`scripts/check-upstream-cordis-seams.mjs`）**：在真实 `upstream/deepseek-harness` Loader 树上挂载上述全部 `@dsmatrix/*-plugin` 包，实际校验 `ctx.typert.register`、`'connection.authentication'`、`ctx.deviceHub.bindLogin`、`'session-telemetry/record'`、`ctx.schedule.catalog/edit`、`'approval/request'`、`'user-questions/request'`、`request_human_takeover` 工具注册与 `ctx.tools.guard` 运行时交互契约。每次更新上游子模块提交时作为必过门禁执行。
2. **架构边界静态检查（扩展 `scripts/check-architecture-boundaries.mjs`）**：将新增 `packages/*` 纳入扫描范围，强制校验纯 Node 模块零 `electron` 引用、Client 模块零 `node:*` 引用、Host 模块零 `@deepseek-ai/*` 与 `zod` 静态导入，以及 `upstream-patches/` 目标文件与行数预算未变动。
3. **文档驱动端到端（E2E）验收**：
   - 阶段一：启动真实 PostgreSQL、`apps/server` 与 `dsmatrix-runner`，验证：① 服务账号在认证、目录同步、`recover-admin`、`member_default` 配额与 `distribution = 'everyone'` 资源继承中的隔离行为；② 并发 Worker `read_committed` 抢占、`lease_token` 防覆写及 `max_concurrency` / `overlap_policy`（`'skip'` 与 `'queue'`）并发门控；③ 共用服务账号场景下的双层权限交集收窄（配置 `allowed_mcp_ids_json = '[]'` 与锁定单模型的任务，不仅在运行级 `DesiredState` 中被剥离其他 MCP/模型，即使在容器内持 `sk-dsmatrix-*` 直连 `/llm/v1` 或 `/mcp/<other>` 仍被网关返回 `400 model_not_allowed` / `403 mcp_not_allowed` 并记入 `run_id` 审计，`kb_run_tokens` 越权访问其他空间返回 `403`）；④ `headless` 下 `- insert:` 的 MCP 与 `present` 正常执行、`task_runs` 按 `run_id` 精确统计、`SIGTERM` 超时准确标记 `timed_out`；⑤ `task_run_events` 同时兼容 `ledger` 与无序号 `ops` 记录；⑥ 知识库 `runRetention` GC 跑完后 `artifact_blobs` 仍可鉴权下载。
   - 阶段二：启动真实 `dsmatrix web` 容器与桌面端协调器，验证无密钥环凭据密封、父子进程控制桥并发订阅切换不触发 Refresh Token 重放熔断、`/app/:workspaceId/*` 6 项反向代理约束（含 `308` 跳转、Cookie `Path` 隔离与 WebSocket 联通）、`user_preferences` 跨端收敛、`packages/orchestrator` 的 `DSMATRIX_CONTAINER_RUNTIME`（`runc` / `runsc`）透传，以及 `web_workspaces` 进入 `sleeping` 态后服务端按 `personal_synced` 的 `next_run_at` 自动唤醒容器并完成定时任务投递。
   - 阶段三：在真实 `Dockerfile.virtual-desktop` 容器中运行多步骤任务，验证 Linux 下无 `cuaEnabled` 激活 `cua-driver-mcp`、GUI 互斥队列、挂起期间心跳保活不触发重跑、双瀑布审批与 `request_human_takeover` 接管期间 noVNC WebSocket 鉴权开闭与审计落库。

---

## 6. 前提条件、安全边界与工程风险

1. **上游 `dsh web` 单进程单用户隔离、容器内核边界与休眠唤醒边界**：`@deepseek-ai/dsh-web-app` 单进程绑定单一 `$DSH_HOME` 并持有宿主机进程级文件与命令执行权限，多用户共享中心化 Web 入口时必须按用户分配独立容器与持久卷；容器编排须通过独立最小权限代理（`packages/orchestrator`）或 Kubernetes API 执行，禁止向持有 `DSMATRIX_SERVER_SECRET` 的管理服务端挂载 `/var/run/docker.sock`；持久卷硬配额依赖底层 XFS `pquota` 或 Kubernetes PVC 容量限制。多员工共享宿主机运行默认 `runc` 容器时共用宿主机 Linux 内核，生产环境建议配置 `DSMATRIX_CONTAINER_RUNTIME=runsc`（`gVisor`）降低不可信代码与 Prompt Injection 带来的内核逃逸风险。容器进入 `sleeping` 态后进程内计时器与直连 IM 连接停止，休眠态个人定时任务与外部消息唤醒依赖管理服务端统一调度器及控制面事件入口。
2. **Linux 双栈办公运行时与无密钥环凭据密封**：既有离线运行时包（[ADR-0010](adr/0010-agent-runtime-pack.md)）仅覆盖 `win-x64` 与 `mac-arm64`。Linux 服务端与虚拟桌面容器镜像必须在构建阶段锁定安装 `Python 3.12`（`runtime-packs/agent/requirements.lock`）以及办公 Node 依赖（`runtime-packs/agent/package.json` 与 `pnpm-lock.yaml`，配置 `NODE_PATH`）。无图形桌面 Linux 环境缺少 OS 密钥环，服务端/容器节点须通过外部注入主密钥或 `systemd-creds` 密封凭据，运行级短期凭据仅保留在内存与 `0600` 临时目录。
3. **GUI 并发互斥、强制人工接管与 noVNC 审计边界**：单个图形桌面同一时刻仅允许单一 CUA 会话操控焦点窗口，由节点调度器实施串行队列控制；由于上游 `computer-use.md` 默认允许模型直接操作图形验证码，企业插件必须通过高优先级系统提示与 `request_human_takeover` 显式工具强制覆盖，遇验证码、双因素认证或登录挑战立即挂起至 `awaiting_takeover` 交由人工完成；noVNC 代理仅在接管窗口期内对授权操作人开放并全程写入哈希链审计，禁止将第三方系统明文凭据写入对话上下文。
4. **双 CAS 存储池生命周期隔离**：运行交付物及审批截图存储于 `artifact_blobs` 并随运行记录保留周期清理，企业知识文档存储于 `kb_blobs` 并受 `kb_storage_quota_bytes` 与 1 小时孤儿 GC 管控；两者仅在显式配置“归档至知识空间”时发生受控复制登记，避免跨业务清理误删。
5. **鸭子类型服务契约漂移风险**：各 `@dsmatrix/*-plugin` 包通过运行时鸭子类型调用上游 Cordis 服务以维持零编译期耦合，上游接口签名变更在 TypeScript 编译阶段无法检出，须依赖 `scripts/check-upstream-cordis-seams.mjs` 在每次上游子模块升级时自动阻断不兼容变更。
6. **上游实验包演进波动**：`cua-driver-mcp`、`browser-use-*`、`exec-host`、`im`、`webhook`、`liveshare` 在上游位于 `packages/experimental/` 目录。所有实验包挂载参数须统一收敛在 `@dsmatrix/runtime-reconciler` 单一映射模块内，上游实验包晋升或调整配置键时仅在该模块内完成适配。
