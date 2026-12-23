# 企业安全护栏与网关防泄漏（阶段一）技术设计

- 日期：2026-12-24
- 状态：修订定稿（已合入架构适配度、开源合规与实战防误杀/配置易用性审查修订项）
- 基线版本：`PROTOCOL_VERSION = 10`（目标升级至 `11`）、当前最新数据库迁移 `Migration 31`（目标追加 `Migration 32`）
- 关联文档：[ADR-0002](adr/0002-desired-state-reconciliation.md)、[ADR-0003](adr/0003-signatures-and-device-proof.md)、[ADR-0004](adr/0004-hard-and-soft-controls.md)、[ADR-0005](adr/0005-portable-storage-tenant-id.md)、[desktop-client-architecture.zh.md](desktop-client-architecture.zh.md)、[enterprise.zh.md](enterprise.zh.md)、[ui-design-guide.md](ui-design-guide.md)

---

## 1. 背景、威胁模型与架构原则

### 1.1 DSMatrix 现有安全基线与阶段一范围

DSMatrix 已具备组织 Ed25519 签名与公钥固定、设备请求证明、服务端托管上游真实密钥、单设备虚拟密钥、周期配额并发限流与租户级哈希链审计能力（见 [ADR-0003](adr/0003-signatures-and-device-proof.md) 与 [ADR-0004](adr/0004-hard-and-soft-controls.md)）。上游 DeepSeek Harness（`dsh`）已默认启用基于操作系统的进程写入沙箱（macOS Seatbelt、Linux bwrap/Landlock、Windows ACL）及 `SandboxedFileSystem` 工作区写入围栏，但存在以下能力缺口：

1. 内置模型网关与远程 MCP 代理缺少请求及响应内容级敏感信息检测、脱敏与阻断机制。
2. 工具策略停留在扁平工具禁用列表（`tools.deny`），缺少面向角色与场景的能力域基线、分组授权与自定义 MCP 禁用闭环。
3. 上游文件系统沙箱明确放行全部读取操作，缺少面向敏感凭据目录的读取防护与工具参数级路径校验。
4. 缺少面向间接提示词注入与高危 Shell 调用的确定性拦截、工具输出敏感清洗及统一安全事件审计。

**阶段一交付范围**：服务端内置网关硬 DLP（敏感信息防泄漏）、分层工具能力域模型、端侧确定性软护栏（敏感路径读取防护、MITRE ATT&CK 命令风险分类、`web_fetch` 域名与明文 HTTP 检查、工具输入输出 DLP 清洗）、双模式热重载、哈希链审计扩展以及控制台与工作台的收敛界面。

**阶段二演进范围**：基于独立审查模型的语义行为审查与工具返回间接提示词注入检测、传输层连接绑定 SSRF 防护（自定义 `undici` `connect.lookup`）、精细化命令语法解析、本地历史审计检索界面以及细粒度自定义规则编辑器。

### 1.2 两类威胁模型与管控边界

依据 [ADR-0004](adr/0004-hard-and-soft-controls.md)，本设计显式区分两类威胁模型与信任边界：

| 威胁模型 | 防护对象 | 强制执行位置 | 失效策略 |
|---|---|---|---|
| **威胁模型 A**：对抗不可信终端或本地恶意用户 | 防止真实上游密钥泄漏、阻止越权模型与代理 MCP 调用、限制出站敏感数据流转、确保审计记录防篡改 | 服务端内置网关（`/llm/v1`、`/mcp/:id`，`DSMATRIX_GATEWAY=direct` 模式）与租户数据库 | **按模式分级**：`redact` / `block` 强制模式在引擎不可恢复故障或审计落库失败时 Fail-closed 返回 `503`；`audit` 观察模式下扫描超时降级放行并写入 `gateway.dlp.scan_timeout` 告警 |
| **威胁模型 B**：对抗间接提示词注入、不可信外部内容与 Agent 误操作 | 降低 Agent 误读本机凭据目录、执行破坏性命令、向非预期域名明文发包、将凭据回显至上下文或会话日志的概率 | 客户端 Cordis 工具流水线与上游 `dsh-sandbox-local`、`dsh-fs-sandbox` 协同 | 禁止策略直接 `deny`；需确认项依据当前会话审批策略显式决议 |

客户端软护栏运行在用户拥有完全控制权的本地设备进程中，面向文档、控制台界面与用户提示均须明确标注管控来源（“服务端网关硬管控”或“本机软护栏”），不得将客户端护栏宣称为防本地管理员绕过的安全边界。此外，服务端网关硬 DLP 仅在 `DSMATRIX_GATEWAY=direct` 内置直连网关模式下生效；外部 LiteLLM 代理模式下网关转发不经过 `apps/server/src/proxy.ts`。

### 1.3 公开行业标准映射

本设计全部概念、分类法与默认基线均立足于公开权威安全标准与 DSMatrix 既有 ADR：

| 安全能力域 | 对应公开标准与规范 | 对应 DSMatrix 既有架构与文件 |
|---|---|---|
| 网关硬 DLP 与响应脱敏 | OWASP Top 10 for LLM Applications (2025) `LLM02: Sensitive Information Disclosure`；NIST SP 800-53 `SI-12` / `SC-28` | [ADR-0004](adr/0004-hard-and-soft-controls.md)；`apps/server/src/proxy.ts`；`apps/server/src/mcp-proxy.ts`；`src/pro/diagnostics/redactor.ts` |
| 工具能力域与最小权限 | OWASP LLM `LLM06: Excessive Agency`；OWASP Agentic Security Initiative；NIST SP 800-53 `AC-6` | [ADR-0002](adr/0002-desired-state-reconciliation.md)；`src/pro/enterprise/policy-plugin.ts` |
| 命令风险分类与提示注入缓解 | OWASP LLM `LLM01: Prompt Injection`；MITRE ATT&CK（`T1059`、`T1218`、`T1053`、`T1112`、`T1548`） | [ADR-0004](adr/0004-hard-and-soft-controls.md)；`dsh-tools` 拦截流水线 |
| 文件边界与符号链接防穿越 | CWE-22（Path Traversal）；CWE-59（Improper Link Resolution）；POSIX `lstat` / `realpath` 语义 | `src/workbench-plugin/host/skill-scanner.ts`；上游 `dsh-fs-sandbox` |
| 出站网络策略与 SSRF 模型 | IETF `RFC 1918`、`RFC 3927`、`RFC 4193`、`RFC 4291`、`RFC 6598`、`RFC 6890`、`RFC 9110`；OWASP SSRF Prevention Cheat Sheet；CWE-918 | `src/pro/diagnostics/redactor.ts`（现有私有 IP 判定逻辑） |
| 凭据格式与加密脱敏 | RFC 7468（PEM）；RFC 7519（JWT）；RFC 3986（URI Userinfo）；AWS / GCP / GitHub / Slack / OpenAI / Anthropic / 阿里云 / 腾讯云公开密钥前缀规范 | `src/pro/diagnostics/redactor.ts`；`apps/server/src/compose.ts`（`MCP_SECRET_VALUE`） |
| 审计防篡改与三员分立 | NIST SP 800-53 `AU-2`、`AU-3`、`AU-9`、`AU-10` | [ADR-0005](adr/0005-portable-storage-tenant-id.md)；`apps/server/src/audit.ts`；`apps/server/src/app.ts`（`canManageSecurity`） |

