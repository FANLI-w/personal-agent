# DeepChat 系统架构

DeepChat 由即时通信、协作后台和本机工作台组成。当前发布和服务版本见[当前状态](current-state.md)。长期权限及模块边界见[框架总纲](framework.md)。

```mermaid
flowchart LR
  U[用户] --> C[Windows 客户端]
  A[Android 预览版] --> IM[OpenIM 即时通信]
  A --> API[科研 API]
  C --> IM
  C --> API
  C --> DSH[本机 DeepSeek Harness 工作台]
  DSH --> F[获准的本机文件和工具]
  DSH -->|账号模型中继| API
  API --> DB[(SQLite 和共享原件)]
  API --> Q[后台 worker]
  Q --> M[模型服务]
  API --> M
```

## 各部分负责什么

| 位置 | 职责 |
| --- | --- |
| [clients/openim](../clients/openim) | React / Electron 正式桌面客户端。通过 OpenIM 处理私聊、群聊与消息同步，向科研 API 读取授权内容并提交业务操作。 |
| [apps/api](../apps/api) | 身份、关系与权限、任务、资料、交付和审阅、偏好与话题存储，以及模型调用协调。长期任务、后台整理和提醒使用持久化运行记录。 |
| [packages/contracts](../packages/contracts) | 前后端共享的请求、响应和状态定义。 |
| [packages/research-core](../packages/research-core) · [packages/research-skills](../packages/research-skills) | 科研领域对象与可复用逻辑，以及 Skill、角色和共用规则的加载。方法与角色内容分别维护在 [agents/skills](../agents/skills) 和 [agents/roles](../agents/roles)。 |
| [packages/constitution](../packages/constitution) | 规则装配及约束基础。服务和执行层负责业务授权。 |
| [integrations/deepseek-harness](../integrations/deepseek-harness) | 桌面本机执行和服务端受限运行的适配。从各自清单核对版本。[桌面固定版本](../integrations/deepseek-harness/desktop/runtime-lock.json) · [受限运行说明](../integrations/deepseek-harness/runtime/README.md) |
| [apps/web](../apps/web) · [deploy](../deploy) · [evaluations](../evaluations) | 早期网页入口与验证、部署和运行检查、可公开的评估情境。 |

## 执行、数据与权限

- **会话与任务。** 即时通信消息和平台任务各有状态。科研消息中的引用经平台按当前身份读取。任务以服务端记录为准，包含实际承接、交付版本和人工审阅结果。助理回复可报告服务端状态，模型的文字本身只作为内容。
- **本地执行。** 明确的文件委托在服务端记录任务及来源。符合授权的 Windows 客户端领取后，本机工作台处理原件与工具。实际提交的交付版本写入任务，原私聊收到回执和执行会话入口。原生会话、本机路径和工作文件保存在对应设备，团队可读的共享版本受服务端管理。模型调用仍依赖账号所配置的可用服务。[文件委托与回传](first-use.md) · [工作台原生文件](development/dsh-native-files-workbench.md)
- **规则与记忆。** 平台、课题组和项目规则、个人偏好与话题、任务来源各有独立边界。结构化条目是记忆与话题的权威，Markdown 是读取投影。平台在读取、装配和写回等入口检查相关授权。1.0.30 支持统一处理个人偏好，普通聊天和整理器复核条目来源。跨话题转写与工作台显式引用旧回复的撤回传播仍需复测。[权限核对](development/owner-permissions.md) · [框架总纲](framework.md#记忆-1)
- **版本与检验。** 桌面构建、服务部署和模型效果各有独立证据。默认仓库检查覆盖受限 Harness 构建、类型和缺少凭据边界。真实模型和安装升级分别验证。[贡献指南](../CONTRIBUTING.md) · [当前状态](current-state.md)

[历史架构与早期工程基线](history/architecture-before-20261215.md)
