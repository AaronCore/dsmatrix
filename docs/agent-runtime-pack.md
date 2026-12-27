# Agent 离线运行时包（Python + 办公库）设计

状态：已实现（第 1–5 期）

## 背景

客户端安装包只带运行官方 Harness 所需的东西：固定版本的 `@deepseek-ai/dsh` 运行时、Electron 自带的 Node.js、内置 pnpm，以及启动时写到 `<客户端目录>/bin` 的 `node` / `dsh` / `pnpm` 入口（`src/main/runtime-environment.ts`）。安装包里没有 Python 解释器、Python 第三方包、npm，也没有 LibreOffice。

内网用户让 Agent 运行 Python 脚本或办公 Skill（Word / Excel / PPT / PDF）时会失败：

| 平台 | 常见情况 |
|---|---|
| Windows | 本机没装 Python，或者 PATH 上只有 `WindowsApps\python.exe` 商店占位符 |
| macOS，没装 Xcode 命令行工具（CLT） | `/usr/bin/python3` 是占位程序，一执行就弹出「需要安装命令行开发者工具」，安装要连 Apple 服务器，内网装不了 |
| macOS，装了 CLT | 系统带的是 Python 3.9，低于 3.10，也没有办公库 |
| 两个平台都有 | 缺 `openpyxl`、`python-docx` 等第三方包，内网连不上 PyPI；新建 Word / PPT 时要 `npm install docx` / `pptxgenjs`，安装包里没有 npm，内网也连不上 registry |

办公 Skill 脚本实际用到的第三方 Python 包（统计自 `apps/server/office-skills` 和 `apps/server/preset-skills` 的 import）：defusedxml（最多）、pypdf、python-docx、openpyxl。文档里还提到 pdfplumber、reportlab、python-pptx、pandas、markitdown。其余都是标准库。

## 已确定的约束

**由 deepseek-harness 决定，客户端不覆盖：**

- **Agent 用什么 shell 执行命令**：`packages/bundle/base/cordis.patch.yml` 在 Windows 上挂 `pwsh-sandbox` + `tool-pwsh`（PowerShell），在 macOS 上挂 `bash-sandbox` + `tool-bash`。
- **shell 不会重排 PATH**：Windows 是 `pwsh -NoLogo -NoProfile -NonInteractive -Command`，macOS 是 `bash -c`（不是登录 shell），都不读用户的启动脚本。客户端给的 PATH 顺序会原样生效。
- **沙箱只拦写入，不拦读取和执行**：默认权限模式是 `workspace-write`，只允许写工作区和临时目录。macOS 的 profile 是 `(allow default) (deny file-write*)`（`sandbox-local/src/profiles.ts`）；Windows 的 `sandbox-windows-acl` 用 `WRITE_RESTRICTED` 令牌，只检查写访问。所以运行时目录可以读、可以执行，但不能写：`__pycache__` 和 `pip install` 进 `site-packages` 都会被拒。用户切到 `danger-full-access` 时没有沙箱。可写范围没有保护名单（`sandbox/src/roots.ts`）：用户把主目录当工作区打开时，客户端数据目录也在可写范围内；系统临时目录始终可写。
- **环境变量会被过滤**：Agent 命令的环境来自 dsh 进程的环境，经过 `scrubbedParentEnv()`（`packages/subprocess/subprocess/src/index.ts`）过滤：名字以 `DSH_` 开头的，或者包含 `KEY`、`PASSWORD`、`SECRET`、`TOKEN` 的，都会被去掉；`PATH` 和其他变量保留。所以客户端注入的变量**不能用 `DSH_` 前缀**。
- **环境是整个运行时进程的**：客户端只能设置 dsh 进程的 PATH 和环境变量，没法只针对 Agent 的 shell 命令。dsh 启动的其他子进程（例如 MCP 服务）也会拿到同一份环境。

**由客户端现状决定：**

- Windows 是按用户安装（`electron-builder.yml` 里 `perMachine: false`），安装包没有 Authenticode 签名。
- Windows 安装程序会把应用完整解压到安装目录旁边，再改名替换（`scripts/installer-directories.nsh`）；在线更新每次下载完整安装包（`differentialPackage: false`）。
- macOS 用自签名证书签名（`scripts/sign-mac.mjs`），没有 Developer ID，没开 hardened runtime，也没有公证。
- macOS 上 Agent 子进程访问文稿、桌面、下载等受保护目录时，系统把这次访问算在客户端头上，授权也记在客户端名下（`src/main/mac-folder-access.ts`）。

## 目标与范围

**目标**：员工只拿到一个安装包，不需要做任何操作，Agent 就能离线运行 Python 脚本和办公 Skill 里的脚本。整个过程不要管理员权限，不弹系统安全提示，不改系统环境，不用重启客户端。

**本期**：

- Windows x64、macOS arm64（Apple 芯片）；
- 带 pandas 的完整集；
- 企业模式默认强制使用内置 Python，运行时缺失时不改用本机 Python。

**不在本期**：macOS x64（Intel 芯片）和 Linux 的运行时、LibreOffice / Poppler、OCR（Tesseract）、接入内网 PyPI 镜像。

客户端仍然发布 macOS x64 和 Linux 安装包（deb、AppImage），但它们不带运行时，Agent 使用本机 Python。处理方式见 3.3。暂不做的原因：

- **macOS x64**：需求和 Apple 芯片的 Mac 一样，但上游已经开始停止支持。`cryptography`（`pdfplumber` 的间接依赖，内含 OpenSSL）从 49 版起只发布 arm64 的 macOS 包，最后一个支持 Intel Mac 的版本是 48.0.1。做这个平台就要把它锁在旧版本，以后出了漏洞没法升级。有客户明确要求时再评估。
- **Linux**：系统一般自带 Python 3（Ubuntu 24.04 是 3.12），不存在找不到 Python 的问题，缺的是办公库。依赖包在 Linux x64 上都齐全，以后要做只需要在 CI 里加一个构建。目前没有内网 Linux 用户的需求。

## 决定

**主安装包里带上运行时 zip，作为一个单独的资源文件；客户端按需把它导入到数据目录。**

- 运行时 zip 仍然单独构建、单独发布，有自己的版本号。客户端发版时把固定版本的 zip 原样放进安装包的 `resources/agent-runtime/`，不解压。
- 客户端启动时比较版本：数据目录里已经装了同一版本或更高版本，就跳过；否则在后台导入（解压、校验、切换），装完不用重启。
- 企业模式自动导入。个人模式下，本机没有可用的 Python 时也自动导入，不弹提示，不用联网；本机已有可用的 Python 时不导入。
- 企业可以用 MDM 或内网下载地址提供另一个版本的运行时（例如锁定某个版本，或者紧急修复包）。企业指定的版本优先于客户端内置的版本。
- 所有来源的运行时包都要先通过来源校验（发布签名，或者企业在期望状态里固定的哈希）才会导入；导入之后每次启动都重新核对，发现被改动就停用并自动修复（见第 5 节）。

### 这样做的好处

