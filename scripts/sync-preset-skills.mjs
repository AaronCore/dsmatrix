/**
 * Sync and vendor the curated preset skill catalog into `apps/server/preset-skills/`.
 *
 * Every third-party skill is fetched from a pinned 40-char commit on its canonical
 * GitHub repository (verified against `skills.sh` and official IM repos), preserving
 * the exact upstream `LICENSE` file (`MIT` or `Apache-2.0` only — never fabricated).
 *
 * All files are validated as regular UTF-8 text with ASCII-only relative paths,
 * checked for JS/Python syntax errors, validated via `validateProfileSpec`, and
 * recorded with SHA-256 digests in `apps/server/preset-skills/manifest.json`.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateProfileSpec } from '@dsmatrix/protocol'

const ROOT = fileURLToPath(new URL('../apps/server/preset-skills/', import.meta.url))
const CATALOG_VERSION = 'preset-skills-2+official-im+skills-sh'

const ALLOWED_LICENSES = new Set(['MIT', 'Apache-2.0'])
const IGNORED_SEGMENTS = new Set(['.clawhub', 'agents', '__pycache__', '.git', 'node_modules', 'tests', 'evals'])
const IGNORED_BASENAMES = new Set(['_meta.json', '.dsh-market-pro.json', 'package-lock.json', 'openclaw.plugin.json', '.DS_Store'])
const IGNORED_FILE_RE = /^test_.*\.py$/i
const BINARY_EXT_RE = /\.(png|jpe?g|gif|webp|ico|bmp|svgz|pdf|zip|tar|gz|tgz|woff2?|ttf|eot|exe|dll|so|dylib|bin|wasm|pyc)$/i
const FORBIDDEN_LICENSE_RE = /\b(proprietary|all rights reserved|agpl|gpl-?v?[23])\b|"license"\s*:\s*"commercial"/i
const ASCII_PATH_RE = /^[\w./ -]{1,200}$/
const utf8Fatal = new TextDecoder('utf-8', { fatal: true })

const REPOS = {
  lark: { repo: 'larksuite/cli', commit: '0a061e4c811dbb208b2aa0f8dba826fef1a05d6b', license: 'MIT', licensePath: 'LICENSE' },
  dingtalk: { repo: 'DingTalk-Real-AI/dingtalk-workspace-cli', commit: '94fe317f83faa57b74401513a6494c9b70e248f1', license: 'Apache-2.0', licensePath: 'LICENSE', noticePath: 'NOTICE' },
  wecom: { repo: 'WecomTeam/wecom-cli', commit: '078e7e10c2c815734892d60b915f155d39e6687b', license: 'MIT', licensePath: 'LICENSE' },
  anthropicSkills: { repo: 'anthropics/skills', commit: 'c82f95bc9d46711013adb11f692bcd915f559ce0', license: 'Apache-2.0' },
  anthropicKwp: { repo: 'anthropics/knowledge-work-plugins', commit: 'ac1fedc80c3113d3e2dee55b7c5a17ff887d0c25', license: 'Apache-2.0', licensePath: 'LICENSE', trimApacheTail: true },
  humanizerZh: { repo: 'op7418/Humanizer-zh', commit: 'f4518a8eab97b8bfebc66a89d34320a89bef6930', license: 'MIT', licensePath: 'LICENSE' },
  gongwen: { repo: 'gongyu0918-debug/chinese-official-writing-skill', commit: '8fa676bdcf47283e164077a9c6ad040cbeb8c2ab', license: 'MIT', licensePath: 'LICENSE' },
  marketing: { repo: 'coreyhaines31/marketingskills', commit: '911ac974ec2f6891e99622f6fa4b5233fde86878', license: 'MIT', licensePath: 'LICENSE' },
  uiUxProMax: { repo: 'nextlevelbuilder/ui-ux-pro-max-skill', commit: '9ea32acb021f2a8cc1389cc941f9219c75d16e8e', license: 'MIT', licensePath: 'LICENSE' },
  superpowers: { repo: 'obra/superpowers', commit: '22f0b463e7a5e579904dd6211a520321035526f7', license: 'MIT', licensePath: 'LICENSE' },
  addySkills: { repo: 'addyosmani/agent-skills', commit: '57d90c8b288b6d87787e6451f24af6e095ef4488', license: 'MIT', licensePath: 'LICENSE' },
  playwrightCli: { repo: 'microsoft/playwright-cli', commit: '57a222af808cdabefb76413a8f4f10f8562e4ca2', license: 'Apache-2.0', licensePath: 'LICENSE' },
  awesomeCopilot: { repo: 'github/awesome-copilot', commit: 'a79765242d31b158ce279f11a88f7eb155a52aea', license: 'MIT', licensePath: 'LICENSE' },
  softaworks: { repo: 'softaworks/agent-toolkit', commit: '3027f20f3181758385a1bb8c022d4041dfb4de84', license: 'MIT', licensePath: 'LICENSE' },
}

const GITHUB_SKILLS = [
  // 1. Feishu Official (larksuite/cli, MIT)
  { repoKey: 'lark', path: 'skills/lark-shared', id: 'lark-shared', source: 'lark-official', category: 'im', title: '飞书 CLI 认证与通用规范', titleEn: 'Feishu CLI Auth & Shared Rules', description: '飞书官方 lark-cli 认证、身份权限检查、高风险操作确认与通用参数规范', descriptionEn: 'Authentication, permission checks, high-risk confirmation, and shared rules for official lark-cli.' },
  { repoKey: 'lark', path: 'skills/lark-im', id: 'lark-im', source: 'lark-official', category: 'im', title: '飞书消息与交互卡片', titleEn: 'Feishu IM & Interactive Cards', description: '飞书单聊/群聊消息收发、群历史记录读取、话题回复及交互式卡片构建与发送', descriptionEn: 'Send/read Feishu chats, thread replies, and build interactive cards via lark-cli.' },
  { repoKey: 'lark', path: 'skills/lark-doc', id: 'lark-doc', source: 'lark-official', category: 'im', title: '飞书云文档读写', titleEn: 'Feishu Docs', description: '创建、读取、更新与管理飞书新版云文档（Docx），支持结构化块与权限操作', descriptionEn: 'Create, read, update, and manage Feishu cloud documents via lark-cli.' },
  { repoKey: 'lark', path: 'skills/lark-base', id: 'lark-base', source: 'lark-official', category: 'im', title: '飞书多维表格 (Bitable)', titleEn: 'Feishu Bitable', description: '读写与管理飞书多维表格的数据表、字段视图、记录批处理与权限配置', descriptionEn: 'Manage Feishu Bitable tables, fields, views, and batch records via lark-cli.' },
  { repoKey: 'lark', path: 'skills/lark-calendar', id: 'lark-calendar', source: 'lark-official', category: 'im', title: '飞书日历与日程安排', titleEn: 'Feishu Calendar', description: '查询忙闲、创建与管理飞书日历日程、邀请参会人及会议室联动', descriptionEn: 'Check availability, schedule events, and manage meeting rooms in Feishu Calendar.' },
  { repoKey: 'lark', path: 'skills/lark-meeting', id: 'lark-meeting', source: 'lark-official', category: 'im', title: '飞书会议与妙记纪要', titleEn: 'Feishu Meetings & Minutes', description: '管理飞书视频会议、获取会议详情、读取妙记转写记录与参会统计', descriptionEn: 'Manage Feishu meetings and retrieve transcripts and minutes via lark-cli.' },
  { repoKey: 'lark', path: 'skills/lark-task', id: 'lark-task', source: 'lark-official', category: 'im', title: '飞书任务与待办协作', titleEn: 'Feishu Tasks', description: '创建、指派、评论和跟进飞书任务清单及任务完成状态同步', descriptionEn: 'Create, assign, comment on, and track Feishu tasks and checklists.' },
  { repoKey: 'lark', path: 'skills/lark-approval', id: 'lark-approval', source: 'lark-official', category: 'im', title: '飞书 OA 审批流程', titleEn: 'Feishu Approvals', description: '查询飞书审批定义与审批实例、发起审批及查看审批进度与处理意见', descriptionEn: 'Query approval definitions, initiate instances, and inspect approval status in Feishu.' },
  { repoKey: 'lark', path: 'skills/lark-wiki', id: 'lark-wiki', source: 'lark-official', category: 'im', title: '飞书知识库空间', titleEn: 'Feishu Wiki', description: '检索、浏览与维护飞书 Wiki 知识库空间节点、文档挂载与成员权限', descriptionEn: 'Browse and manage Feishu Wiki spaces, nodes, and member permissions.' },
  { repoKey: 'lark', path: 'skills/lark-workflow-meeting-summary', id: 'lark-workflow-meeting-summary', source: 'lark-official', category: 'im', title: '飞书会议纪要工作流', titleEn: 'Feishu Meeting Summary Workflow', description: '串联飞书会议妙记、云文档生成与群消息通知的端到端会议纪要工作流', descriptionEn: 'End-to-end Feishu workflow summarizing meetings into docs and notifying chats.' },
  { repoKey: 'lark', path: 'skills/lark-workflow-standup-report', id: 'lark-workflow-standup-report', source: 'lark-official', category: 'im', title: '飞书站会与周报工作流', titleEn: 'Feishu Standup Report Workflow', description: '基于飞书任务、日程与消息自动汇总团队站会同步与周报的工作流', descriptionEn: 'Automate Feishu standup and weekly reports from tasks, calendar, and messages.' },

  // 2. DingTalk Official (DingTalk-Real-AI/dingtalk-workspace-cli, Apache-2.0)
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-shared', id: 'dingtalk-shared', source: 'dingtalk-official', category: 'im', title: '钉钉 DWS 共享执行规范', titleEn: 'DingTalk DWS Shared Contract', description: '钉钉官方 dingtalk-workspace-cli (dws) 全局执行契约、URL 预检与跨产品路由', descriptionEn: 'Shared execution contract and routing guide for official DingTalk Workspace CLI (dws).' },
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-chat', id: 'dingtalk-chat', source: 'dingtalk-official', category: 'im', title: '钉钉群聊与机器人消息', titleEn: 'DingTalk Chat & Bot Messaging', description: '通过钉钉官方 dws CLI 创建群聊、管理群成员并向群内发送消息通知', descriptionEn: 'Manage DingTalk group chats and send bot notifications via official dws CLI.' },
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-doc', id: 'dingtalk-doc', source: 'dingtalk-official', category: 'im', title: '钉钉文档读写与协作', titleEn: 'DingTalk Docs', description: '通过钉钉官方 dws CLI 创建、读取和更新钉钉在线文档', descriptionEn: 'Create, read, and update DingTalk cloud docs via official dws CLI.' },
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-aitable', id: 'dingtalk-aitable', source: 'dingtalk-official', category: 'im', title: '钉钉 AI 表格 (多维表)', titleEn: 'DingTalk AI Table', description: '操作钉钉 AI 表格数据表、字段与批量记录（含官方 dws CLI 契约）', descriptionEn: 'Read and update DingTalk AI Tables, schemas, and records via official dws CLI.' },
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-calendar', id: 'dingtalk-calendar', source: 'dingtalk-official', category: 'im', title: '钉钉日历与日程安排', titleEn: 'DingTalk Calendar', description: '查询忙闲、创建与管理钉钉日程及会议室安排', descriptionEn: 'Check availability and manage DingTalk calendar events via official dws CLI.' },
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-minutes', id: 'dingtalk-minutes', source: 'dingtalk-official', category: 'im', title: '钉钉会议纪要与转写', titleEn: 'DingTalk Meeting Minutes', description: '获取钉钉会议录音转写与会议纪要摘要内容', descriptionEn: 'Retrieve DingTalk meeting transcripts and minutes via official dws CLI.' },
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-todo', id: 'dingtalk-todo', source: 'dingtalk-official', category: 'im', title: '钉钉待办任务协作', titleEn: 'DingTalk To-Do Tasks', description: '创建、指派、查询与完成钉钉待办任务清单', descriptionEn: 'Create, assign, and complete DingTalk to-do tasks via official dws CLI.' },
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-wiki', id: 'dingtalk-wiki', source: 'dingtalk-official', category: 'im', title: '钉钉知识库空间', titleEn: 'DingTalk Wiki', description: '检索、浏览与维护钉钉企业知识库及空间页面', descriptionEn: 'Search and manage DingTalk workspace knowledge bases via official dws CLI.' },
  { repoKey: 'dingtalk', path: 'skills/multi/dingtalk-contact', id: 'dingtalk-contact', source: 'dingtalk-official', category: 'im', title: '钉钉通讯录与组织查询', titleEn: 'DingTalk Contacts & Directory', description: '按姓名、工号或部门查询钉钉企业通讯录成员与组织架构', descriptionEn: 'Search DingTalk organization directory, departments, and members via official dws CLI.' },

  // 3. WeCom Official (WecomTeam/wecom-cli, MIT)
  { repoKey: 'wecom', path: 'skills/wecomcli-shared', id: 'wecomcli-shared', source: 'wecom-official', category: 'im', title: '企业微信 CLI 认证与通用规范', titleEn: 'WeCom CLI Auth & Shared Rules', description: '企业微信官方 wecom-cli 前置检查、扫码授权及 ID 隐私保护通用规范', descriptionEn: 'Preflight auth, authorization checks, and ID-privacy rules for official wecom-cli.' },
  { repoKey: 'wecom', path: 'skills/wecomcli-message', id: 'wecomcli-message', source: 'wecom-official', category: 'im', title: '企业微信消息与群聊通知', titleEn: 'WeCom Messaging', description: '通过企业微信官方 wecom-cli 发送文本、Markdown 与文件消息通知', descriptionEn: 'Send WeCom text, Markdown, and file messages via official wecom-cli.' },
  { repoKey: 'wecom', path: 'skills/wecomcli-doc', id: 'wecomcli-doc', source: 'wecom-official', category: 'im', title: '企业微信文档协作', titleEn: 'WeCom Docs', description: '通过企业微信官方 wecom-cli 创建、读取与编辑企业微信文档', descriptionEn: 'Create, read, and edit WeCom documents via official wecom-cli.' },
  { repoKey: 'wecom', path: 'skills/wecomcli-smartsheet', id: 'wecomcli-smartsheet', source: 'wecom-official', category: 'im', title: '企业微信智能表格', titleEn: 'WeCom SmartSheet', description: '操作企业微信智能表格子表、字段视图与记录增删改查', descriptionEn: 'Manage WeCom SmartSheet sub-tables, fields, and records via official wecom-cli.' },
  { repoKey: 'wecom', path: 'skills/wecomcli-calendar', id: 'wecomcli-calendar', source: 'wecom-official', category: 'im', title: '企业微信日程安排', titleEn: 'WeCom Calendar', description: '创建、查询与管理企业微信个人及团队日程安排', descriptionEn: 'Create and manage WeCom calendar events via official wecom-cli.' },
  { repoKey: 'wecom', path: 'skills/wecomcli-meeting', id: 'wecomcli-meeting', source: 'wecom-official', category: 'im', title: '企业微信预约会议', titleEn: 'WeCom Meetings', description: '预约、查询、修改与取消企业微信线上会议及参会成员', descriptionEn: 'Schedule, inspect, and manage WeCom meetings via official wecom-cli.' },
  { repoKey: 'wecom', path: 'skills/wecomcli-todo', id: 'wecomcli-todo', source: 'wecom-official', category: 'im', title: '企业微信待办任务', titleEn: 'WeCom To-Do Tasks', description: '管理企业微信待办事项创建、分配与状态跟进', descriptionEn: 'Create and track WeCom to-do tasks via official wecom-cli.' },
  { repoKey: 'wecom', path: 'skills/wecomcli-contact', id: 'wecomcli-contact', source: 'wecom-official', category: 'im', title: '企业微信通讯录查询', titleEn: 'WeCom Contacts & Directory', description: '查询企业微信部门架构与员工通讯录信息', descriptionEn: 'Query WeCom departments and contacts via official wecom-cli.' },
  { repoKey: 'wecom', path: 'skills/wecomcli-disk', id: 'wecomcli-disk', source: 'wecom-official', category: 'im', title: '企业微信微盘文件', titleEn: 'WeCom Drive (WeDisk)', description: '检索、上传、下载与管理企业微信微盘空间与文件权限', descriptionEn: 'Search, upload, and manage WeCom WeDisk files and permissions via official wecom-cli.' },

  // 4. Anthropic Official Skills (anthropics/skills, Apache-2.0)
  { repoKey: 'anthropicSkills', path: 'skills/internal-comms', id: 'internal-comms', source: 'skills-sh', category: 'base', title: '企业内部沟通写作（Anthropic）', titleEn: 'Internal Comms (Anthropic)', description: '撰写公司内部公告、项目进展更新、FAQ、领导力简报等全员沟通文档', descriptionEn: 'Write company-wide updates, leadership newsletters, FAQs, and internal announcements.' },
  { repoKey: 'anthropicSkills', path: 'skills/frontend-design', id: 'frontend-design', source: 'skills-sh', category: 'tech', title: '生产级前端界面设计（Anthropic）', titleEn: 'Frontend Design (Anthropic)', description: '避免模板感，打造高质量、富有设计感的网页组件、页面与 Web 应用', descriptionEn: 'Build distinctive, production-grade frontend interfaces avoiding generic AI aesthetics.' },
  { repoKey: 'anthropicSkills', path: 'skills/webapp-testing', id: 'webapp-testing', source: 'skills-sh', category: 'tech', title: 'Web 应用自动化测试（Anthropic）', titleEn: 'Webapp Testing (Anthropic)', description: '使用 Playwright 验证本地 Web 应用交互、排查前端 Bug、采集控制台日志与截图', descriptionEn: 'Test local web applications with Playwright, capture screenshots, and inspect console logs.' },

  // 5. Anthropic Knowledge Work Plugins (anthropics/knowledge-work-plugins, Apache-2.0)
  { repoKey: 'anthropicKwp', path: 'operations/skills/status-report', id: 'ops-status-report', source: 'skills-sh', category: 'base', title: '项目进展与状态汇报', titleEn: 'Project & Executive Status Report', description: '汇总周期成果、里程碑进度、阻塞风险与下阶段计划，输出清晰的项目/团队状态汇报', descriptionEn: 'Compile structured weekly, project, or executive status reports covering wins, milestones, risks, and next steps.' },
  { repoKey: 'anthropicKwp', path: 'enterprise-search/skills/knowledge-synthesis', id: 'knowledge-synthesis', source: 'skills-sh', category: 'base', title: '跨源信息综合与决策简报', titleEn: 'Knowledge Synthesis & Decision Brief', description: '将分散的讨论记录、文档与会议素材综合提炼为结构化结论、分歧点与待办简报', descriptionEn: 'Synthesize scattered documents, threads, and notes into structured executive briefs and action items.' },
  { repoKey: 'anthropicKwp', path: 'operations/skills/process-doc', id: 'ops-process-doc', source: 'skills-sh', category: 'function', title: '行政制度与标准流程文档', titleEn: 'Process & Policy Documentation', description: '编写清晰可落地的企业管理制度、行政办事指南、岗位交接与标准作业流程 (SOP)', descriptionEn: 'Author clear standard operating procedures, internal policies, and administrative process guides.' },
  { repoKey: 'anthropicKwp', path: 'human-resources/skills/recruiting-pipeline', id: 'hr-recruiting-pipeline', source: 'skills-sh', category: 'function', title: '招聘管线与候选人推进', titleEn: 'Recruiting Pipeline Management', description: '跟踪招聘阶段漏斗、候选人筛选打标、面试进展汇总与卡点诊断', descriptionEn: 'Track recruiting pipeline stages, candidate triage, and hiring bottleneck analysis.' },
  { repoKey: 'anthropicKwp', path: 'human-resources/skills/interview-prep', id: 'hr-interview-prep', source: 'skills-sh', category: 'function', title: '结构化面试题与评估设计', titleEn: 'Structured Interview Prep', description: '围绕岗位胜任力设计结构化面试指南、追问清单与面试评分表', descriptionEn: 'Design competency-based interview guides, follow-up probes, and scoring rubrics.' },
  { repoKey: 'anthropicKwp', path: 'human-resources/skills/performance-review', id: 'hr-performance-review', source: 'skills-sh', category: 'function', title: '绩效评估与反馈面谈设计', titleEn: 'Performance Review & Feedback', description: '围绕周期目标与行为证据撰写客观公正的绩效评语、校准摘要与改进发展计划', descriptionEn: 'Draft evidence-based performance reviews, calibration summaries, and actionable development plans.' },
  { repoKey: 'anthropicKwp', path: 'finance/skills/financial-statements', id: 'finance-statements', source: 'skills-sh', category: 'function', title: '财务三大报表分析', titleEn: 'Financial Statements Analysis', description: '编制与解读利润表、资产负债表和现金流量表核心指标与趋势', descriptionEn: 'Prepare and analyze income statements, balance sheets, and cash flow statements.' },
  { repoKey: 'anthropicKwp', path: 'finance/skills/variance-analysis', id: 'finance-variance-analysis', source: 'skills-sh', category: 'function', title: '预算执行与经营差异分析', titleEn: 'Budget & Variance Analysis', description: '拆解预算与实际的量价差异、期间费用波动并形成管理层解读报告', descriptionEn: 'Decompose budget-vs-actual variances and prepare executive management commentary.' },
  { repoKey: 'anthropicKwp', path: 'finance/skills/reconciliation', id: 'finance-reconciliation', source: 'skills-sh', category: 'function', title: '财务账目核对与勾稽排查', titleEn: 'Financial Account Reconciliation', description: '执行总账/明细账与银行流水核对，定位差异项、编制调节表并留存审计轨迹', descriptionEn: 'Reconcile ledger accounts against source statements, isolate discrepancies, and document tie-outs.' },
  { repoKey: 'anthropicKwp', path: 'legal/skills/review-contract', id: 'legal-contract-review', source: 'skills-sh', category: 'function', title: '企业合同审查与红线修订', titleEn: 'Enterprise Contract Review', description: '对照企业谈判红线逐条审查商业合同偏离项，标注风险等级并输出修订条款', descriptionEn: 'Review contracts against organization playbooks, flag risk deviations, and draft redlines.' },
  { repoKey: 'anthropicKwp', path: 'legal/skills/triage-nda', id: 'legal-triage-nda', source: 'skills-sh', category: 'function', title: '保密协议 (NDA) 快速初审', titleEn: 'NDA Risk Triage', description: '快速筛查保密协议的适用范围、期限、例外条款与竞业陷阱并给出分级审批建议', descriptionEn: 'Rapidly screen NDAs for non-standard clauses, term length, carve-outs, and escalation triggers.' },
  { repoKey: 'anthropicKwp', path: 'legal/skills/compliance-check', id: 'legal-compliance-check', source: 'skills-sh', category: 'function', title: '企业合规风险审查清单', titleEn: 'Regulatory Compliance Review', description: '围绕数据隐私、信息披露与业务合规要求审查方案与对外材料，输出风险整改清单', descriptionEn: 'Screen product plans, policies, and external materials for regulatory and privacy compliance gaps.' },
  { repoKey: 'anthropicKwp', path: 'operations/skills/vendor-review', id: 'ops-vendor-review', source: 'skills-sh', category: 'function', title: '供应商准入与履约评估', titleEn: 'Vendor Evaluation & Review', description: '对供应商报价、资质、SLA 履约及续约风险进行多维度评审与打分', descriptionEn: 'Evaluate vendor proposals, SLA compliance, onboarding readiness, and renewal risks.' },
  { repoKey: 'anthropicKwp', path: 'operations/skills/risk-assessment', id: 'ops-risk-assessment', source: 'skills-sh', category: 'function', title: '供应链与业务风险评估矩阵', titleEn: 'Operational & Supply Risk Assessment', description: '识别采购、供应商履约与运营连续性风险，量化影响概率并制定缓解预案', descriptionEn: 'Identify vendor, supply-chain, and operational risks with likelihood/impact scoring and mitigation plans.' },
  { repoKey: 'anthropicKwp', path: 'sales/skills/call-prep', id: 'sales-call-prep', source: 'skills-sh', category: 'business', title: '大客户拜访与售前沟通准备', titleEn: 'Sales Call Preparation', description: '整理客户背景动态、决策链假设、探索性问题清单与拜访议程', descriptionEn: 'Prepare customer research briefs, stakeholder hypotheses, and discovery questions before calls.' },
  { repoKey: 'anthropicKwp', path: 'sales/skills/handle-objection', id: 'sales-objection-handling', source: 'skills-sh', category: 'business', title: '销售异议应答与商机推进', titleEn: 'Sales Objection Handling', description: '针对价格、竞品对比、安全合规与排期疑虑给出结构化应答话术与下一步动作', descriptionEn: 'Address buyer objections on pricing, competitors, and security with structured responses.' },
  { repoKey: 'anthropicKwp', path: 'customer-support/skills/ticket-triage', id: 'support-ticket-triage', source: 'skills-sh', category: 'business', title: '客户工单分级与路由排查', titleEn: 'Support Ticket Triage', description: '快速识别客户工单情绪与严重度、归类问题根因并决定升级流转路径', descriptionEn: 'Categorize, prioritize, and route incoming support tickets with clear escalation paths.' },
  { repoKey: 'anthropicKwp', path: 'customer-support/skills/draft-response', id: 'support-draft-response', source: 'skills-sh', category: 'business', title: '客户咨询与投诉专业回复', titleEn: 'Customer Support Response Drafting', description: '先共情后解决，输出得体、准确且符合服务策略的客户答复模板', descriptionEn: 'Draft empathetic, policy-aligned customer replies for inquiries and escalations.' },
  { repoKey: 'anthropicKwp', path: 'operations/skills/process-optimization', id: 'ops-process-optimization', source: 'skills-sh', category: 'business', title: '跨团队流程优化与瓶颈诊断', titleEn: 'Business Process Optimization', description: '梳理业务流程浪费与交接断点，制定可量化的提效与自动化改进方案', descriptionEn: 'Identify workflow bottlenecks and design measurable process and automation improvements.' },
  { repoKey: 'anthropicKwp', path: 'product-management/skills/write-spec', id: 'pm-write-spec', source: 'skills-sh', category: 'tech', title: '产品需求文档 (PRD) 编写', titleEn: 'Product Spec & PRD Writing', description: '将业务目标转化为包含用户故事、范围边界、交互逻辑与验收标准的 PRD', descriptionEn: 'Turn product ideas into structured PRDs with user stories, scope, and acceptance criteria.' },
  { repoKey: 'anthropicKwp', path: 'operations/skills/runbook', id: 'ops-runbook', source: 'skills-sh', category: 'tech', title: '标准运维手册与变更 SOP', titleEn: 'Operations Runbook & SOP', description: '编写含前置检查、执行命令、监控验证与回滚步骤的标准化运维手册', descriptionEn: 'Author operational runbooks with preflight checks, verification, and rollback steps.' },
  { repoKey: 'anthropicKwp', path: 'engineering/skills/incident-response', id: 'eng-incident-response', source: 'skills-sh', category: 'tech', title: '线上故障应急与无责复盘', titleEn: 'Engineering Incident Response', description: '按严重度分级止损、组织时间线通报并产出可落地的无责故障复盘', descriptionEn: 'Coordinate production incident triage, mitigation, and blameless postmortems.' },
  { repoKey: 'anthropicKwp', path: 'data/skills/analyze', id: 'data-analyze', source: 'skills-sh', category: 'tech', title: '数据分析与业务洞察简报', titleEn: 'Data Analysis & Insights', description: '从单点查数到全链路拆解，输出口径严谨、结论先行的数据分析报告', descriptionEn: 'Run structured data analyses from quick lookups to deep metric investigations.' },

  // 6. Verified skills.sh & SkillHub Canonical GitHub Repositories (MIT / Apache-2.0)
  { repoKey: 'humanizerZh', path: '.', id: 'humanizer-zh', source: 'skills-sh', category: 'base', title: '中文文本去 AI 味润色', titleEn: 'Humanizer-zh (Natural Chinese Prose)', description: '基于《AI 写作特征》消除公文、邮件和报告中的机械表达与空话，使中文更自然', descriptionEn: 'Remove AI-sounding phrasing and filler from Chinese prose for natural, human writing.' },
  { repoKey: 'gongwen', path: 'chinese-official-writing', id: 'chinese-official-writing', source: 'skills-sh', category: 'function', title: '中文公文写作与国标排版', titleEn: 'Chinese Official Document Writing (GB/T 9704)', description: '起草、审校与 GB/T 9704 国标 Word 排版请示、报告、通知、函、纪要等正式公文', descriptionEn: 'Draft, proofread, and format Chinese official documents following GB/T 9704 standards.' },
  { repoKey: 'marketing', path: 'skills/copywriting', id: 'marketing-copywriting', source: 'skills-sh', category: 'business', title: '营销转化文案撰写', titleEn: 'Marketing Copywriting', description: '撰写高转化落地页、产品介绍、活动主视觉文案、CTA 与邮件营销序列', descriptionEn: 'Write high-conversion landing page, campaign, CTA, and product marketing copy.' },
  { repoKey: 'marketing', path: 'skills/seo-audit', id: 'marketing-seo-audit', source: 'skills-sh', category: 'business', title: 'SEO 诊断与搜索增长审计', titleEn: 'SEO Audit & Search Growth', description: '排查网站技术 SEO、内容结构、关键词布局与自然流量增长瓶颈', descriptionEn: 'Audit technical SEO, content structure, and organic search ranking opportunities.' },
  { repoKey: 'marketing', path: 'skills/content-strategy', id: 'marketing-content-strategy', source: 'skills-sh', category: 'business', title: '品牌内容矩阵与选题规划', titleEn: 'Content Strategy & Editorial Planning', description: '制定面向受众痛点的选题规划、分发节奏与品效合一内容策略', descriptionEn: 'Plan audience-driven editorial topics, content pillars, and multi-channel distribution.' },
  { repoKey: 'marketing', path: 'skills/launch', id: 'marketing-launch', source: 'skills-sh', category: 'business', title: '产品发布与大促上线攻略', titleEn: 'Product & Campaign Launch Playbook', description: '规划产品发布与营销活动上线节奏、渠道协同、物料清单与上线后复盘指标', descriptionEn: 'Plan phased product and campaign launches with channel coordination, checklists, and post-launch review.' },
  { repoKey: 'marketing', path: 'skills/ab-testing', id: 'marketing-ab-testing', source: 'skills-sh', category: 'business', title: '增长实验与 A/B 测试设计', titleEn: 'Growth A/B Testing & Experimentation', description: '设计严谨的增长实验假设、样本量、核心转化与护栏指标，避免伪显著结论', descriptionEn: 'Design rigorous A/B tests with clear hypotheses, guardrails, sample sizing, and statistical readout.' },
  {
    repoKey: 'uiUxProMax',
    path: '.claude/skills/ui-ux-pro-max',
    id: 'ui-ux-pro-max',
    source: 'skills-sh',
    category: 'tech',
    title: 'UI/UX 设计系统与规范大师',
    titleEn: 'UI/UX Pro Max Design Intelligence',
    description: '涵盖多风格设计系统、配色、字体排版、图表选型与无障碍设计的 UI/UX 指南',
    descriptionEn: 'Comprehensive UI/UX design intelligence for color palettes, typography, charts, and accessibility.',
    // Exclude upstream catalog-validation provenance files and raw 1,800-row font dump
    // so the skill stays well below the 2 MB desired-state protocol limit while keeping
    // design-system search and curated styles/colors/typography/stacks CSVs working.
    excludePaths: [
      'data/phosphor-icons-upstream.json',
      'data/google-font-licenses.json',
      'data/data-provenance.json',
      'data/google-fonts.csv',
      'data/catalog-summary.json',
      'scripts/validate_data.py',
    ],
    transformFiles(files) {
      const corePy = files['scripts/core.py'] ?? ''
      const target = '    if not filepath.exists():\n        return {"error": f"File not found: {filepath}", "domain": domain}'
      const replacement = [
        '    if search_domain == "google-fonts" and not filepath.exists():',
        '        # Local compact-edition fallback: google-fonts.csv is omitted to stay within',
        '        # the 2 MB skill budget; fall back to curated typography pairings.',
        '        search_domain = "typography"',
        '        config = CSV_CONFIG[search_domain]',
        '        filepath = DATA_DIR / config["file"]',
        '',
        '    if not filepath.exists():',
        '        return {"error": f"File not found: {filepath}", "domain": domain}',
      ].join('\n')
      if (!corePy.includes(target)) {
        throw new Error('ui-ux-pro-max: expected fallback hook not found in scripts/core.py')
      }
      files['scripts/core.py'] = corePy.replace(target, replacement)

      const skillMd = files['SKILL.md'] ?? ''
      if (skillMd.includes('--domain google-fonts')) {
        files['SKILL.md'] = skillMd.replace(
          '| Individual Google Fonts | `google-fonts` | `"sans serif popular variable" --domain google-fonts` |',
          '| Typography & Font Pairings (compact fallback for `google-fonts`) | `typography` | `"sans serif popular variable" --domain typography` |',
        ).replace(
          '(e.g. "font" matches both `typography` and `google-fonts`)',
          '(e.g. "font" routes to curated `typography` pairings in this compact snapshot)',
        )
      }
    },
  },
  { repoKey: 'superpowers', path: 'skills/requesting-code-review', id: 'requesting-code-review', source: 'skills-sh', category: 'tech', title: 'PR 代码评审与质量门禁', titleEn: 'Code Review & PR Verification', description: '对照需求、边界条件、安全性与测试覆盖开展系统化代码评审', descriptionEn: 'Conduct structured code reviews checking correctness, edge cases, security, and tests.' },
  { repoKey: 'superpowers', path: 'skills/systematic-debugging', id: 'systematic-debugging', source: 'skills-sh', category: 'tech', title: '系统化根因定位与调试', titleEn: 'Systematic Root-Cause Debugging', description: '在修复前先复现、隔离变量与追到真实根因，杜绝盲目猜测式改代码', descriptionEn: 'Reproduce, isolate, and trace bugs to their root cause before applying fixes.' },
  { repoKey: 'superpowers', path: 'skills/test-driven-development', id: 'test-driven-development', source: 'skills-sh', category: 'tech', title: '测试驱动开发 (TDD) 规范', titleEn: 'Test-Driven Development (TDD)', description: '遵循“红—绿—重构”循环编写高质量自动化测试并验证实现边界', descriptionEn: 'Follow red-green-refactor cycles to build reliable, well-tested software.' },
  { repoKey: 'addySkills', path: 'skills/security-and-hardening', id: 'security-and-hardening', source: 'skills-sh', category: 'tech', title: '应用安全审计与系统加固', titleEn: 'Security Audit & Hardening', description: '排查认证授权、注入、XSS/CSRF、密钥泄露与 OWASP Top 10 安全风险', descriptionEn: 'Audit authentication, injection, secrets handling, and OWASP Top 10 security risks.' },
  { repoKey: 'playwrightCli', path: 'skills/playwright-cli', id: 'playwright-cli', source: 'skills-sh', category: 'tech', title: 'Playwright 浏览器自动化测试', titleEn: 'Playwright CLI Browser Testing', description: '使用官方 playwright-cli 开展网页 E2E 自动化测试、元素定位与页面调试', descriptionEn: 'Automate browser interactions, E2E flows, and UI debugging with official playwright-cli.' },
  { repoKey: 'awesomeCopilot', path: 'skills/sql-optimization', id: 'sql-optimization', source: 'skills-sh', category: 'tech', title: 'SQL 性能调优与执行计划分析', titleEn: 'SQL Query Optimization', description: '优化复杂 SQL 查询、索引设计、执行计划分析与慢查询治理', descriptionEn: 'Tune SQL queries, analyze execution plans, design indexes, and eliminate slow queries.' },
  { repoKey: 'softaworks', path: 'skills/mermaid-diagrams', id: 'mermaid-diagrams', source: 'skills-sh', category: 'tech', title: 'Mermaid 架构与流程图绘制', titleEn: 'Mermaid Architecture & Flow Diagrams', description: '绘制规范的 Mermaid 流程图、时序图、状态机、ER 图与系统架构图', descriptionEn: 'Author valid Mermaid flowcharts, sequence diagrams, ERDs, and architecture visuals.' },
]

function sha256(content) {
  return createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex')
}

function resolvePythonBin() {
  for (const [bin, prefixArgs] of [['python', []], ['py', ['-3']], ['python3', []]]) {
    try {
      const ver = execFileSync(bin, [...prefixArgs, '--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
      if (ver.startsWith('Python 3')) return { bin, prefixArgs }
    } catch { /* try next */ }
  }
  return null
}

