# Agent 离线运行时包实机手工验收清单

配套 [agent-runtime-pack.md](./agent-runtime-pack.md) 第 7 节，用于在正式发版前完成需要真实操作系统环境、沙箱令牌、TCC 与交互会话的手工验收。

---

## 一、通用实机冒烟（Windows x64 + macOS arm64）

1. **环境变量完整到达 Agent**
   - 启动打包客户端，待「设置 → 智能体环境」显示「内置 3.12.x」。
   - 在官方对话界面的 Agent 会话中运行一条 shell 命令：
     - Windows：`pwsh` 执行 `Get-Command python; python -c "import os, sys; print(sys.executable, os.environ.get('PYTHONNOUSERSITE'), os.environ.get('NODE_PATH'))"`
     - macOS：`bash` 执行 `which python; python -c "import os, sys; print(sys.executable, os.environ.get('PYTHONNOUSERSITE'), os.environ.get('NODE_PATH'))"`
   - 确认解释器位于 `<客户端目录>/runtimes/agent/current/`，`PYTHONNOUSERSITE=1`、`PYTHONDONTWRITEBYTECODE=1`、`PIP_NO_INDEX=1`、`MPLBACKEND=Agg`、`NODE_PATH=.../current/node_modules` 均存在且未被 harness 过滤。
2. **后台导入后不重启热生效**
   - 删除数据目录里的 `runtimes/agent` 后启动客户端，在后台导入尚未完成前先打开一个对话；等待导入完成（设置页变为「内置 3.12.x」）。
   - 不重启客户端，在同一会话内让 Agent 直接运行 `python --version`，确认立即成功且客户端日志没有重启 `dsh web`。
3. **客户端升级路径**
   - 从旧版升级到内置运行时版本**相同**的新版客户端：确认启动日志跳过重新解压，Agent 仍可正常执行 Python。
   - 从旧版升级到内置运行时版本**更高**的新版客户端：确认启动后自动在后台解压新版本并原子切换 `current`，期间 Agent 完成后旧目录可被回收。

---

## 二、Windows x64 实机验收（建议干净虚拟机：无本机 Python，仅有商店占位符）

1. **安装与首次导入无弹窗**
   - 运行 NSIS 安装包并启动客户端，确认全程不弹 UAC、SmartScreen 或 Windows Store 弹窗。
   - 设置页「智能体环境」应识别占位符并自动后台导入内置运行时，无提示、无联网。
2. **`Path` 与 `PATH` 并存及 `pwsh` 前置优先级**
   - 确认系统环境变量使用 `Path`，子进程接收环境同时覆盖 `Path` / `PATH`，内置 `python` 排在系统与 `WindowsApps` 之前。
3. **Windows ACL 沙箱下运行办公 Skill（Python + Node `sharp`）**
   - 默认 `workspace-write` 权限下让 Agent 执行：
     - Python 生成 `.xlsx`（pandas/openpyxl）、`.docx`（python-docx）及 `.png` 图表（matplotlib，验证 `MPLBACKEND=Agg` 与字体缓存退回临时目录可正常工作）；
     - Node 脚本 `require('docx')` 与 `require('pptxgenjs')` + `require('sharp')`（将 SVG 图标栅格化为 PNG）生成文档。
   - 确认全部产出完整，且运行时目录无新写入，不触发防火墙弹窗（如涉及本地 HTTP 预览仅监听 `127.0.0.1`）。
4. **企业强制模式未就绪与通道切换**
   - 放入企业 `managed.json`（含 `agentRuntime: { python: "bundled" }` 或不写默认 `bundled`），模拟固定哈希下载失败场景，确认 Agent 执行 `python` 时走 `agent-missing` 报错入口、退出码为 9009 并输出企业提示文案，不会退回本机 Python。

---

## 三、macOS arm64 实机验收（建议未装 Xcode 命令行工具 CLT 的干净机器）

1. **占位符零触发**
   - 确认 `/usr/bin/python3` 为 CLT stub 且 `xcode-select -p` 失败的机器上启动客户端：系统**绝不**弹出「是否安装命令行开发者工具」对话框；设置页后台静默导入内置运行时。
2. **Gatekeeper 与隔离属性**
   - 安装 DMG 拖入 `/Applications` 并首次启动、导入完成后，确认运行任意 Python 扩展（`lxml`、`PIL`、`cryptography`）与 Node `sharp` **不会**弹出 `.so` / `.node` 无法验证开发者提示；用 `xattr -l` 抽检解压树无 `com.apple.quarantine`。
3. **`sandbox-exec` 下运行办公 Skill（Python + Node `sharp`）**
   - 默认 `workspace-write` 权限下分别用 Python（pandas/openpyxl/python-docx/matplotlib）与 Node（`require('docx')` / `require('pptxgenjs')` / `require('sharp')`）生成文档与 PNG，确认均成功。
4. **隐私授权（TCC）复用**
   - 若用户已对客户端授予「文稿」访问权限，Agent 通过内置 `python3` 读写 `~/Documents` 下项目文件时**不会**弹出新的「python3 想要访问文稿中的文件」授权提示。
