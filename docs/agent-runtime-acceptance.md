# Agent 离线运行时实机手工验收清单

配套 [agent-runtime-pack.md](agent-runtime-pack.md)，用于在正式发版前完成依赖真实操作系统、沙箱令牌、macOS 签名/TCC 与交互会话的手工验收。

---

## 一、通用实机冒烟（全平台）

1. **内置运行时环境变量完整到达 Agent**
   - 启动打包客户端，在「桌面设置 → 运行环境」（企业模式在「企业工作台 → 客户端设置」）确认当前状态显示为内置 Python 3.12 且办公库状态为就绪。
   - 在对话会话中执行命令验证：
     - Windows（`pwsh`）：`Get-Command python; python -c "import os, sys; print(sys.executable, os.environ.get('PYTHONNOUSERSITE'), os.environ.get('PYTHONDONTWRITEBYTECODE'), os.environ.get('PYTHONUTF8'), os.environ.get('MPLBACKEND'))"`
     - macOS / Linux（`bash`）：`which python3; python3 -c "import os, sys; print(sys.executable, os.environ.get('PYTHONNOUSERSITE'), os.environ.get('PYTHONDONTWRITEBYTECODE'), os.environ.get('PYTHONUTF8'), os.environ.get('MPLBACKEND'))"`
   - 确认解释器位于应用内置的 `primary-runtime/dependencies/python/`（或企业自定义运行时 `<clientHome>/runtimes/custom-agent/`），且 `PYTHONNOUSERSITE=1`、`PYTHONDONTWRITEBYTECODE=1`、`PYTHONUTF8=1`、`MPLBACKEND=Agg` 全部存在。
2. **个人模式策略切换（`local-first` 与 `bundled`）**
   - 在已安装本机 Python 3.10+ 的机器上切换「Python 来源」为「优先本机（`local-first`）」并重启宿主，确认 `<clientHome>/desktop-agent-runtime.patch.yml` 已生成（禁用 `workspace-dependencies` 且 `skill-office` 切为 `user`），Agent 命中本机 Python。
   - 切回「优先内置（`bundled`）」并重启宿主，确认 `desktop-agent-runtime.patch.yml` 已移除，Agent 切回内置 `primary-runtime`。
3. **旧版目录残留清理**
   - 在 `<clientHome>/runtimes/agent/` 构造历史残留目录后启动客户端，确认设置页展示旧运行时清理入口，点击清理后该目录被完整删除且不影响当前内置 `primary-runtime`。

---

## 二、企业托管与四平台自定义运行时包验收

1. **内置运行时信任上报**
   - 在 `win-x64`、`mac-arm64`、`mac-x64`、`linux-x64` 任一平台加入企业服务端（默认 `agentRuntime.python = 'bundled'`），在管理控制台「设备与分发 → 已接入设备」核对终端上报的 `pythonKind: bundled`、`trust: official-signed`、`integrity: ok` 与 `officeLibraries: ready`。
2. **企业自定义运行时包下发与激活**
   - 在管理控制台上传合法 `.zip` 或 `.tar.gz` 运行时包并绑定至测试场景包的对应平台键（`win-x64` / `mac-arm64` / `mac-x64` / `linux-x64`）。
   - 客户端同步期望状态后，确认归档包经 SHA-256 与安全条目校验落盘至 `<clientHome>/runtimes/custom-agent/<version>-<sha12>/`，`active.json` 已写入；重启宿主后 `DSH_PRIMARY_RUNTIME` 指向该自定义目录，终端上报切换为 `trust: org-pinned`。
   - 构造错误 SHA-256 或含越界路径/符号链接的归档包进行负向验证，确认客户端拒绝安装且不污染现有生效目录。
3. **协议向下兼容裁剪**
   - 使用 `v2.1.3`（`PROTOCOL_VERSION = 12`）客户端连接配置了 `mac-x64` / `linux-x64` 运行时包的 `console-v2.2.0` 服务端，确认客户端同步不报协议字段校验错误。

---

## 三、Windows x64 实机验收（无本机 Python，仅有商店占位符环境）

1. **占位符零触发与 `Path`/`PATH` 优先级**
   - 安装并启动客户端，确认全程不触发 Microsoft Store `python.exe` 弹窗。
   - 确认系统环境变量使用 `Path` 时，子进程环境中的内置 Python 目录仍排在系统目录与 `WindowsApps` 之前。
2. **Windows ACL 沙箱下运行办公 Skill（Python + Node `sharp`）**
   - 默认 `workspace-write` 权限下让 Agent 执行：
     - Python 生成 `.xlsx`（`pandas` / `openpyxl`）、`.docx`（`python-docx`）、`.pdf`（`reportlab` / `pdfplumber`）及 `.png` 图表（`matplotlib`，验证 `MPLBACKEND=Agg`）；
     - Node 脚本加载 `docx`、`pptxgenjs`、`pdf-lib` 与 `sharp` 生成文档与栅格图像。
   - 确认全部产出正常落盘至工作区，运行时目录无写入且不触发防火墙弹窗。

---

## 四、macOS 实机验收（未装 Xcode CLT 环境）

1. **CLT 占位符零触发**
   - 在 `/usr/bin/python3` 为 CLT stub 且 `xcode-select -p` 失败的机器上启动客户端，确认绝不弹出「是否安装命令行开发者工具」对话框，且个人模式下自动回落使用内置 `primary-runtime`。
2. **签名边界与 Gatekeeper 验证**
   - 安装 DMG 拖入 `/Applications` 启动后，确认调用 Python 原生扩展（`lxml`、`PIL`、`pandas`）与 Node `sharp` 不触发 Gatekeeper 隔离拦截，且内嵌 `DSH Computer Use.app` 公证封条与外层自签名均保持完整。
3. **Seatbelt 沙箱与隐私授权（TCC）复用**
   - 默认 `workspace-write` 权限下完成 Python 与 Node 办公产出测试。
   - 客户端获得「文稿」目录访问授权后，通过内置 `python3` 读写 `~/Documents` 下工作区文件时，系统不重复弹出独立的 `python3` 隐私授权对话框。

---

## 五、Linux x64 实机验收（`.deb` 与 `AppImage`）

1. **沙箱启动兼容与运行时可用性**
   - 在 Ubuntu 24.04+（开启 `kernel.apparmor_restrict_unprivileged_userns=1`）环境分别验证 `.deb` 与 `AppImage` 正常启动，且 Agent 内置 `primary-runtime` 执行 Python/Node 办公库无缺库报错。
   - 确认终端向企业控制台正确上报 `linux-x64` 运行时状态与 `trust: official-signed`。
