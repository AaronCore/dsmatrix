# DSMatrix（DS矩阵）产品与架构路线图

- 当前基线：`v2.2.0` / `console-v2.2.0`（`PROTOCOL_VERSION = 13`，`Migration 35`，上游子模块锁定 `dsh-v0.3.0-rc.5`）
- 关联文档：[桌面客户端架构](desktop-client-architecture.zh.md)、[统一执行节点、Web 工作台与自主任务调度技术设计](unified-execution-and-automation-design.md)、[企业安全护栏与网关防泄漏技术设计](security-guardrails-design.md)、[企业知识库模块技术设计](enterprise-knowledge-base-design.md)、[用户需求记录（2026-12-18）](user-requirements-2026-12-18.md)

---

## 一、已交付基线（至 v2.2.0）

- **统一桌面底座与双模式隔离**：基于官方 `upstream/deepseek-harness` 桌面外壳与 7 份受控最小补丁，支持单安装包个人模式与企业模式隔离运行。
- **企业身份治理与网关硬管控**：支持飞书、钉钉、企业微信、OIDC SSO 与账密认证，内置模型网关与远程 MCP 代理网关、入出站硬 DLP 脱敏/阻断、周期配额与并发限流、三员分立权限及租户级哈希链审计。
- **高可用存储与端侧安全护栏**：支持 PostgreSQL 多实例咨询锁、修订广播与设备证明防重放；内置工具能力域、敏感路径读取防护、命令风险分类与外连域名检查。
- **企业知识库一体化**：支持空间与目录级权限、员工投稿审核、硬链接/CoW 去重与分页增量同步、PostgreSQL GIN / SQLite FTS5 跨空间全文检索及 `dsmatrix_kb_search` / `dsmatrix_kb_read` 工具。

---

## 二、近期推进（P1）

### 1. 统一执行节点、Web 工作台与自主任务调度（阶段零至阶段三）

详见已定稿设计 [unified-execution-and-automation-design.md](unified-execution-and-automation-design.md)（按阶段零前置基建 + 阶段一至三依次推进，协议演进 `PROTOCOL_VERSION = 14–16`，数据库演进 `Migration 36–38`）：

- **阶段零（前置基建，两个独立重构 PR，无协议与数据库变更）**：
  - **0.1 抽离 `packages/runtime-reconciler`**：从 [src/pro/enterprise/reconcile.ts](../src/pro/enterprise/reconcile.ts) 抽离供 `desktop` / `headless` / `web` 共用的纯 Node 对账包并切回桌面端调用。
  - **0.2 管理控制台 TypeScript + `esbuild` 工程化**：将 `apps/console/` 现有 41 个 `.js` 文件迁移为 `.ts` 编译链路，直接复用 `@dsmatrix/protocol` 与 `@dsmatrix/security-policy/catalog` 共享类型。
- **阶段一（无头调度与共享执行池，`PROTOCOL_VERSION = 14`、`Migration 36`）**：交付 `@dsmatrix/runner`（含父进程本地 Socket 控制桥）、纯 Host 管控插件 `@dsmatrix/plugin-enterprise-host`（`telemetry` 子模块）与 `deploy/Dockerfile.runner`，支持服务账号隔离、部门私有 Runner 池、Cron 定时批处理、事件流采集与交付物归档。
- **阶段二（Web 工作台与跨端协同，`PROTOCOL_VERSION = 15`、`Migration 37`）**：2.1 交付无桌面服务器 Web CLI、桌面主进程接入共享本地控制桥与 `user_preferences`/`session_catalog` 同步；2.2 交付独立容器编排代理（`packages/orchestrator`）、`/app/:workspaceId/*` 反代与休眠唤醒以及 `scheduleSync` 个人定时任务同步。
- **阶段三（自主电脑节点与人工接管，`PROTOCOL_VERSION = 16`、`Migration 38`）**：交付云端持久化 Linux 虚拟桌面与授权物理机自主执行、高危工具主动前置审批、以及登录与验证码场景的 `request_human_takeover` 限时鉴权 noVNC 人工接管与企业 IM 回调绑定。

### 2. 企业安全护栏（阶段二）

详见 [security-guardrails-design.md](security-guardrails-design.md) 阶段二演进范围：

- 基于独立审查模型的语义行为审查与工具返回间接提示词注入检测；
- 传输层连接绑定 SSRF 防护（自定义 `undici` `connect.lookup`）；
- 完整 Shell AST 语法分析；
- 客户端本地历史审计检索界面与控制台细粒度自定义规则编辑器。

---

## 三、中期规划（P2）

### 1. 企业知识库增强

- **目录级维护权限下发至客户端 UI**：在协议层为 `ManagedKnowledgeSpace` 补充可选 `maintainPrefixes` / `readPrefixes` 字段（见 [目录级权限实施计划](archive/enterprise-knowledge-base-folder-permissions-plan.md) 第 4.2 节），使客户端在交互层直接感知上传与删除权限边界。
- **多格式文档解析与混合检索**：补充扫描件/图片 OCR、复杂表格版式解析与分块能力，并探索向量与关键词混合检索及结果溯源。

### 2. 多租户治理与信创适配

基于 [user-requirements-2026-12-18.md](user-requirements-2026-12-18.md) 第 1 节需求开展独立技术方案设计与落地：

- **服务端多租户运营**：依托现有全表 `tenant_id` 数据隔离基础（[ADR-0005](adr/0005-portable-storage-tenant-id.md)），建设租户级套餐配置、模型授权、终端席位上限、租户独立品牌与管理后台。
- **集团多部门品牌定制**：支持按组织架构/部门自定义客户端展示名称与视觉识别。
- **信创生态适配**：推进国产化操作系统与国产数据库方言适配。

---

## 四、持续工程治理（P3）

- **技术债基线清零**：分批消除 [empty-catch.baseline.json](../scripts/empty-catch.baseline.json) 与 [no-unknown-casts.baseline.json](../scripts/no-unknown-casts.baseline.json) 中的历史存量项并持续执行 `--prune` 收紧。
- **旧版过渡代码退役**：待存量 `0.13.x` / `1.x`（原 `dsh-desktop-pro`）完成升级窗口后，有序移除 [apps/server/src/migrate-legacy.ts](../apps/server/src/migrate-legacy.ts)、[scripts/write-legacy-update-feed.mjs](../scripts/write-legacy-update-feed.mjs) 及桌面旧版导入兼容模块。
- **上游版本跟进与能力吸收**：跟随 `upstream/deepseek-harness` 稳定发布升级子模块，持续审计并回收可由上游原生能力替代的扩展逻辑，维持 7 份最小补丁预算约束。
