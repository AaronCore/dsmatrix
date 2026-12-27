# DSMatrix 旧版数据同步优化方案（个人与企业模式）

本文档制定 **DSMatrix（DS矩阵）** 客户端旧版数据同步能力的调整与企业模式扩展方案，作为 [dsmatrix-rebrand-plan.md](dsmatrix-rebrand-plan.md) 第三节“桌面端数据环境与‘从旧版导入’”的增量演进方案。

## 背景与目标

当前实现在首次启动引导页（Onboarding）展示“从旧版导入”入口，且仅在个人模式下开放导入；企业模式下桌面设置隐藏导入入口，主进程在 `enterprise.active()` 为真时跳过并清理待导入任务。在企业存量客户端升级场景下，该行为带来两个问题：

1. **首次启动入口歧义**：企业分发用户打开客户端后首先看到欢迎页下方的“从旧版导入”卡片，易在完成组织登录前误点击个人数据导入，导致组织接入流程中断或数据进入个人目录 `~/.dsmatrix/dsh`。
2. **企业历史数据断层**：员工完成新版企业登录后，旧版企业模式数据（位于 `~/.bruc3van-dsh-desktop/enterprise/dsh`）以及部分旧版客户端在 `~/.bruc3van-dsh-desktop/dsh` 或 `~/.dsh` 下留存的历史对话、非托管 Skill 与第三方插件无法迁移至新版企业沙箱 `~/.dsmatrix/enterprise/dsh`。

本方案调整以下两项能力：

- 移除欢迎页（Onboarding）前置的旧版导入入口，将同步入口收敛至登录/进入主界面后的设置面板：**桌面设置（个人模式）**与**企业工作台 → 客户端设置（企业模式）**。
- 在企业模式下提供受策略约束的旧版数据同步流程，在保留员工历史对话、自建 Skill 与合规第三方插件的同时，剥离旧版企业接入凭据与受管策略配置，重启后由新版服务端重新对齐。

---

## 一、核心决策

| 类别 | 决策 | 说明 |
| --- | --- | --- |
| 入口收敛 | 仅保留主界面内入口 | 移除欢迎页中的旧版导入横幅与确认卡片；个人模式保留在「桌面设置 → 连接与数据 → 个人数据」，企业模式新增在「企业工作台 → 客户端设置」。 |
| 官方 `~/.dsh` 识别 | 不识别独立官方安装 | 仅存在官方 `~/.dsh` 且不存在 `~/.bruc3van-dsh-desktop` 安装目录的机器，不触发旧版导入入口。 |
| 个人模式候选来源 | 仅检索旧版个人数据 | 个人模式继续要求 `~/.bruc3van-dsh-desktop/settings.json` 存在，排除 `~/.bruc3van-dsh-desktop/enterprise/dsh`，避免企业会话进入个人空间。 |
| 企业模式候选来源 | 检索旧版客户端全部可用数据目录 | 存在 `~/.bruc3van-dsh-desktop` 时按优先级检索并列举：`enterprise/dsh`、`dsh`，以及存在 `settings.json` 时的 `~/.dsh`；多来源存在时由用户在弹窗单选。 |
| 企业模式同步范围 | 保留历史与自建资源，剥离旧托管配置 | 同步会话历史、非托管 Skill 及非受管第三方插件声明与用户级配置；剥离旧版接入凭据、会话密钥、旧托管标记、托管 Skill 与受管补丁行。 |
| 企业模式插件重装 | 按组织策略过滤并走组织源重装 | 重启并完成企业策略对齐后，跳过组织 `blocked` 插件与组织 `required`/`seed` 已托管插件，其余旧第三方插件通过 `plugins.registry` 与 `fallbackRegistries` 重装；纯内网配置不回退公网。 |
| 客户端通用设置 | 个人模式同步，企业模式不覆盖 | 个人模式沿用白名单合并 `settings.json`；企业模式仅迁移运行时数据目录，不覆盖当前代理、Python 来源等客户端设置。 |
| 静态扫描边界 | 旧标识仅保留在迁移模块 | 所有旧品牌目录名、标记名、常量字符串集中在 [legacy-import.ts](../../src/pro/migration/legacy-import.ts)，遵循 [check-identity.mjs](../../scripts/check-identity.mjs) 的白名单约束。 |

