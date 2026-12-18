# DSMatrix

[中文](README.md) | English

**An enterprise-ready desktop client and open-source management platform for DeepSeek Harness (`dsh`)—delivering productivity employees want and governance IT can trust. IT configures models, MCP servers, plugins, reusable Skill workflows, tool security boundaries, offline Python runtime policies, and organization branding once, and employees sign in to work safely. Without an organization config, the exact same installer works out of the box as a personal desktop client.**

> [!IMPORTANT]
> **This is an unofficial community project.** It is not developed, published, endorsed, or supported by DeepSeek. `DeepSeek`, `DeepSeek Harness`, `dsh`, and related names and marks belong to their respective owners.

![DSMatrix management console overview](docs/images/console-overview-en.png)

## Product Philosophy & Real-World IT Scenarios

### Our Product Philosophy

- **Productivity earns the pilot; governance earns the rollout.** Employees receive the models, tools, and proven workflows tailored to their role and start working on sign-in. Meanwhile, IT admins authorize tools by role, cap quotas per person or department, enforce concurrent device limits and idle timeouts, and gain full visibility into every request, cost, and policy block routed through the company server.
- **What endures is how the work gets done.** When a seasoned operations specialist refines a brand voice, writing SOP, or editorial checklist, it goes straight into the Company Skill Library—so teammates reuse it in one click and new hires start with institutional know-how instead of a blank prompt.
- **AI-accumulated data and workflows are your core future asset.** Buying closed SaaS locks your prompts, workflows, usage telemetry, and organizational knowledge inside an external black box you can never truly own. DSMatrix is open-source and self-hostable end to end: your model routes, skill library, metering records, and audit trail stay on your own servers and databases.

### Four Scenarios IT Leaders Care About Most

| Real-World Pain Point | How DSMatrix Solves It |
|---|---|
| **Preventing unintended risky operations by non-technical staff**<br>Fear that giving a powerful Agent to everyone could accidentally trigger shell commands, internal network scans, penetration tests, aggressive scraping, or unsafe scripts | Lock down workstation capabilities by role via Scene Packs: assign **Office Safe** (blocks `bash` & terminal tools while keeping safe document generation) or **Strict** (also blocks `run_code`, leaving only reading, writing, and search). Disabled tools are hidden from the model, and blocked attempts feed the tamper-evident audit log. |
| **Dedicated compute & flagship models for executives and key teams**<br>Leadership and priority teams need top-tier reasoning/long-context models and higher limits, while broader rollout requires strict budget guardrails | Scene Packs layer cleanly across **everyone → department → specific individual**. Connect multiple upstreams or self-hosted models in the Model Library, assign flagship models and higher quota overrides to executives/key teams, and set periodic caps with automatic downgrade to cost-efficient models for everyone else. |
| **Eliminating risky third-party downloads for everyday office staff**<br>Non-technical employees don't know where or how to install AI tools, Python, or dependencies safely, risking malware, trojans, or broken setups from web searches | Distribute a single IT-vetted installer across the company (bundling the pinned official runtime, plus offline signed `Python 3.12.16` and office libraries on Windows x64 / macOS arm64), with server-hosted update feeds, mandatory upgrades, and custom white-label branding. Employees never hunt for tools online: they sign in once to enter the **Enterprise Workbench**, and IT can host `.tgz` plugins internally or uninstall risky plugins fleet-wide in one click. |
| **Ending scattered employee subscriptions & reimbursement headaches**<br>Employees buying individual plans or API keys and filing expense reports creates finance friction and zero visibility—and keys walk out the door when people leave | Procure models and MCP services centrally. Real upstream keys stay encrypted on the server while each device gets a revocable per-device gateway key—zero out-of-pocket expenses or individual receipts. Disabled accounts, exceeded device limits, and idle sessions terminate access automatically; dashboards aggregate requests and spend by member, department, model, and MCP with one-click UTF-8 CSV export for finance reconciliation. |

## Overview & Editions

Built on the upstream `deepseek-harness` official desktop base (`dsh-v0.3.0-rc.3`), the client adopts the `3×3` dot-matrix whale logo and an isolated data directory (`~/.dsmatrix`), bundling a pinned version of the official `@deepseek-ai/dsh` runtime with no separate Node.js or `dsh` CLI required. Organisation capabilities are delivered jointly by the desktop client and the open-source management server (`apps/server` + Web console).

