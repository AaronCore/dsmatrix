# 统一执行节点、Web 工作台与自主任务调度技术设计

- 日期：2026-12-20
- 状态：规划定稿
- 基线协议版本：`PROTOCOL_VERSION = 9`（当前最新迁移为 `Migration 26`）
- 关联文档：[ADR-0002](adr/0002-desired-state-reconciliation.md)、[ADR-0003](adr/0003-signatures-and-device-proof.md)、[ADR-0004](adr/0004-hard-and-soft-controls.md)、[ADR-0005](adr/0005-portable-storage-tenant-id.md)、[ADR-0010](adr/0010-agent-runtime-pack.md)、[enterprise-knowledge-base-design.md](enterprise-knowledge-base-design.md)、[user-requirements-2026-12-18.md](user-requirements-2026-12-18.md)

---

## 1. 背景、需求范围与架构原则

### 1.1 目标场景

本设计统一覆盖三类企业落地场景：

1. **服务端定时调度与无头批处理**：由管理服务端按计划触发 `dsh --profile headless` 执行无人值守任务，归档交付文件，并在管理控制台提供完整步骤日志、耗时、额度消耗与工具拦截记录。
2. **Web 工作台登录与跨端配置共用**：支持无图形桌面 Linux 服务器及普通浏览器用户登录使用企业工作台，同一成员在桌面客户端与 Web 工作台共用场景包与个人偏好配置。
3. **持久化虚拟电脑与真实电脑自主执行**：在云端持久化 Linux 虚拟桌面容器或企业授权物理主机上持续运行多步骤任务与例行任务，支持浏览器自动化、桌面 GUI 操作、关键操作人工审批以及第三方系统登录或验证码挑战的人工接管。

### 1.2 架构原则

1. **零新增上游源码补丁**：保持 `upstream/deepseek-harness` 只读子模块策略（`upstream-patches/` 新增补丁数为 0）。`headless`、`web`、`sdk` 运行模式统一通过上游 CLI 原生支持的 `dsh --profile <headless|web|sdk> --patch <locked-overlay.yml>` 与 ``$DSH_HOME/profiles/<name>/cordis.patch.yml`` 启动与配置。
2. **全量 Cordis 插件化与零静态依赖**：所有运行期扩展封装为独立 Cordis 插件包（`packages/*-plugin`），遵循 `@dsmatrix/plugin-knowledge` 已验证的架构范式，通过运行时鸭子类型访问 `ctx` 服务，禁止静态导入 `@deepseek-ai/*` 或 `zod`，由 `scripts/check-architecture-boundaries.mjs` 静态门禁检查。
3. **控制面与执行面物理隔离**：管理服务端（`apps/server`）负责认证鉴权、期望状态合成、模型与 MCP 代理计量、任务队列调度、审批状态流转与审计存储；包含 `bash`、Python 与 CUA 的任务统一在独立进程或容器中的节点引导进程（`dsmatrix-runner`）内以单向出站拉取（Pull-based）模式执行。
4. **用户配置与执行节点身份分离**：配置按成员（`user_id`）聚合组织/部门/个人场景包与个人偏好；网关密钥与在线状态按执行节点（`device_id` 与 `device_kind`）独立签发与统计，确保后台无头任务或 Web 实例与桌面客户端并行工作且互不触发并发桌面设备驱逐。
5. **三阶段同构演进**：阶段一沉淀的通用协调器（`@dsmatrix/runtime-reconciler`）、薄引导宿主（`@dsmatrix/runner`）与遥测插件（`@dsmatrix/plugin-run-telemetry`）构成阶段二单用户 Web 容器基础镜像；阶段二的持久容器与企业认证插件叠加 CUA/浏览器组合包与远程审批插件演进为阶段三自主电脑节点。

### 1.3 总体架构