### 1.4 核心工程约束

1. **零新增上游补丁**：保持 `upstream/deepseek-harness` 只读子模块策略，阶段一不新增任何 `upstream-patches/` 补丁。
2. **单一统一端侧插件**：复用现有工作台插件 `src/workbench-plugin/index.ts`（`dsmatrix-workbench`），遵循 `scripts/check-architecture-boundaries.mjs` 约束，不新增独立 `policy-plugin.mjs`。
3. **纯 Node 共享包与多端面隔离**：新建 `packages/security-policy` 为纯 Node / TypeScript 工作区包，禁止引入 `electron` 与 `@deepseek-ai/*` 静态依赖；浏览器端引用工具目录或类型时必须走零 `node:*` 导入的独立纯子入口 `@dsmatrix/security-policy/catalog`。
4. **Node 24 可擦除 TypeScript 语法**：`packages/security-policy` 使用本地 `.ts` 相对导入后缀，禁止使用 `enum`、`namespace` 与构造器参数属性，直接通过 `package.json` `exports` 导出 `.ts` 源码入口（与 `packages/protocol` 一致）。
5. **无商业签名与驱动依赖**：不引入 Apple Developer ID 商业签名强依赖的系统扩展（如 NetworkExtension、FileProvider）或内核级注入驱动。

---

## 2. 总体架构与多端拦截流水线

### 2.1 系统分层架构

```mermaid
flowchart TB
  subgraph Shared["共享策略引擎 packages/security-policy"]
    Catalog["catalog.ts 能力域与基线目录 (浏览器纯子入口)"]
    DLP["dlp.ts 凭据检测与加盐 HMAC 脱敏"]
    FileEngine["file-rules.ts 与 path-fence.ts 路径围栏与读保护"]
    CmdEngine["command-rules.ts MITRE 命令风险分类"]
    NetEngine["network-rules.ts 域名与 HTTP 策略及 RFC 6890 分类"]
  end

  subgraph Server["服务端硬管控 apps/server (DSMATRIX_GATEWAY=direct)"]
    Console["控制台 apps/console #/security 与场景包页签"]
    DB["PostgreSQL / SQLite (Migration 32 tenant_security_policies)"]
    Compose["compose.ts 协议 v11 合成与旧版裁剪"]
    Proxy["proxy.ts 模型网关硬 DLP (入站扫描与可选响应审计)"]
    McpProxy["mcp-proxy.ts MCP 代理硬 DLP (Batch 整批拦截)"]
    Audit["audit.ts 哈希链审计与三员分立"]
    Console --> DB
    DB --> Compose
    DB --> Proxy
    DB --> McpProxy
    Proxy --> Audit
    McpProxy --> Audit
  end

  subgraph Client["端侧统一插件 src/workbench-plugin"]
    PolicyStore["host/security/policy-store.ts 个人文件热重载与多层合并"]
    PolicyPlugin["src/pro/enterprise/policy-plugin.ts 企业锁与单调禁用"]
    GuardHost["host/security/guard-plugin.ts dsh-tools 流水线挂载"]
    LocalAudit["host/security/audit-log.ts 本地 JSONL 轮转与关键事件上报"]
    ClientUI["client/ 概览只读摘要与个人开关设置"]
    PolicyStore --> GuardHost
    PolicyPlugin --> GuardHost
    GuardHost --> LocalAudit
  end

  Shared --> Server
  Shared --> Client
  Compose -- "签名 DesiredState (v11)" --> PolicyStore
  LocalAudit -- "拦截/脱敏/高危确认事件 /v1/audit" --> Audit
```

### 2.2 四层策略叠加与单调收紧不变量

延续 [ADR-0002](adr/0002-desired-state-reconciliation.md) 的非对称合并原则，安全策略自上而下按四层叠加，限制只增不减：

1. **租户安全基线（`tenant_security_policies`）**：由租户 `admin` / `secadmin` 统一维护，涵盖服务端网关硬 DLP 与租户默认端侧护栏基线，并支持轻量的部门/成员分级覆盖（例如指定研发部门保留 `audit` 而其他部门启用 `block`）。
2. **组织 / 部门 / 个人场景包（`profiles.spec_json`）**：按优先级从低到高执行**纯并集单调合并**：
   - `tools.denyCapabilities`（能力域整组禁用）取并集。
   - `tools.deny`（单工具禁用）取并集。
   - `mcpPolicy.allowUserDefined` 任一层为 `false` 即为 `false`。
   - 场景包可选挂载租户预定义安全档位（`relaxed` / `standard` / `strict`），在多包叠加时取最严档位。
3. **企业托管锁定层**：通过签名 `DesiredState.security` 下发至客户端；若 `locked` 为 `true`，终端 UI 置为只读并展示策略来源标识。
4. **个人本地设置层（`~/.dsmatrix/security-guardrails.json`）**：个人模式下独立生效；企业未锁定时仅允许在企业基线之上进一步收紧（例如增加禁用项、将 `prompt` 升级为 `deny`、将 DLP `audit` 升级为 `redact` 或 `block`）。

### 2.3 上游 `dsh-tools` 流水线精确接入契约

端侧守卫通过 Cordis 标准接口接入上游 `dsh-tools`，严格对齐上游源码行为，规避运行时抛错与语义反转：

1. **可见性裁剪（`agent.ctx.tools.restrict`）**：
   - 上游限制 `tools.restrict()` 仅能在 `agent.ctx` 作用域内调用，严禁包含 `run_code`，且传入 `allow` 时若包含任意当前作用域不存在的工具名（如 macOS 上的 `pwsh`、Windows 上的 `bash` 或尚未连接的 MCP 工具）会直接抛错。
   - **接入规则**：在 `agent/created` 监听器内调用 `tools.getAll(agent)` 读取该 Agent 当前可见工具全集，将 `denyCapabilities` 展开为工具集合并与 `deny` 求并集，筛出当前 Agent 实际存在且非 `run_code` 的工具名后，调用 `agent.ctx.tools.restrict({ deny })`。动态 MCP 工具匹配基于工具元数据归属的规范化 `(serverName, toolName)` 标识，避免超长名称 64 字符截断哈希导致匹配失效。