---

## 二、入口与界面交互设计

### 1. 欢迎页精简

- 从 [shell-pages/index.ts](../../src/pro/shell-pages/index.ts) 移除 `ShellOnboardingPayload.legacyImport` 字段、`legacy-banner` 横幅、`legacy-confirm` 确认面板以及对应的事件绑定与尺寸高度分支（[extension.ts](../../src/pro/extension.ts) 欢迎页窗口固定使用默认高度 `560`）。
- 欢迎页仅保留「个人使用」与「加入组织」两个主入口。
- 移除 [extension.ts](../../src/pro/extension.ts) 中 onboarding 阶段的 `choice === 'legacy-import'` 分支及启动前对 `cachedOnboardingLegacyImport` 的预扫描。

### 2. 共用设置卡片（个人与企业模式）

在 [DesktopSettingsTab.tsx](../../src/workbench-plugin/client/components/DesktopSettingsTab.tsx) 中抽取共用组件 `LegacyDataImportSection`，分别挂载在两处：

- **个人模式**：`PersonalDesktopPage` 的「连接与数据 → 个人数据」分组内，位于当前数据目录路径说明之后（保持现有位置）。
- **企业模式**：`EnterpriseClientSettingsTab` 内，位于「Agent 运行时」分组之后、「客户端更新」分组之前，仅在 `status.enterprise` 处于有效企业模式（`mode === 'file' || mode === 'server'`）且检测到可导入来源、既有备份目录或已移除插件提示时渲染。

### 3. 交互流程

1. **未检测到可导入来源时**：隐藏导入操作按钮；若存在既往备份目录（`dsh.backup-*`）或待确认的已移除插件提示，仍展示备份路径与提示条。
2. **存在单个候选来源时**：点击「同步旧数据」弹出 `ConfirmModal`，展示来源路径、来源类型说明（如“旧版企业数据”“旧版独立目录”“旧版共享目录”）、预计占用空间及“导入后自动重启并保留原目录不变”的提示。
3. **存在多个候选来源时**：在 `ConfirmModal` 内部展示单选列表，列出每个候选来源的类型标签、绝对路径与占用体积，默认选中优先级最高的来源，由用户确认后提交所选 `sourceDataDir`。
4. **确认执行**：调用 `bridge.connection.requestLegacyImport({ sourceDataDir })` 后，界面进入忙碌状态并显示“正在重启并同步旧版数据…”，随后主进程写入带作用域的任务文件并调用 `relaunchClient()`。
5. **结果提示**：重启完成并在主界面检测到 `legacyImportRemovedPlugins` 非空时，除在设置页卡片内展示外，同步通过 [EnterpriseChrome.tsx](../../src/workbench-plugin/client/components/EnterpriseChrome.tsx) 的底部通知栈（`dsh_wb_toastStack`）给出可关闭的警告提示，点击「打开」跳转至对应设置页（个人模式跳 `connection`，企业模式跳 `client`）。

---

## 三、旧版来源检索与路径安全契约

### 1. 候选来源优先级规则

将原单结果探测函数 `detectLegacyInstall(userHome)` 扩展为按作用域探测 `detectLegacyInstall(userHome, scope)`（保留或兼容无参调用以默认对应 `personal`）：