```mermaid
flowchart TB
  subgraph CP["控制平面 (apps/server + apps/console)"]
    AUTH["统一认证 (SSO / OIDC / 账号密码 / 设备码)"]
    CFG["期望状态合成 (场景包 + 个人偏好层)"]
    SCHED["调度与编排 (Cron 队列 / TaskRun 账本 / 审批中心)"]
    GW["模型与 MCP 代理网关 (额度计量 + 链式审计)"]
    DB["PostgreSQL / SQLite 与内容寻址存储 (CAS)"]
    AUTH --> CFG
    CFG --> DB
    SCHED --> DB
    GW --> DB
  end

  subgraph EP["执行平面 (共享 @dsmatrix/runtime-reconciler 与 Cordis 插件)"]
    N1["桌面客户端 (Electron + profiles/desktop)"]
    N2["无头执行节点 (dsmatrix-runner + profiles/headless)"]
    N3["Web 工作台实例 (dsmatrix-runner + profiles/web)"]
    N4["自主电脑节点 (虚拟桌面容器或授权物理机 + profiles/sdk)"]
  end

  subgraph PLUG["标准 Cordis 插件层 (零 @deepseek-ai/* 静态导入)"]
    P1["@dsmatrix/plugin-workbench"]
    P2["@dsmatrix/plugin-auth-enterprise"]
    P3["@dsmatrix/plugin-run-telemetry"]
    P4["@dsmatrix/plugin-schedule-sync"]
    P5["@dsmatrix/plugin-remote-approval"]
    P6["@dsmatrix/plugin-knowledge"]
  end

  CFG -->|"签名 DesiredState + 单节点密钥"| EP
  SCHED <-->|"出站拉取任务 / 回传事件与交付物"| N2
  SCHED <-->|"审批请求 / 人工结果 / 远程桌面代理"| N4
  EP -->|"sk-dsmatrix-* 调用"| GW
  EP --- PLUG
```

---

## 2. 上游能力复用与 Cordis 插件矩阵设计

### 2.1 上游能力复用映射

| 能力域 | 上游已有包与服务接口 | DSMatrix 模块或插件包 | 职责划分 |
|---|---|---|---|
| 多 Profile 期望状态对账 | `dsh --patch` 与 `cordis.patch.yml` 热加载机制 | `@dsmatrix/runtime-reconciler` | 将 `DesiredState` 参数化写入指定 Profile 目录、托管凭据与锁定策略覆盖文件 |
| 节点生命周期与子进程监护 | `apps/cli` (`dsh --profile <name>`) | `@dsmatrix/runner` | 完成节点注册、心跳、任务拉取、对账触发与 `dsh` 子进程拉起监控 |
| 跨桌面/Web 企业工作台 | `@deepseek-ai/dsh-typert` (`ctx.typert`)、`@deepseek-ai/dsh-api-gateway` (`ctx.remote`)、`ctx.slots` | `@dsmatrix/plugin-workbench` | 提供品牌白标、场景包状态、自选 Skill/MCP/插件订阅、投稿与额度查询的双端接口与界面 |
| Web 登录认证与设备登记 | `ctx.connection.authentication`、`ctx.deviceHub`、`ctx.webServer` | `@dsmatrix/plugin-auth-enterprise` | 校验本机 OAuth 会话 Cookie 或反向代理签名票据，并将浏览器连接登记至 `deviceHub` |
| 运行记录采集与交付物归档 | `@deepseek-ai/dsh-session-telemetry` (`ctx.sessionTelemetry`)、`@deepseek-ai/dsh-tool-present` | `@dsmatrix/plugin-run-telemetry` | 脱敏采集会话事件流、管理本地磁盘重传队列并提取上传显式交付文件 |
| 定时任务管理与跨端汇总 | `@deepseek-ai/dsh-schedule` (`ctx.schedule`)、`tool-schedule`、`ui-schedule` | `@dsmatrix/plugin-schedule-sync` | 常驻节点启用原生定时任务并同步至管理台；支持管理台远程暂停与审计 |
| 高危动作审批与人工接管 | `@deepseek-ai/dsh-user-approval` (`ctx.approval`)、`@deepseek-ai/dsh-user-questions` (`ctx.userQuestions`) | `@dsmatrix/plugin-remote-approval` | 拦截待审批工具与提问，挂起当前轮次并推送至服务端，按人工决策恢复执行 |
| 虚拟/物理电脑与浏览器操作 | `packages/computer-use/*`、`experimental/computer-use-cua-driver-mcp`、`experimental/browser-use-*` | 由 `@dsmatrix/runtime-reconciler` 按策略装配 | 物理机启用原生 CUA；Linux 虚拟桌面容器启用 `cua-driver-mcp` 与 Playwright/DevTools MCP |
| 跨业务服务器沙箱执行 | `@deepseek-ai/dsh-exec-host`、`exec-host-ssh` | 由 `@dsmatrix/runtime-reconciler` 按白名单装配 | 允许授权节点经 SSH 连接远端目标主机守护进程执行工具函数 |
| 跨端实时观摩与 IM/Webhook | `@deepseek-ai/dsh-api-remote-access` (`ctx.remoteAccess`)、`experimental/liveshare`、`experimental/im`、`experimental/webhook` | 按场景包按需启用并扩展钉钉/企微适配器 | 基于多 Peer 权限裁剪提供观摩与干预能力，复用组织 IM 凭据接入外部触发事件 |