2. **前置预检（`tools/pre-execute` waterfall）**：
   - 依次评估：工具禁用状态 → 文件路径读/写/删规则（补齐上游 `dsh-fs-sandbox` 读取放行空白）→ MITRE 命令风险分类 → `web_fetch` 域名与明文 HTTP 策略 → 工具参数 DLP 扫描。
   - **消除 `danger-full-access` 审批语义反转**：上游 `ApprovalService` 在会话策略为 `approval: 'never'`（桌面端默认 `danger-full-access` 预设与无头批处理）时，会将所有 `{ kind: 'ask' }` 确定性转为 `APPROVAL_REJECTED`，导致“完全访问”反而比“工作区写入”更严格。因此：
     - 企业强制禁止规则与高危 `deny` 规则一律直接返回 `{ kind: 'deny', reason, info }`。
     - 触发 `effect: 'prompt'` 前，插件显式读取当前会话的 `ctx.approval.effectivePolicy(session)`：
       - 当会话策略为 `'ask'` 时，返回 `{ kind: 'ask', reason, displayReason: { zh, en } }` 交由上游审批通道。
       - 当会话策略为 `'never'` 时，依据规则声明的 `onNonInteractive: 'deny' | 'allow'` 决议（企业高危规则与无头批处理敏感规则默认 `'deny'`；个人模式显式处于完全访问预设时的普通提示项允许按用户配置转为 `'allow'` 并记录审计）。
3. **最终单调守卫（`ctx.tools.guard`）**：
   - 对全量调用（涵盖无法从列表隐藏的 `run_code`、配置热更新前已创建的旧会话、以及动态注册的 `mcp__*` 工具）执行不可被后续插件撤销的单调拒绝。
4. **后置输出清洗（`tools/post-execute` waterfall）**：
   - 上游对 `accept` 决策有严格约束：同时传递 `content` 与 `value` 抛出 `TypeError`；对 `result.isError === true` 替换 `value` 抛出 `TypeError`；替换 `value` 后强制执行 `validateJsonSchemaValue(tool.output.schema, ...)`，各内置工具（`bash`、`read`、`web_fetch`、`run_code`）均声明 `additionalProperties: false` 与 `const` / `enum` 判别字段。同时，PTC（`run_code`）嵌套调用读取的是 `result.value` 而非 `result.content`。
   - **接入规则（按结果状态与工具类型分路）**：
     - 当 `result.isError === true` 时：仅允许替换 `content` 文本块或返回 `{ kind: 'block', feedback, info }`，严禁设置 `value`。
     - 当 `result.isError === false` 时：针对已知内置工具采用字段白名单保结构清洗（保留全部 `const`/`enum` 判别字段与结构类型）：
       - `bash` / `pwsh`：仅清洗 `stdout.text`、`stderr.text`
       - `read`：仅清洗 `lines[].text`
       - `web_fetch`：仅清洗 `body.content`
       - `run_code`：仅清洗 `logs[]` 与字符串输出字段
       - `mcp__*`：清洗 `content` 内文本块
     - 对于未知或动态自定义工具：在策略要求阻断外泄时返回 `block`，在策略要求脱敏时降级为替换 `content` 并记录 `result_value_opaque` 告警元数据。
     - **防模型重试死循环与防占位符回写**：当 `post-execute` 执行脱敏替换后，必须通过上游原生 `PostToolDecision.additionalContexts` 注入一条明确提示，告知模型 `[REDACTED:...]` 占位符由安全策略生成，禁止换用其他工具（如 `bash` / `python`）重试获取原始值，且禁止将该占位符写回用户本地配置文件。
5. **不劫持 `tools/execute` 实现回收站**：
   - `tools/execute` 仅能收到未展开的原始 Shell 字符串，无法等价模拟变量展开、通配符、子 Shell 与脚本内嵌删除；在宿主 Node 进程直接移动文件会绕开 `dsh-sandbox` 权限边界并在远程 `exec.host` 场景下误删本机文件；伪造返回对象还极易违反 `bash` 三分支 `oneOf` 输出 Schema。
   - **阶段一策略**：破坏性删除（含 `rm -rf` 越界、`apply_patch` 的 `*** Delete File:`）统一在 `tools/pre-execute` 执行策略拦截或确认；跨平台可恢复删除留待后续与文件系统工具层原生配合评估。

---

## 3. 共享策略引擎包设计（`packages/security-policy`）

### 3.1 包结构、依赖与构建适配

新建 `packages/security-policy` 目录，同步更新 `apps/server/Dockerfile`（补充 `COPY packages/security-policy packages/security-policy`）、根 `package.json` 与 `apps/server/package.json`（添加 `"@dsmatrix/security-policy": "workspace:*"`），以及 `scripts/check-architecture-boundaries.mjs` 边界规则。

| 导出入口 | 运行端面 | 约束 | 职责 |
|---|---|---|---|
| `@dsmatrix/security-policy/catalog` | 浏览器 + Node | 零 `node:*` 导入 | 工具能力域、内置基线、默认标签、风险分类枚举与纯 TypeScript 类型 |
| `@dsmatrix/security-policy` | 纯 Node | 零 `electron` / `@deepseek-ai/*` | DLP 扫描与加盐脱敏、路径围栏与文件规则、命令风险分类、网络域名与 HTTP 策略 |

### 3.2 工具能力域模型（`catalog.ts`）

能力域与工具清单严格对齐 `upstream/deepseek-harness` 实际 `defineTool` 注册名称（覆盖现有 `src/pro/enterprise/tool-labels.ts` 之外的缺失工具）：

| 能力域（`ToolCapability`） | 涵盖真实工具名 | 风险等级 |
|---|---|---|
| `filesystem` | `read`、`read_image`、`glob`、`grep`、`write`、`edit`、`str_replace_editor`、`apply_patch`、`document_render`、`document_convert`、`document_recalculate` | 中（写/删高风险） |
| `terminal` | `bash`、`pwsh`、`run_code`、`terminal_open`、`terminal_send`、`terminal_read`、`terminal_signal`、`terminal_close`、`terminal_list`、`job_output`、`job_list`、`job_kill` | 高 |
| `network` | `web_fetch`、`web_search` | 中 |
| `desktop-automation` | `cua`、`cua_run_code`、`browser_use` | 高 |
| `agent` | `subagent`、`subagent_fork`、`workflow`、`send_message`、`list_agents`、`wait_agent`、`interrupt_agent` | 中 |
| `mcp` | `list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource` 及动态 `mcp__<server>__<tool>`（兼容上游 64 字符截断哈希命名） | 依服务端配置 |