| 当前模式 (`scope`) | 前置条件 | 候选来源检索顺序（高 → 低） | 来源标识 (`kind`) | 排除项 |
| --- | --- | --- | --- | --- |
| `enterprise` | `~/.bruc3van-dsh-desktop` 目录存在 | 1. `~/.bruc3van-dsh-desktop/enterprise/dsh`<br>2. `~/.bruc3van-dsh-desktop/dsh`<br>3. `~/.dsh`（仅当 `~/.bruc3van-dsh-desktop/settings.json` 存在且该目录存在） | `legacy-enterprise`<br>`legacy-isolated`<br>`legacy-shared` | 无独立 `~/.bruc3van-dsh-desktop` 目录时不识别纯 `~/.dsh` |
| `personal` | `~/.bruc3van-dsh-desktop/settings.json` 文件存在 | 1. 若 `settings.json` 中 `dshDataMode === 'isolated'`，优先 `~/.bruc3van-dsh-desktop/dsh`，其次 `~/.dsh`<br>2. 其他情况优先 `~/.dsh`，其次 `~/.bruc3van-dsh-desktop/dsh` | `legacy-isolated`<br>`legacy-shared` | 排除 `~/.bruc3van-dsh-desktop/enterprise/dsh`；仅存在 `~/.dsh` 时不识别 |

每个存在的候选目录仅当确认为目录（`stat().isDirectory()`）时纳入 `candidates` 列表，并计算过滤锁文件与依赖缓存后的 `estimatedBytes`（复用 `estimateFilteredBytes`）。当所有候选目录均不存在时：
- `enterprise` 模式返回 `null`（企业模式无有效数据目录时不提供“仅配置”导入）。
- `personal` 模式保持现有行为：若 `settings.json` 存在而两个数据目录均不存在，返回 `candidates: []` 与 `settingsOnly: true`，允许导入桌面通用设置。

### 2. 数据结构与 IPC 契约

```ts
export type LegacyImportScope = 'personal' | 'enterprise'
export type LegacySourceKind = 'legacy-enterprise' | 'legacy-isolated' | 'legacy-shared'

export interface LegacySourceCandidate {
  readonly kind: LegacySourceKind
  readonly sourceDataDir: string
  readonly estimatedBytes: number
}

export interface LegacyImportDetection {
  readonly scope: LegacyImportScope
  readonly settingsPath: string | null
  readonly candidates: readonly LegacySourceCandidate[]
  /** 默认选中的主来源目录；settings-only 时为 null。 */
  readonly sourceDataDir: string | null
  readonly sourceMode: LegacySourceKind | 'settings-only'
  readonly settingsOnly: boolean
  readonly estimatedBytes: number
}

export interface RemovedLegacyPluginEntry {
  readonly name: string
  readonly reason: 'blocked' | 'install_failed'
}

export interface PendingLegacyImport {
  readonly scope: LegacyImportScope
  readonly sourceDataDir?: string
  readonly requestedAt: string
  readonly settingsOnly?: boolean
}
```

- `PRO_IPC.connectionGetLegacyImportInfo`（[ipc-channels.ts](../../src/pro/ipc-channels.ts)）：主进程依据当前 `enterprise.active()` 决定 `scope`，返回 `{ detection, backupDirs, removedPlugins }`，其中 `backupDirs` 与 `removedPlugins` 从当前作用域目录读取。
- `PRO_IPC.connectionRequestLegacyImport`：接收可选参数 `{ sourceDataDir?: string }`。主进程必须重新执行 `detectLegacyInstall(userHome, scope)` 并校验：
  - 若传入 `sourceDataDir`，该路径必须与 `detection.candidates` 中某一项的 `sourceDataDir` 完全匹配；未匹配则拒绝请求并返回错误，禁止由渲染进程任意指定磁盘路径。
  - 若未传入 `sourceDataDir`，仅当 `detection.sourceDataDir !== null` 或（`scope === 'personal'` 且 `detection.sourceMode === 'settings-only'`）时允许写入待导入任务。

---

## 四、数据同步范围与清洗规则

### 1. 个人模式与企业模式对照矩阵

