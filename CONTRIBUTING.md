# 参与贡献 / Contributing

本项目鼓励社区通过提交 **[GitHub Issue](https://github.com/bruc3van/dsmatrix/issues)** 参与贡献。为保证客户端底座补丁链、服务端协议演进与安全基线的一致性，项目代码由维护者统一设计与实现，当前暂不直接接收外部 Pull Request。

We encourage contributing to this project by opening **[GitHub Issues](https://github.com/bruc3van/dsmatrix/issues)**. To keep the upstream desktop patch chain, server protocol evolution, and security baseline consistent, code changes are designed and implemented centrally by maintainers; unsolicited external Pull Requests are currently not accepted.

## 推荐的贡献方式（提交 Issue）/ How to Contribute via Issues

欢迎在 [Issues](https://github.com/bruc3van/dsmatrix/issues) 中反馈以下内容：

- **缺陷报告**：说明桌面客户端版本号（`v*`）或服务端版本号（`console-v*`）、操作系统与架构、部署模式（个人 / 文件模式 / 服务端模式）、最小复现步骤，以及脱敏后的日志或截图。
- **需求与场景建议**：说明所属组织类型、目标岗位与实际业务痛点，以及期望的管控粒度或交互流程。
- **部署与兼容性反馈**：反馈私有化内网环境、身份源（飞书 / 钉钉 / 企业微信 / OIDC）、反向代理、数据库或特定终端系统上的适配问题。
- **文档纠错**：指出文档中过时、有歧义或与实际运行结果不符的说明与命令。

You are welcome to open [Issues](https://github.com/bruc3van/dsmatrix/issues) for:

- **Bug reports**: Include the desktop client (`v*`) or server (`console-v*`) version, OS/architecture, mode (personal / file / server), minimal reproduction steps, and redacted logs or screenshots.
- **Feature & scenario requests**: Describe the organisation context, target roles, operational pain points, and expected governance or workflow behavior.
- **Deployment & compatibility feedback**: Report findings from air-gapped intranets, identity providers (Feishu / DingTalk / WeCom / OIDC), reverse proxies, databases, or specific endpoint OS versions.
- **Documentation fixes**: Flag outdated, ambiguous, or inaccurate instructions and commands.

## 许可证与开发参考 / License & Developer Reference

本项目按 [DSMatrix 开源许可证](LICENSE)（[中文版](LICENSE.zh.md)，基于 Apache-2.0 附加商业条款）授权。若后续经 Issue 讨论并由维护者明确确认协作提交代码，所有提交需同意按同一许可证授权（含贡献可用于商业版本与商业服务的条款）并附带 [Developer Certificate of Origin 1.1](https://developercertificate.org/) 的 `Signed-off-by` 行（通过 `git commit -s` 自动添加）。

This project is licensed under the [DSMatrix Open Source License](LICENSE) (modified Apache-2.0; [中文版](LICENSE.zh.md)). If a code change is explicitly coordinated with maintainers in an Issue, every commit must be licensed under the same terms (including commercial use by the producer as specified in `LICENSE`) and include a `Signed-off-by` line certifying [Developer Certificate of Origin 1.1](https://developercertificate.org/) (via `git commit -s`).

本地构建、测试与检查脚本见[开发指南](docs/development.zh.md)（[English](docs/development.md)）。

See the [Development Guide](docs/development.md) ([中文](docs/development.zh.md)) for local build, test, and verification scripts.