- **核心必要工具标注**：`read`、`glob`、`grep`、`write`、`edit`、`apply_patch`、`bash`、`pwsh`（控制台关闭时展示常规任务受损提示）。
- **纯单调禁用策略结构（与控制台现有心智及 `v10` 兼容）**：
  ```ts
  export type ToolCapability = 'filesystem' | 'terminal' | 'network' | 'desktop-automation' | 'agent' | 'mcp'

  export interface ToolPolicySpec {
    denyCapabilities?: ToolCapability[]
    deny?: string[]
    message?: string
  }
  ```
- **合并与裁决规则**：多场景包合并退化为**纯并集**（`denyCapabilities` 取并集，`deny` 取并集），零交并集歧义；运行时 `effectiveDeny = expandCapabilities(denyCapabilities) ∪ deny`。MCP 工具禁用同时支持按 `(serverName, toolName)` 规范化元组匹配，规避上游长工具名 64 字符截断哈希导致规则失配。
- **前端快捷模板（仅作交互辅助，不入协议）**：控制台保留 5 项一键填充模板——`不限制`、`只读问答`、`纯文字办公`（禁用命令行与代码执行）、`文档分析与办公`（保留受沙箱约束的命令执行以支持离线 Python 文档/表格技能）、`研发编程`（仅禁用桌面自动化）。选中模板后直接填充 `denyCapabilities` 与 `deny`，并在说明文案中显式提示“禁用命令行/代码执行将导致基于离线 Python 运行时的文档/表格技能不可用”。

### 3.3 敏感信息防泄漏（DLP）引擎（`dlp.ts`）

将仓库现有的 `src/pro/diagnostics/redactor.ts`（诊断脱敏正则）与 `apps/server/src/compose.ts`（`MCP_SECRET_VALUE`）统一收敛到 `packages/security-policy/src/dlp.ts`，消除多处重复正则维护。

- **规则数据结构**：
  ```ts
  export type DlpConfidence = 'high' | 'medium' | 'low'
  export type DlpAction = 'audit' | 'redact' | 'block'

  export interface DlpRule {
    id: string
    name: string
    source: 'builtin' | 'enterprise' | 'custom'
    enabled: boolean
    confidence: DlpConfidence
    allowedActions: DlpAction[]
    action: DlpAction
    keywords?: string[]
    pattern: string
    secretGroup?: number
    minLength?: number
    minEntropy?: number
    ignorePatterns?: string[]
  }
  ```
- **内置高置信规则基线（`confidence: 'high'`，`allowedActions: ['audit', 'redact', 'block']`）**：
  - 标准格式：RFC 7468 PEM 私钥块（含截断头尾防御）、RFC 7519 JWT、RFC 3986 URI Userinfo 与数据库连接串、HTTP `Authorization: Bearer/Basic` 与 `Cookie` / `Set-Cookie` 请求头。
  - 平台与云厂商公开前缀：`sk-dsmatrix-*`、AWS Access Key（`AKIA*`）、GCP 服务账号私钥字段、GitHub Token（`ghp_` / `gho_` / `github_pat_`）、Slack Token（`xox[abprs]-`）、OpenAI / Anthropic / DeepSeek（`sk-*`）、阿里云（`LTAI*`）、腾讯云（`AKID*`）。
  - **公开示例与测试凭据排除表**：内置规则默认排除各厂商公开文档中的示例值与常见测试占位（如 AWS 官方示例 `AKIAIOSFODNN7EXAMPLE`、`jwt.io` 公开示例 Token、`sk-test-*`、`sk-example-*` 等明显非生产样本），降低研发粘贴文档与排查问题时的误杀。
- **低置信启发式规则（`confidence: 'low'`，默认 `allowedActions: ['audit']`，需管理员显式放开阻断）**：
  - 面向中英文口令键值对赋值，独立设计四步降噪管线：
    1. 排除模板插值与引用语法（`${...}`、`{{...}}`、`<...>`、全大写环境变量名引用）。
    2. 最小长度 `>= 8` 且字符集多样性达到至少 2 类字符（大写/小写/数字/符号）或香农熵达到设定阈值。
    3. 排除单字符重复与简单顺序序列。
    4. 匹配租户或本地配置的 `ignorePatterns`。
- **租户级稳定加盐 HMAC 脱敏占位格式**：统一输出 `[REDACTED:<ruleId>:<hmac8>]`，其中 `hmac8` 为 `HMAC-SHA256(key = 租户级稳定派生密钥, data = match)` 的前 8 位十六进制字符。密钥仅在管理员显式轮换时变更（严禁按单次请求随机生成盐值），确保同一凭据在多轮历史消息中的占位符保持稳定、不击穿模型厂商的 Prefix Prompt Cache，同时消除无盐 SHA-256 截断导致的短秘密离线字典反推风险。
- **ReDoS 与误配事故防护**：
  - 自定义正则保存前强制校验长度上限、禁止嵌套量词/回溯爆炸结构，并须通过内置常规中英文对话与代码样本的误报冒烟检查（命中常规样本超过阈值时拒绝保存为 `redact` / `block`）；新建自定义规则默认先以 `audit` 状态创建。
  - 扫描时采用固定分片重叠窗口并限制单规则匹配耗时预算；网关层显式跳过 base64 图片负载（`data:image/...`、`image_url`）。

### 3.4 文件访问与路径围栏引擎（`file-rules.ts` + `path-fence.ts`）

- **与上游 `dsh-fs-sandbox` 分工**：文件系统写入与删除的工作区隔离继续由上游 `dsh-sandbox-local` 与 `dsh-fs-sandbox` 承担，企业策略可通过配置禁止终端切换至 `danger-full-access`。本引擎核心补齐上游“所有模式均允许读取”的空白——实现**敏感目录读取拦截**与自定义路径精细化规则。
- **边界与规则模型**：
  ```ts
  export type RuleEffect = 'allow' | 'prompt' | 'deny'
  export type FileAction = 'read' | 'write' | 'delete'

  export interface FilesystemBoundary {
    mode: 'workspace' | 'allowlisted-roots' | 'host'
    roots?: string[]
  }

  export interface FileAccessRule {
    id: string
    pathPattern: string
    actions: FileAction[]
    effect: RuleEffect
    source: 'builtin' | 'enterprise' | 'user'
    onNonInteractive?: 'deny' | 'allow'
  }
  ```
