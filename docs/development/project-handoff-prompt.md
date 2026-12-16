# DeepChat 新 AI 接手 prompt

复制以下内容，填写当前独立工作副本和任务。现状与验证见[当前状态](../current-state.md)，各模块说明见[开发索引](README.md)，旧交接见[历史记录](collaboration-handoff.md)。

```text
请接手 DeepChat，并按我随后给出的具体任务继续工作。

主仓库：https://github.com/luoyan96/personal-agent
本轮独立克隆或 worktree 路径：由我填写。
先核对 Git 状态、分支、提交与远端，保留已有修改。

先读根 AGENTS.md、CONTRIBUTING.md 和 docs/current-state.md。
改变产品行为前另读 README.md、docs/roadmap.md 和 docs/project-log.md 的近期相关记录。
改记忆、话题或助理行为前读 docs/framework.md 与 docs/open-questions.md。
根据 docs/development/README.md 找到模块说明，只将旧报告用作历史证据。

产品面向中国教师和课题组，Windows 桌面优先。Android ARM64 预览版按当前状态核对能力。
消息负责沟通，任务负责分工和验收，工作台是本机 DSH，资料做轻量共享。
保留 DSH 原生模型/推理菜单、文件和 PDF 等预览、工具与插件能力，
围绕科研工作适配，不整体替换成另一个项目，也不擅自安装 AgentTeams 等系统。

本地文件为主：本地工作目录 → 按权限取用共享版本 → DSH 执行 →
用户核对输出 → 选定成果共享归档 → 提交与人工验收。各动作保持独立。
后台仍负责账号/权限/任务/共享记录和模型网关；模型密钥留在既有服务。
群内 Agent 问答和任务中的本地 DSH 是不同执行路径，不声称所有聊天已经本地化。

按框架核对规则范围、角色、文件授权和记忆归属。团队共识需确认并保留版本和来源。
角色与 Skill 提供工作方法。文件取用、共享、任务写回和记忆读取仍按各自权限执行。
agents/skills、agents/roles 和 packages/contracts 沿各自唯一来源维护。

按实际远端获取主仓库 main，并核对涉及的 PR 和 Release。
分别核对主线、Windows 正式包、Android 预览包与广州 API/worker；部署事实查 docs/current-state.md。

保留已有修改，从主仓库最新main建立本轮独立分支，使用PR交付。
若有关工作仍在其他分支，先说明依赖并保留双方改动，不整文件覆盖。
合并、安装包、公开发布、后台部署分别确认是否已获本轮授权。
不操作用户正在使用的客户端，不自行使用私人资料、账号或模型密钥验收。

根工程和客户端分别按锁定 pnpm 版本冻结安装。按 CONTRIBUTING.md 操作，先构建桌面共享依赖。
共享代码和打包 Skill 改动按 AGENTS.md 运行根 CI，并做相关客户端检查。
纯文档运行 pnpm run check:content 和 git diff --check。
每批更新 current-state 并追加 project-log，记录源码、部署、包、检查和限制。
明确区分工程通过、APK/EXE生成、安装运行、真实业务通过，不能混报。

先简报实际基线、已有未整合工作和本轮范围，然后执行具体任务；
常规实现自行判断，仅在确实缺少账号、设备或决策信息时提问。

本轮具体任务：由我补充。
```
