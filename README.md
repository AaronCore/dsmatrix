# DSMatrix（DS矩阵）

中文 | [English](README_EN.md)

**让 AI 在企业里“既能提效、又管得住”的 DeepSeek Harness（`dsh`）桌面客户端与开源管理平台。IT 一次配置好模型算力、MCP 服务、插件、Skill 方法论、工具安全边界、离线 Python 运行时与品牌标识，员工登录即可安全开工；没有企业配置的个人电脑上，同一安装包也可作为个人桌面客户端开箱即用。**

> [!IMPORTANT]
> **这是社区维护的非官方项目。** 本项目不是 DeepSeek 官方产品，也不代表 DeepSeek。`DeepSeek`、`DeepSeek Harness`、`dsh` 及相关名称和标识归各自权利人所有。

![DSMatrix 企业管理控制台概览](docs/images/console-overview.png)

## 产品观点与企业真实场景

### 我们的产品观点

- **增效是企业愿意试的理由，管得住是企业敢推广的条件。** 员工拿到适合本职工作的模型、工具和方法，登录就能开工；IT 负责人可以按岗位授权、按人或部门设额度、控制在线设备数与静默超时，并清晰看到经公司服务端代理的每一笔用量、费用与策略拦截。
- **真正值得留下的是做事的方法。** 一个熟练运营摸索出来的品牌口径、写作步骤和审稿标准，可以直接沉淀进公司 Skill 库；同岗位同事一键复用，新员工接手时也有现成的起点，能力沉淀在组织而非个人电脑里。
- **AI 沉淀下来的数据与方法，才是企业未来的核心资产。** 购买闭源 SaaS 工具，团队的业务提示词、工作流、调用明细与组织知识往往被锁在外部黑盒里，既带不走也留不住；DSMatrix 全栈开源、支持企业私有化部署，模型路由、技能库、用量数据与审计日志全部留在企业自己的服务器与数据库中。

### IT 负责人最关心的四个落地场景

| 企业真实痛点 | DSMatrix 如何解决 |
|---|---|
| **担心普通员工无意中越权操作**<br>怕把强大的 Agent 发下去后，员工误引导 AI 执行命令行、内网扫描、渗透测试、高频爬虫或危险脚本，带来安全与合规事故 | 通过场景包按岗位精准收紧工具边界：非技术岗位分配 **「办公安全」**（禁用 `bash` 与终端，仅保留安全文档生成）或 **「严格管控」**（连代码执行一并禁用，仅保留阅读、写作与检索）。被禁用的工具不会提供给模型，拦截记录自动上报并写入防篡改链式审计日志。 |
| **需要为管理层与核心团队配专属算力**<br>老板和重点岗位需要顶级推理/长文本模型与充裕额度，同时要防止全员无节制消耗预算 | 场景包支持按全员、部门与**指定个人**精细叠加；在统一模型库中对接多家上游或私有部署模型，为老板与核心团队单独绑定旗舰模型与更高个人额度覆盖，其余岗位按预算设定周期上限，超限自动降级至高性价比模型而不中断工作。 |
| **普通白领不会找、不会装，自行下载怕中病毒**<br>非技术同事不了解如何检索、下载第三方 AI 工具、Python 与环境依赖，自行搜索下载极易误装捆绑木马或恶意软件 | 全公司统一分发 IT 校验过的单一安装包（内置固定版本官方运行时，Windows x64 / macOS arm64 并离线内置签名 `Python 3.12.16` 及常用办公库），支持内网托管安装源与强制升级、定制企业白标 Logo 与应用名；员工无需自己找工具、配环境或挑插件，登录公司账号即进入专属「企业工作台」；插件支持内网 `.tgz` 托管与审核上架，发现风险一键全员卸载。 |
| **个人买会员 / API 单独报销，流程繁琐且成本黑箱**<br>员工各自充值订阅并零散贴发票报销，财务难以核算真实使用情况，离职后密钥也难以收回 | 企业统一采购模型与 MCP 服务，真实上游密钥加密保存于服务端，员工端仅使用自动签发的单设备访问密钥，彻底免除个人垫资与零散报销；离职、账号停用、超出在线设备数上限或达到静默超时后会话自动失效；控制台按成员、部门、模型和 MCP 自动汇总调用与费用，一键导出 UTF-8 CSV 供财务直接对账与部门分摊。 |

## 定位与版本对比

客户端基于上游 `deepseek-harness` 官方桌面底座（`dsh-v0.3.0-rc.3`）构建，采用 `3×3` 圆角点阵鲸鱼 Logo 与独立数据目录 `~/.dsmatrix`，安装包内已包含固定版本的官方 `@deepseek-ai/dsh` 运行时，无需额外安装 Node.js 或 `dsh` CLI。企业功能由桌面客户端与开源管理服务端（`apps/server` + Web 控制台）协同提供。