- **裁决语义**：**显式拒绝优先（Explicit Deny Overrides）**；无拒绝命中时，在匹配的 `prompt` / `allow` 规则中取路径前缀最长、最具体的规则，同级规则取 `prompt` 优先于 `allow`。
- **参数提取器与防穿越校验**：
  - 覆盖 `read`、`read_image`、`glob`、`grep`、`write`、`edit`、`str_replace_editor` 与 `apply_patch`（解析 `input` 文本中的 `*** Add File:`、`*** Update File:`、`*** Delete File:` 与 `*** Move to:` 目标路径）。
  - 复用 `src/workbench-plugin/host/skill-scanner.ts` 既有的 `resolveAllowedRoots` + `realpathSync` + `lstatSync` 围栏逻辑，拦截 `..` 目录穿越、符号链接跳出边界、内嵌盘符路径（`*/[A-Za-z]:*`）与目录软链掉包（CWE-22 / CWE-59）。
  - **不存在路径与跨平台规范化**：对尚未创建的目标新文件，逐级回溯至最近存在的祖先目录执行 `realpathSync.native` 后再拼接剩余路径段，避免因目标不存在导致围栏校验失效；路径比对按操作系统语义归一化（Windows 与默认 macOS 大小写不敏感、Linux 敏感，并归一 macOS `/private/var` 与 `/private/tmp` 前缀）。
- **按公开文档来源声明的内置保护目录**：
  - **DSMatrix 自身受管状态**：`~/.dsmatrix/enterprise/`、`~/.dsmatrix/security-guardrails.json`、`~/.dsmatrix/security-audit/`（`write` / `delete` 默认 `deny`）。
  - **工作区环境凭据文件**：`.env`、`.env.local`、`.env.*.local` 读取默认 `prompt`；显式放行示例模板文件 `.env.example`、`.env.sample`、`.env.template`、`.env.schema`，避免误伤日常项目初始化与文档排查。
  - **OpenSSH 与 GPG**：`~/.ssh/` 默认读/写/删 `prompt` 或 `deny`；`~/.ssh/*.pub`、`~/.ssh/known_hosts`、`~/.ssh/config` 允许只读（写/删保护）。
  - **公开云 CLI、容器与包管理凭据**：`~/.aws/`、`~/.gcp/`、`~/.config/gcloud/`、`~/.azure/`、`~/.kube/config`、`~/.docker/config.json`、`~/.npmrc`、`~/.pypirc`、`~/.netrc`、`~/.git-credentials`、`~/.terraform.d/credentials.tfrc.json` 及 macOS `~/Library/Keychains/` / Windows `~/AppData/Roaming/Microsoft/Crypto/`。

### 3.5 命令风险分类引擎（`command-rules.ts`）

- **统一决策语义**：`shell.defaultEffect: 'deny' | 'prompt' | 'allow'`，阶段一不构建重型 Shell AST 解释器，聚焦高确定性、低误报风险检测。
- **匹配前降噪预处理**：解析前剥离单/双引号内的字面参数并排除常规检索与说明上下文（如 `git commit -m`、`echo`、`rg` / `grep` 搜索模式参数），防止将提交日志、注释或关键词误判为待执行危险指令。
- **基于 MITRE ATT&CK 的命令风险分类法（Command Risk Taxonomy）**：

| 风险类别 ID | 参考标准 | 典型触发特征 | 默认建议 |
|---|---|---|---|
| `destructive-fs` | 数据销毁防护 | 针对根/家/系统/工作区根目录本身的强制递归删除（`rm -rf /`、`rm -rf ~`）、磁盘格式化命令、无界 `git clean -fdx`；显式放行工作区内常见构建子目录清理（如 `./dist`、`./build`、`./node_modules`） | `deny`（严重越界） / `prompt` |
| `remote-pipe-exec` | `T1059` | 网络下载直接管道送入解释器执行（`curl/wget ... \| sh/bash/pwsh/python`） | `deny` |
| `credential-path-access` | `T1552` | 通用读取/拷贝/外传命令（如 `cat`、`cp`、`base64`、`curl`）含基础 `cd` 追踪后触及第 3.4 节凭据路径；显式放行凭据自身合法客户端（`git`、`ssh`、`npm`、`docker`、`kubectl`）常规认证命令 | `prompt` / `deny` |
| `script-proxy-encoded` | `T1059` / `T1218` | 编码混淆或代理执行宿主（`powershell -EncodedCommand`、`mshta`、`cscript`、`wscript`、`rundll32`、`certutil`）；`osascript` 降为可选强化项，不列入默认全员拦截 | `prompt` |
| `persistence-schedule` | `T1053` | 计划任务与启动持久化修改（`crontab`、`launchctl`、`schtasks`、写入 Shell 启动文件）；`.git/hooks/` 仅拦截直接文件工具写入或重定向覆写，避免误伤 `husky`/`lefthook` 等常规包安装流程 | `prompt` |
| `privilege-system-config` | `T1112` / `T1548` | 提权与注册表/系统服务变更（`sudo`、`su`、`reg`、`sc`、`wmic`）；`wsl` 降为可选强化项，不列入默认全员拦截 | `prompt` |

- 支持按风险类别独立配置 `deny` / `prompt` / `allow`（及 `onNonInteractive`），同时支持租户与本地自定义命令前缀规则，以及按需开启 `optionalHardening`（`wsl`、`osascript` 等研发常见工具）。

### 3.6 出站网络策略（`network-rules.ts`）

- **阶段一端侧执行范围（针对 `web_fetch`）**：
  - 域名黑白名单（支持精确主机名与 `*.domain` 通配，显式拒绝优先）。
  - 明文 HTTP 分级策略：本地回环（`localhost`、`*.localhost`、`127.0.0.0/8`、`::1`）默认 `allow`；提供一键勾选的「允许内网明文 HTTP（RFC 1918 网段与租户配置的内部域名后缀）」选项，适应内网 Wiki / GitLab / Jenkins 等常见部署；企业模式远程公网 `http://` 可设 `prompt` 或 `deny`，个人模式默认关闭强阻断、按需开启，并支持在当前会话内临时信任指定主机。
- **标准 CIDR 策略模型（预留服务端代理与阶段二传输层接入）**：
  - 依据 **IETF RFC 6890** 特殊用途地址注册表定义标准阻断类别枚举：`loopback`、`private`（RFC 1918 / RFC 4193）、`link-local`（RFC 3927，含 `169.254.169.254` 云元数据）、`cgnat`（RFC 6598）、`benchmarking`（`198.18.0.0/15`）、`multicast`、`reserved`。
  - 对外统一提供通用网络白名单字段 `network.egress.allowedCidrs: string[]` 与 `hostnameAllowlist: string[]`，企业内网或使用透明代理时通过标准 CIDR 白名单显式放行。