| 数据类别 | 个人模式处理 | 企业模式处理 |
| --- | --- | --- |
| 历史对话与会话记录（`sessions/`、会话索引及本地状态） | 完整复制，过滤运行锁文件 | 完整复制，过滤运行锁文件 |
| 员工自建 Skill（`skills/<name>/`，无托管标记） | 完整复制 | 完整复制 |
| 旧版企业托管 Skill（含 `.dsh-desktop-pro-managed` 标记） | 删除目录，不导入 | 删除目录，不导入（重启后由新版企业 `reconcile` 按新场景包重新写入并打上 `.dsmatrix-managed`） |
| 第三方插件声明（`profiles/desktop/package.json`） | 移除 `dsh-market-pro`，重写路径前缀，收集非 `@deepseek-ai/` 包名进入待重装列表 | 在个人模式清洗基础上，额外剥离旧内置插件（`dsh-desktop-pro-policy`、`dsh-desktop-workbench`）及新版内置插件 ID；收集剩余第三方非 `@deepseek-ai/` 包名进入企业作用域待重装列表 |
| `cordis.patch.yml`（根级与 `profiles/desktop`） | 剥离旧托管块（`# --- dsh-desktop-pro managed ...`），重写路径前缀，替换旧预置索引 URL | 除个人模式清洗外，从 `profiles/desktop/cordis.patch.yml` 额外剥离与 `LOCKED_PATCH_IDS` 及 `mcp-manager` 同 ID 的条目（避免旧企业锁定行与新版组织配置冲突）；保留用户的普通插件配置行 |
| 凭据文件（`.credentials.yaml`） | 移除 `DSH_ORG_GATEWAY_KEY` 与旧台账记录的受管凭据，保留用户个人 API Key | 同样移除 `DSH_ORG_GATEWAY_KEY` 与旧台账记录的受管凭据，保留用户可能配置过的非受管自定义凭据 |
| 旧版托管台账与标记文件 | 删除 `.dsh-desktop-pro-managed.json`；迁移 `.dsh-desktop-market.json`、`.dsh-desktop-migrated-from-web.json` 为新版文件名 | 删除 `.dsh-desktop-pro-managed.json` 与 `.dsh-desktop-market.json`（企业模式不使用个人预置市场座位标记）；重命名 `.dsh-desktop-migrated-from-web.json` 为 `.dsmatrix-migrated-from-web.json` |
| 运行依赖、缓存与锁文件 | 跳过 `dsh-runtimes`、`cache`、`tmp`、`logs`、`.dsh-desktop-preset.json`、`node_modules`、`.pnpm-store`、`pnpm-lock.yaml`、运行锁文件 | 同左 |
| 旧版企业根状态（`enrollment.json`、`state.json`、`session`、`enterprise-locked.patch.yml` 等） | 不读取 | 不读取、不复制 |
| 客户端设置（`settings.json`） | 按 `SETTINGS_WHITELIST` 合并到 `~/.dsmatrix/settings.json` | 不合并，保持当前客户端设置不变 |

### 2. 企业模式插件清洗与重装过滤规则

1. **导入前静态清洗（`sanitizeStaging`）**：
   - 当 `scope === 'enterprise'` 时，在 `profiles/desktop/package.json` 清洗阶段过滤掉历史内置插件包名（`dsh-desktop-pro-policy`、`dsh-desktop-workbench`）以及当前内置插件包名（`dsmatrix-policy`、`dsmatrix-workbench`、`dsh-market-pro`）。
   - 在 `profiles/desktop/cordis.patch.yml` 清洗阶段，除剥离 `# --- dsh-desktop-pro managed ... ---` 注释块外，解析 YAML 操作列表（`insert` / `update` / 顶层对象），过滤掉 `id` 或插件名命中 `LOCKED_PATCH_IDS` 或 `mcp-manager` 的条目，由后续 `reconcile()` 按当前组织 `DesiredState` 重新写入。
