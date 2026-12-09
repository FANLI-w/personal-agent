# 开发文档索引

本目录放模块设计、实现说明与历史报告。版本、部署与发布状态一律以 [当前状态](../current-state.md) 为准，本文不重复版本快照。

## 先读

| 文档 | 用途 |
| --- | --- |
| [框架总纲](../framework.md) | 平台方向、权限边界、记忆与协作的长期设计 |
| [未决问题](../open-questions.md) | 需要决定、核对或验证的事项 |
| [当前状态](../current-state.md) | 线上版本、契约、迁移与验证结果 |
| [项目日志](../project-log.md) | 按批次记录已完成、失败与遗留 |
| [路线图](../roadmap.md) | 产品与工程的后续顺序 |
| [项目总览](../project-overview.md) | 产品、架构与文档的统一入口 |
| [贡献约定](../../CONTRIBUTING.md) | 分支、PR、验证与协作流程 |

改记忆、话题或助理行为前，先读框架与未决问题，再读对应模块文档；不要只读代码或旧报告。

## 协作与交接

- [新 AI 接手 prompt](project-handoff-prompt.md)：复制后补本轮任务。
- [协作交接历史](collaboration-handoff.md)：旧批次记录，只作历史参考。
- [规则、记忆与上下文](dsh-rules-memory.md)：任务工作台的规则与记忆边界。

## 模块说明

- 记忆与话题：[框架总纲](../framework.md)、[未决问题](../open-questions.md)。
- 群助理与治理：[group-assistant-governance.md](group-assistant-governance.md)。
- 任务工作页与工作台：[assistant-workbench-tasks.md](assistant-workbench-tasks.md)、[dsh-task-workspace.md](dsh-task-workspace.md)。
- 契约与数据：[contracts.md](contracts.md)、[migration](../migration.md)。
- 客户端与桌面：[research-chat-overall.md](research-chat-overall.md)、[desktop-agent-workspace.md](desktop-agent-workspace.md)。

## 历史

`reports/` 与带日期的交接、发布说明只证明对应批次，不作为当前实现依据；版本与部署状态回到 [当前状态](../current-state.md)。