- **技术边界说明**：上游 `HttpFetchProvider` 底层直接调用 `undici.fetch(url)` 且使用全局 dispatcher，端侧 `tools/pre-execute` 无法阻止短 TTL DNS Rebinding（TOCTOU）以及 `bash`/`curl`/MCP 建连等非 `web_fetch` 出网路径。连接层 IP 固定（自定义 `undici` dispatcher `connect.lookup`、禁用自动重定向并依据 RFC 9110 在跨源跳转时剥离 `Authorization`/`Cookie`/`Proxy-Authorization`）统一规划在服务端出站代理与阶段二传输层实施。

---

## 4. 协议演进、数据库迁移与服务端硬管控

### 4.1 协议版本与向下兼容裁剪

1. 将 `packages/protocol/src/api.ts` 中的 `PROTOCOL_VERSION` 由 `10` 升级至 **`11`**。
2. 在 `apps/server/src/compose.ts` 的 `ComposeCapabilities` 中新增 `securityPolicy?: boolean`（`protocol >= 11` 时开启）。同步将该能力位纳入 `content()` 的 `cacheKey`、`buildState` 与 `expected()` 指纹计算，防止 `v10` 与 `v11` 客户端串用缓存文档。
3. 在 `packages/protocol/src/desired-state.ts` 与 `packages/protocol/src/profile.ts` 中新增 `security` 字段（`DesiredSecurityPolicy`）、扩展 `tools`（增加 `denyCapabilities?: ToolCapability[]`）并新增 `mcpPolicy?: { allowUserDefined?: boolean }`。
4. **旧客户端（`protocol < 11`）裁剪规则**：
   - 因旧客户端使用 `onlyKeys` 严格校验并拒绝未知字段，服务端合成时对 `securityPolicy !== true` 的设备移除 `security`、`mcpPolicy` 与 `tools.denyCapabilities`。
   - 同时将 `tools.denyCapabilities` 展开后与 `tools.deny` 合并为旧版扁平 `tools.deny` 数组下发，确保旧客户端平稳运行且不丧失工具禁用能力。

### 4.2 数据库迁移（`Migration 32`）

遵循 [ADR-0005](adr/0005-portable-storage-tenant-id.md)，在 `apps/server/src/migrations.ts` 追加 `id: 32`，采用 PostgreSQL 与 SQLite 可移植子集：

```sql
CREATE TABLE IF NOT EXISTS tenant_security_policies (
  tenant_id TEXT PRIMARY KEY,
  gateway_dlp_enabled INTEGER NOT NULL DEFAULT 0,
  gateway_dlp_action TEXT NOT NULL DEFAULT 'audit',
  gateway_dlp_config_json TEXT NOT NULL DEFAULT '{}',
  client_guardrails_json TEXT NOT NULL DEFAULT '{}',
  overrides_json TEXT NOT NULL DEFAULT '{}',
  updated_at BIGINT NOT NULL,
  updated_by TEXT
);
```

- `overrides_json` 存储轻量的部门/成员分级覆盖（例如指定研发部门网关 DLP 保留为 `audit` 而其他部门启用 `block`）以及供场景包引用的 `relaxed` / `standard` / `strict` 预定义安全档位。
- 租户安全策略变更后，调用 `store.bumpRevision()` 并主动失效服务端内存策略与预编译 `RegExp` 缓存（对齐 `proxy.ts` 既有的 `store.cacheVersion()` 缓存模式）。

### 4.3 模型网关与远程 MCP 代理硬 DLP

1. **作用端点（仅 `DSMATRIX_GATEWAY=direct`）**：
   - 模型网关 `apps/server/src/proxy.ts`：覆盖 `chat/completions`、`completions`、`responses`、`embeddings`（与现有 `FORWARDED` 列表一致）。
   - 远程 MCP 代理 `apps/server/src/mcp-proxy.ts`：覆盖单条与最多 64 条 JSON-RPC Batch 中的 `tools/call` 请求。
2. **结构化文本提取与性能保护**：
   - 按接口结构精确抽取待检字符串：`chat/completions` 的 `messages[].content` 文本段与 `tool_calls` 参数、`responses` 的 `input` 与 `instructions`、`completions` 的 `prompt`、`embeddings` 的 `input`、`mcp-proxy` 中 `params.arguments`。
   - **显式跳过 base64 图片字段**（`data:image/...`、`image_url`）并限制单规则扫描耗时与最大检视字节，避免 32 MB 大请求阻塞 Node 事件循环。
3. **聚焦入站扫描与可选响应流审计**：
   - 阶段一网关硬 DLP 聚焦**请求入站扫描**；响应流（SSE）默认不做流式正文改写，避免破坏工具调用流式 JSON 参数与代码生成语法。
   - 管理员显式开启响应观察时，响应流采用有界滑动重叠缓冲（常规凭据 `512 B`、PEM 私钥块 `4 KiB`）仅执行 `audit` 记录。
4. **多轮历史污染脱困**：
   - 区分「当前最新消息」与「已有历史消息」命中语义，默认 `blockHistoricalMessages: false`：当管理员从 `audit` 切到 `block` 时，当前最新用户消息或最新工具结果命中高置信规则触发 `block`；已存在于多轮历史中的命中项就地 `redact`（使用租户级稳定 HMAC 占位符）后放行并记审计，避免已有老会话陷入连环阻断。
   - 客户端收到 `400 dlp_policy_blocked` 时不得将该次被拒消息固化进会话历史。
5. **处置行为、Batch 语义与失效策略**：
   - `audit`：放行转发，写入 `gateway.dlp.detected` 审计记录。**观察模式下扫描超时或单规则异常降级放行并记录 `gateway.dlp.scan_timeout` 告警，不返回 `503` 中断业务。**
   - `redact`：对允许脱敏的高置信度命中执行租户级稳定 HMAC 占位替换后转发，写入 `gateway.dlp.redacted`；低置信规则记录 `gateway.dlp.detected`。
   - `block`：
     - 模型网关返回 HTTP `400` OpenAI 兼容错误（`type: 'dlp_policy_blocked'`，附统一 4 要素提示信息且零明文回显），不计入上游 Token 消耗，写入 `gateway.dlp.blocked`。
     - MCP 代理复用 `sendToolQuotaRefusal` 的 JSON-RPC 2.0 规范，返回 HTTP `200` 与 `result: { isError: true, content: [{ type: 'text', text }] }` 及响应头 `x-dsmatrix-mcp-refused: dlp_policy_blocked`。**JSON-RPC Batch 中任一 `tools/call` 命中 `block` 时，整批不转发上游，按每条请求 `id` 逐一返回 `isError: true`**（命中项标注 DLP 拦截原因与 `eventId`，同批其余项说明因同批安全拦截取消执行）。
   - **强制模式 Fail-closed 与紧急逃生阀**：`redact` / `block` 强制模式在引擎不可恢复故障或审计落库失败时停止转发并返回 `503`。服务端提供运维环境变量逃生阀 `DSMATRIX_GATEWAY_DLP_EMERGENCY_BYPASS=1`，启用后网关 DLP 临时降级为仅审计不阻断并写入高危审计事件 `gateway.dlp.emergency_bypass`，用于极端误配置导致全员网关阻断时快速恢复。