2. **重启后动态过滤与重装（`afterApplyRelease`）**：
   - 在 `enterprise.afterRuntimeReady()` 执行完毕后，读取 `~/.dsmatrix/enterprise/.pending-legacy-plugin-reinstall.json`。
   - 从 `enterprise` 控制器获取当前 `DesiredState`（`currentDesiredState()`）：
     - **组织禁用列表（`state.plugins?.blocked`）**：若待重装包名命中禁用列表（复用 `blockedPluginNameSet` 进行精确包名匹配，与 `plugin-sync.ts` 保持一致），立即从 `profiles/desktop/package.json` 的 `dependencies` / `optionalDependencies` / `dsh.profile.bundles` 移除并删除残余目录，不执行安装，以 `{ name, reason: 'blocked' }` 记入已移除列表。
     - **组织必装 / 种子列表（`state.plugins?.required` / `seed`）**：已由 `enterprise.afterRuntimeReady()` 内置的 `syncManagedPluginsDetailed` 按组织锁定版本和策略处理，直接从待重装列表剔除，不重复安装也不记为移除。
     - **其余第三方插件**：按 `pluginRegistries(state)` 返回的组织镜像源列表顺序构建安装参数：
       - 若组织配置了 `plugins.registry` 或 `plugins.fallbackRegistries`，仅允许在配置列表内依次尝试，**严禁回退到公网默认 npm 源**。
       - 若组织未配置自定义 `plugins.registry` 与 `fallbackRegistries`，沿用客户端当前网络代理与默认镜像策略。
   - **失败与离线回退**：
     - 若所有候选源均因网络不可达（`ENOTFOUND`、`EAI_AGAIN`、`ETIMEDOUT`、`ECONNREFUSED`、`ECONNRESET`、`EHOSTUNREACH`、`ERR_PNPM_FETCH`）导致整批失败，保留待重装清单至下次联网重启再试。
     - 对在组织源中 404（内网源未收录）、版本不兼容或构建脚本被拦截的单个插件，从 `profiles/desktop/package.json` 中清理声明，并以 `{ name, reason: 'install_failed' }` 写入已移除列表，清空待重装标记以免阻塞后续启动。

---

## 五、作用域隔离与重启执行时序

### 1. 按作用域存储状态文件

个人模式与企业模式的状态文件与备份目录严格分目录存放，避免个人/企业来回切换时互相覆盖或误删：

| 状态文件 / 目录 | 个人模式路径 (`~/.dsmatrix/`) | 企业模式路径 (`~/.dsmatrix/enterprise/`) |
| --- | --- | --- |
| 待执行导入任务 | `~/.dsmatrix/.pending-legacy-import.json` | 统一写入 `~/.dsmatrix/.pending-legacy-import.json`（含 `scope` 字段），启动前按 `scope` 与当前运行模式核验 |
| 待重装插件队列 | `~/.dsmatrix/.pending-legacy-plugin-reinstall.json` | `~/.dsmatrix/enterprise/.pending-legacy-plugin-reinstall.json` |
| 已移除插件记录 | `~/.dsmatrix/.legacy-import-removed-plugins.json` | `~/.dsmatrix/enterprise/.legacy-import-removed-plugins.json` |
| 原目录自动备份 | `~/.dsmatrix/dsh.backup-<timestamp>` | `~/.dsmatrix/enterprise/dsh.backup-<timestamp>` |
| 导入临时工作目录 | `~/.dsmatrix/dsh.import-staging` | `~/.dsmatrix/enterprise/dsh.import-staging` |
| 目标运行时目录 | `~/.dsmatrix/dsh` | `~/.dsmatrix/enterprise/dsh` |

### 2. 重启导入完整时序（企业模式）