| 关注点 | 结果 |
|---|---|
| 员工拿到几个文件 | 一个安装包。内网个人用户也不需要再拷一个 zip |
| 每次更新重写几千个文件 | 安装程序每次只写一个约 100 MB 的 zip，速度快，杀毒软件扫一个文件也快。运行时版本没变就不会重新解压 |
| macOS 签名 | zip 对 .app 来说只是一个资源文件，被应用签名一起封装，里面的 Python 不用逐个签名 |
| 装不装由谁决定 | 客户端按本机情况自动决定，设置页可以改。不需要安装程序的组件选择页，也不用在更新时记住上次的选择 |

### 要接受的代价

1. **安装包变大**：从约 202 MB 涨到约 300–330 MB，每次在线更新全体用户都多下约 100 MB。
2. **磁盘多占约 100 MB**：zip 留在安装目录里，解压后的运行时在数据目录里，两份并存。zip 不能删：macOS 上删了会破坏应用签名，Windows 下次更新也会再写回来。
3. **个人模式会自动占用约 250 MB 磁盘**：只发生在本机没有可用 Python 的电脑上，设置页可以移除。
4. **运行时版本跟着客户端走**：Python 或包清单要升级，就得发一个客户端版本。企业可以通过 MDM 或下载地址单独升级（见 1.2）。
5. **发布流程多一步**：客户端发版时要先拿到对应版本的运行时 zip（见 2.5）。仓库是公开的，CI 时长免费。

### 放弃的方案

| 方案 | 放弃原因 |
|---|---|
| 运行时只单独发布，员工另外下载 | 员工要多拿一个文件或多做几步。内网个人用户只拿到安装包时，仍然解决不了问题 |
| 把解压好的 Python 打进主安装包 | 安装程序每次更新都会整体替换安装目录，Python 的几千个文件每次都要重写，杀毒软件也要重扫；macOS 上 .app 里的每个 Mach-O 都要用应用身份重新签名 |
| 同一个安装包里做成可选组件 | 问题和上一条一样；另外 macOS 的 dmg 是拖进「应用程序」安装的，没有可选组件；electron-builder 的 NSIS 不直接支持组件选择页，「上次勾没勾」还要在更新时保留下来 |
| 用 python.org 安装器（Windows .exe、macOS .pkg）装进系统 | macOS .pkg 要管理员密码；两者都会改系统环境，和本机已有 Python 冲突，卸载不干净 |
| 裸用 Windows embeddable zip | 默认没有 pip，要改 `python._pth`，原生扩展和证书都要自己补 |
| 运行时在线执行 `uv python install` / `pip install` | 内网第一步就失败 |
| 写 `python.cmd` 入口代替真 exe | 多一层 cmd.exe，`%`、`^`、引号可能被改写；Ctrl+C 会弹「终止批处理作业」 |
| 让员工自己用资源管理器或访达解压 zip | 访达解压后每个文件都带隔离属性（quarantine），Gatekeeper 会逐个拦截 `.so`；资源管理器会把网络来源标记（MOTW）传给解压出的文件，更容易触发杀毒软件 |
| 把 LibreOffice 放进同一个包 | 体积大一个量级，签名、杀毒误报和升级节奏都不一样 |

## 1. 无摩擦安装

### 1.1 各环节会不会打扰员工

| 环节 | Windows | macOS | 设计措施 |
|---|---|---|---|
| 把运行时放到电脑上 | 跟着客户端安装包一起来，按用户安装，不需要管理员权限 | 跟着 dmg 里的 .app 一起来 | 企业另外指定版本时，用 MDM 推送或内网下载地址（见 1.2） |
| 导入（解压安装） | 解压到用户目录，不需要管理员权限，不弹 UAC | 解压到用户目录，不需要管理员密码 | 客户端在后台用 JS 解压，不调用资源管理器、访达或 `ditto` |
| 系统安全提示 | SmartScreen 只检查通过资源管理器打开、带 MOTW 的文件。Agent 用 CreateProcess 启动 `python.exe`，客户端自己写出的文件也不带 MOTW，所以**不会弹** | Gatekeeper 只检查带隔离属性的文件。客户端自己写出的文件没有这个属性，所以**不会弹**。Apple Silicon 要求代码至少有 ad-hoc 签名，python-build-standalone 和 wheel 里的二进制本身带链接器签名 | 解压时不传递 MOTW 或隔离属性；不修改任何二进制，保留原有签名，CI 用 `codesign --verify` 检查 |
| 隐私授权（TCC） | 不涉及 | Agent 用 Python 读写文稿、桌面、下载时，授权记在客户端名下。员工已经给客户端授过权的话，**不会再弹**；没授过权的话，和现在用 node 时弹的是同一个提示 | 不需要新增权限说明 |
| 杀毒 / EDR | 安装和更新时只多写一个 zip。首次导入时解压几千个文件会被扫描，变慢；用户目录里没签名的 `python.exe` 可能被启发式规则盯上 | 开了白名单模式的 EDR（如 Santa）可能拦截没有 Team ID 的二进制 | 导入在后台进行；Windows 改用 python.org 官方 NuGet 包，`python.exe` 和核心 DLL 带 Python 软件基金会（PSF）的签名（见 2.1）；`runtime.json` 里列出所有文件的哈希，方便 IT 加白名单 |
| 防火墙 | Agent 脚本监听 `0.0.0.0` 时（如 `python -m http.server`），Windows 防火墙会弹窗，而且放行要管理员权限 | 开了应用防火墙时会问「是否允许 python3 接受传入连接」 | Skill 指引里要求监听 `127.0.0.1`。这一点无法彻底避免，属于低频场景 |
| 生效时机 | — | — | PATH 指向一个固定路径 `runtimes/agent/current`，导入完成后**马上生效，不用重启客户端**（见 3.3） |
| 客户端更新 | 只重写安装目录里的一个 zip | 拖入新的 .app 时一起替换 | 内置 zip 的版本没变，就不重新导入 |
| 卸载 | — | — | 跟着客户端数据目录一起删，不在系统里留东西 |

### 1.2 运行时从哪里来

| 来源 | 适用场景 | 员工要做的事 |
|---|---|---|
| **内置**（默认） | 所有 Windows x64 和 macOS arm64 用户 | 无 |
| A. MDM 推送到系统目录 | 企业想用和内置不同的版本，并且有 MDM 或软件分发系统。包必须带发布签名，或者匹配期望状态里固定的哈希 | 无 |
| B. 期望状态里给内网下载地址 | 企业想用和内置不同的版本，但没有 MDM；服务端模式下可以指向控制台服务端 | 无。客户端在后台下载、校验、导入 |
| C. 手动导入 zip | 兜底，例如个人用户想先用上新版本的运行时。只接受带发布签名的包 | 在设置页点「导入运行时包」并选择文件 |

**用哪个版本：**