### 4.4 哈希链审计、统一拦截提示与三员分立

1. **新增审计动作**：`gateway.dlp.detected`、`gateway.dlp.redacted`、`gateway.dlp.blocked`、`gateway.dlp.scan_timeout`、`gateway.dlp.emergency_bypass`、`security.policy.updated`、`client.security.blocked`、`client.security.redacted`、`client.security.prompted`（服务端 `/v1/audit` 自动补充 `client.` 前缀）。
2. **统一 4 要素拦截提示结构**：所有网关与端侧拦截或询问消息固定包含四项信息——**拦截来源（组织网关 / 组织护栏 / 本机护栏）+ 规则人类可读名称（不回显敏感原文）+ 建议操作 + 事件追踪 ID（`eventId`）**，便于员工自查与提交 IT 排障。
3. **高危标记与队列保护**：上述动作全部纳入 `apps/server/src/audit.ts` 的 `HIGH_RISK_ACTIONS`。在 `apps/server/src/app.ts` 的 `/v1/audit` 入口为 `detail` 增加序列化字节上限校验（如 2 KB），防止大字段拖慢租户级全局串行哈希链（PostgreSQL `pg_advisory_xact_lock`）。
4. **零明文红线**：`detail_json` 严禁写入原始敏感内容或完整工具参数，仅记录 `eventId`、`ruleId`、`category`、`confidence`、`action`、`targetType`、`matchCount`、`hmacFingerprint`。
5. **三员分立权限控制**：租户安全策略读写接口与控制台 `#/security` 严格绑定 `canManageSecurity`（`admin` / `secadmin` 可写，`auditor` 只读查看策略与安全审计，`sysadmin` 无权越界修改安全保密策略）。

---

## 5. 端侧集成、双模式热重载与本地审计

### 5.1 统一插件挂载与个人模式热重载

1. 当前 `src/pro/extension.ts` 在个人模式与企业模式下均加载 `dsmatrix-workbench`（`src/workbench-plugin/index.ts`），但个人模式未传入 `config`，且工作台前端仅通过 `PRO_IPC` 与主进程通信。
2. **热重载与故障降级方案**：
   - 个人模式与企业模式均在 `src/workbench-plugin/index.ts` 内初始化 `host/security/` 护卫服务（`policy-plugin.ts` 继续负责企业托管配置锁定、`ConfigEditor` 保护与单调禁用）。
   - 个人模式配置统一落盘 `~/.dsmatrix/security-guardrails.json`（权限 `0o600`，原子写入）；因原子 `rename` 会替换文件 inode，Host 插件必须**监听父目录 `~/.dsmatrix/` 并过滤目标文件名**（辅以低频 mtime 校验兜底），避免监听静默失效。
   - **损坏与异常降级**：个人配置文件解析失败时回退内置安全默认值并记录告警；企业托管策略文件签名或解析异常时 fail-closed 保留上一份合法已验签缓存并触发重新同步，绝不静默退化为全放行。
   - **登出与 `wipe` 清理**：企业登出或收到设备 `wipe` 指令时，同步清除企业托管策略缓存与待上报企业安全事件队列。

### 5.2 `mcp.allowUserDefined: false` 完整闭环

当前 `reconcile.ts` 在企业模式会继承个人 `mcp-manager` 的非托管 MCP，`policy-plugin.ts` 的 `ConfigEditor` 守卫仅阻止修改或删除已托管 MCP。落实 `mcp.allowUserDefined: false` 须同步完成两处改造：

1. `src/pro/enterprise/reconcile.ts`：当 `mcpPolicy.allowUserDefined === false` 时，跳过合并个人 `inheritedMcpServers`。
2. `src/pro/enterprise/policy-plugin.ts`：在 `ConfigEditor` 守卫中拦截新增、启用或修改任何非托管 MCP 条目。

### 5.3 本地轮转审计与企业关键事件上报

1. 本地写入 `~/.dsmatrix/security-audit/YYYY-MM-DD.jsonl`（单文件与总容量上限自动滚动清理，纳入诊断包脱敏采集范围）。
2. 扩展 `src/pro/enterprise/controller.ts` 的 `uploadDenials()`，使其兼容结构化安全事件（`action`、`target`、`detail`），仅异步上报**拦截、脱敏、高危确认**等安全事件至 `/v1/audit`；绝不上报全量正常工具调用，避免冲击服务端串行哈希链队列。
3. **离线宽限期**：在企业策略 `offline.graceDays` 宽限期内持续执行最后一份已验签策略，待上报安全事件在本地队列按磁盘体积上限暂存，恢复联网后补报。
4. 清理本机日志仅清除本地 JSONL，并在界面说明企业服务端哈希链审计不受影响。

---

## 6. 控制台与工作台界面设计

界面严格遵循 [docs/ui-design-guide.md](ui-design-guide.md)：仅使用 `--dsw-alias-*` / `--dsw-radius-*` 语义令牌、`0.5px` 中性描边、`:hover` 置于 `@media (hover: hover)`、遵循 `style-src 'self'` CSP（零 HTML 内联 `style`）、控件选用 `Switch` / `SegmentedControl` / `Tag` / `Pill`，全量提供 `zh` / `en` 双语。

### 6.1 管理控制台（`apps/console/`）

1. **新增 `#/security`（`page-security.js`）**：收敛全部重型安全策略维护，避免管理员在租户级和每个场景包之间重复维护两套复杂规则表：
   - **近 7 天 DLP 命中统计（灰度闭环）**：基于 `audit_events` 聚合展示 Top 命中规则、命中次数与受影响成员数，支持直接点击一键禁用或追加忽略正则，支撑从 `audit` 平滑切换至 `redact` / `block`。
   - **服务端网关硬 DLP**：总开关、动作模式（`audit` 默认 / `redact` / `block`）、历史消息阻断开关（默认关闭）、部门/成员分级覆盖（如研发保留 `audit`、其他部门启用 `block`）、内置规则开关（含公开示例凭据白名单）、企业自定义正则规则（新建默认 `audit` 并经误报冒烟检查）及实时模拟命中测试器。
   - **租户默认端侧护栏基线**：敏感目录与 `.env` 读取防护、MITRE 命令风险分类动作（`wsl` / `osascript` 等列为可选强化项）、`web_fetch` 域名与内网 `http://` 放行后缀、`mcp.allowUserDefined` 开关、是否允许终端切换至 `danger-full-access`。
   - **成员生效策略排查**：复用 `createProfileResolver` 提供「按成员查询最终生效安全策略与规则来源」视图。
   - 依据三员分立，`auditor` 以只读态渲染。