```mermaid
sequenceDiagram
    participant UI as "企业工作台 → 客户端设置"
    participant Main as "主进程 (extension.ts)"
    participant Import as "迁移模块 (legacy-import.ts)"
    participant Ent as "企业控制器 (controller.ts)"
    participant DSH as "内置 DSH 运行时"

    UI->>Main: requestLegacyImport({ sourceDataDir })
    Main->>Import: detectLegacyInstall(userHome, "enterprise") 校验候选路径
    Main->>Main: 写入 .pending-legacy-import.json (scope="enterprise")
    Main->>Main: relaunchClient() 重启应用
    Note over Main: beforeBoot 阶段（DSH 子进程未启动）
    Main->>Import: hasPendingLegacyImport(clientHome)
    Main->>Main: 校验 scope === "enterprise" 且 enterprise.active() 为真
    Main->>Import: assertNoActiveLegacyLocks(sourceDataDir)
    Main->>Import: copyDirectoryFiltered -> sanitizeStaging("enterprise")
    Main->>Import: 备份现有 enterprise/dsh -> dsh.backup-* 并原子替换
    Main->>Import: 写入 enterprise/.pending-legacy-plugin-reinstall.json
    Main->>Ent: enterprise.prepare(false) 拉取最新 DesiredState
    Ent->>Ent: reconcile() 向新 enterprise/dsh 写入企业配置、密钥与托管 Skill
    Main->>DSH: 启动 DSH 运行时（加载已同步的历史会话与自建 Skill）
    Note over Main: afterApplyRelease 阶段
    Main->>Ent: enterprise.afterRuntimeReady() 同步组织必装/禁用插件
    Main->>Import: readPendingPluginReinstall(enterpriseRoot)
    Main->>Main: 过滤 blocked 与 required 插件，按组织镜像源重装第三方插件
    Main->>Import: 写入或清理 enterprise/.legacy-import-removed-plugins.json
    Main-->>UI: 推送状态更新，在通知栏与客户端设置页展示结果
```

### 3. 跨模式保护与异常回滚

- **跨模式保护**：在 `beforeBoot` 读取 `.pending-legacy-import.json` 时，若 `pending.scope === 'enterprise'` 而当前 `!enterprise.active()`（例如启动前被用户或 MDM 切换为个人模式），或 `pending.scope === 'personal'` 而当前 `enterprise.active()`，立即清理该待导入文件并跳过导入，不跨模式写入数据。
- **原子替换与回滚**：`importLegacyData` 在复制到 `dsh.import-staging` 并清洗全部完成后，才将既有目标 `dsh` 重命名为 `dsh.backup-<timestamp>`，再将 `dsh.import-staging` 重命名为 `dsh`。替换失败时自动将 `dsh.backup-<timestamp>` 还原为 `dsh` 并清理 staging；源目录始终保持只读不修改。
- **活跃锁文件保护**：继续使用 `assertNoActiveLegacyLocks` 检查源目录根、`profiles/*` 及 `.plugin-manager/run.json` 中的活跃进程 PID，检测到旧客户端或 `dsh` CLI 仍在运行时中止导入并提示用户先退出旧进程。

---

## 六、代码改动清单