### 2.2 模块与插件契约

#### 1. `@dsmatrix/runtime-reconciler`（`packages/runtime-reconciler`）

由 `src/pro/enterprise/reconcile.ts`、`src/pro/enterprise/plugin-sync.ts` 与 `src/pro/enterprise/policy-plugin.ts` 抽离而成，保持零 Electron 依赖，供桌面主进程与 `@dsmatrix/runner` 共用。

- 将原固定常量 `DESKTOP_PROFILE` 参数化为显式入参 `targetProfile: 'desktop' | 'headless' | 'web' | 'sdk'`。
- 针对 `targetProfile === 'headless'`，在受管覆盖文件中额外写入 `credentials: { disabled: false }` 与 `authorization: { disabled: false }`，恢复上游 `headless` Profile 默认关闭的托管凭据读取能力，确保节点网关密钥与 ``${credential:MCP_*}`` 模板正常解析。
- 按场景包配置统一生成 `dsmatrix-policy`、知识库插件、工作台插件、认证插件、遥测插件、调度同步插件、远程审批插件以及 CUA/浏览器/`exec-host` 条目。
- 写入 `DSH_DESKTOP_PLUGIN_POLICY` HMAC 签名缓存环境变量，使既有补丁 `02-plugin-manager-and-recovery-enterprise-guard.patch` 对 `headless`、`web`、`sdk` 模式同步生效。

#### 2. `@dsmatrix/runner`（`packages/runner`）

薄启动引导器仅承担三项职责：

1. 使用节点凭据（`runner_tokens` 注册令牌交换后的节点密钥）向管理服务端维持心跳、拉取签名 `DesiredState` 及待执行的 `TaskRun` 载荷。
2. 调用 `@dsmatrix/runtime-reconciler` 将目标配置、受管凭据与插件条目幂等对账至指定 `DSH_HOME`。
3. 拉起并监护官方 `dsh --profile <target> --patch <enterprise-locked.patch.yml>` 子进程，处理超时终止、退出码上报与磁盘工作目录回收。

#### 3. `@dsmatrix/plugin-workbench`（`packages/workbench-plugin`）

自 `src/workbench-plugin` 重构迁移，对齐 `packages/knowledge-plugin` 的 `src/host`、`src/client`、`src/shared` 目录结构。

- **Host 侧**：通过 `ctx.typert.register` 注册 `dsmatrixWorkbench` 远程服务，提供场景包摘要查询、自选 Skill/MCP/手动插件订阅、员工 Skill 投稿、额度快照读取及 `user_preferences` 同步方法。
- **Client 侧**：通过 `ctx.remote.$mount` 绑定远程服务，在桌面端与纯浏览器 `dsh --profile web` 中呈现一致的「企业工作台」与品牌白标。系统托盘开关、钥匙串权限探测与桌面安装包更新功能通过特性检测按需调用可选的 `window.desktop`。

#### 4. `@dsmatrix/plugin-auth-enterprise`（`packages/auth-enterprise-plugin`）

注入 `connection`、`webServer`、`deviceHub`，向 `ctx.connection.authentication` 注册企业认证提供方。

- **自托管 CLI 模式**：通过 `dsmatrix login` 完成设备码或登录链接授权后签发绑定监听 authority 的签名会话 Cookie。
- **中心化托管网关模式**：校验管理服务端反向代理注入的短期 HMAC 签名身份票据，确认 `user_id`、`workspace_id` 与有效期均合法后放行请求并签发会话 Cookie。
- 验证通过后调用 `ctx.deviceHub.bindLogin` 登记浏览器设备与客户端展示信息，与桌面客户端共享统一在线状态模型。

#### 5. `@dsmatrix/plugin-run-telemetry`（`packages/run-telemetry-plugin`）

实现上游 `@deepseek-ai/dsh-session-telemetry` 规定的 `SessionTelemetryBackend` 契约（`emit`、`flush`、`shutdown`），并挂载 `sessionTelemetry/record` 瀑布监听器对敏感凭据与令牌进行外发脱敏。