const PYTHON = resolvePythonBin()

function verifyScriptSyntax(id, files, scratchDir) {
  for (const [relPath, content] of Object.entries(files)) {
    if (/\.(js|mjs|cjs)$/i.test(relPath)) {
      const tmpFile = join(scratchDir, `${id}__${relPath.replaceAll('/', '__')}`)
      writeFileSync(tmpFile, content, 'utf8')
      try {
        execFileSync(process.execPath, ['--check', tmpFile], { stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (err) {
        throw new Error(`${id}/${relPath} failed node --check: ${err.stderr?.toString() || err.message}`)
      }
    } else if (/\.py$/i.test(relPath) && PYTHON !== null) {
      const tmpFile = join(scratchDir, `${id}__${relPath.replaceAll('/', '__')}`)
      writeFileSync(tmpFile, content, 'utf8')
      try {
        execFileSync(PYTHON.bin, [...PYTHON.prefixArgs, '-c', 'import ast, sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())', tmpFile], { stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (err) {
        throw new Error(`${id}/${relPath} failed Python AST syntax check: ${err.stderr?.toString() || err.message}`)
      }
    }
  }
}

function assertCleanSkillFiles(id, files, declaredLicense, scratchDir) {
  if (!ALLOWED_LICENSES.has(declaredLicense)) {
    throw new Error(`${id}: license ${declaredLicense} is not allowed (only MIT / Apache-2.0)`)
  }
  if (!Object.hasOwn(files, 'SKILL.md')) {
    throw new Error(`${id}: missing SKILL.md`)
  }
  const licPaths = Object.keys(files).filter(p => /^LICENSE(\.(txt|md))?$/i.test(p))
  if (licPaths.length === 0) {
    throw new Error(`${id}: missing verbatim LICENSE file`)
  }
  for (const [path, text] of Object.entries(files)) {
    if (!ASCII_PATH_RE.test(path) || path.startsWith('/') || path.split('/').some(seg => seg === '' || seg === '.' || seg === '..')) {
      throw new Error(`${id}: invalid relative path ${path}`)
    }
    if (BINARY_EXT_RE.test(path)) {
      throw new Error(`${id}: binary file not allowed: ${path}`)
    }
    if (text.includes('\0')) {
      throw new Error(`${id}: null byte in ${path}`)
    }
    if (/^license(\.(txt|md))?$/i.test(path)) {
      if (FORBIDDEN_LICENSE_RE.test(text) || /recorded-cams|cams-data/i.test(text)) {
        throw new Error(`${id}: forbidden or corrupted license language in ${path}`)
      }
      if (declaredLicense === 'MIT' && !/MIT License|Permission is hereby granted/i.test(text)) {
        throw new Error(`${id}: ${path} does not look like an MIT license`)
      }
      if (declaredLicense === 'Apache-2.0' && !/Apache License/i.test(text)) {
        throw new Error(`${id}: ${path} does not look like an Apache-2.0 license`)
      }
    }
    if (path === 'SKILL.md' && /"license"\s*:\s*"commercial"/i.test(text)) {
      throw new Error(`${id}: commercial license declared in SKILL.md`)
    }
  }
  verifyScriptSyntax(id, files, scratchDir)
  const checked = validateProfileSpec({ skills: [{ name: id, files }] })
  if (!checked.ok) {
    throw new Error(`${id}: failed protocol validation at ${checked.path}: ${checked.reason}`)
  }
  return checked.value.skills[0].files
}

function collectSkillDir(dir, base = dir, out = {}, excludeSet = null) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const fullPath = join(dir, entry.name)
    if (lstatSync(fullPath).isSymbolicLink()) continue
    if (entry.isDirectory()) {
      if (IGNORED_SEGMENTS.has(entry.name)) continue
      collectSkillDir(fullPath, base, out, excludeSet)
      continue
    }
    if (!entry.isFile()) continue
    if (IGNORED_BASENAMES.has(entry.name) || IGNORED_FILE_RE.test(entry.name) || BINARY_EXT_RE.test(entry.name)) continue
    const relPath = relative(base, fullPath).split(sep).join('/')
    if (excludeSet?.has(relPath)) continue
    if (!ASCII_PATH_RE.test(relPath)) continue
    out[relPath] = utf8Fatal.decode(readFileSync(fullPath))
  }
  return out
}

async function fetchRepoSnapshots(workDir) {
  const pathsByRepo = new Map()
  for (const spec of GITHUB_SKILLS) {
    if (!pathsByRepo.has(spec.repoKey)) pathsByRepo.set(spec.repoKey, new Set())
    pathsByRepo.get(spec.repoKey).add(spec.path === '.' ? '/SKILL.md' : '/' + spec.path + '/')
    if (REPOS[spec.repoKey].licensePath) {
      pathsByRepo.get(spec.repoKey).add('/' + REPOS[spec.repoKey].licensePath)
    }
    if (REPOS[spec.repoKey].noticePath) {
      pathsByRepo.get(spec.repoKey).add('/' + REPOS[spec.repoKey].noticePath)
    }
  }
  const entries = Object.entries(REPOS)
  const unpacked = new Map()
  let cursor = 0
  async function worker() {
    while (cursor < entries.length) {
      const [key, info] = entries[cursor++]
      const destDir = join(workDir, key)
      mkdirSync(destDir, { recursive: true })
      const sparsePatterns = [...pathsByRepo.get(key)]
      console.log(`Cloning (sparse) ${info.repo}@${info.commit.slice(0, 8)}...`)
      execFileSync('git', ['init'], { cwd: destDir, stdio: 'pipe' })
      execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: destDir, stdio: 'pipe' })
      execFileSync('git', ['config', 'core.eol', 'lf'], { cwd: destDir, stdio: 'pipe' })
      execFileSync('git', ['remote', 'add', 'origin', `https://github.com/${info.repo}.git`], { cwd: destDir, stdio: 'pipe' })
      execFileSync('git', ['config', 'core.sparseCheckout', 'true'], { cwd: destDir, stdio: 'pipe' })
      execFileSync('git', ['sparse-checkout', 'set', '--no-cone', ...sparsePatterns], { cwd: destDir, stdio: 'pipe' })
      execFileSync('git', ['fetch', '--depth=1', '--filter=blob:none', 'origin', info.commit], { cwd: destDir, stdio: 'pipe', timeout: 60_000 })
      execFileSync('git', ['checkout', 'FETCH_HEAD'], { cwd: destDir, stdio: 'pipe', timeout: 60_000 })
      unpacked.set(key, destDir)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return unpacked
}

function loadGithubSkills(repoDirs, syntaxTmp) {
  return GITHUB_SKILLS.map((spec) => {
    const repoInfo = REPOS[spec.repoKey]
    const repoRoot = repoDirs.get(spec.repoKey)
    const skillDir = spec.path === '.' ? repoRoot : join(repoRoot, spec.path)
    if (!existsSync(skillDir)) throw new Error(`Missing skill path ${spec.path} in ${repoInfo.repo}`)

    const files = spec.path === '.'
      ? (() => {
          const out = { 'SKILL.md': utf8Fatal.decode(readFileSync(join(skillDir, 'SKILL.md'))) }
          for (const candidate of ['LICENSE', 'LICENSE.txt', 'LICENSE.md']) {
            if (existsSync(join(skillDir, candidate))) {
              out['LICENSE.txt'] = utf8Fatal.decode(readFileSync(join(skillDir, candidate)))
              break
            }
          }
          return out
        })()
      : collectSkillDir(skillDir, skillDir, {}, spec.excludePaths ? new Set(spec.excludePaths) : null)

    if (!Object.keys(files).some(p => /^LICENSE(\.(txt|md))?$/i.test(p))) {
      if (!repoInfo.licensePath || !existsSync(join(repoRoot, repoInfo.licensePath))) {
        throw new Error(`${spec.id}: neither skill-level nor repo-level LICENSE found in ${repoInfo.repo}`)
      }
      let licenseText = utf8Fatal.decode(readFileSync(join(repoRoot, repoInfo.licensePath)))
      if (repoInfo.trimApacheTail) {
        const marker = 'limitations under the License.'
        const idx = licenseText.indexOf(marker)
        if (idx === -1) throw new Error(`${spec.id}: Apache license marker not found in ${repoInfo.licensePath}`)
        licenseText = licenseText.slice(0, idx + marker.length) + '\n'
      }
      files['LICENSE.txt'] = licenseText
    }
    if (repoInfo.noticePath && existsSync(join(repoRoot, repoInfo.noticePath))
      && !Object.keys(files).some(p => /^NOTICE(\.(txt|md))?$/i.test(p))) {
      files['NOTICE.txt'] = utf8Fatal.decode(readFileSync(join(repoRoot, repoInfo.noticePath)))
    }
    if (typeof spec.transformFiles === 'function') spec.transformFiles(files)

    const clean = assertCleanSkillFiles(spec.id, files, repoInfo.license, syntaxTmp)
    console.log(`  [${spec.source}] ${spec.id} <- ${repoInfo.repo}/${spec.path} (${Object.keys(clean).length} files, ${repoInfo.license})`)
    return {
      id: spec.id,
      title: spec.title,
      titleEn: spec.titleEn,
      description: spec.description,
      descriptionEn: spec.descriptionEn,
      category: spec.category,
      defaultDistribution: 'profile',
      source: spec.source,
      license: repoInfo.license,
      author: repoInfo.repo.split('/')[0],
      upstream: {
        label: repoInfo.repo,
        url: spec.path === '.'
          ? `https://github.com/${repoInfo.repo}/tree/${repoInfo.commit}`
          : `https://github.com/${repoInfo.repo}/tree/${repoInfo.commit}/${spec.path}`,
        commit: repoInfo.commit,
        path: spec.path,
      },
      files: clean,
    }
  })
}

async function main() {
  const workDir = join(tmpdir(), 'dsh-sync-preset-skills-' + Date.now())
  const syntaxTmp = join(workDir, 'syntax')
  mkdirSync(syntaxTmp, { recursive: true })
  try {
    const repoDirs = await fetchRepoSnapshots(workDir)
    const all = loadGithubSkills(repoDirs, syntaxTmp)

    const seen = new Set()
    for (const item of all) {
      if (seen.has(item.id)) throw new Error(`Duplicate skill ID: ${item.id}`)
      seen.add(item.id)
    }

    rmSync(ROOT, { recursive: true, force: true })
    mkdirSync(ROOT, { recursive: true })

    const manifestSkills = {}
    let totalBytes = 0
    for (const item of all) {
      const dir = join(ROOT, item.id)
      const fileHashes = {}
      for (const relPath of Object.keys(item.files).sort()) {
        const content = item.files[relPath]
        const target = join(dir, relPath)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, content, 'utf8')
        fileHashes[relPath] = sha256(content)
        totalBytes += Buffer.byteLength(content, 'utf8')
      }
      manifestSkills[item.id] = {
        id: item.id,
        title: item.title,
        titleEn: item.titleEn,
        description: item.description,
        descriptionEn: item.descriptionEn,
        category: item.category,
        defaultDistribution: item.defaultDistribution,
        source: item.source,
        license: item.license,
        author: item.author,
        upstream: item.upstream,
        files: fileHashes,
      }
    }

    const manifest = {
      schema: 'dsmatrix/preset-skill-snapshot',
      version: 1,
      catalogVersion: CATALOG_VERSION,
      sources: REPOS,
      skills: manifestSkills,
    }
    writeFileSync(join(ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    console.log(`\nSynced ${all.length} preset skills (${(totalBytes / 1024 / 1024).toFixed(2)} MiB) into apps/server/preset-skills/`)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