| 文件 | 改动内容 |
| --- | --- |
| [src/shared/legacy-import.ts](../../src/shared/legacy-import.ts) | 抽出个人与企业模式共用的类型定义：`LegacyImportScope`、`LegacySourceKind`、`LegacySourceCandidate`、`LegacyImportDetection` 与 `RemovedLegacyPluginEntry`。 |
| [src/pro/migration/legacy-import.ts](../../src/pro/migration/legacy-import.ts) | 1. 复用并重导出 `src/shared/legacy-import.ts` 类型定义。<br>2. 改造 `detectLegacyInstall(userHome, scope)` 支持个人与企业多来源探测与优先级排序；保证纯 `~/.dsh` 不触发、个人模式不列举 `enterprise/dsh`。<br>3. 扩展 `writePendingLegacyImport` / `readPendingLegacyImport` 支持 `scope`、`sourceDataDir` 与 `settingsOnly`。<br>4. 扩展 `sanitizeStaging` 支持个人与企业模式在清洗前合并 `profiles/web` 声明，并在 `scope === 'enterprise'` 时剥离旧内置插件 ID、剥离根级与桌面级 `cordis.patch.yml` 中的 `LOCKED_PATCH_IDS` 与 `mcp-manager` 补丁行、删除企业模式下的旧市场标记、跳过 `settings.json` 覆盖。<br>5. 扩展 `importLegacyData` 接收 `scope`、`targetClientHome`（个人为 `clientHome`，企业为 `join(clientHome, 'enterprise')`）与 `selectedSourceDir`。<br>6. 扩展 `writeRemovedLegacyPlugins` / `readRemovedLegacyPlugins` 支持 `{ name, reason }` 结构化记录并向后兼容旧 `string[]` 格式。 |
| [src/pro/migration/legacy-plugins.ts](../../src/pro/migration/legacy-plugins.ts) | 1. 新增 `prepareLegacyPlugins`、`restorePendingLegacyPlugins` 与 `reinstallLegacyPlugins`，在 `afterApplyRelease` 阶段隔离待重装声明以免阻塞企业 `syncManagedPluginsDetailed`。<br>2. 按组织 `blocked` / `required` 与组织镜像源执行受控重装；区分部分源网络异常与全源离线，失败按 `{ name, reason }` 去重记录并在延迟重装时安全恢复声明。 |
| [src/pro/enterprise/plugin-sync.ts](../../src/pro/enterprise/plugin-sync.ts) | 导出 `automaticallyInstalledPlugins` 与 `blockedPluginNameSet`，供企业策略同步与旧版插件重装模块共享。 |
| [src/pro/extension.ts](../../src/pro/extension.ts) | 1. 移除 onboarding 阶段的 `cachedOnboardingLegacyImport` 预检测与 `choice === 'legacy-import'` 分支，固定欢迎页高度。<br>2. 将 `PRO_IPC.connectionGetLegacyImportInfo`、`connectionRequestLegacyImport`、`connectionDismissRemovedPlugins` 开放给企业模式，并校验传入 `sourceDataDir` 合法性。<br>3. `beforeBoot` 中先判断 `hasPendingLegacyImport`（基于 `enterprise.active()` 与 `pending.scope` 一致性），先于 `enterprise.prepare(false)` 完成企业或个人数据目录替换，并记录工作目录。<br>4. `afterApplyRelease` 中将原仅在个人模式运行的 `pendingReinstall` 流程抽为共享辅助函数，在企业分支 `enterprise.afterRuntimeReady()` 之后按组织 `blocked` / `required` 与组织镜像源执行受控重装；向渲染进程推送结构化及可读的 `legacyImportRemovedPlugins`。 |
| [src/pro/shell-pages/index.ts](../../src/pro/shell-pages/index.ts) | 删除 `ShellOnboardingPayload.legacyImport` 字段、`legacy-banner`、`legacy-confirm` HTML/CSS 与对应客户端脚本逻辑。 |
| [src/pro/preload-addon.ts](../../src/pro/preload-addon.ts) 与 [src/workbench-plugin/client/types.ts](../../src/workbench-plugin/client/types.ts) | 更新 `ConnectionStatus.legacyImport`（含 `candidates`、`scope`）、`legacyImportRemovedPluginDetails`（或兼容字段），以及 `requestLegacyImport(options?: { sourceDataDir?: string })` 签名。 |
| [src/workbench-plugin/client/components/DesktopSettingsTab.tsx](../../src/workbench-plugin/client/components/DesktopSettingsTab.tsx) 与 [EnterpriseChrome.tsx](../../src/workbench-plugin/client/components/EnterpriseChrome.tsx) | 1. 提取共享组件 `LegacyDataImportSection`（支持多来源单选、确认弹窗、备份目录列举、分原因展示跳过/移除插件提示）。<br>2. 在 `PersonalDesktopPage` 复用并在 `EnterpriseClientSettingsTab` 挂载该组件。<br>3. `EnterpriseChrome.tsx` 底部通知兼容个人与企业模式的移除插件提示并按模式跳转对应页签。 |
| [src/workbench-plugin/client/locales.ts](../../src/workbench-plugin/client/locales.ts) | 补充企业模式来源类型名称（“旧版企业数据”“旧版独立目录”“旧版共享目录”）、多来源选择提示、企业导入确认说明及 `blocked` / `install_failed` 移除原因中英文文案。 |
| [docs/user-guide.zh.md](../user-guide.zh.md) 与 [docs/user-guide.md](../user-guide.md) | 更新“从旧版 DSH Desktop Pro 导入”章节：移除关于首次欢迎页导入入口的描述，补充个人模式与企业模式（「企业工作台 → 客户端设置」）的操作步骤及企业同步范围说明。 |