- **可靠性机制**：使用 `<dshHome>/.dsmatrix-telemetry-spool/` 本地追加文件队列缓存待发送批次，在轮次结束 `flush()` 与进程退出 `shutdown()` 阶段完成排空与退避重试；服务端按 `(tenant_id, dsh_session_id, format_version, seq)` 唯一约束幂等入库。
- **交付物捕获**：识别会话事件流中由上游 `@deepseek-ai/dsh-tool-present` 产生的 `PresentedFile` 记录，在轮次结束时复用 `packages/knowledge-plugin` 的真实路径围栏与敏感文件过滤规则校验后，流式上传至服务端内容寻址存储（CAS）。

#### 6. `@dsmatrix/plugin-schedule-sync`（`packages/schedule-sync-plugin`）

在常驻 `web` 与 `computer-node` 节点上启用上游 `@deepseek-ai/dsh-schedule`、`@deepseek-ai/dsh-tool-schedule` 与 `@deepseek-ai/dsh-client-ui-schedule`。

- 监听 `schedule/changed` 事件，读取 `ctx.schedule.list()` 与最近投递回执，增量同步至管理服务端 `scheduled_jobs`（标记 `source_kind = 'personal_synced'`）。
- 收到管理员在管理控制台发起的紧急停用指令时，调用 `ctx.schedule.edit` 暂停对应本地任务并回写审计状态。

#### 7. `@dsmatrix/plugin-remote-approval`（`packages/remote-approval-plugin`）

注册上游 `@deepseek-ai/dsh-user-approval` 的 `approval/request` 瀑布应答器与 `@deepseek-ai/dsh-user-questions` 的 `ctx.userQuestions` 应答器。

- 工具调用触发审批或模型发起提问时，插件采集操作详情（以及桌面/浏览器节点附带的当前窗口截图附件），向管理服务端创建 `approval_requests` 记录，并经长轮询等待人工决定。
- 收到批准或拒绝后回调恢复上游挂起的轮次；请求超时、网络失联或节点下线时按 fail-closed 策略返回 `unavailable`。

---

## 3. 核心业务决策与运行机制

### 3.1 服务账号与定时任务分级治理

1. **组织级定时任务绑定服务账号**：在 `users` 表引入 `account_kind = 'service'`，代表非自然人执行身份。服务账号禁止交互式密码登录，必须绑定在职责任人（`owner_user_id`），独立分配场景包、最小化工具策略与周期预算额度，使生产定时作业生命周期与员工入离职变动解耦。
2. **个人定时任务复用上游调度器**：员工个人日常提醒与例行脚本通过场景包开关放行上游 `@deepseek-ai/dsh-schedule`，由 `@dsmatrix/plugin-schedule-sync` 汇总至管理控制台统一展示、审计与紧急停用。

### 3.2 出站拉取式 Worker 池、产物归档与告警策略

1. **隔离部署拓扑**：`deploy/docker-compose.yml` 默认新增独立的 `dsmatrix-runner` 服务容器，仅持有节点级接入凭据与模型/MCP 网关地址，与持有 `DSMATRIX_SERVER_SECRET` 及数据库凭据的 `apps/server` 物理隔离。
2. **自定义内网 Worker 接入**：业务部门可在自有 Linux 服务器上运行 `dsmatrix-runner` 并配置标签（`runner_labels`，例如 `["finance-intranet", "gpu"]`），通过一次性注册令牌单向出站连接管理服务端领取对应标签的定时任务，无需在业务服务器开放入站端口。
3. **产物归档与通知规则**：`present` 工具声明的最终交付文件统一上传至服务端 CAS，支持在任务定义中配置自动发布至指定企业知识空间（`kb_spaces`）目录并复用文件夹权限；飞书/钉钉/企业微信通知默认采用 `on_failure` 策略（仅执行失败、超时或触发工具拦截时告警），按任务可选切换为 `always`（附加完成摘要与交付物下载链接）。

### 3.3 Web 工作台两步同构演进

- **步骤 2.1（Linux 无桌面服务端 CLI）**：发布 Linux 版 `dsmatrix` CLI，支持在无 GUI 的服务器上执行 `dsmatrix login`（设备码或浏览器授权链接接入）与 `dsmatrix web`（启动受 `@dsmatrix/runtime-reconciler` 与 `@dsmatrix/plugin-auth-enterprise` 托管的 `dsh --profile web` 实例）。
- **步骤 2.2（中心化按需容器托管网关）**：在管理服务端外层增加容器编排适配器与反向代理入口（`/app/*`）。员工通过 SSO 登录后，服务端按用户动态拉起同一套单用户 `dsmatrix web` 容器镜像并挂载配额默认 `2–5 GiB` 的持久化磁盘卷；反向代理向容器透明注入企业认证票据；实例连续静默超时后自动停止容器并保留持久化磁盘卷，下次登录时按需重建唤醒（Scale-to-Zero）。