| Capability | Organisation Edition (Core Focus) | Personal Edition |
|---|---|---|
| **Workspace & Branding** | Native in-client **Enterprise Workbench** plus custom org name, app brand title, workbench nav label, and live-synced logo | Default **Desktop Settings** panel, ready out of the box |
| **Onboarding & Auth** | Feishu (Lark), DingTalk, WeCom directory sync & SSO, any OIDC provider, **three-state password policy with SSO anti-lockout**, or signed `managed.json` file mode | Enter your own API key after install |
| **Models & MCP** | Server-side Model Library (aligned `llm-pi-ai` capabilities & reasoning efforts via protocol v5) & remote Streamable HTTP MCP proxy (profile-scoped isolation, tamper-proof identity headers, streaming idle timeout & backpressure); upstream keys never leave the server; per-device keys | Your own API key and local/custom MCP servers |
| **Skills & Plugins** | 19 department & office IM scene-pack templates + 70 curated open-source preset skills + offline bundled Word/Excel/PPT/PDF safe office core + batch folder import & employee skill submissions; **protocol v8 4-tier plugin policies (`exact`/`min`/`seed`/`manual`)**, intranet npm mirrors, `.tgz` hosting & 24h rotating tokens | Bundled [DSH Market Pro](https://github.com/bruc3van/dsh-market-pro) `1.28.3` and curated plugin index |
| **Runtime & Distribution** | Offline signed **Python 3.12.16 & office libraries** on Windows x64 / macOS arm64 with policy control (`bundled` / `local-first`), live `agentRuntime` sync & intranet streaming (`/v1/runtime-packs`); **server-hosted desktop installers, `dsmatrix-latest.json` & mandatory upgrades (protocol v7)** | Offline signed **Python 3.12.16** & office/data libraries on Windows x64 / macOS arm64, with local-first / bundled switching |
| **Quotas, Security & Audit** | Unified 4-tier periodic quotas across LLMs and MCPs, auto-downgrade on limit, finance CSV export; **per-user device limits**, **idle session timeout**, **macOS keychain & non-macOS fail-closed credential hardening**, HMAC-SHA256 policy cache signing, & tamper-evident audit chain | No server quotas or central audit |
| **Data Isolation** | Dedicated organisation data directory (`~/.dsmatrix/enterprise/dsh`) governed by org-wide Personal Mode Policy; controlled legacy data sync from **Client Settings** | Isolated client data directory (`~/.dsmatrix/dsh`) with **Sync legacy data** in **Desktop Settings** |

> [!NOTE]
> DSMatrix `2.0.0` introduces a breaking brand upgrade unifying the desktop client (`v2.0.0`) and the management console & server (`console-v2.0.0`). See the [Client CHANGELOG](CHANGELOG.md), [Console CHANGELOG](apps/console/CHANGELOG.md) (in Chinese), and [Enterprise Deployment Guide](docs/enterprise.md).

---

## Organisation Features

### Client-Server Architecture

```mermaid
flowchart LR
  C["DSMatrix Client (Enterprise Workbench · Branding · Offline Python · Isolated Data)"] -->|"IM / OIDC / Password Sign-in · Signed Config & Hosted Updates"| S["Management Server apps/server (Profiles · Hosted Installers & Runtimes · Device & Idle Controls)"]
  C -->|"Per-device Gateway Key (sk-dsmatrix-...)"| LLM["Model Server Proxy /llm/v1/*"]
  C -->|"Per-device Gateway Key (sk-dsmatrix-...)"| MCP["Remote MCP Proxy /mcp/:id"]
  LLM -->|"Auth · Quotas & Downgrade · Inject Org Key"| UP1["OpenAI-compatible Upstreams / LiteLLM"]
  MCP -->|"Live AuthZ · tools/call Metering · Identity Headers & Token"| UP2["Remote Streamable HTTP MCP"]
  IT["IT Admin / Auditor"] -->|"Web Console /console/"| S
  IDP["Feishu / DingTalk / WeCom / OIDC"] <-->|"Directory Sync & SSO"| S
  S --> DB[("PostgreSQL / SQLite")]
```

### 1. Native "Enterprise Workbench" & Live Organization Branding

- **Built into the Official Sidebar**: Using official plugin slots, the client mounts an **Enterprise Workbench** directly inside the official Web UI sidebar (staying completely silent when external browsers access a local `dsh` port, with no forked UI to maintain):
  - **Overview**: Designed from the employee perspective—showing active role profiles, available models, denied tools, quota summary, **My Devices** (self-service removal of stale devices while protecting the active one), and **Account Security** (local password updates), with technical sync details collapsible alongside **Sync now** and diagnostics export.
  - **Company Skills**: Inspect auto-assigned and profile-scoped skills (with **Role-assigned** filters and source profile badges), toggle self-service skills, and submit custom skills to the company library for admin review.
  - **Company MCPs**: Browse organisation-wide and profile-scoped MCP servers (with source profile filtering) and subscribe/unsubscribe to opt-in company MCPs.
  - **Company Plugins** (Protocol v8): View organisation plugin distribution policies (Exact / Minimum / Seed / Manual) and hosted status; install, enable, uninstall, retry with per-plugin backoff, or install all pending required plugins in one click.
  - **My Quotas** (server mode): Live usage bars and reset times for cost, tokens, requests, and proxied MCP calls across active windows, refreshing automatically when switching tabs.
  - **Client Settings**: Unified tabs for **Connection & Data** (including unified legacy data sync), **Agent Runtime**, **Organisation** (manual sync, diagnostics export, Personal mode switching, and sign-out), and **Client Updates**.
- **Smart Status Footer**: Automatically surfaces a status bar at the bottom when running in offline grace mode, encountering config issues, or hitting a blocking quota, jumping straight to the relevant Workbench tab.
- **Strict Managed Surface**: In organisation mode, only org-provisioned models are offered, Computer Use (CUA) tools are disabled, personal API key onboarding and model editing are removed, and personal search credential settings are hidden. Removing the last model from an org profile updates open sessions immediately without a restart.
- **White-Label Branding & Hot Sync**: In the console's **Branding & Personalization** (`#/branding`) page, IT can customize the **organisation name**, **application brand name** (replacing the sidebar header and window title), **workbench navigation label**, and a square **brand logo** (PNG, JPG, WebP, or SVG—auto-cropped to 128×128 and strictly sanitized against SVG XSS). A live sidebar preview updates as you edit, and saving hot-syncs across online clients without requiring a restart.

![Desktop client native Enterprise Workbench with organization branding](docs/images/dsmatrix-workbench.png)

![Enterprise Workbench Company Plugins tab and protocol v8 policies](docs/images/dsmatrix-workbench-plugins.png)

![Console Branding & Personalization with live sidebar preview](docs/images/console-branding.png)

### 2. Scene Packs, 19 Templates, 70 Open-Source Preset Skills & Safe Office Core

- **Profile Governance & Single-Source Skill Library Linkage**: Bundle models, MCP servers, plugin policies, skills, tool policies, and Agent Python runtime policies into **Profiles (Scene Packs)** assigned to everyone, departments (inheriting sub-departments), or individuals. Profiles reference Skill Library entries via `spec.skillLibrary`, so updating a skill in the library automatically propagates to every linked profile—and legacy inline skills can be promoted to the Skill Library in one click. Supports version rollback, soft archiving/restoration, `baseVersion` optimistic locking, local draft saving, and graceful offline operation.
- **Batch Skill Folder Import & Employee Submissions**: Under **Skill Library**, administrators can scan and upload local skill folders in bulk (`POST /admin/api/skills/batch`, automatically filtering `.git` and `node_modules`, parsing multiline YAML frontmatter block scalars, and surfacing name conflicts) and review employee-contributed skills in the **Submissions** queue with `SKILL.md` previews and atomic approval or rejection notes.
- **19 Preset Department & Office IM Templates** (`#/profiles/templates`): Ships with **19 ready-to-use templates** across 5 categories, supporting automatic department-tree matching by keyword (deduplicating nested parent/child assignments) and automatic default model selection based on real catalog capability fields (context window, text/image input modalities, and reasoning efforts), automatically seeding missing preset skills on creation without overwriting custom same-name entries:
  - **All-Staff Baseline (1)**: Project status reports, knowledge synthesis, internal communications, and natural Chinese polishing (`standard` policy).
  - **Office IM Integrations (3)**: Official open-source CLI suites for Feishu (`larksuite/cli`, MIT, 11 skills), DingTalk (`DingTalk-Real-AI/dingtalk-workspace-cli / dws`, Apache-2.0, 9 skills), and WeCom (`WecomTeam/wecom-cli`, MIT, 9 skills); unchecked by default, with live warnings if combined with `office`/`strict` shell-restricting department policies.
  - **Function Departments (5)**: Admin & official documents (GB/T 9704 + SOPs), HR (recruiting, interviews, performance reviews), Finance (statements, variance analysis, account reconciliation), Legal (contract review, NDA triage, compliance checks), Procurement (vendor SLA & supply-chain risk assessment).
  - **Business Departments (4)**: Sales (call prep & objection handling), Marketing (copywriting, content strategy, SEO audits), Customer service (ticket triage & empathetic replies), Operations (product launches, A/B testing, process optimization).
  - **Product & Tech (6)**: Product (PRD & Mermaid diagrams), Design (UI/UX Pro Max & Frontend Design), Engineering (PR code review, systematic debugging, OWASP hardening, Mermaid), QA (official `playwright-cli`, webapp testing, TDD), IT Ops (SOP runbooks & incident response), Data (data analysis & SQL optimization).
- **70 Curated Open-Source Preset Skills**: Verified snapshots from official Feishu/DingTalk/WeCom CLI repositories and top `skills.sh` canonical GitHub repos (`anthropics/skills`, `anthropics/knowledge-work-plugins`, `op7418/Humanizer-zh`, `chinese-official-writing-skill`, `coreyhaines31/marketingskills`, `ui-ux-pro-max`, `obra/superpowers`, `security-and-hardening`, `microsoft/playwright-cli`, `sql-optimization`, `mermaid-diagrams`). Every skill carries an **MIT or Apache-2.0** license verbatim from a pinned 40-char commit with SHA-256 integrity checks, shipped offline for air-gapped intranets. IT can browse, search in EN/ZH, preview `SKILL.md`, and import into the Skill Library with chosen distribution (`profile`, `everyone`, or `optional`).
- **Three-Tier Tool Security Policies**: Enforce workstation boundaries per role—**Standard** (unrestricted), **Office Safe** (blocks shell & terminal tools while keeping `run_code` to generate Word/Excel/PPT files), and **Strict** (blocks shell, terminal, and `run_code`, leaving only reading, writing, and search).
- **Bundled Safe Office Core (`console-v1.3.0`)**: The management server image also bundles Anthropic's official **Word (`docx`), Excel (`xlsx`), PowerPoint (`pptx`), and PDF (`pdf`)** skills pinned to an upstream commit with Apache-2.0 licenses and a SHA-256 manifest, seeding missing items transactionally without overwriting custom skills.

![19 preset enterprise department and office IM scene-pack templates](docs/images/console-templates.png)

![Company Skill Library with bundled Safe Office Core and preset skills](docs/images/console-skills.png)

![Browse, preview, and import from the curated open-source preset skill catalog](docs/images/console-preset-skills.png)

### 3. Model Library, Remote MCP Server Proxy, Intranet Plugin Hosting & Unified Quotas

![MCP library and server proxy configuration](docs/images/console-mcps.png)

- **Central Model Library & Streaming Gateway Hardening (Protocol v5)**: Register any OpenAI-compatible upstream or LiteLLM instance in the Model Library with catalog visibility, unit pricing, and fields aligned directly with `@deepseek-ai/dsh-llm-pi-ai`: **context window (tokens)**, **max output tokens**, **input modalities (`text` / `image`)**, and **reasoning efforts** mapping. Streaming proxy routes enforce dedicated idle timeouts, iterator cleanup, and backpressure abort handling; catalog updates increment revisions and propagate immediately, while models referenced by active profiles or fallback rules are protected from deletion.
- **Remote Streamable HTTP MCP Server Proxy & Profile Isolation**: Batch-import `mcpServers` JSON (with `createOnly` atomic creation) and distribute MCPs globally, opt-in, or isolated to bound profiles (`profile` mode). Enabling **Proxy via built-in server** keeps upstream URLs (including query-string tokens) and headers encrypted on the server, rewritten on employee devices to `/mcp/<mcpId>` with per-device keys, passing through JSON/SSE streams, `Mcp-Session-Id`, and tamper-proof **identity HTTP headers** rendered from member attributes and OIDC claims. Disabled MCPs are removed from employee catalogs and blocked from new subscriptions. **Real upstream API keys and MCP tokens never leave the server.**
- **Company Plugin Market & Protocol v8 4-Tier Policies**: Upload `.tgz` plugin archives directly to the server's built-in read-only npm registry, or configure org-wide and per-profile internal npm registries and fallback mirrors. Scene Packs support **`exact`** (pinned version required), **`min`** (minimum version required), **`seed`** (pre-installed on first sync), and **`manual`** (opt-in from Workbench) policies with exact hosted-version matching and immediate cache invalidation on writes. Market index URLs use **24-hour rotating time-bucket signed tokens**, and blocking a risky plugin uninstalls it fleet-wide.
- **Unified LLM & MCP Quotas**: One quota engine governs both **Model calls** (cost, tokens, or requests, with hard block or automatic downgrade to a cheaper fallback model) and **Proxied MCP calls** (all proxied MCPs or a specific MCP; counts `tools/call` only—ignoring `initialize` and `tools/list`—and returns clear limit guidance to the model):
  - **4 Scope Tiers**: Whole company, department (recursively including sub-departments), per-member default, and per-member override.
  - **Flexible Windows**: Per-minute, rolling 5-hour, daily, weekly, and monthly (resetting in the configured server timezone).
- **Usage Analytics & Finance Export**: Dedicated dashboards for model usage (requests, tokens, cost, TTFT) and MCP usage (call volume, success rate, avg/P50/P95 latency, rankings by MCP/tool/member/department, plus failure/blocked logs), both supporting **status filters** and UTF-8 CSV export for reconciliation.

![MCP usage analytics and breakdown](docs/images/console-mcp-usage.png)

![Unified model and MCP quota management](docs/images/console-quotas.png)

### 4. Offline Agent Python Runtime & Hosted Enterprise Client Updates

![Enrolled devices and endpoint Agent runtime status](docs/images/console-devices.png)

![Hosted client installers and mandatory upgrade policy](docs/images/console-updates.png)

- **Bundled Offline Agent Python & Office Libraries**: Windows x64 and macOS arm64 installers bundle a signed offline `Python 3.12.16` pack (`agent-runtime-v3.12.16-r1`) with common office and data libraries (Python `pandas`, `openpyxl`, `python-docx`, `python-pptx`, `pypdf`, `pdfplumber`, `reportlab`, `Pillow`, `matplotlib` plus Node `docx`, `pptxgenjs`, `exceljs`, `pdf-lib`), imported on demand without installing Python or Xcode CLT. Includes Ed25519 signature verification, full-tree startup integrity checks with auto-repair, and hardened read-only administrator deployment.
- **Enterprise Runtime Policy & Live Sync (Protocol v6)**: Scene Packs can set the endpoint Python mode (`bundled` / `local-first`) and pin platform-specific package hashes. The management server provides `/admin/api/runtime-packs` upload management and authenticated `/v1/runtime-packs` streaming downloads with SHA-256 verification. Clients hot-sync `agentRuntime` policy changes (prompting to restart only when needed), manage runtimes from the unified **Agent Runtime** tab, and report status back to the console's **Devices** view.
- **Hosted Client Releases & Mandatory Upgrades (Protocol v7)**: Under **Devices & Onboarding → Client Updates**, IT can author release notes, upload installers per platform (Windows / macOS / Linux; default limit `512 MiB`, configurable up to `2048 MiB`), verify SHA-256 digests and fleet platform coverage, and publish or roll back releases. The org update policy supports switching between **Server-hosted (recommended for air-gapped intranets—no GitHub access)** and **Official GitHub Releases** (via `dsmatrix-latest.json`), with toggles for automatic checks, **mandatory upgrades**, and a **minimum required client version**; Windows updates apply silently after SHA-256 verification with a native restart-status window.

### 5. Identity Auth, Device Session Controls & Enterprise Audit

![Members and organisation directory tree](docs/images/console-members.png)

![Identity providers and standalone password authentication](docs/images/console-identity.png)

![Per-user device concurrency limit and idle session timeout controls](docs/images/console-security.png)

- **Zero-Config Setup, Three-State Password Policy & SSO Anti-Lockout**: Start the server with only `DSMATRIX_BOOTSTRAP_TOKEN` and complete onboarding in the three-step console wizard and single-page sign-in screen. Supports Feishu (Lark), DingTalk, and WeCom directory sync & SSO, CSV bulk import (including one-time random initial password generation and distribution sheets), and any OIDC provider. The three-state password policy (**Off / Admins only / Everyone**) pairs with SSO sign-in verification proofs to prevent admin lockouts before disabling the last password fallback. Passwords use `scrypt` with constant-time verification, 8–128 character letter+digit rules, 5-attempt 15-minute lockouts, forced initial password changes, and self-service updates.
- **Per-User Concurrent Device Limits**: Configure how many devices one member may keep signed in simultaneously under **Devices & Onboarding → Onboarding** (default `1`, configurable `1–100` or unlimited). Exceeding the cap either **evicts the oldest active device** or **rejects new sign-ins**, re-authenticating on the same device reuses its existing slot, and employees can also revoke stale devices from **My Devices**.
- **Idle Session Timeout**: Configure an org-wide toggle and timeout window from `15` to `1440` minutes (presets for 30 min, 1 h, 2 h, 8 h). The client reports presence based on OS idle duration, screen-lock/sleep state, window interaction, and active LLM/MCP requests—background polling never extends sessions—and invalidates both client and console sessions once idle past the threshold.
- **Endpoint Isolation, Credential Hardening & Tamper-Evident Audit**:
  - Every enrolled device receives a unique gateway key. Disabling a member immediately invalidates their key and wipes the organisation config from their machine, while explicit device departures, evictions, and revocations are tracked.
  - Organisation mode uses an isolated data directory (`~/.dsmatrix/enterprise/dsh`) and never touches personal data or `~/.dsh`; an org-wide **Personal Mode Policy** lets IT decide whether enrolled devices may switch back to personal mode.
  - **Keychain & Credential Storage Hardening**: On macOS, the client probes keychain access via `Security.framework` and pauses sign-in if denied instead of falling back to plaintext; non-macOS platforms fail closed by default on unavailable secret storage; enterprise plugin policy caches are signed with HMAC-SHA256; and host diagnostic logs redact tokens across stream chunks.
  - Disabled tools are withheld from the model and blocked invocations are logged; server actions and security events feed a **tamper-evident chained audit log** supporting read-only auditor views, advanced filters (keyword, source, date, high-risk, tool denials), and CSRF-protected CSV / hash-chained JSON compliance exports.

---

## Enterprise Deployment, Rollout & Release Status

### Two Deployment Modes

| Mode | Best For & Highlights | Quick Start |
|---|---|---|
| **File Mode** | Zero server footprint: drop one signed `managed.json` into the system directory to apply model gateway routes, plugin indexes, skills, and tool bans | See the [Enterprise Deployment Guide](docs/enterprise.md) |
| **Server Mode** | Full console, IM / OIDC / password login, scene packs, live branding, model/MCP proxy, unified quotas, hosted installers & runtimes, device/idle policies, and chained audit (Docker Compose + PostgreSQL) | `docker compose -f deploy/docker-compose.yml up -d --build server` |

Before deploying, configure environment variables in [`deploy/`](deploy) based on [`deploy/.env.example`](deploy/.env.example) (`DSMATRIX_PUBLIC_URL`, `DSMATRIX_SERVER_SECRET`, `POSTGRES_PASSWORD`, and `DSMATRIX_BOOTSTRAP_TOKEN` for first-time setup — you can start with zero pre-configured SSO and complete company SSO, connection testing, or three-state password policy setup inside the console wizard). [`deploy/docker-compose.yml`](deploy/docker-compose.yml) mounts a `server-data` persistent volume to retain hosted desktop installers (`DSMATRIX_CLIENT_RELEASES_DIR=/data/client-releases`) and offline Agent runtime packs (`DSMATRIX_RUNTIME_PACKS_DIR=/data/runtime-packs`). You can also pull the independently published server container image (`console-v*` tags):

```bash
docker pull ghcr.io/bruc3van/dsmatrix-server:latest
```

### Rollout Workflow

1. **Deploy & Initialize (IT)**: Start the server and open `http://<host>:<port>/console/` (default `http://127.0.0.1:8080/console/`, with `/healthz` exposing health status and the running server version). Connect Feishu/DingTalk/WeCom/OIDC or enable password login, seed the bundled Safe Office Core in **Skill Library**, initialize department packs from **Profiles → Templates**, adjust device limits, idle timeout, and update policy under **Devices & Onboarding**, and optionally customize **Branding & Personalization**.
2. **Distribute Discovery Config**: Place `enrollment.json` on managed endpoints or share the join address with employees.
3. **Sign In & Work (Employees)**: Launch the client, click **Sign in to \<Company\>**, authenticate in the system browser via SSO or password, and return to the app—your org branding, Enterprise Workbench, models, MCPs, skills, Python runtime, and policies are immediately active.

### Release Status & Roadmap

- **Management Console & Server (`console-v2.0.0`)**: Independently tagged (`console-v*`) and published as container images (`ghcr.io/bruc3van/dsmatrix-server`). `2.0.0` delivers the DSMatrix rebrand (`DSMATRIX_*` environment variables, `dsmatrix-server` encryption salt, and `migrate-legacy.ts` offline migration tool), the `3×3` dot-matrix whale logo, protocol v8 4-tier plugin distribution policies with exact hosted-version matching, batch Skill folder import and employee Skill submission reviews, profile-scoped MCP distribution with `createOnly` atomic writes, streaming gateway idle timeout and backpressure hardening, and zero-inline-style CSP compliance. See the [Console CHANGELOG](apps/console/CHANGELOG.md) (in Chinese).
- **Desktop Client (`v2.0.0`)**: `2.0.0` completes the DSMatrix rebrand (`app.dsmatrix.desktop`, `dsmatrix://`, `dsmatrix-latest.json`, isolated `~/.dsmatrix` data home) and `3×3` dot-matrix whale icon suite, rebuilds the desktop shell on the upstream `deepseek-harness` official desktop base (`dsh-v0.3.0-rc.3`), unifies controlled legacy data sync across personal and enterprise modes, adds the **Company Plugins** workbench tab, supports live local-first / bundled Python runtime switching, enforces fail-closed non-macOS secret storage and HMAC-SHA256 plugin policy cache signing, and upgrades bundled [DSH Market Pro](https://github.com/bruc3van/dsh-market-pro) to `1.28.3`. See [CHANGELOG.md](CHANGELOG.md).
- **Next Up**: See the [Roadmap](docs/roadmap.md) (in Chinese).

---

## Download & Personal Desktop Client

One installer serves both enterprise employees and individual users. On any machine without an organisation configuration, it behaves as a complete, zero-server personal DeepSeek Harness desktop client.

### Download

Grab the installer for your OS from [GitHub Releases](https://github.com/bruc3van/dsmatrix/releases) (includes the pinned `@deepseek-ai/dsh` runtime—no `npm install` on first launch):

| Platform | Package Suffix | First-Launch Note |
|---|---|---|
| macOS (Apple Silicon) | `mac-arm64.dmg` | Unsigned/unnotarized: move to Applications, open, then allow via **System Settings → Privacy & Security → Open Anyway** (or run `xattr -dr com.apple.quarantine "/Applications/DSMatrix.app"`) |
| macOS (Intel) | `mac-x64.dmg` | Same as above |
| Windows (64-bit) | `win-x64.exe` | In Microsoft Defender SmartScreen, click **More info → Run anyway** |
| Linux (64-bit) | `linux-x86_64.AppImage` | See [User Guide](docs/user-guide.md#install-on-linux-x64) |
| Ubuntu 24.04 (64-bit) | `linux-amd64.deb` | See [User Guide](docs/user-guide.md#install-on-linux-x64) |

> [!NOTE]
> **Upgrading from legacy DSH Desktop Pro (breaking change):** DSMatrix uses a separate app identity and data directory (`~/.dsmatrix`), installing side-by-side without overwriting legacy installs.
> - **Personal users**: launch DSMatrix and click **Sync legacy data** under **Desktop settings → Connection & Data → Personal Data** to migrate conversations, settings, skills, and plugins, then uninstall the legacy app.
> - **Enterprise deployments**: follow the [Enterprise Deployment Guide](docs/enterprise.md#upgrading-from-legacy-dsh-desktop-pro) to rename environment variables, run `node src/migrate-legacy.ts`, and have employees sign in again on the new client. Employees can then sync legacy data under **Enterprise Workbench → Client Settings**.

### Personal Mode at a Glance

![DSMatrix personal home](docs/images/dsmatrix-home.png)

- **Ready in Seconds**: Enter your [DeepSeek Open Platform](https://platform.deepseek.com/api_keys) API key on first launch (or configure later), pick a project folder, and start chatting; can also attach to an existing local Web UI or custom URL.
- **Offline Bundled Python & Office Libraries**: Windows x64 and macOS arm64 installers bundle a signed `Python 3.12.16` pack with office and data libraries, imported on demand so you can generate and parse Word, Excel, PPT, PDF, and charts without installing Python separately; switch between local-first and bundled modes, re-verify, or remove from **Desktop Settings → Agent Runtime**.
- **Resident & Hardened**: Keeps running in the tray/menu bar when closed, verifies HTTPS, host allowlists, code-signing continuity, and SHA-256 against `dsmatrix-latest.json` before applying auto-updates, and isolates windows with sandboxing and context isolation.
- **Plugin & MCP Ecosystem**: Subscribes to a curated plugin index (`https://dsh-market-pro.com/index.json`) on first run (subscription only—nothing is auto-installed) and bundles [DSH Market Pro](https://github.com/bruc3van/dsh-market-pro) `1.28.3` (enabled by default in personal mode; manageable from Desktop Settings or **Plugins → Installed**) for version downgrades, batch updates, npm source filtering, global notifications, post-install AI security review, 200 curated/managed MCPs, and in-chat discovery (`/dsh-market-pro`, `/dsh-mcp-pro`).

---

## Documentation, FAQ & License

### Documentation

- [Enterprise Deployment Guide](docs/enterprise.md): File mode, signed `managed.json`, Docker Compose, model/MCP proxy, and Feishu/DingTalk/WeCom/OIDC setup ([Console CHANGELOG](apps/console/CHANGELOG.md) in Chinese).
- [User Guide](docs/user-guide.md): Personal connection modes, data directories, Linux installation, tray operation, and preset subscriptions.
- [Desktop Client Architecture](docs/desktop-client-architecture.md) · [Development Guide](docs/development.md) · [Roadmap](docs/roadmap.md) (in Chinese) · [ADRs](docs/adr) · [Contributing](CONTRIBUTING.md).

### FAQ

- **Q: Can we deploy the enterprise edition without Feishu, DingTalk, WeCom, or OIDC?** Yes. Start with `DSMATRIX_BOOTSTRAP_TOKEN` (or `DSMATRIX_PASSWORD_LOGIN=1`) and configure the three-state password policy (**Off / Admins only / Everyone**) under **People & Org → Sign-in & Directory**. It supports standalone or air-gapped deployments with strong password validation, 5-attempt lockout for 15 minutes, forced initial password changes, and an admins-only break-glass mode alongside company SSO.
- **Q: Can individuals use it without a server?** Yes. Without an organisation config it works as a standalone personal desktop client.
- **Q: Does organisation mode touch my personal `~/.dsh` data?** No. Organisation mode uses a separate data directory (`~/.dsmatrix/enterprise/dsh`); if your org allows switching back to personal mode, your sessions and plugins remain intact.
- **Q: Can the bundled Office Core and preset open-source skills be used in air-gapped intranets?** Yes. The management server image bundles all 4 official Anthropic Office skills (`docx`, `xlsx`, `pptx`, `pdf`) and 70 curated open-source skills from official Feishu/DingTalk/WeCom CLI repos and `skills.sh` canonical repos (74 skills total, MIT / Apache-2.0, SHA-256 verified) offline inside the image, requiring zero Internet or GitHub access when enabling or importing.
- **Q: Is this just a browser wrapper?** The window renders the official Web UI while the desktop client manages the pinned official and offline Python runtimes, native Enterprise Workbench injection, tray/notifications, permission boundaries, SHA-256 updates, keychain protection, and organisation config verification without forking the core UI.
- **Q: How do I inquire about paid support?** For deployment assistance, upgrade and incident response, identity/gateway integration, or custom integrations, please email [brucevan@foxmail.com](mailto:brucevan@foxmail.com). All features are open source; there is no paid edition. Paid support is a service. Prices and response times will be published once they are set.

### Community & Contact

Scan the QR code in WeChat to join the **DSMatrix Community Group** for self-hosting tips, scene-pack setups, office IM integrations, and feedback:

<img src="docs/images/wechat-group-qr.jpg" alt="DSMatrix WeChat Group" width="240" />

> WeChat group QR codes are valid for 7 days (until Dec 24). If expired, please open a GitHub Issue or email [brucevan@foxmail.com](mailto:brucevan@foxmail.com) for a fresh invite.

### Related Projects & License

- [awesome-dsh-plugin-pro](https://github.com/bruc3van/awesome-dsh-plugin-pro): Data source for the preset plugin subscription in personal mode.
- [DSH Market Pro](https://github.com/bruc3van/dsh-market-pro): Bundled agent-native marketplace for plugins, skills, and 200 curated/managed MCP servers.
- [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness): Upstream project for the official `dsh` runtime and Web UI.

Licensed under [Apache-2.0](LICENSE) (repositories from `0.6.0` onward use Apache License 2.0; `0.5.29` and earlier remain under MIT). The license covers only code and assets maintained in this repository; official `@deepseek-ai/dsh` and third-party dependencies carry their own licenses. “DSH” indicates compatibility only and implies no official endorsement.