| 能力维度 | 企业使用（核心能力） | 个人使用 |
|---|---|---|
| **入口与品牌** | 内嵌原生「企业工作台」，支持自定义组织名称、应用品牌名、工作台入口名与 Logo 并热同步 | 默认「桌面设置」入口，个人开箱即用 |
| **接入与认证** | 飞书 / 钉钉 / 企业微信 / OIDC SSO / **三态账号密码登录与防锁死校验**，或下发签名 `managed.json` 离线接入 | 安装后填入自己的 API Key 即可使用 |
| **模型与 MCP** | 服务端模型库（对齐 `llm-pi-ai` 能力与推理等级，协议 v5）与远程 Streamable HTTP MCP 代理（按场景包隔离下发、防篡改身份头透传、流式网关超时与背压控制），真实密钥不出服务端，端侧持单设备密钥 | 使用个人 API Key 与本地/自定义 MCP |
| **Skill 与插件** | 19 套部门与办公 IM 场景包模板 + 70 个开源预置 Skill + 离线内置 Word/Excel/PPT/PDF 核心包 + 文件夹批量导入与员工投稿审核；**协议 v8 插件四级分发策略（`exact`/`min`/`seed`/`manual`）**、内网 npm 镜像源、`.tgz` 托管与 24h 短期令牌 | 内置 [DSH Market Pro](https://github.com/bruc3van/dsh-market-pro) `1.28.3` 与精选插件订阅 |
| **运行环境与分发** | Windows x64 / macOS arm64 离线内置签名 **Python 3.12.16 与办公库运行时**，支持策略下发（`bundled` / `local-first`）与在线同步、内网流式分发（`/v1/runtime-packs`）；支持**服务端托管桌面安装包、`dsmatrix-latest.json` 与强制升级（协议 v7）** | Windows x64 / macOS arm64 离线内置签名 **Python 3.12.16** 与常用办公/数据处理库，支持本机优先/内置优先切换 |
| **额度、安全与审计** | 模型 + MCP 统一四级周期额度、超限降级、财务 CSV 对账；**单人设备并发管控**、**静默超时退出**、**macOS 钥匙串与非 macOS 凭据 fail-closed 加固**、插件策略 HMAC-SHA256 签名与防篡改链式审计 | 无服务端额度与集中审计 |
| **数据隔离** | 独立企业数据目录（`~/.dsmatrix/enterprise/dsh`），受组织「个人模式策略」控制，支持在「客户端设置」受控同步旧版个人数据 | 使用独立客户端数据目录（`~/.dsmatrix/dsh`），支持在「桌面设置」同步旧版数据 |

> [!NOTE]
> DSMatrix `2.0.0` 采用破坏性品牌升级，桌面客户端（`v2.0.0`）与管理控制台及服务端（`console-v2.0.0`）统一版本号并独立发布，详见[客户端更新日志](CHANGELOG.md)、[控制台更新日志](apps/console/CHANGELOG.md)与[企业部署指南](docs/enterprise.zh.md)。

---

## 企业版核心功能

### 端云协同架构

```mermaid
flowchart LR
  C["DSMatrix 客户端（企业工作台 · 品牌白标 · 离线 Python · 独立数据目录）"] -->|"IM / OIDC / 密码登录 · 签名配置与托管更新"| S["开源管理服务端 apps/server（场景包 · 安装包与运行时托管 · 并发与超时管控）"]
  C -->|"个人设备网关密钥 (sk-dsmatrix-...)"| LLM["模型服务端代理 /llm/v1/*"]
  C -->|"个人设备网关密钥 (sk-dsmatrix-...)"| MCP["远程 MCP 代理 /mcp/:id"]
  LLM -->|"鉴权 · 限额降级 · 注入企业密钥"| UP1["OpenAI 兼容上游 / LiteLLM"]
  MCP -->|"实时权限 · tools/call 计数 · 身份头与 Token 注入"| UP2["远程 Streamable HTTP MCP"]
  IT["IT 管理员 / 审计员"] -->|"Web 管理控制台 /console/"| S
  IDP["飞书 / 钉钉 / 企业微信 / OIDC"] <-->|"通讯录同步与单点登录"| S
  S --> DB[("PostgreSQL / SQLite")]
```

### 1. 客户端原生「企业工作台」与组织品牌白标

- **原生侧边栏工作台**：桌面端通过官方插件槽位将「企业工作台」直接集成至官方 Web UI 左侧边栏（外部浏览器访问本地服务时自动静默），员工无需切出客户端即可管理企业资源：
  - **概览**：围绕员工日常视角展示生效岗位场景包、可用模型、受限工具、额度概览、我的设备（支持自助移除旧设备并自动保护当前设备）与账号安全（本地密码修改）；将连接与诊断详情折叠收起并支持一键同步与导出诊断包。
  - **公司 Skill**：查看全员与按场景包下发的 Skill（支持「岗位已配」筛选与来源场景包标识）、一键安装/卸载自选 Skill，并支持员工「向公司分享 Skill」提交团队审核。
  - **公司 MCP**：查看全员与按场景包隔离下发的企业 MCP 服务（支持来源场景包筛选），一键订阅/取消自选 MCP。
  - **公司插件**（协议 v8）：集中展示企业下发插件的分发策略（锁定版本必装 / 最低版本必装 / 首次预装 / 工作台按需安装）与托管源状态，支持安装、启用、卸载、按插件隔离的重试退避及一键安装全部待装插件。
  - **我的额度**（服务端模式）：实时查看当前周期内模型费用、Token、请求数与代理 MCP 调用次数的使用进度及重置时间，切页自动刷新。
  - **客户端设置**：统一提供**连接与数据**（含统一旧版数据同步）、**智能体环境**、**企业组织**（手动同步、诊断包导出、个人模式切换与退出组织）与**客户端更新**入口。
- **底部状态智能提示条**：当设备处于离线宽限期、配置存在异常或阻断型额度耗尽时，界面底部自动提示并支持一键跳转对应页签处理。
- **企业模式严格托管**：企业模式下仅提供组织下发模型，禁用 Computer Use（CUA）扩展工具，移除个人 API Key 引导、模型编辑与个人搜索凭据入口；管理员撤回模型后已打开的会话无需重启即同步更新列表。
- **品牌白标与在线热同步**：控制台「品牌与个性化」（`#/branding`）支持自定义**组织名称**、**应用品牌名称**（替换客户端左上角侧边栏与窗口标题）、**工作台导航名称**及上传方形 **品牌 Logo**（支持 PNG / JPG / WebP / SVG，自动居中裁剪缩放为 128×128，SVG 经白名单安全清洗防 XSS）。控制台提供实时侧边栏预览，保存后所有在线客户端无需重启即可自动同步生效。

![客户端原生企业工作台与组织品牌白标效果](docs/images/dsmatrix-workbench.png)

![企业工作台公司插件标签页与协议 v8 四级分发策略](docs/images/dsmatrix-workbench-plugins.png)

![控制台品牌与个性化实时侧边栏预览](docs/images/console-branding.png)

### 2. 场景包治理、19 套场景模板、70 个开源预置 Skill 与内置办公核心包

- **场景包全生命周期与 Skill 库单源互通**：支持将模型、MCP、插件策略、Skill、工具策略与 Agent Python 运行时策略打包为「场景包」，按全员、部门（递归继承子部门）或个人合并下发；场景包通过 `spec.skillLibrary` 直接引用「Skill 库」条目，在「Skill 库」更新任意 Skill 后，所有引用它的场景包自动同步生效，已有内嵌 Skill 也可一键「转入 Skill 库」。支持版本回滚、软归档与恢复、`baseVersion` 乐观锁防并发覆盖及未保存草稿暂存，在线设备几秒内应用配置修订（`rN`），断网时在宽限期内平滑兜底。
- **Skill 文件夹批量导入与员工投稿审核**：控制台「Skill 库」支持「批量导入文件夹」（`POST /admin/api/skills/batch`），本地自动过滤 `.git`、`node_modules` 等冗余目录，解析多行 YAML frontmatter 块级标量、提示同名冲突并分片上传；同时提供「员工投稿审核」视图，支持在线预览 `SKILL.md`、选择分发范围原子审批上架或填写驳回说明。
- **19 套预置场景包模板**（`#/profiles/templates`）：开箱内置 5 大类共 **19 套**标准中文部门、岗位与办公 IM 模板，支持按部门名称关键词自动匹配组织目录树（自动去重避免父子部门重复绑定），并依据模型目录的真实能力字段（上下文窗口、文本 / 图片输入模态、推理等级）自动选配默认模型，创建时自动将缺失的预置 Skill 写入「Skill 库」并建立引用（永不覆盖库中已有同名自定义版本）：
  - **全员通用（1 套）**：全员基础包（项目状态汇报、跨源信息综合、企业内部沟通与中文去 AI 味润色，不限制工具）。
  - **办公 IM 联动（3 套）**：飞书（官方 `larksuite/cli`，MIT，11 个技能）、钉钉（官方 `DingTalk-Real-AI/dingtalk-workspace-cli / dws`，Apache-2.0，9 个技能）、企业微信（官方 `WecomTeam/wecom-cli`，MIT，9 个技能）；默认不自动勾选，若同时存在禁用终端命令行的受控部门包，控制台实时提示权限并集冲突。
  - **职能部门（5 套）**：行政办公（国标公文排版与制度流程文档）、人力资源（招聘管线、结构化面试与绩效评估）、财务会计（三大报表、预算差异与账目核对）、法务合规（合同红线审查、NDA 初审与合规检查）、采购供应链（供应商评审与供应链风险矩阵）。
  - **业务部门（4 套）**：销售商务（拜访准备与异议应答）、市场品牌（转化文案、内容策略与 SEO 审计）、客户服务（工单分级路由与共情回复）、运营增长（产品上线攻略、A/B 测试与流程优化）。
  - **产品与技术（6 套）**：产品经理（PRD 与 Mermaid 图）、设计创意（UI/UX Pro Max 与前端视觉设计）、研发工程（PR 评审、系统化调试、OWASP 安全加固与架构图）、测试质量（官方 Playwright CLI、Web 测试与 TDD）、运维与 IT 支持（运维手册 SOP 与故障应急复盘）、数据分析（数据分析简报与 SQL 调优）。
- **70 个纯开源预置 Skill 库**：精选飞书/钉钉/企业微信官方开源套件与 `skills.sh` 规范上游仓库（`anthropics/skills`、`anthropics/knowledge-work-plugins`、`op7418/Humanizer-zh`、`chinese-official-writing-skill`、`coreyhaines31/marketingskills`、`ui-ux-pro-max`、`obra/superpowers`、`security-and-hardening`、`microsoft/playwright-cli`、`sql-optimization`、`mermaid-diagrams` 等），全部采用 **MIT / Apache-2.0** 协议、锁定上游 40 位 commit 并随服务端镜像离线分发（含 SHA-256 校验）。可在「Skill 库 → 从预置库导入」中按分类筛选、中英文检索、在线预览 `SKILL.md` 并一键导入（可选按场景包 / 全员 / 员工自选下发）。
- **三级岗位工具安全策略**：模板与自定义场景包均可按岗位精准收紧端侧执行边界——**不限制工具（`standard`）**、**办公安全（`office`：禁用命令行与终端，保留代码执行用于生成文档）**、**严格管控（`strict`：禁用命令行、终端与代码执行，仅保留阅读、写作与检索）**。
- **内置办公安全核心包（`console-v1.3.0`）**：管理服务端随镜像内置 Anthropic 官方 **Word（`docx`）、Excel（`xlsx`）、PowerPoint（`pptx`）、PDF（`pdf`）** 四大办公文档 Skill（锁定上游提交并附带 Apache-2.0 许可证与 SHA-256 清单）。纯内网部署不依赖 GitHub，升级不会静默改写已安装内容；控制台 Skill 库可识别「未启用 / 已启用 / 同名自定义」状态并一键事务级启用缺失项，且支持同修订内容复用与 gzip 压缩下发。

![19 套企业部门与办公 IM 预置场景包模板](docs/images/console-templates.png)

![公司 Skill 库与内置办公安全核心包](docs/images/console-skills.png)

![从开源预置库检索预览并一键导入 Skill](docs/images/console-preset-skills.png)

### 3. 模型库、远程 MCP 服务端代理、内网插件托管与统一额度管控

![MCP 库与服务端代理配置](docs/images/console-mcps.png)

- **统一模型库与流式网关加固（协议 v5）**：在控制台「模型库」中集中对接任意 OpenAI 兼容上游或 LiteLLM，配置目录可见性、单价以及与 `@deepseek-ai/dsh-llm-pi-ai` 严格对齐的**上下文窗口（Token）**、**最大输出 Token 数**、**输入模态（文本 / 图片）**和**推理等级（`reasoningEfforts`）**映射；流式代理具备独立的空闲超时、迭代器清理与背压中断保护；服务商与模型目录变更实时递增配置修订并同步至客户端，停用仍在场景包或回退策略中的模型时提供依赖保护，未登记模型调用直接拒绝。
- **远程 Streamable HTTP MCP 服务端代理与场景包隔离**：支持从标准 `mcpServers` JSON 批量导入企业 MCP（`createOnly` 原子创建防并发覆盖）与 `profile`（仅场景包绑定）隔离下发；开启「经内置网关代理」后，真实上游 URL（含查询参数密钥）与 Headers 加密保存在服务端，下发给员工端时自动改写为 `/mcp/<mcpId>` + 个人设备访问密钥，支持 JSON / SSE 流式响应与 `Mcp-Session-Id` 透传，并支持按模板注入基于成员扩展属性与 OIDC 声明的**防篡改身份 HTTP Header**。停用 MCP 自动从可用列表移除并阻止新订阅。**真实模型与 MCP 上游密钥永不出服务端。**
- **公司插件市场与协议 v8 四级分发策略**：IT 审核通过的插件支持上传 `.tgz` 安装包由服务端内置只读 npm 源托管，并支持组织默认与场景包级内部 npm 镜像源及备用镜像源配置。场景包配置插件时支持 **`exact`（锁定版本必装）**、**`min`（最低版本必装）**、**`seed`（首次预装）**与 **`manual`（工作台按需安装）**四种策略，托管源精确匹配版本并在写操作后即时失效缓存；插件市场索引采用 **24 小时轮换的短期签名令牌**，发现高危插件一键禁用后在线设备自动卸载。
- **模型与 MCP 统一额度管控**：同一套额度体系覆盖 **模型调用**（费用 / Token / 请求数，超限支持硬拦截或自动降级至更经济的模型）与 **MCP 代理调用**（支持按「全部代理 MCP」或指定 MCP 限制调用次数，仅对 `tools/call` 计数，`initialize` 与 `tools/list` 不计入额度，超限时向模型返回清晰提示）：
  - **四级覆盖范围**：全公司合计、部门合计（递归包含子部门）、每位成员默认上限、指定成员覆盖。
  - **多统计周期**：每分钟、每 5 小时（滚动窗口）以及每日、每周、每月（按服务端时区重置）。
- **用量分析与财务对账导出**：分别提供模型用量（请求数、Token、费用、首字延迟）与 MCP 用量（调用总量、成功率、平均及 P50 / P95 耗时，按 MCP / 工具名 / 成员 / 部门排行及失败拦截明细），均支持**按调用状态筛选**与 UTF-8 CSV 导出对账。

![MCP 调用统计与明细分析](docs/images/console-mcp-usage.png)

![模型与 MCP 统一额度管控](docs/images/console-quotas.png)

### 4. 离线 Agent Python 运行时与企业客户端托管更新

![已接入设备与终端 Agent 运行时状态](docs/images/console-devices.png)

![企业客户端托管更新与强制升级策略](docs/images/console-updates.png)

- **内置离线 Agent Python 与办公库运行时**：Windows x64 与 macOS arm64 安装包内离线集成签名 `Python 3.12.16`（`agent-runtime-v3.12.16-r1`）及常用办公与数据处理库（Python `pandas`、`openpyxl`、`python-docx`、`python-pptx`、`pypdf`、`pdfplumber`、`reportlab`、`Pillow`、`matplotlib` 与 Node `docx`、`pptxgenjs`、`exceljs`、`pdf-lib`），支持按需导入，无需员工单独安装 Python 或 Xcode CLT；内置 Ed25519 签名校验、启动全量文件树完整性校验与自动修复，并支持管理员只读加固部署模式。
- **企业运行时策略下发与在线同步（协议 v6）**：场景包支持配置终端 Python 运行时模式（`bundled` / `local-first`）与平台指定包 SHA-256；管理服务端提供 `/admin/api/runtime-packs` 上传管理与 `/v1/runtime-packs` 认证流式下载（带 SHA-256 校验）。客户端支持在线同步 `agentRuntime` 策略并在需要重启生效时提示重启，在统一的「智能体环境」界面展示能力状态、来源与完整性，并向服务端上报终端运行时状态。
- **企业客户端版本托管与强制升级（协议 v7）**：控制台「设备与接入 → 客户端更新」支持录入更新说明、按平台上传安装包（支持 Windows / macOS / Linux，默认上传上限 `512 MiB`，可配置至 `2048 MiB`）、按 SHA-256 摘要存储去重、核对在用设备平台覆盖率并一键发布或撤回版本。组织升级策略支持切换 **「跟随服务端托管（纯内网不访问 GitHub）」** 与 **「官方 GitHub 更新源」**（使用 `dsmatrix-latest.json` 清单），并支持开启自动检查、**强制升级**与**最低客户端版本**限制；Windows 更新经 SHA-256 校验后静默安装并展示原生重启状态窗。

### 5. 身份认证、设备会话安全与企业级审计

![成员与组织目录树管理](docs/images/console-members.png)

![登录与通讯录接入及独立账号密码认证](docs/images/console-identity.png)

![单人在线设备数管控与静默超时退出策略](docs/images/console-security.png)

- **零配置初始化、三态账号密码与 SSO 防锁死**：服务端只需配置 `DSMATRIX_BOOTSTRAP_TOKEN` 即可启动，控制台提供三步初始化向导与单页登录界面；支持飞书 / 钉钉 / 企业微信通讯录自动同步与扫码登录、CSV 批量导入（支持生成随机初始密码与一次性分发清单）及 OIDC SSO 登录；支持组织级三态密码策略（**关闭 / 仅管理员应急 / 全员启用**）与 SSO 可用性证明防锁死保护（关闭最后密码应急通道前须存在已完成当前 SSO 真实登录验证的管理员）。密码采用 `scrypt` 加盐哈希与恒定时间比对，强制 8–128 位含英文字母与数字，连续输错 5 次锁定 15 分钟并支持管理员解锁，支持初始密码首次登录强制改密与自助改密。
- **单人在线设备数量管控**：管理员可在控制台「设备与接入 → 员工接入」配置同一成员同时允许保持登录并接入组织的设备上限（默认单设备，支持设为 `1–100` 台或不限制）；超出上限时可选 **「踢出最旧设备」** 或 **「拒绝新设备登录」**，同一设备重新登录自动复用记录，员工也可在工作台「我的设备」自助移除旧设备。
- **静默超时自动退出**：支持组织级开关与 `15–1440` 分钟超时时长配置（预设 30 分钟 / 1 小时 / 2 小时 / 8 小时）；客户端综合操作系统空闲时间、锁屏/休眠状态与窗口交互及模型/MCP 业务请求上报活跃，后台轮询请求不续期，达到设定静默时长后客户端与控制台会话自动失效并要求重新登录。
- **端侧安全隔离、凭据加固与防篡改链式审计**：
  - 每台已接入设备持有独立的设备访问密钥，员工离职或被停用后密钥立即失效，端侧自动清除企业配置并记录主动退出 / 被动驱逐 / 吊销状态。
  - 企业模式使用独立数据目录（`~/.dsmatrix/enterprise/dsh`），不读写个人数据或 `~/.dsh`；管理员可通过组织级「个人模式策略」开关控制员工是否允许切回个人模式。
  - **钥匙串与凭据存储加固**：macOS 通过 `Security.framework` 静默探测钥匙串权限并在拒绝时阻止企业登录与降级明文；非 macOS 平台默认采取 fail-closed 策略阻止明文回退；企业插件策略缓存引入 HMAC-SHA256 完整性签名；Host 诊断日志对跨分块令牌实施脱敏。
  - 被场景包禁用的工具不会暴露给模型，拦截事件自动上报；服务端所有管理操作与安全事件写入 **防篡改链式审计日志**，支持审计员只读视图、高级筛选（关键词 / 来源 / 日期 / 高危 / 工具拦截）与防跨站 CSV / 含哈希链 JSON 合规导出。

---

## 企业部署、接入与版本状态

### 两种部署方式

| 部署模式 | 适用阶段与特点 | 快速启动 |
|---|---|---|
| **文件模式** | 零服务端依赖，将签名的 `managed.json` 放置到系统目录即可下发模型地址、插件订阅、Skill 与工具策略 | 按 [企业部署指南](docs/enterprise.zh.md) 生成配置 |
| **服务端模式** | 完整体验控制台、IM / OIDC / 账号密码登录、场景包、品牌白标、模型/MCP 代理、额度管控、客户端与运行时托管、设备与超时策略及链式审计（Docker Compose + PostgreSQL） | `docker compose -f deploy/docker-compose.yml up -d --build server` |

部署前请在 [`deploy/`](deploy) 目录参照 [`deploy/.env.example`](deploy/.env.example) 配置环境变量（`DSMATRIX_PUBLIC_URL`、`DSMATRIX_SERVER_SECRET`、`POSTGRES_PASSWORD` 与首次初始化所需的 `DSMATRIX_BOOTSTRAP_TOKEN`；无需提前在 `.env` 填写 SSO，启动后可在控制台向导中完成企业 SSO 接入、连通性测试或切换账号密码三态策略）；[`deploy/docker-compose.yml`](deploy/docker-compose.yml) 已配置 `server-data` 持久卷用于保存服务端托管的桌面客户端安装包（`DSMATRIX_CLIENT_RELEASES_DIR=/data/client-releases`）与离线 Agent 运行时包（`DSMATRIX_RUNTIME_PACKS_DIR=/data/runtime-packs`）。也可以直接拉取独立发布的管理服务端容器镜像（对应 `console-v*` 标签）：

```bash
docker pull ghcr.io/bruc3van/dsmatrix-server:latest
```

### 上线与使用流程

1. **IT 管理员部署**：启动服务端并访问 `http://<服务端地址>:<端口>/console/`（本地默认 `http://127.0.0.1:8080/console/`，服务内置 `/healthz` 健康检查端点并返回当前版本号），接入飞书 / 钉钉 / 企微 / OIDC 或启用账号密码登录，在「Skill 库」一键启用内置办公安全核心包，在「场景包 → 模板」一键初始化各部门策略，在「设备与接入」按需配置设备并发上限、静默超时与客户端更新源，并可在「品牌与个性化」配置企业名称与 Logo。
2. **下发接入配置**：将 `enrollment.json` 放到员工桌面端系统目录，或通过加入地址引导员工在客户端接入。
3. **员工开箱即用**：打开客户端点击「登录 <公司名>」，在系统浏览器完成 SSO 或账号密码登录并返回客户端，侧边栏立即呈现企业品牌与「企业工作台」，所有模型、MCP、Skill、Python 运行时与工具策略自动生效。

### 独立版本与交付状态

- **管理控制台与服务端（`console-v2.0.0`）**：采用独立版本号（`console-v*`）与容器镜像（`ghcr.io/bruc3van/dsmatrix-server`）发布。`2.0.0` 正式版完成 DSMatrix 品牌升级（`DSMATRIX_*` 环境变量、`dsmatrix-server` 加密盐与 `migrate-legacy.ts` 离线迁移脚本）、`3×3` 点阵鲸鱼 Logo 焕新、协议 v8 场景包插件四级分发策略与托管源精确版本匹配、Skill 文件夹批量导入与员工投稿审核、MCP 按场景包隔离下发与 `createOnly` 原子创建、流式网关空闲超时与背压加固以及零内联样式 CSP 约束；完整历史记录见[控制台更新日志](apps/console/CHANGELOG.md)。
- **桌面客户端（`v2.0.0`）**：`2.0.0` 正式版完成品牌升级（`app.dsmatrix.desktop`、`dsmatrix://`、`dsmatrix-latest.json`、`~/.dsmatrix` 独立数据目录）与 `3×3` 点阵鲸鱼图标体系重构，基于上游 `deepseek-harness` 官方桌面底座（`dsh-v0.3.0-rc.3`）重建应用外壳，统一个人与企业模式的旧版数据受控同步，新增「公司插件」页签、个人模式 Python 运行时本机优先/内置优先切换、非 macOS 凭据 fail-closed 加固及插件策略 HMAC-SHA256 签名，并将内置插件市场 [DSH Market Pro](https://github.com/bruc3van/dsh-market-pro) 升级至 `1.28.3`；完整历史记录见[客户端更新日志](CHANGELOG.md)。
- **后续方向**：详见[路线图](docs/roadmap.md)。

---

## 下载安装与个人桌面端

同一个安装包同时服务企业员工与个人用户。在没有企业配置的电脑上，客户端就是一个完整的个人 DeepSeek Harness 桌面客户端，无需任何服务端部署。

### 下载安装包

从 [GitHub Releases](https://github.com/bruc3van/dsmatrix/releases) 下载对应平台安装包（已内置固定版本官方 `@deepseek-ai/dsh` 运行时，首次启动不会运行 `npm install`）：

| 设备与系统 | 安装包后缀 | 首次打开提示 |
|---|---|---|
| macOS（Apple Silicon M 系列） | `mac-arm64.dmg` | 未完成公证签名：拖入「应用程序」打开后，在 **系统设置 → 隐私与安全性** 点击 **仍要打开**；若提示已损坏可运行 `xattr -dr com.apple.quarantine "/Applications/DSMatrix.app"` |
| macOS（Intel） | `mac-x64.dmg` | 同上 |
| Windows（64 位 Intel/AMD） | `win-x64.exe` | 在 Microsoft Defender SmartScreen 点击 **更多信息 → 仍要运行** |
| Linux（64 位 Intel/AMD） | `linux-x86_64.AppImage` | 详见[使用指南](docs/user-guide.zh.md#linux-x64-安装) |
| Ubuntu 24.04（64 位安装版） | `linux-amd64.deb` | 详见[使用指南](docs/user-guide.zh.md#linux-x64-安装) |

> [!NOTE]
> **从旧版 DSH Desktop Pro 升级（破坏性变更）：** DSMatrix 使用独立应用标识与数据目录（`~/.dsmatrix`），与旧版并行安装、不自动覆盖。
> - **个人用户**：安装并打开 DSMatrix 后，在「桌面设置 → 连接与数据 → 个人数据」点击 **同步旧版数据** 迁移会话、设置、Skill 与插件；确认无误后再卸载旧版应用。
> - **企业部署**：需按[企业部署指南](docs/enterprise.zh.md#存量部署升级从旧版-dsh-desktop-pro-迁移至-dsmatrix)更新环境变量、运行一次性迁移脚本 `node src/migrate-legacy.ts`，员工安装新版客户端并登录组织后，可在「企业工作台 → 客户端设置」同步旧版数据。

### 个人使用概览

![DSMatrix 个人桌面客户端](docs/images/dsmatrix-home.png)

- **开箱即用**：首次启动填入自己的 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) API Key（或稍后在设置中配置），选择工作区目录即可开始会话；也可连接本机已有的官方 Web UI 或自定义地址。
- **离线内置 Python 与办公库**：Windows x64 与 macOS arm64 安装包离线内置签名 `Python 3.12.16` 与常用办公/数据处理库，按需导入即可直接生成和解析 Word、Excel、PPT、PDF 与图表，无需自行安装 Python 或编译环境；可在「桌面设置 → 智能体环境」切换自动本机优先 / 内置优先来源、重检或移除。
- **后台常驻与安全**：关闭窗口后在托盘 / 菜单栏持续运行，自动更新通过 `dsmatrix-latest.json` 并校验 HTTPS、域名白名单、签名延续性与 SHA-256；窗口启用沙箱与上下文隔离。
- **插件与 MCP 生态**：首次启动默认订阅精选插件索引（`https://dsh-market-pro.com/index.json`，仅添加订阅，不自动安装），并内置 [DSH Market Pro](https://github.com/bruc3van/dsh-market-pro) `1.28.3`（个人模式默认启用，可在「桌面设置」或官方「插件 → 已安装」管理），一站式管理插件、技能与 200 个精选 / 托管 MCP，支持版本降级、批量更新、npm 来源筛选、全局通知、安装后 AI 安全审查及对话内选型（`/dsh-market-pro`、`/dsh-mcp-pro`）。

---

## 文档、常见问题与许可证

### 推荐阅读

- [企业部署指南](docs/enterprise.zh.md)：文件模式、`managed.json` 签名、Docker Compose、模型/MCP 网关与飞书/钉钉/企微/OIDC 配置（[控制台更新日志](apps/console/CHANGELOG.md)）。
- [使用指南](docs/user-guide.zh.md)：个人连接方式、数据目录、Linux 安装、后台运行与预置订阅。
- [桌面客户端架构](docs/desktop-client-architecture.zh.md) · [开发指南](docs/development.zh.md) · [路线图](docs/roadmap.md) · [架构决策记录](docs/adr) · [贡献指南](CONTRIBUTING.md)。

### 常见问题

- **Q：没有飞书、钉钉、企业微信或 OIDC，能部署企业版吗？** 可以。仅配置 `DSMATRIX_BOOTSTRAP_TOKEN`（或设置 `DSMATRIX_PASSWORD_LOGIN=1`）即可启动服务端，并在控制台「成员与组织 → 登录与通讯录」切换「账号密码登录」策略（关闭 / 仅管理员应急 / 全员启用），实现纯离线或独立运行，具备强密码校验、5 次连续失败自动锁定 15 分钟与首次登录强制改密保护；接入企业 SSO 时也可保留「仅管理员应急」作为 IdP 故障时的 Break-glass 入口。
- **Q：个人用户能用吗？** 可以。没有企业配置时就是完整的个人桌面端，无需任何服务器。
- **Q：企业模式会读取或改动我的个人数据吗？** 不会。企业模式使用独立数据目录（`~/.dsmatrix/enterprise/dsh`），不读写个人数据或 `~/.dsh`；在组织策略允许时切回个人模式，原有会话与插件仍完整保留。
- **Q：纯内网环境可以使用内置与预置的开源 Skill 吗？** 可以。管理服务端已将 4 个 Anthropic 官方办公 Skill（Word / Excel / PPT / PDF）以及 70 个官方 IM（飞书 / 钉钉 / 企业微信）与 `skills.sh` 精选开源 Skill（共 74 个，全部 MIT / Apache-2.0 协议并附带 SHA-256 清单）随服务端镜像离线打包，启用与导入过程完全不访问外网或 GitHub。
- **Q：桌面客户端只是网页套壳吗？** 客户端窗口加载官方 Web UI，同时负责内置官方运行时与离线 Python 环境管理、原生企业工作台注入、托盘常驻、通知、权限边界、SHA-256 更新、钥匙串保护与企业配置校验，不维护分叉产品界面。
- **Q：如何咨询付费支持？** 如需部署协助、升级与故障响应、身份源/网关对接或定制集成，欢迎发邮件联系：[brucevan@foxmail.com](mailto:brucevan@foxmail.com)。功能全部开源，没有付费版；付费支持卖的是服务。价格与响应时限确定前不在此承诺。

### 交流群与联系

欢迎微信扫码加入 **DSMatrix（DS矩阵）交流群**，交流企业私有化部署、场景包配置、办公 IM 联动与使用反馈：

<img src="docs/images/wechat-group-qr.jpg" alt="DSMatrix 微信交流群" width="240" />

> 微信群二维码 7 天内有效（12 月 24 日前）；如已过期，欢迎提交 Issue 或发送邮件至 [brucevan@foxmail.com](mailto:brucevan@foxmail.com) 获取最新入群二维码。

### 相关项目与许可证

- [awesome-dsh-plugin-pro](https://github.com/bruc3van/awesome-dsh-plugin-pro)：个人模式预置插件订阅的数据来源。
- [DSH Market Pro](https://github.com/bruc3van/dsh-market-pro)：随客户端内置的插件、Skill 与 200 个精选 / 托管 MCP 一站式市场。
- [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)：官方 `dsh` 运行时与 Web UI 上游项目。

本项目以 [Apache-2.0](LICENSE) 许可证开源（`0.6.0` 起改用 Apache License 2.0；`0.5.29` 及更早版本沿用 MIT 许可证）。许可证仅适用于本仓库维护的代码与素材；官方 `@deepseek-ai/dsh` 及内置第三方组件分别适用各自许可证。“DSH”仅用于说明兼容对象，不代表官方关系。