- 期望状态里写了本平台的 `sha256`（见 4.1）时，只认这个包：内置 zip 的哈希一致就导入内置的；不一致就从 A 或 B 取。客户端内置的版本不会覆盖企业指定的版本。
- 没有企业指定时，目标版本取内置 zip 和已安装版本里较高的那个。已安装的版本大于或等于内置版本，就跳过导入；所以手动导入的新版本不会被内置的旧版本覆盖。
- 低于客户端内置的「最低允许版本」的包一律拒绝导入，防止退回到有已知漏洞的版本（见 5.5）。

**什么时候导入：**

- **企业模式**：启动时自动在后台导入，不阻塞客户端启动。
- **个人模式**：本平台有内置 zip、Python 状态是「未安装」或「只有占位符」时，自动在后台导入，不弹提示。这类用户一用到 Python 就会失败，提前问一句只会多一次打扰；zip 已经在本机，导入不联网，代价只是约 250 MB 磁盘空间。设置页可以移除运行时并关闭自动导入（记在 `settings.json` 里）。
- 个人模式下本机已有可用的 Python 3.10+ 时不导入，免得占开发者的磁盘。这时如果本机 Python 缺办公库，设置页会显示「办公库不可用」，用户可以一键改用内置运行时（见 3.3）。
- 导入在客户端窗口显示出来之后才开始，不拖慢启动。
- 已经装过的用户，客户端更新带来更高版本的内置 zip 时，自动在后台升级。

**其他：**

- B 的下载走 Electron 的 `net.fetch`，和客户端在线更新用同一套代理和证书逻辑：沿用系统代理、PAC 和系统证书库。文件下载到客户端数据目录里，不经过系统临时目录（见 5.3）。
- 导入前先检查磁盘空间，需要解压后体积的约 2 倍。

## 2. 运行时包

### 2.1 各平台用什么 Python

| 平台 | 来源 | 原因 |
|---|---|---|
| Windows x64 | python.org 官方 NuGet 包或 `python-build-standalone`（install_only 版本） | 初始设计优先考虑带 PSF 签名的 NuGet 包；因 python.org 在 3.12.10 后停止发布 Windows NuGet 二进制包（缺少 3.12.11–3.12.16 安全更新），Windows x64 已按本节回退策略切换为 `python-build-standalone` `3.12.16`，与 macOS arm64 版本统一 |
| macOS arm64 | python-build-standalone（install_only 版本） | python.org 的 macOS 版本只有 .pkg 安装器，需要管理员密码，也不能重定位 |

Windows 二进制的 PSF 签名要在 CI 里用 `Get-AuthenticodeSignature` 验证（使用 NuGet `.nupkg` 时强制校验；按上述回退策略改用 `python-build-standalone` 时在构建脚本中跳过 PSF Authenticode 校验，仍保留 `.nupkg` 校验分支，其他设计不受影响）。

### 2.2 命名与结构

文件名：`dsh-agent-runtime-<pyver>-r<n>-<platform>-<arch>.zip`。例如：

- `dsh-agent-runtime-3.12.8-r1-win-x64.zip`
- `dsh-agent-runtime-3.12.8-r1-mac-arm64.zip`

`r<n>` 在 Python 版本不变、只改包清单时递增。macOS 只出 arm64 包，不做 universal2，因为 pandas、numpy 不是每个版本都有 universal2 wheel。

```
runtime.json            带发布签名的清单：格式版本、平台、Python 版本、ABI、包清单、每个文件的大小和 sha256
python/                 解释器
  Windows: python.exe、python3.exe（拷贝）、Lib/site-packages/
  macOS:   bin/python3、bin/python（符号链接）、lib/python3.12/site-packages/
node_modules/           办公 Skill 用到的 Node 库（见 2.3；版本锁定，展开成普通目录，不用符号链接）
LICENSES/               CPython 和各个包的许可证
```

`site-packages` 里的包在构建时已经用 `compileall` 预编译。

`runtime.json` 里每个条目都写明类型（文件或符号链接）、是否可执行、大小和 sha256。整份清单用发布密钥签名，格式沿用 `packages/protocol/src/signing.ts` 的签名文档（Ed25519，对规范化 JSON 签名）。Windows 包里没有符号链接。macOS 包里的符号链接（例如 `bin/python` → `python3`）只能指向包内的相对路径。导入时按这份清单还原可执行权限和符号链接，zip 里出现清单之外的条目就拒绝。

### 2.3 包清单

| 分组 | 包 |
|---|---|
| 最小集 | defusedxml、lxml、python-docx、openpyxl、python-pptx、pypdf、pdfplumber、reportlab、Pillow |
| 完整集（本期采用） | 最小集 + pandas、numpy、matplotlib |
| Node 库 | docx、pptxgenjs、react、react-dom、react-icons、sharp、pdf-lib。这是办公 Skill 文档里写明「已预装、直接 `require`」的全部库，再加 PDF 参考文档用到的 pdf-lib |
| 暂不放 | markitdown（依赖链太长，有实际使用场景再加） |

- Python 版本固定 3.12，pandas、lxml、matplotlib 在这个版本上两个平台的 wheel 覆盖都最稳。
- **sharp 是原生模块**，每个平台带不同的预编译二进制，所以 Node 库要在各自平台的 CI 上安装，不能两个平台共用一份。它用的是 N-API，和 Electron 自带的 Node 兼容，CI 里用客户端同版本的 Electron 验证。
- pdfjs-dist 不放：它只支持 ESM，`NODE_PATH` 对 `import` 不生效（见 3.4）。
- 体积是估算，以 CI 实际产物为准：每个平台解压后约 250–270 MB，zip 约 100–130 MB。

### 2.4 不放离线 wheel 目录

沙箱下 Agent 写不了运行时目录，`pip install` 本来就会被拒。常用包已经预装全，再放一份 wheel 只会让包变大。客户端设置 `PIP_NO_INDEX=1`，Agent 要装包时会立刻失败并给出原因，不会卡在连接公网 PyPI 上。

### 2.5 构建与发布

**运行时包本身**

新增文件：

- `runtime-packs/agent/requirements.lock`：每个包都带 `--hash`；
- `runtime-packs/agent/package.json` 和对应的 lockfile：Node 库；
- `scripts/build-agent-runtime.mjs`：按平台参数构建；
- `.github/workflows/agent-runtime.yml`：矩阵为 `windows-latest`（x64）和 `macos-26`（arm64，和客户端发布用的同一种 runner）。

构建流程：

1. 获取解释器，校验 sha256。Windows 用 NuGet 包，macOS 用 python-build-standalone；
2. 执行 `pip install --target <site-packages> --require-hashes --only-binary=:all: -r requirements.lock`，不在构建机上从源码编译；
3. 执行 `python -m compileall`；
4. 生成 `python3.exe` 拷贝（Windows）或 `python` 符号链接（macOS）。**不修改任何二进制**，保留原有签名；
5. 用 `pnpm install --frozen-lockfile --ignore-scripts` 安装 Node 库，展开成普通的 `node_modules`。sharp 的预编译二进制来自它的平台可选依赖，不需要运行安装脚本；
6. 写 `runtime.json` 并签名（见 5.1），打 zip；
7. 生成依赖清单（SBOM，CycloneDX 格式）和 GitHub 构建证明（`actions/attest-build-provenance`），和 zip 一起发布。