---

## 七、集成测试与验收清单

所有测试遵循集成测试规范（禁用 Mock，在临时目录构造真实旧版目录树、真实配置与 YAML 补丁文件进行端到端函数与组件校验）。

1. **扩展 [scripts/check-legacy-import.mjs](../../scripts/check-legacy-import.mjs)**：
   - 仅存在 `~/.dsh` 且无 `~/.bruc3van-dsh-desktop` 时，`detectLegacyInstall` 在个人与企业模式均返回 `null`。
   - 个人模式在存在 `~/.bruc3van-dsh-desktop/enterprise/dsh` 时不会将其列为候选来源。
   - 企业模式多来源优先级探测：同时存在 `enterprise/dsh`、`dsh`、`~/.dsh` 时返回 3 个候选且默认选中 `enterprise/dsh`；仅存在 `dsh`（客户反馈场景）时默认选中 `dsh`；选定非默认来源执行导入时准确导入选定目录。
   - 企业模式 `sanitizeStaging` 校验：保留历史会话、非托管 Skill 与第三方插件声明；删除托管 Skill、`DSH_ORG_GATEWAY_KEY`、旧台账凭据、旧内置插件声明、`LOCKED_PATCH_IDS` 与 `mcp-manager` 补丁行、旧市场标记；不写入/覆盖目标 `settings.json`。
   - 企业作用域隔离与回滚：备份目录生成在 `enterprise/dsh.backup-*`；模拟替换失败时自动恢复原企业目录；错误 `scope` 任务被跳过且不修改目标目录。
   - 非法 `sourceDataDir` 校验：未命中候选列表的路径被拒绝。
   - 企业插件过滤与移除原因：验证 `blocked` 插件被剔除并记为 `blocked`，不可安装插件记为 `install_failed`，且读取逻辑兼容旧格式字符串数组。
2. **扩展 [scripts/check-workbench-plugin.mjs](../../scripts/check-workbench-plugin.mjs)**：
   - 验证 `EnterpriseClientSettingsTab` 在检测到旧版企业/个人来源时渲染「同步旧版数据」入口，并在多来源时渲染来源单选列表。
   - 验证无 `legacyImport` 时不渲染多余导入区块，有 `backupDirs` 或 `removedPlugins` 时正常展示。
3. **验证命令**：
   - `pnpm run typecheck`
   - `pnpm run lint`
   - `pnpm run check:identity`
   - `pnpm run check:legacy-import`
   - `pnpm run check:workbench-plugin`
   - `pnpm run check:enterprise`
   - `pnpm run check:pro`

---

## 八、约束与风险控制

1. **旧品牌标识静态防线**：[check-identity.mjs](../../scripts/check-identity.mjs) 会扫描源码中的旧品牌名称与目录常量，新增的旧版目录常量与兼容逻辑仅允许编写在 [legacy-import.ts](../../src/pro/migration/legacy-import.ts) 内，UI 文案与类型字段不得包含旧品牌硬编码标识（除既有测试白名单脚本）。
2. **纯内网镜像边界**：企业模式下重装第三方插件必须严格遵循组织配置的 `plugins.registry` 与 `fallbackRegistries`。当管理员刻意将 `fallbackRegistries` 留空以隔离公网时，重装命令必须明确传入组织源且不回退公网源。
3. **企业先接入后同步的前提**：由于欢迎页不再前置导入入口，企业员工需先通过新版安装包完成组织加入与登录，再在「企业工作台 → 客户端设置」执行旧数据同步。该顺序保证了企业设备注册、密钥签发与场景包拉取先于旧数据注入完成，防止旧设备凭据干扰新服务端接入。