### 3.4 跨端共用数据三层边界

1. **配置层实时同步**：企业下发场景包与成员个人偏好跨桌面客户端与 Web 工作台保持一致，涵盖既有 `skill_subscriptions`、`mcp_subscriptions`、`kb_subscriptions` 及新增 `user_preferences`（手动插件订阅、默认模型与推理等级）。
2. **文件层显式共享**：跨端流转的输入材料与产出文件统一通过 `@dsmatrix/plugin-knowledge` 企业知识空间存储与分发，复用既有 CAS 去重与目录级权限体系。
3. **会话层就地访问**：携带本地 `workingDirectory` 与 Git 状态的交互会话固定驻留在创建节点，用户从其他设备继续查看或追加指令时直接经 Web 路由访问原执行节点；跨节点运行历史与步骤检索统一查询管理服务端的 `task_runs` 与 `task_run_events` 账本。

### 3.5 自主电脑节点双形态与桌面接管合规设计

1. **云端标准 Linux 虚拟桌面容器**：统一维护单套基础镜像（推荐单实例 `1–2 vCPU / 2–4 GiB RAM`），内置 Ubuntu、Xvfb、轻量窗口管理器、持久化 Chromium Profile、LibreOffice、Python 3.12 办公依赖、X11VNC/websockify 以及 `@dsmatrix/runner`。
2. **存量 Windows/macOS 主机接入**：对于依赖 Windows 或 macOS 原生客户端软件的业务场景，在企业闲置物理机或已有云桌面虚拟机上安装 DSMatrix 客户端并开启「专职执行节点模式」，沿用宿主原有内网权限与办公材料，调用上游 `cua-windows` / `cua-macos`。若在员工日常办公电脑启用远程任务执行，强制使用 `approval-required` 策略、启用上游 `cua-animations` 受控窗口边框提示，并提供本地全局快捷键一键中断执行。
3. **GUI 串行互斥与人工介入通道**：
   - 每个图形桌面节点同一时刻仅允许执行单个 CUA 任务，其余任务进入该节点的 FIFO 串行队列。
   - **业务风险审批**：涉及外发消息、文件删除、表单提交等敏感工具调用时，由 `@dsmatrix/plugin-remote-approval` 生成带现场截图的审批单，推送至 Web 工作台与企业 IM 审批卡片，一键批准或拒绝后恢复执行。
   - **登录与验证码人工接管**：目标站点或业务系统触发账号登录、扫码或人机验证时，Agent 立即暂停并将运行状态置为 `awaiting_takeover`。云端 Linux 虚拟桌面容器按需启动受服务端鉴权保护的 HTML5 noVNC WebSocket 代理流，用户直接在浏览器画面内手动完成登录或验证，会话态落盘保留在持久卷中，任务恢复后立即关闭 noVNC 流；真实物理电脑节点仅回传只读步骤截图并通知机主在本地或企业既有堡垒机完成后点击恢复，客户端与服务端均不提供物理机反向键鼠远控注入功能。

---

## 4. 数据模型迁移与协议扩展

数据库迁移严格遵循 [ADR-0005](adr/0005-portable-storage-tenant-id.md) 规范：全表包含 `tenant_id`，兼容 PostgreSQL 与 SQLite SQL 子集，时间戳统一采用 `BIGINT` 毫秒值，布尔值采用 `INTEGER (0/1)`，结构化数组与对象采用 JSON 文本列。

### 4.1 Migration 27（阶段一：服务账号、调度与无头执行账本）