CI 冒烟（PATH 里只留系统目录）：

- 逐个 `import` 清单里的每个包；
- 用 pandas 读写一个 xlsx；用 python-docx 生成一个 docx；在 `MPLBACKEND=Agg` 下用 matplotlib 输出一张 png；
- 设好 `NODE_PATH` 后，用客户端同版本的 Electron（`ELECTRON_RUN_AS_NODE=1`）逐个 `require` 清单里的 Node 库，并用 sharp 实际把一张 SVG 转成 PNG；
- 设置 `PYTHONDONTWRITEBYTECODE=1` 后运行一遍，确认运行时目录里没有新增文件；
- Windows：`Get-AuthenticodeSignature` 检查 `python.exe` 的签名；找出路径最长的文件，加上 `<客户端目录>/runtimes/agent/<version>/` 前缀后要小于 240 个字符，给 MAX_PATH 留余量；
- macOS：对所有 Mach-O 文件执行 `codesign --verify`，并确认没有任何文件带 `com.apple.quarantine`。

发布：tag 用 `agent-runtime-v<pyver>-r<n>`，作为独立的 GitHub Release，两个平台的包放在同一个 Release 里。企业做 A、B 渠道和用户手动导入，都用这里的包。

工作流本身的要求见 5.6。

**打进客户端安装包**

- 新增 `runtime-packs/agent/pin.json`，写明客户端要内置的运行时版本、每个平台 zip 的 sha256，以及最低允许版本。改这个文件就是升级内置运行时。
- 客户端发布流程（`.github/workflows/release.yml`）在 Windows x64 和 macOS arm64 两个构建里，先从运行时包的 Release 下载 `pin.json` 指定的 zip，校验 sha256，再放到 `resources/agent-runtime/`。macOS x64 和 Linux 构建不放。
- Windows 用 `electron-builder.yml` 的 `win.extraResources`。macOS 的 arm64 和 x64 共用 `mac` 配置，所以要在 `scripts/package-mac-dmg.mjs` 里按架构决定放不放。
- zip 原样放入，不解压。macOS 上它作为 `Contents/Resources` 里的普通资源，由 `scripts/sign-mac.mjs` 签应用时一起封装，里面的 Mach-O 不需要单独签名。
- 本地开发构建拿不到 zip 时，客户端当作「本平台没有内置运行时」处理，不报错。

## 3. 客户端

### 3.1 新模块 `src/main/agent-runtime.ts`

职责只有一个：根据当前模式和本机状态，算出 Agent 要用的工具环境。模块不区分平台，平台差异只在路径布局和「识别本机 Python」这两处。

```ts
type PythonStatus =
  | { kind: 'bundled'; version: string; dir: string }
  | { kind: 'local'; version: string; path: string }
  | { kind: 'placeholder' }          // 只有商店占位符，或者没装 CLT 的 /usr/bin/python3
  | { kind: 'installing'; progress: number }
  | { kind: 'missing'; enforced: boolean }
  | { kind: 'unsupported' }          // 本平台没有内置运行时，本机也没有可用的 Python

interface AgentToolEnv {
  prepend: string[]                  // 需要插到 PATH 前面的目录
  env: Record<string, string>
  python: PythonStatus
}
```

内置 zip 的位置：打包后是 `process.resourcesPath/agent-runtime/`，目录下只有一个 zip。

### 3.2 识别本机 Python

**两个平台都一样**：在 PATH 上找候选文件（Windows 是 `python.exe` / `python3.exe`，macOS 是 `python3`），执行 `-c "import sys;print(*sys.version_info[:2])"`，超时 3 秒，要求版本 ≥ 3.10。结果整个进程只算一次（和 `ensureShims` 一样做 memo）。

**要先排除的占位符**：

- **Windows**：在 `WindowsApps` 目录下，或者是 reparse point 别名的候选，直接跳过，不执行。
- **macOS**：`/usr/bin/python3` 只有在 `xcode-select -p` 成功（说明装了 CLT）时才执行。否则直接跳过，**绝不执行它**，因为一执行就会给员工弹出安装对话框。装了 CLT 时，它是 3.9，也会被版本要求排除。

### 3.3 选择规则与固定路径

**选择规则**（「有运行时」指数据目录里已经导入，或者正在导入）：

| 模式 | 有运行时 | 没有运行时 |
|---|---|---|
| `bundled`（企业默认） | 用内置的，插到 PATH 前面 | 写报错入口（见 3.5），不改用本机 Python |
| `local-first`（个人默认） | 本机有 Python ≥ 3.10 就用本机的，否则用内置的并插到前面 | 用本机的；本机也没有就是 `missing` |

**个人模式可以改**：设置页提供「Python 来源」选项：自动（即 `local-first`，默认）/ 内置优先（即 `bundled`）。本机 Python 缺办公库的用户选「内置优先」后，客户端导入内置运行时并重启本地运行时使 PATH 生效。企业模式下这个选项锁定。

**macOS 上补一个 `python` 命令**：办公 Skill 的命令几乎都写的是 `python`，而 macOS 本机通常只有 `python3`。使用本机 Python 且 PATH 上没有 `python` 时，客户端在现有的 `bin` 目录（追加在 PATH 末尾）里写一个 `python` 脚本，内容是 `exec python3 "$@"`。

**「强制内置」是软管控**：它保证的是每台电脑的 Python 环境一致、出问题好排查。运行时在用户自己的目录里，用户有权限改动，所以它不是安全边界。需要防篡改时用加固部署（见 5.7）。这和 ADR-0004 对硬管控、软管控的划分一致。

**没有内置运行时的平台**（Intel Mac、Linux）：不论哪种模式都按 `local-first` 处理，也不写报错入口，免得企业模式把这些机器上的 Python 整个挡掉。企业通过 A、B 给这些平台提供了包时除外。设置页显示「本平台暂不提供内置运行时」。

**固定路径：装完不用重启**

`dsh web` 启动时 Agent 的 PATH 就定下来了。如果 PATH 里写的是带版本号的目录，运行时导入完成后必须重启客户端才能生效。所以 PATH 里只写一个固定路径：

```
<客户端目录>/runtimes/agent/current      Windows 用目录联接（junction），macOS 用符号链接
```

- 前置顺序：`current` 下的解释器目录（Windows 是 `current\python`，macOS 是 `current/python/bin`）→ 报错入口目录（仅 `bundled` 模式）→ 原 PATH → 现有 `bin` 目录（仍然追加在末尾）。
- `current` 不存在时，shell 会跳过这个 PATH 项，命令落到报错入口上；后台导入完成、`current` 建出来之后，Agent 下一条命令就能直接用上，**不用重启客户端**。
- `local-first` 模式下，本机没有可用 Python 时也提前写入这个固定路径，个人模式后台导入完成后同样马上生效。
- Windows 建目录联接不需要管理员权限（Node 的 `symlinkSync(target, path, 'junction')`），macOS 建符号链接也不需要。
- 升级时先把新版本完整解压、校验到带版本号的目录，再原子地切换 `current`。正在运行的脚本还在用旧目录，所以只保留当前版本和上一个版本。删除旧版本失败时（Windows 上文件可能被占用），下次启动再试。