2. **演进 `page-profiles.js`**：延续既有交互模型，保留 5 项快捷场景模板一键填充 `tools.denyCapabilities` 与 `tools.deny`（并在禁用命令行/代码执行时提示对离线 Python 办公技能的影响），同时支持选择租户预定义安全档位（`relaxed` / `standard` / `strict`），不塞入重型路径/正则表。
3. **演进 `page-audit.js`**：新增 `gateway.dlp.*` 与 `client.security.*` 动作筛选与中文语义渲染。

### 6.2 桌面工作台（`src/workbench-plugin/client/`）

1. **企业模式**（现有顶部已含 7 个 Tab，不新增第 8 个 Tab）：在「概览」与「客户端设置」中提供只读**「安全护栏摘要与近期拦截」**卡片，明确区分“服务端网关硬管控”与“本机软护栏（企业下发）”两类状态，并展示统一 4 要素拦截记录（含 `eventId`）。
2. **个人模式**（在 `DesktopSettingsTab.tsx` 内）：新增开关式**「安全护栏」**分区，提供敏感文件防读取、高危命令拦截、凭据防外泄（默认开启）与远程明文 HTTP 提示（默认关闭、按需开启）4 个开关；针对 `prompt` 类事件（排除凭据目录与高危破坏命令）支持内存级「本次会话记住该路径/主机」轻量豁免，降低误报导致用户直接关闭总开关的概率。

---

## 7. 分阶段实施里程碑、升级兼容性与测试门禁

### 7.1 实施里程碑

| 里程碑 | 交付内容 | 核心验收门禁 |
|---|---|---|
| **M1：共享策略引擎** | 新建 `packages/security-policy`（含 `/catalog` 纯浏览器子入口）；收敛 `redactor.ts` 与 `compose.ts` 既有正则；适配 `apps/server/Dockerfile`、workspace 依赖与 `check-architecture-boundaries.mjs` | `scripts/check-security-policy.mjs`（覆盖租户稳定 HMAC 脱敏、公开示例凭据白名单、低置信降噪、ReDoS 与冒烟检查、不存在路径回溯 `realpathSync.native`、OS 大小写与 `/private/` 前缀、`.env` 保护与模板放行、`apply_patch` 补丁头解析、命令引号字面量剥离与合法 CLI 放行、RFC 6890 CIDR 归类）；`pnpm run check:architecture` |
| **M2：协议与服务端硬管控** | `PROTOCOL_VERSION = 11`、`tools.denyCapabilities` + `tools.deny` 纯并集、`ComposeCapabilities.securityPolicy` 与缓存指纹隔离、旧版 `v10` 展平降级；`Migration 32`（含 `overrides_json`）；`proxy.ts` 与 `mcp-proxy.ts` 硬 DLP（入站扫描、历史污染脱困、跳过 base64 图片、`audit` 超时不 503、Batch 整批逐项回包、紧急逃生阀）；`audit.ts` 与三员分立权限校验 | 扩展 `scripts/check-protocol.mjs` 与 `scripts/check-security-controls.mjs`：真实 HTTP 模型/MCP 桩验证 `audit`/`redact`/`block`、多轮占位符稳定性、历史污染就地脱敏、`audit` 超时不返回 `503`、Batch 部分命中整批拒绝并逐项回包、逃生阀降级、审计表零明文、`v10` 客户端裁剪；SQLite + PostgreSQL（如配置）双库验证 `Migration 32` |
| **M3：端侧统一守卫与热重载** | `src/workbench-plugin/host/security/` 挂载；`agent/created` 差集 `restrict({ deny })`（含 MCP 规范化匹配）；`tools/pre-execute` 审批策略感知（含 `danger-full-access` 语义验证）；`tools/post-execute` 分路保结构清洗并注入 `additionalContexts`；`mcp.allowUserDefined: false` 闭环；父目录 `fs.watch` 热重载与损坏降级；登出/`wipe` 清理与离线宽限期队列 | 新增 `scripts/check-workbench-security.mjs`：真实上游 `dsh` Loader 树验证工具裁剪、敏感读拦截、`approval: 'never'` 下 `onNonInteractive` 决议、`isError` 与 PTC `run_code` 下 `post-execute` 清洗不抛错且注入防重试提示、`mcp.allowUserDefined: false` 阻止新增与继承、原子 `rename` 热重载不丢事件、配置损坏安全降级 |
| **M4：控制台与工作台 UI 及全量门禁** | 控制台 `page-security.js`（含近 7 天命中 Top 统计、部门/成员分级覆盖、成员生效策略排查、DLP 冒烟检查）、模板演进 `page-profiles.js` 与 `page-audit.js`；工作台企业只读摘要卡片与个人 4 开关分区（含会话级轻量豁免与 4 要素拦截提示）；更新根目录 `CHANGELOG.md` 与 `apps/console/CHANGELOG.md` 的 `[Unreleased]` | 扩展 `scripts/check-console-logic.mjs`、`scripts/check-workbench-plugin.mjs` 与 Playwright E2E（验证 `secadmin`/`auditor`/`sysadmin` 权限、Top 统计与一键忽略、DLP 模拟测试器、硬/软来源标识）；执行 `pnpm run lint && pnpm run check:console && pnpm run check:ci` |

### 7.2 升级兼容性与发布顺序

1. **推荐升级顺序**：先升级管理控制台与服务端（`console-v*`），再升级桌面客户端（`v*`）。
2. **默认零回归**：`Migration 32` 创建后 `gateway_dlp_enabled` 默认为 `0`、`gateway_dlp_action` 默认为 `'audit'`、`blockHistoricalMessages` 默认为 `false`；在管理员显式启用前，服务端网关转发与现有客户端行为保持完全一致。
3. **跨版本兼容**：服务端通过 `ComposeCapabilities.securityPolicy` 隔离 `protocol >= 11` 与 `protocol < 11` 设备的缓存和指纹，旧版客户端持续收到由 `denyCapabilities ∪ deny` 展开的合法扁平 `tools.deny`。

### 7.3 测试策略要求

全量测试禁用函数或对象级 Mock，统一基于真实进程、真实 SQLite 与 PostgreSQL（`DSMATRIX_CHECK_DATABASE_URL`）、真实上游 Loader 树、本地真实 HTTP 协议桩及 Playwright 浏览器环境执行，Playwright 选择器必须限定控件语义或角色。