```sql
ALTER TABLE users
  ADD COLUMN account_kind TEXT NOT NULL DEFAULT 'human';

ALTER TABLE users
  ADD COLUMN owner_user_id TEXT;

ALTER TABLE devices
  ADD COLUMN device_kind TEXT NOT NULL DEFAULT 'desktop';

ALTER TABLE devices
  ADD COLUMN runner_labels TEXT NOT NULL DEFAULT '[]';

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
  source_kind TEXT NOT NULL,                -- 'managed' | 'personal_synced'
  owner_user_id TEXT NOT NULL,              -- 组织级任务绑定 service 账号，同步任务绑定成员
  source_device_id TEXT,
  external_schedule_id TEXT,
  prompt TEXT NOT NULL,
  schedule_kind TEXT NOT NULL,              -- 'cron' | 'rrule'
  schedule_expr TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  runner_labels_json TEXT NOT NULL DEFAULT '[]',
  permission_mode TEXT NOT NULL,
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
  trigger_kind TEXT NOT NULL,               -- 'schedule' | 'manual' | 'remote'
  user_id TEXT NOT NULL,
  device_id TEXT,
  required_labels_json TEXT NOT NULL DEFAULT '[]',
  dsh_session_id TEXT,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL,                     -- 'queued' | 'leased' | 'running' | 'awaiting_approval' | 'awaiting_takeover' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled'
  exit_code INTEGER,
  final_reason TEXT,
  error_summary TEXT,
  lease_expires_at BIGINT,
  queued_at BIGINT NOT NULL,
  started_at BIGINT,
  finished_at BIGINT,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  cost_micros BIGINT NOT NULL DEFAULT 0,
  mcp_calls INTEGER NOT NULL DEFAULT 0,
  denial_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS task_runs_tenant_status ON task_runs (tenant_id, status, queued_at);
CREATE INDEX IF NOT EXISTS task_runs_job_time ON task_runs (tenant_id, job_id, queued_at);
CREATE INDEX IF NOT EXISTS task_runs_user_time ON task_runs (tenant_id, user_id, queued_at);

CREATE TABLE IF NOT EXISTS task_run_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  dsh_session_id TEXT NOT NULL,
  format_version INTEGER NOT NULL,
  seq BIGINT NOT NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,                   -- 'info' | 'error'
  payload_json TEXT NOT NULL,
  occurred_at BIGINT NOT NULL,
  received_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS task_run_events_idem
  ON task_run_events (tenant_id, dsh_session_id, format_version, seq);
CREATE INDEX IF NOT EXISTS task_run_events_run_seq
  ON task_run_events (tenant_id, run_id, seq);

CREATE TABLE IF NOT EXISTS task_run_artifacts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  mime_type TEXT,
  kb_space_id TEXT,
  kb_document_id TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS task_run_artifacts_run ON task_run_artifacts (tenant_id, run_id);
```

在线桌面并发数管控（`maxDevicesPerUser`）同步调整统计条件为 `device_kind = 'desktop'`，防止无头节点、托管 Web 容器与自主电脑节点占用员工桌面设备配额。

### 4.2 Migration 28（阶段二：个人偏好同步与托管 Web 实例）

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
  status TEXT NOT NULL,                     -- 'starting' | 'running' | 'sleeping' | 'error'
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

### 4.3 Migration 29（阶段三：远程审批与人工接管）

```sql
CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  kind TEXT NOT NULL,                       -- 'tool_approval' | 'user_question' | 'desktop_takeover'
  tool_name TEXT,
  reason TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  screenshot_sha256 TEXT,
  status TEXT NOT NULL,                     -- 'pending' | 'approved' | 'denied' | 'answered' | 'expired' | 'cancelled'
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
```

### 4.4 协议版本与新增接口规划

| 协议版本 | 对应阶段 | `DesiredState` / `ProfileSpec` 扩展 | 新增服务端 API 路由 |
|---|---|---|---|
| `PROTOCOL_VERSION = 10` | 阶段一 | `DesiredState.telemetry`（上报端点与批量策略） | `/v1/runner/register`、`/v1/runner/poll`、`/v1/runner/runs/:id/events`、`/v1/runner/runs/:id/artifacts`、`/admin/api/service-accounts/*`、`/admin/api/schedules/*`、`/admin/api/runs/*` |
| `PROTOCOL_VERSION = 11` | 阶段二 | `DesiredState.preferences`（手动插件、默认模型与 UI 偏好快照） | `/v1/auth/device-code`、`/v1/preferences`、`/app/*`（托管 Web 实例认证反向代理入口） |
| `PROTOCOL_VERSION = 12` | 阶段三 | `DesiredState.cua.mode`（`'disabled' | 'approval-required' | 'enabled'`）、`ProfileSpec.schedule`（个人定时任务授权开关） | `/v1/approvals/*`、`/admin/api/approvals/*`、`/v1/computer-nodes/:id/vnc`（云端虚拟桌面鉴权 WebSocket 代理） |

---

## 5. 仓库包结构、分阶段交付计划与测试策略

### 5.1 新增工作区包与部署镜像规划