### 3.4 环境变量

**只在使用内置运行时时注入**，路径都指向 `current`：

| 变量 | 作用 |
|---|---|
| `PYTHONNOUSERSITE=1` | 不加载用户自己的 site-packages |
| `PYTHONDONTWRITEBYTECODE=1` | 沙箱下写不了 `__pycache__` |
| `PYTHONUTF8=1` | Windows 下中文路径和输出不乱码 |
| `MPLBACKEND=Agg` | matplotlib 不尝试打开窗口；Windows 包里也没有 tkinter |
| `PIP_NO_INDEX=1`、`PIP_DISABLE_PIP_VERSION_CHECK=1` | pip 不联网 |
| `NODE_PATH=<current>/node_modules` | Node 脚本能 `require('docx')` 等 |

- 这些名字都不以 `DSH_` 开头，也不含 `KEY`、`TOKEN` 等字样，能通过 harness 的环境过滤到达 Agent 命令。不另外设置 `DSH_` 前缀的标记变量，它到不了 Agent 命令；Skill 也不需要它（见第 8 节）。
- 使用本机 Python 时，`PYTHON*`、`PIP_*`、`MPLBACKEND` 一个都不设，不影响用户自己的 pip 和 Python 环境。
- `NODE_PATH` 只要运行时已导入就设置，和用哪个 Python 无关：安装包里没有 npm，办公 Skill 的 Node 库只能从这里来。它只是 `require()` 找不到模块时的后备路径，不会盖过项目自己的 `node_modules`；对 ESM 的 `import` 不生效。

`local-first` 模式下，启动时本机没有可用 Python，就按「使用内置」来设置环境变量。这样后台导入完成后，不重启也能用。

### 3.5 企业模式强制内置、但还没导入时的报错入口

在 `<客户端目录>/runtimes/agent-missing/` 里写入口：Windows 是 `python.cmd`、`python3.cmd`，macOS 是可执行的 `python3`、`python` shell 脚本。它们排在 `current` 后面、原 PATH 前面，只输出一句话，然后以非零退出码退出（Windows 用 9009，macOS 用 127）：

> 组织要求使用内置 Python 运行时，但本机还没准备好。如果刚启动客户端，请稍候再试；否则请联系 IT。

内置 zip 正常时，这个入口只在首次导入的那几十秒里可能被碰到。它主要防的是：企业指定的版本还没到位，或者导入失败。这样 Agent 拿到的是明确、可执行的错误信息，不会在员工不知情的情况下改用本机的 Python 环境。这里用 `.cmd` 没问题，因为它只报错，不转发参数。

### 3.6 接入现有的启动环境

现在有三处 spawn 各自拼环境变量：`src/main/index.ts` 里的 dsh CLI 调用和 `dsh web` 启动，以及 `src/main/plugin-recovery-controller.ts`。改法：

- 在 `runtime-environment.ts` 里新增 `agentEnv()`，返回 `{ PATH, ...env }`，三处 spawn 都改用它；
- `childPath()` 按 3.3 的顺序拼 PATH；
- 更新 `ensureShims` 上方「追加、绝不前置」的注释，写明 Python 目录是唯一的例外，以及原因（占位符、企业环境一致性）。

**风险**：Windows 上展开 `process.env` 后键名是 `Path`，再写 `PATH` 就会同时存在两个键。现有的三处 spawn 一直这么写，追加的 `bin` 目录也确实生效，说明子进程用的是 `PATH` 这个键。但「插到前面」是新行为，要在 Windows 上实测确认（见第 7 节）。

### 3.7 导入流程

所有来源（内置、A、B、C）都走同一个流程。每一步的安全理由见第 5 节。

1. **取得 zip**：内置的从 `resources/agent-runtime/` 读，A 从系统目录读，B 下载到 `<客户端目录>/runtimes/.download/`，C 读用户选择的文件。下载时边写边算 sha256，大小超过 1 GB 就中止；
2. **来源校验**：读出 zip 里的 `runtime.json`，验证发布签名。签名无效或没有签名时，只有整个 zip 的 sha256 等于期望状态里固定的值才继续，否则拒绝。期望状态固定了 sha256 时，不匹配的包即使有发布签名也拒绝；
3. **清单检查**：平台和架构与本机一致；版本不低于最低允许版本；条目数和总大小在上限内（5 万个条目、2 GB）；
4. **解压**：用 JS 解压库解压到 `<客户端目录>/runtimes/agent/.staging-<随机>/`，不调用资源管理器、访达或 `ditto`。只创建清单里列出的条目，边写边算哈希，大小或哈希和清单不一致就中止；
5. **切换**：把文件设为只读，rename 到 `runtimes/agent/<version>/`，再原子地切换 `current`。Windows 上杀毒软件可能还占着刚解压的文件，rename 遇到 `EPERM` / `EBUSY` 时重试几次；
6. 任何一步失败都删掉 staging 目录和下载文件，不留残留。设置页显示失败原因。

解压时拒绝这些条目：路径带 `..` 或是绝对路径；清单里没有的条目；Windows 保留名（`CON`、`NUL` 等）和带 `:` 的文件名；只有大小写不同的重名条目；指向包外的符号链接。

同一时间只运行一个导入任务；客户端启动时如果发现上次留下的 staging 目录或下载文件，先清掉。

**启动时核对和自动修复**：见 5.4。设置页另外提供「修复」按钮，手动触发同一个流程。

系统目录的位置复用 `systemManagedDir()`：

