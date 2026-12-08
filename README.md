<p align="center">
  <img src="docs/assets/acceptcat-icon.png" width="104" height="104" alt="DeepChat 的大肥鱼头像" />
</p>

<h1 align="center">DeepChat</h1>

<p align="center"><strong>一个已经开源的团队科研智能体平台</strong></p>

<p align="center">消息、任务、工作台、资料、记忆放在一起。老师在群里交代的事，学生点开就能接着做；交上来的文件、老师的意见和下一版修改，都留在同一项任务里。</p>

<p align="center">
  <a href="https://deepchat.acceptcat.com/">产品官网</a>
  · <a href="https://deepchat.acceptcat.com/download/DeepChat_1.0.23.exe">下载 Windows 版 · 1.0.23</a>
  · <a href="https://deepchat.acceptcat.com/download/DeepChat-0.4.0-preview-arm64.apk">下载 Android 预览版</a>
  · <a href="#四个模块">四个模块</a>
  · <a href="https://github.com/luoyan96/personal-agent/releases">发布说明</a>
</p>

## 我们要解决的问题

科研团队的时间，大量花在组织工作上。

一件事从派下去到验收，中间要经过好几次交接，每一次靠的都是人的记性。群里往上翻三分钟能翻到的，只有运气好的时候。组会上定的第三件事，当时没落到任何人头上，两个月后就找不到它和哪份材料有关。一张图是哪一轮跑的，只有做这件事的人知道，人一毕业，这些就只能靠猜。

这几个问题，不是靠一个更聪明的模型能解决的。它们卡在交接处。

## 四个模块

### 一 · 一件事从派发到验收

任务在群里派下来，谁接、什么时候交、要什么材料，都写在同一张卡上。卡片从团队这一侧飞到个人这一侧，落地的同时，档案里多一条记录。提交、退回、再提交，每一步都留在原地。

任务要拆成子任务，原因有两个：一个人做完所有事，团队就没有协作可言；一个大任务整包交给 AI，委托方只看到最终结果，不知道中间怎么做的，也就没法判断真伪。

<p align="center">
  <a href="docs/assets/demo-task.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/task-review.png" />
      <img src="docs/assets/demo-task.webp" width="100%" alt="一张任务卡从派发到验收的完整过程" />
    </picture>
  </a>
</p>

### 二 · 团队到个人，个人到团队

产品里有两个助理，一个在团队这一侧，一个在个人这一侧。团队这边的是群助理，它把一段讨论整理成一条条带来源的摘录；个人这边的是个人助理，只拿到跟本人有关的那两条。

在一个群里，不等于在这个组里有权限。每个人看到的部分，是按自己的权限裁过的。

<p align="center">
  <a href="docs/assets/demo-team.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/demo-cover.png" />
      <img src="docs/assets/demo-team.webp" width="100%" alt="群聊、群助理整理结果和个人助理看到的内容依次出现" />
    </picture>
  </a>
</p>

### 三 · 记忆怎么被用起来

记忆不放在一处，按归属分成三层：个人的跟着账号走，课题组的跟着组走，项目的跟着一份计划走。一个决定属于哪一层，在它落下来的时候就定了。

一轮对话结束，先提取可复用的结论，再整理重复和冲突，下一轮只取相关的几条。记忆不是越存越多，是越用越准。

<p align="center">
  <img src="docs/assets/demo-memory.webp" width="100%" alt="记忆的提取、整理与接续三个阶段依次填充" />
</p>

### 四 · 跟着你的那个助理

个人助理只在你这一侧。它记得你的习惯、做过的决定和理由，以及还在跟进的事。这些内容随使用累积，它在你后续问题里的判断会越来越贴近你。

它不替你签字。明确要求建任务时，这条请求本身就是授权；从讨论里推断出来的待办，会先给出目标、材料和预期交付，你确认之后才建。

<p align="center">
  <img src="docs/assets/demo-assistant.webp" width="100%" alt="个人助理读取自己的记忆并接续上一轮对话" />
</p>

## 第一次使用

下载 Windows x64 客户端，登录后在「我的 → 模型设置」配置自己的模型。第一次试用，可以拿一份可分享的组会材料走一遍：一人在群里发任务邀请，另一人接下任务、交一份文件，再把修改意见回到这份交付上。

工作台随客户端安装，在本机处理文件；编辑 Office 文件需要本机安装 WPS 或 Microsoft Office。当前以 Windows 小范围试用为主。已有账号可在「我的 → 版本与帮助」检查更新。[当前版本](docs/current-state.md) · [下载历史版本](https://github.com/luoyan96/personal-agent/releases)

## 开发与参与

欢迎带着具体科研任务来讨论：任务是什么、现在怎样做、哪一步最耗时、希望得到什么交付物。功能建议、问题反馈和可公开的最小复现都可以放到 [Issues](https://github.com/luoyan96/personal-agent/issues)。

<details>
<summary><strong>开发环境与仓库结构</strong></summary>

根工程要求 Node.js ≥ 22.19.0（建议 24）与 pnpm 11.21.0；Windows 桌面客户端在 `clients/openim`，独立使用 pnpm 10.28.0 和自己的锁文件。

```sh
git clone https://github.com/luoyan96/personal-agent.git
cd personal-agent

# main 为当前共同开发基线；每项功能从最新 main 单独开分支。
git switch main
git pull --ff-only
git switch -c feat/your-feature
pnpm install --frozen-lockfile
pnpm run ci
```

以上是基础构建与检查，不会启动完整桌面服务或证明真实模型已连接。桌面构建、服务配置与部署按[贡献指南](CONTRIBUTING.md)、[客户端说明](clients/openim/RESEARCH-CLIENT.md)及对应版本交接进行。

| 路径 | 内容 |
| --- | --- |
| `clients/openim` | React / Electron 桌面客户端与即时通信集成 |
| `apps/api` | 科研任务、身份权限、聊天、资料与后台调度 |
| `packages/contracts` | 前后端共享契约 |
| `packages/research-core` · `packages/research-skills` | 科研对象与 Skill 加载基础 |
| `agents/skills` | 内置科研方法的单一内容源 |
| `integrations/deepseek-harness` | 受限运行适配 |
| `docs` · `evaluations` | 产品、开发、来源与验证记录 |

代码检查、真实模型效果与线上部署分别记录。私人研究材料、运行数据库和凭证不进入 Git。开发和试用的准确快照见[版本说明](docs/product-status.md)。

</details>

## 开源与许可

这个项目还在早期，内容和框架大概做了一半。消息、任务、工作台、资料、记忆这几块已经能用，剩下的还在做。

代码以开源方式发布，欢迎提 issue，也欢迎直接拿去改。

## 来源与致谢

DeepChat（原 AcceptCat）沿用作者既有科研项目探索；即时通信建立在 OpenIM 集成之上，桌面交互参考并改编 OpenMuse 的部分主题与布局，社区方法保留各自来源。感谢这些项目的维护者。

- [OpenIM](https://github.com/openimsdk) · [OpenMuse](https://github.com/CopilotKit/openmuse) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
- 项目与各依赖的适用许可、改编范围见 [NOTICE](NOTICE.md)，图标和预览来源见[展示素材说明](docs/assets/README.md)。
- 工程演进保留在[项目日志](docs/project-log.md)与[历史 README](docs/history/readme-before-product-intro-20261016.md)，首页专注介绍产品与试用方式。