| 路径 | 类型 | 所属阶段 | 主要职责 |
|---|---|---|---|
| `packages/runtime-reconciler` | 纯 Node 库 | 阶段一 | 多 Profile 期望状态对账、凭据覆盖与策略插件生成 |
| `packages/runner` | 纯 Node CLI / 服务 | 阶段一 | 节点注册、心跳、任务拉取与官方 `dsh` 子进程监护 |
| `packages/run-telemetry-plugin` | Cordis Host 插件 | 阶段一 | `SessionTelemetryBackend` 实现、脱敏瀑布、本地磁盘队列与 `present` 交付物上传 |
| `packages/workbench-plugin` | Cordis Host+Client 插件 | 阶段二 | 重构 `src/workbench-plugin` 为双端 Typert 插件，支撑桌面端与纯 Web 浏览器共用 |
| `packages/auth-enterprise-plugin` | Cordis Host 插件 | 阶段二 | 对接 `ctx.connection.authentication` 与 `ctx.deviceHub`，支持 CLI OAuth 与反向代理票据 |
| `packages/schedule-sync-plugin` | Cordis Host 插件 | 阶段二 / 三 | 对接 `ctx.schedule`，同步个人定时任务与投递回执至管理台 |
| `packages/remote-approval-plugin` | Cordis Host 插件 | 阶段三 | 对接 `ctx.approval` 与 `ctx.userQuestions`，实现挂起审批、截图上报与接管恢复 |
| `deploy/Dockerfile.runner` | 容器镜像 | 阶段一 | 内置 `@deepseek-ai/dsh`、`@dsmatrix/runner` 与锁定版本的 Linux `Python 3.12` 办公依赖 |
| `deploy/Dockerfile.virtual-desktop` | 容器镜像 | 阶段三 | 基于 `Dockerfile.runner` 叠加 Xvfb、轻量窗口管理器、Chromium、LibreOffice、`cua-driver-mcp` 与 X11VNC/websockify |

### 5.2 分阶段交付清单与验收条件

| 阶段 | 交付范围 | 验收条件 |
|---|---|---|
| **阶段一：定时调度与无头执行链路** | 1. Migration 27 与 `PROTOCOL_VERSION = 10`；<br>2. 管理台服务账号、Runner 令牌、定时任务与运行记录视图；<br>3. `packages/runtime-reconciler`、`packages/runner`、`packages/run-telemetry-plugin`；<br>4. `deploy/Dockerfile.runner` 并合入 `deploy/docker-compose.yml`；<br>5. 产物归档（可选发布至知识空间）与 `on_failure` IM 告警。 | 无桌面客户端在线时，管理台创建绑定服务账号的 Cron 任务，隔离的 `dsmatrix-runner` 容器按时拉取任务并执行真实 `dsh --profile headless`，模型与 MCP 调用计入服务账号额度；管理台完整展示步骤日志、退出码、Token/MCP 消耗、拦截记录与交付物下载链接。 |
| **阶段二（2.1）：无桌面服务器 Web CLI** | 1. Migration 28 中 `user_preferences` 与 `PROTOCOL_VERSION = 11`；<br>2. 设备码登录流（`/v1/auth/device-code`）；<br>3. `packages/workbench-plugin`（双端 Typert 化）与 `packages/auth-enterprise-plugin`；<br>4. 桌面客户端接入 `user_preferences` 同步。 | 在无 GUI Linux 服务器执行 `dsmatrix login` 与 `dsmatrix web` 后，通过浏览器完成企业身份验证进入官方 Web UI 与原生「企业工作台」；在同一账号的桌面客户端切换自选 Skill、MCP 或默认模型后，Web 端同步生效。 |
| **阶段二（2.2）：中心化按需托管 Web 平台** | 1. Migration 28 中 `web_workspaces`；<br>2. 服务端容器编排适配器与 `/app/*` 认证反向代理；<br>3. 单用户持久卷配额与静默超时 Scale-to-Zero 回收；<br>4. 挂载 `packages/schedule-sync-plugin` 同步个人定时任务。 | 员工从公司统一 Web 地址完成 SSO 登录，服务端自动拉起隔离的 `dsh web` 容器并挂载持久卷，无需粘贴启动 Token；闲置超期后容器自动停止并保留磁盘数据，重新访问可恢复进入工作区。 |
| **阶段三：自主电脑节点与人工审批接管** | 1. Migration 29 与 `PROTOCOL_VERSION = 12`；<br>2. `deploy/Dockerfile.virtual-desktop` 与云端容器鉴权 noVNC 代理；<br>3. 桌面客户端「专职执行节点模式」与日常办公机保护策略；<br>4. `packages/remote-approval-plugin` 与 Web/IM 带截图审批卡片。 | 用户向云端 Linux 虚拟桌面容器或绑定的 Windows/macOS 主机下发多步骤任务或例行任务，关闭网页后云端节点持续执行；遇到高危工具时轮次自动挂起并在 Web/IM 推送带截图审批卡片；云端浏览器遇到登录或验证码时进入 `awaiting_takeover` 状态，人工经浏览器 noVNC 完成后恢复执行并关闭画面流。 |