- Windows：`%ProgramData%\DSMatrix\runtimes\`
- macOS：`/Library/Application Support/DSMatrix/runtimes/`

卸载客户端时，Windows 按 `scripts/installer-directories.nsh` 的现有逻辑一起删除；macOS 和现有数据目录的处理方式一致。

## 4. 企业策略

### 4.1 期望状态新增字段

在 `packages/protocol/src/desired-state.ts` 的 `DesiredState` 中增加：

```ts
agentRuntime?: {
  /** 企业模式缺省为 'bundled'。 */
  python?: 'bundled' | 'local-first'
  /**
   * 企业指定的运行时包，优先于客户端内置的版本。
   * 只写 sha256：内置 zip 或系统目录里的 zip 匹配才导入。
   * 固定了 sha256 的包可以不带发布签名（企业自己构建的包）。
   * 同时写 url：本机没有匹配的包时，从内网地址下载。
   */
  packages?: Partial<Record<'win-x64' | 'mac-arm64', { sha256: string; url?: string }>>
}
```

- `validateDesiredState` 校验：`python` 必须是两个取值之一；`sha256` 必须是 64 位十六进制；`url` 必须是 http(s) 地址。非法值走现有的 invalid → 拒绝启动路径。
- `url` 允许 http：包的内容由 `sha256` 保证，而期望状态本身由组织签名或放在系统目录里。下载时不带任何凭据。
- 组织固定的版本低于客户端的最低允许版本时仍然导入（组织有权决定），但设置页和日志里要提示。
- 文件模式（`managed.json`）和服务端模式共用这个字段，控制台（`apps/console`）的策略编辑页增加对应配置项。服务端托管运行时包留到下一期，本期 `url` 可以是任意内网 HTTP 服务。
- 企业 controller 提供 `pythonMode()`：个人模式返回 `local-first`；企业模式返回 `state.agentRuntime?.python ?? 'bundled'`。
- 不写 `packages` 时，企业模式直接用客户端内置的运行时，IT 什么都不用配。

- 场景包如果禁用了终端 / shell 工具，Python 照样跑不了。这一条和其他限制见第 10 节。

## 5. 安全设计

### 5.0 防什么，不防什么

**要防住的：**

| 威胁 | 对策 |
|---|---|
| 有人给用户一个带恶意代码的 zip，或者下载途中被替换 | 5.1 发布签名 |
| 共用电脑上，一个用户往系统目录放 zip，另一个用户的客户端自动导入并执行 | 5.2 |
| 沙箱里的 Agent 被提示注入后，在校验和解压之间替换文件 | 5.3 |
| 沙箱里的 Agent 被提示注入后改掉运行时里的文件，影响之后所有会话 | 5.4 |
| 内置的第三方库出了漏洞没人管，或者被退回到有漏洞的旧版本 | 5.5 |
| 构建过程中混进被篡改的依赖 | 5.6 |

**不防的：** 以当前用户身份运行、不受沙箱限制的恶意程序。它本来就能改客户端自己的文件，运行时包挡不住它。需要挡住这一类时用 5.7 的加固部署。

### 5.1 来源校验：发布签名

zip 里自带的逐文件哈希只能发现文件损坏：造一个恶意 zip，哈希照样全部通过。所以清单必须签名。

- **签名**：发布流程用 Ed25519 私钥给 `runtime.json` 签名，复用 `packages/protocol/src/signing.ts`。不需要代码签名证书。新增 `scripts/sign-agent-runtime.mjs`。
- **验证**：客户端内置一组发布公钥（新增 `src/main/agent-runtime-keys.ts`），导入前验签。清单签名通过后，清单里每个文件的哈希才可信。
- **私钥保管**：放在 GitHub 的受保护 environment 里（需要人工批准），只有运行时包发布那一个 job 能读到。
- **轮换**：客户端接受多把公钥。换密钥时，先发一个带新公钥的客户端版本，再开始用新私钥签名。私钥泄露时，发客户端新版本去掉旧公钥，并提高最低允许版本。
- **没有发布签名的包**：只有企业在期望状态里固定了它的 sha256 才接受（企业自己构建的包）。个人模式下一律拒绝。

### 5.2 系统目录渠道

客户端不检查系统目录的属主和权限（`src/main/enterprise/managed-source.ts`），而 Windows 上 `C:\ProgramData` 默认允许普通用户新建子目录。所以系统目录里的 zip 不能因为「放在系统目录里」就被信任：它必须通过 5.1 的验签，或者匹配期望状态里固定的 sha256。

### 5.3 下载和解压

- **不经过系统临时目录**：临时目录在沙箱的可写范围内，Agent 可以在校验和解压之间替换文件。下载文件和 staging 目录都放在客户端数据目录里。
- **边写边校验**：下载时边写边算整个文件的哈希；解压时边写边算每个文件的哈希。不采用「写完再回读校验」的做法，免得中间被替换。
- **上限和文件名检查**：见 3.7。

### 5.4 导入之后：启动时核对和自动修复

用户把主目录当工作区打开时，沙箱里的 Agent 能写客户端数据目录。一次提示注入就可以改掉 `python.exe` 或 `node_modules` 里的模块，之后每个会话都会执行它；`NODE_PATH` 是整个进程的环境，沙箱外的 dsh 进程和 MCP 服务也可能加载到被改的模块。

- **每次启动本地运行时都核对一遍**：在后台线程里重新验证已安装清单的签名（或组织固定的哈希），再按清单对每个文件做完整哈希，并检查目录里有没有清单之外的文件。
- **发现不一致**：立刻去掉 `current`，状态变成「已损坏」，写日志，然后从原来的 zip 重新导入。原来的 zip 拿不到时保持停用，设置页提示。
- **为什么是完整哈希**：文件大小和修改时间都可以伪造，只比这两项挡不住有意的改动。完整哈希约 250 MB，放在后台不拖慢启动。
- **剩下的窗口**：核对完成前的几秒里，被改动的运行时仍可能被用到。可以接受：改动发生在上一次会话，核对在这一次启动时完成，不会一直留下去。
- **文件设为只读**：只能挡住误操作（例如 `danger-full-access` 下 Agent 执行 `pip uninstall`），不算安全措施。

`<客户端目录>/bin` 里现有的 `node` / `dsh` / `pnpm` 入口也在同一个可写范围内，但它们每次启动都会重写，不存在同样的问题。

### 5.5 漏洞响应

运行时里的 Pillow、lxml、pypdf、cryptography（内含 OpenSSL）、sharp（内含 libvips）专门解析用户给的文档，是漏洞高发区。把它们打进安装包之后，修补的责任在我们。

- **定时审计**：新增 `.github/workflows/agent-runtime-audit.yml`，每天对 `requirements.lock` 跑 `pip-audit`，对 Node 库的 lockfile 跑 `pnpm audit`，并检查 CPython 3.12 有没有新的安全版本。发现问题就自动开 issue，做法参照现有的 `runtime-upstream.yml`。
- **处理流程**：高危漏洞 → 更新锁文件 → 发新版本的运行时包 → 改 `pin.json` → 发客户端补丁版本。企业不想等客户端发版时，可以用 B 渠道先推新的运行时包。
- **最低允许版本**：`pin.json` 里的最低允许版本会随客户端发布，低于它的包拒绝导入（组织固定的版本除外，见 4.1）。
- **依赖清单**：每个运行时包附带 SBOM，企业安全团队可以自己核对。
- **Python 3.12 的安全支持到 2028 年 10 月**，在那之前要升级到新的小版本线。

### 5.6 构建链

- pip：`--require-hashes --only-binary=:all:`，每个包都固定哈希，不执行源码包里的构建脚本。
- pnpm：`--frozen-lockfile --ignore-scripts`。
- 解释器和内置 zip 都按 sha256 固定（构建脚本和 `pin.json`）。Release 附件可以被替换，所以客户端发布流程只信 `pin.json` 里的哈希。
- 新增依赖只用发布超过 7 天的版本。
- 工作流：所有 Action 固定到 commit SHA；`permissions` 默认 `contents: read`，只有发布 job 有写权限；构建和冒烟的 job 读不到签名私钥；只在打 tag 时发布，PR 触发的构建不签名。
- 每个 zip 带 GitHub 构建证明，可以用 `gh attestation verify` 核对它确实出自这个仓库的工作流。
- 许可证：包里的 `LICENSES/` 要覆盖每一个依赖，CI 检查有没有遗漏。libvips 是 LGPL，另外还有 OpenSSL、OpenBLAS，仓库的 `NOTICE` 要同步更新。

### 5.7 加固部署（可选）

两类企业需要它：用 AppLocker / WDAC 禁止从用户目录执行程序的（内置 Python 会被直接拦住）；要求运行时不能被用户改动的。

- IT 把解压好的运行时放在系统目录的 `runtimes/agent/<version>/` 下，这个目录只有管理员能写。
- 客户端发现它之后，先确认当前用户确实写不了这个目录，再验证清单签名（或组织固定的哈希），然后让 `current` 直接指向它，不再复制到用户目录。
- 5.4 的启动时核对照常进行；发现不一致时只停用并上报，不自动修复（客户端没有写权限）。
- 当前用户能写这个目录时，不把它当作加固部署，按普通的 A 渠道处理。

这一项已完成实现（历史实现位于旧版 `src/main/agent-runtime.ts` 的 `findHardenedSystemRuntime`，桌面底座迁移后运行时控制逻辑已收敛至 [src/pro/agent-runtime/index.ts](../src/pro/agent-runtime/index.ts)）。

### 5.8 相关的现有问题

评审这份设计时发现的，不属于本设计，建议各自单独处理：

- 系统目录没有属主和权限校验。这对 `managed.json` / `enrollment.json` 同样成立，而 `managed.json` 本来就能配置带 `command` 的 MCP 服务。共用电脑上已经存在同类风险。
- 在线更新的安装包只按同一个 Release 里的哈希校验，没有签名，只能防下载损坏。
- `.github/workflows/release.yml` 里的 `actions/cache@v4` 已补固定为精确 commit SHA；其余三项（系统目录属主与权限校验、在线更新包签名、harness 沙箱保护名单）仍保留建议各自单独跟进。
- harness 的沙箱可写范围没有保护名单，建议向上游提 issue，把客户端数据目录排除在可写范围之外。

## 6. 设置页与诊断

- 设置页新增「智能体环境」卡片，参照 `src/main/pages/settings.ts` 现有运行时卡片的写法：
  - Python：内置 3.12.8 / 本机 3.11.4（显示路径）/ 只有占位符 / 安装中（显示进度）/ 未安装 / 组织要求内置但还没准备好 / 已损坏，正在修复 / 本平台暂不提供内置运行时；
  - 办公库：已就绪 / 不可用。使用本机 Python 时，用它试着 `import openpyxl, docx, pptx` 来判断；
  - 版本信息：客户端内置的版本、已安装的版本、企业指定的版本（如果有）；已安装的包是「官方签名」还是「组织指定」；低于最低允许版本时提示；
  - Python 来源：自动 / 内置优先（个人模式可选；企业模式锁定，显示「由组织管理」）；
  - 操作按钮：导入运行时包、修复、移除（个人模式，同时关闭自动导入）、复制环境信息。
- 日志沿用 `[desktop] ...` 格式，启动时和状态变化时各打一行，例如 `[desktop] agent python: bundled 3.12.8 (<dir>)`、`[desktop] agent python: importing built-in 3.12.8-r1`、`[desktop] agent python: missing (enforced)`、`[desktop] agent python: integrity check failed (<原因>), repairing`。导入被拒绝时写明原因（签名无效、哈希不匹配、版本过低等）。
- 仓库里目前没有统一的「导出诊断包」入口。本期先靠设置页的「复制环境信息」和日志，以后有诊断包再并进去。
- 设备运行时状态上报到控制台：已接入（`StatusReport.agentRuntime` → 服务端设备表 → 控制台「设备与接入」页面）。

## 7. 测试

| 层 | 内容 | 位置 |
|---|---|---|
| 纯逻辑 | 目标版本选择（企业指定 > 已安装与内置中较高的版本）；占位符识别（Windows 的 WindowsApps，macOS 没装 CLT 时绝不执行 `/usr/bin/python3`）；模式 × 本机状态的决策表；个人模式自动导入的条件；环境变量组装（变量名都不会被 harness 过滤）；PATH 顺序 | 新增 `scripts/check-agent-runtime.mjs` |
| 现有回归 | `bin` 入口仍追加在末尾；前置目录只在规定条件下出现 | 扩展 `scripts/check-runtime-env.mjs` |
| 协议 | 新字段的合法 / 非法取值；非法时拒绝启动 | 扩展 `scripts/check-enterprise-file.mjs` |
| 导入 | 同版本跳过；内置版本低于已安装版本时跳过；哈希不匹配时拒绝；平台不符时拒绝；路径带 `..`、清单之外的条目、Windows 保留名、大小写重名、指向包外的符号链接时拒绝；超过条目数或总大小上限时拒绝；下载和 staging 都不在系统临时目录里；macOS 的可执行权限和符号链接按清单还原；解压中途失败不留残留；残留的 staging 目录在启动时清掉；`current` 原子切换；解压出的文件不带 MOTW 或隔离属性 | `scripts/check-agent-runtime.mjs` |
| 来源校验 | 签名有效时接受；签名无效、清单被改、没有签名时拒绝；没有签名但匹配组织固定的哈希时接受；有签名但不匹配组织固定的哈希时拒绝；低于最低允许版本时拒绝；系统目录里放未签名的 zip 时不导入；公钥轮换（两把公钥都能验） | `scripts/check-agent-runtime.mjs` |
| 启动时核对 | 改掉一个文件的内容但保持大小和修改时间不变、删掉一个文件、多放一个文件：三种情况都会被发现，`current` 被去掉，然后自动修复；原 zip 拿不到时保持停用 | `scripts/check-agent-runtime.mjs` |
| 发布产物 | Windows x64 和 macOS arm64 安装包里有 `resources/agent-runtime/*.zip` 且哈希与 `pin.json` 一致；macOS x64 和 Linux 安装包里没有；macOS 应用签名校验通过 | 扩展 `scripts/check-release-artifacts.mjs` |
| 环境到达 Agent | 通过真实的 dsh 运行时发起一次 shell 工具调用，确认命令里 `python` 解析到内置解释器，`PYTHONNOUSERSITE`、`NODE_PATH` 等变量都在 | 实机冒烟（两个平台） |
| 不用重启 | 客户端运行中完成导入后，同一个 Agent 会话的下一条命令就能用上 Python | 实机冒烟 |
| 更新 | 从带运行时的版本更新到内置版本相同的新版本：不重新导入，Agent 仍能用 Python；更新到内置版本更高的新版本：后台自动升级 | 实机冒烟 |
| Windows 实机 | 打包客户端首次启动后导入内置运行时，用 `agentEnv()` 起 pwsh 执行 `python -c "import pandas, docx, openpyxl"`；PATH 同时有 `Path` / `PATH` 时确认前置生效；ACL 沙箱下用真实 Agent 跑一次办公 Skill 脚本，并用 `node` 生成一个 docx 和一个带图标的 pptx（覆盖 sharp）；全程不弹 UAC、SmartScreen 或防火墙提示 | 扩展 `scripts/smoke-package.mjs`，加 [agent-runtime-acceptance.md](./agent-runtime-acceptance.md) |
| macOS 实机 | 在没装 CLT 的干净机器上：识别时不弹 CLT 对话框；`sandbox-exec` 下跑一次办公 Skill 脚本，并用 `node` 生成一个 docx 和一个带图标的 pptx；在已经给客户端授权过「文稿」的前提下，Python 读写文稿不再弹隐私提示；全程不弹 Gatekeeper 提示 | 扩展 `scripts/smoke-dmg.mjs`，加 [agent-runtime-acceptance.md](./agent-runtime-acceptance.md) |
| 运行时包 | 2.5 节的 CI 冒烟；发布出来的 zip 能用仓库里的公钥验签；`LICENSES/` 覆盖每个依赖 | `.github/workflows/agent-runtime.yml` |

## 8. Skill 内容与文档

办公 Skill 放在我们自己的 `apps/server/office-skills/`，内容可以直接改：

- docx 和 pptx 的 SKILL.md 现在已经写着「已预装，直接 `require`，失败了再 `npm install`」。有了运行时，这句话在桌面端才成立，文字基本不用改；
- 补一句 Python 侧的说明：所需的 Python 包已预装；`pip install` 报找不到包时，说明这台电脑不能联网装包，不要重试，直接告诉用户缺哪个包；
- `pdf/REFERENCE.md` 里 pdf-lib 的示例用的是 ESM `import`，`NODE_PATH` 对它不生效，改成 `require`。pdfjs-dist 的示例标明需要自行安装；
- 依赖 LibreOffice / Poppler 的步骤（公式重算、缩略图、接受修订）标明：找不到 `soffice` 时跳过并告诉用户，不要反复尝试安装；
- 需要临时起本地服务时，要求监听 `127.0.0.1`，避免触发防火墙弹窗。

要同步更新的文档：

- `docs/enterprise.md` / `docs/enterprise.zh.md`：默认即用内置运行时、需要指定版本时 A / B 的配置方法、两个平台的系统目录、`agentRuntime` 字段、报错入口的含义、EDR 白名单用的哈希清单、和场景包禁用终端的关系；「强制内置」是软管控的说明、组织自己构建运行时包时怎么固定哈希、SBOM 和构建证明的核对方法；
- `docs/user-guide.md` / `docs/user-guide.zh.md`：自动导入的条件、设置页各状态和选项的含义、手动导入、第 10 节的已知限制；明确提醒不要自己解压 zip；
- `src/main/runtime-environment.ts` 里 `ensureShims` 的注释和 `docs/desktop-client-architecture*.md` 里对应的段落；
- 新增 ADR-0010：主安装包内置运行时 zip、按需导入到数据目录；企业模式默认强制内置，缺失时不回退；Python 目录是唯一插到 PATH 前面的例外；通过固定路径做到导入后不用重启；运行时包用发布密钥签名，导入前验签，每次启动核对。

## 9. 分期

每期一个 PR，可以单独合入。Windows 和 macOS 在每一期里一起做。

1. **诊断**：在 `agent-runtime.ts` 里实现本机 Python 识别（包括两个平台的占位符）和状态计算，设置页卡片只读展示，加日志。不改任何 PATH，风险最低，现场排查马上能用。
2. **运行时包**：锁文件、构建脚本、两平台 CI 构建与冒烟、清单签名（生成密钥、配置受保护的 environment）、SBOM 和构建证明、定时审计工作流、独立 Release。
3. **接入客户端**：`pin.json` 和发布流程把 zip 放进安装包；内置 zip 导入（验签、清单检查、版本比较和跳过）、启动时核对和自动修复、个人模式自动导入、手动导入（C）、修复和移除；固定路径 `current`；`agentEnv()` 收拢三处 spawn、前置 PATH、注入环境变量；发布产物检查和两个平台的实机冒烟。
4. **企业策略**：协议字段、A 和 B（含组织固定哈希的信任规则）、controller、报错入口、控制台配置项。
5. **内容与文档**：Skill 文案、企业文档和用户文档、ADR-0010。

## 10. 已知限制

用户文档和企业文档里都要写明。

- **依赖 LibreOffice / Poppler 的功能仍然不可用**：Excel 公式重算（`xlsx/scripts/recalc.py`）、PPT 缩略图（`pptx/scripts/thumbnail.py`）、Word 接受修订（`docx/scripts/accept_changes.py`）、转 PDF 和按页渲染预览。本期解决的是「Python 和办公库能跑」，这些功能要等 LibreOffice / Poppler 单独立项。
- **只有客户端自己启动的运行时才生效**：智能模式复用了用户自己在终端里启动的 dsh，或者用固定地址连接远程 Web UI 时，Agent 的环境不归客户端管，内置运行时不起作用。企业模式固定使用内置 dsh（ADR-0001），不受影响。
- **MCP 服务会拿到同一份环境**：使用内置运行时时，dsh 启动的 MCP 服务里 `python` 也指向内置解释器，并带有 `PYTHONNOUSERSITE=1` 和 `PIP_NO_INDEX=1`。依赖本机 Python 用户级包的 MCP 服务可能受影响，这类服务应该在配置里写解释器的绝对路径。
- **场景包禁用终端 / shell 工具时**，Python 照样跑不了。
- **Agent 不能临时装包**：清单之外的包（例如 opencv、pytesseract）在内网装不上。需要时加进包清单，发新版本的运行时。
- **matplotlib 的字体缓存**：沙箱下写不了用户目录，matplotlib 会退回临时目录并打印一条警告，首次画图会慢几秒。结果不受影响。
- **按机器安装**：安装程序允许选择「为所有用户安装」。这时 zip 在 Program Files 里，每个用户首次启动时各自导入到自己的用户目录。

## 11. 待定事项

不阻塞第 1 期。

- **代码签名**：客户端目前没有 Windows 代码签名，也没有 Apple Developer ID。运行时包里的二进制本期保留上游原有签名，不重新签名。等有了正式证书，再给我们自己产出的文件做代码签名和 macOS 公证。这和 5.1 的清单签名是两回事，清单签名本期就做。
- **加固部署**（5.7）：已实现（只读系统目录直连，损坏停用上报但不自动修复）。
- **5.8 列出的现有问题**：`actions/cache` 已固定 SHA；其余三项各自单独跟进。
- **解压库**：已采用零外部依赖的 Node 内置 `node:zlib` + `node:fs/promises` 流式 ZIP 读写实现（`src/main/agent-runtime-zip.ts`）。
- **控制台托管运行时包**：已实现（管理员在控制台「场景包 → 高级与历史 → 智能体环境」上传运行时 zip 至服务端本地目录，并通过 `/v1/runtime-packs/:sha256/:filename` 无凭据供客户端按策略固定 SHA-256 下载）。