### 5.3 自动化测试与上游升级门禁

测试遵循仓库既有集成测试规范，禁用 Mock，统一启动真实辅助服务与真实 Loader 树：

1. **上游 Cordis 服务契约集成检查（`scripts/check-upstream-cordis-seams.mjs`）**：在真实 `upstream/deepseek-harness` Loader 树上挂载上述全部 `@dsmatrix/*-plugin` 包，实际校验 `ctx.typert.register`、`ctx.connection.authentication`、`ctx.deviceHub.bindLogin`、`ctx.sessionTelemetry`、`ctx.schedule`、`ctx.approval`、`ctx.userQuestions` 与 `ctx.tools.guard` 的运行时交互契约。每次更新上游子模块提交时作为必过门禁执行。
2. **架构边界静态检查（扩展 `scripts/check-architecture-boundaries.mjs`）**：将新增 `packages/*` 纳入扫描范围，强制校验纯 Node 模块零 `electron` 引用、Client 模块零 `node:*` 引用、Host 模块零 `@deepseek-ai/*` 与 `zod` 静态导入，以及 `upstream-patches/` 目标文件与行数预算未变动。
3. **文档驱动端到端（E2E）验收**：
   - 阶段一：启动真实 PostgreSQL、`apps/server` 与 `dsmatrix-runner`，完成「创建服务账号 → 注册 Worker → 触发定时任务执行真实 `dsh --profile headless` → 校验 `task_run_events` 幂等落库 → 校验 `present` 交付物归档与知识空间可见性」。
   - 阶段二：启动真实 `dsmatrix web` 容器与桌面端配置协调器，验证设备码授权、SSO 反向代理票据准入、双端工作台 Typert RPC 读写与 `user_preferences` 跨端收敛。
   - 阶段三：在真实 `Dockerfile.virtual-desktop` 容器中运行多步骤任务，验证 CUA 互斥队列、`approval/request` 挂起审批恢复以及 `awaiting_takeover` 状态下 noVNC WebSocket 鉴权开闭流程。

---

## 6. 前提条件、安全边界与工程风险

1. **上游 `dsh web` 单进程单用户隔离要求**：`@deepseek-ai/dsh-web-app` 单进程绑定单一 `DSH_HOME` 并持有宿主机进程级文件与命令执行权限。多用户共享中心化 Web 入口时，必须通过每用户独立容器或 Linux 用户级沙箱（`bwrap` / `Landlock`）分配独立实例与持久卷，禁止多用户共用同一 `dsh web` 进程。
2. **Linux 服务端 Python 办公运行时交付方式**：既有离线运行时包（[ADR-0010](adr/0010-agent-runtime-pack.md)）仅覆盖 `win-x64` 与 `mac-arm64`。Linux 服务端与虚拟桌面容器镜像必须在构建阶段直接安装 `Python 3.12` 并严格锁定 `runtime-packs/agent/requirements.lock` 与 `runtime-packs/agent/pnpm-lock.yaml` 中的依赖版本。
3. **GUI 并发互斥与人机验证合规边界**：单个图形桌面同一时刻仅允许单一 CUA 会话操控焦点窗口，必须由节点调度器实施串行队列控制；当目标系统触发验证码、双因素认证或人机验证时，Agent 必须挂起并切换至 `awaiting_takeover` 状态交由人工完成验证，禁止自动尝试绕过或将第三方系统明文凭据写入对话上下文。
4. **鸭子类型服务契约漂移风险**：各 `@dsmatrix/*-plugin` 包通过运行时鸭子类型调用上游 Cordis 服务以维持零编译期耦合，上游接口签名变更在 TypeScript 编译阶段无法检出，须依赖 `scripts/check-upstream-cordis-seams.mjs` 在每次上游子模块升级时自动阻断不兼容变更。
5. **上游实验包演进波动**：`cua-driver-mcp`、`browser-use-*`、`exec-host`、`im`、`webhook`、`liveshare` 在上游位于 `packages/experimental/` 目录。所有实验包挂载参数须统一收敛在 `@dsmatrix/runtime-reconciler` 单一映射模块内，上游实验包晋升或调整配置键时仅在该模块内完成适配。
