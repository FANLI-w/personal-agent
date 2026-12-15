# 旧网页 ECS 模板与 Android Worker 配置

广州 OpenIM 的常规升级按[既有生产服务维护](../../docs/deployment/openim-ecs.md)进行。以下 systemd 与 Nginx 模板保留用于旧网页站，Android 提醒的后端配置同时适用于 worker 容器。

## Ubuntu 22.04 旧实例模板（历史）

模板对应 2026 年 10 月旧网页站的 Ubuntu 22.04、Nginx 和 systemd。备份、回退以及契约 0.10.0、迁移 012 的实际部署回执见[旧 ECS 记录](../../docs/deployment/ecs.md#2026-10-04-科研聊天升级已部署)。

如需维护该旧实例，可用[只读预检](preflight.sh)核对计划端口。4327 为原实例选用的端口，运行前按实际配置核对。

```bash
bash preflight.sh 4327
```

输出只包含系统版本、资源、监听端口、指定服务状态和目标目录是否已存在；不读取环境文件、密钥、数据库或业务日志。不使用 `sudo`，不安装任何软件。已有端口/目录不覆盖；检查结果并非容量充足的保证。

| 文件 | 用途 |
| --- | --- |
| [platform.env.example](platform.env.example) | 非秘密运行配置；AI 默认关闭，域名和端口需要替换 |
| [research-agent-api.service.example](research-agent-api.service.example) | API 常驻服务；不会在启动时自动迁移数据库 |
| [research-agent-worker.service.example](research-agent-worker.service.example) | 后台任务服务；单独注入模型配置，保留有界调用的退出时间 |
| [nginx.conf.template](nginx.conf.template) | 独立 HTTPS 站点；仅代理 API 并提供前端构建产物 |

旧实例在该批次通过 `nginx -t`、两个科研 unit 的 `systemd-analyze verify`、真实 HTTPS 协作、10 MiB 附件、服务重启和隔离恢复检查。模板保留 HTTP-01 路径以供证书续期。

## Android 个人助理提醒

完成迁移 050 和 051 后，在 **research-agent-worker** 进程按实际客户端启用其中一项或两项。未配置服务时，私聊仍正常保存，后台不会为该服务排队。两项均为仅后台可读的绝对文件路径。运维在 systemd 后台 unit 单独注入环境变量，或在 Compose 中为 `research-worker` 单独挂载只读凭据文件并注入容器内的路径。Linux 文件权限为 0600，运行 worker 的用户须能读取。

| Worker 环境变量 | 凭据与设备依赖 |
| --- | --- |
| `ANDROID_FCM_CREDENTIALS_FILE` | 具备 Cloud Messaging 发送权限的 Google service-account JSON。Android 构建使用同一 Firebase 项目的 `google-services.json`，从支持 Google Play 服务的 Android 设备取得原生 FCM token。Worker 访问 `oauth2.googleapis.com` 和 `fcm.googleapis.com`。 |
| `ANDROID_JPUSH_CREDENTIALS_FILE` | 形如 `{"appKey":"…","masterSecret":"…"}` 的极光应用凭据。Android 构建配置该应用的 SDK 并上报原生 registration ID。支持无 Google Play 服务设备的厂商离线通道还需各厂商控制台的 Android 应用、签名、通道配置及审批。Worker 访问 `api.jpush.cn`。 |

客户端在用户允许通知后调用 `POST /api/v1/notifications/android/bind`，提交安装 UUID、单调递增的 `generation`、`provider`（`fcm` 或 `jpush`）及对应的 `registrationToken`，保留返回的 `bindingId`。每个安装当前绑定一个账号和一个服务。服务器仅为定时主动联系已写入的私聊记录排队，推送数据仅有 `type: deepchat.assistant.push.v1`、`bindingId`、`conversationId` 和 `messageId`。FCM 由客户端校验绑定后显示本地通知。极光厂商离线通知会由系统显示通用文案，点击进入 `com.acceptcat.mobile.ASSISTANT_PUSH` 后客户端必须先与当前绑定核对，再通过现有会话接口取消息。退出或切换账号时清除客户端保留的旧绑定和已展示的通知。12 小时会话自然到期后可继续接收通用提示，打开时重新登录再读取。

失效消息、已读消息、关闭主动联系或绑定已撤销时会丢弃待发送提示。短暂错误有退避重试，最多保留两小时。队列的 `accepted` 仅表示服务商已受理。厂商发送代理已经收到的通用提醒无法靠后台撤回，客户端必须按绑定和消息 ID 核验和去重。上线前分别用已配置的实体机验收后台到达、点击后确实打开本人助理会话、关闭主动联系生效及切换账号后的隔离。只在合成请求中观察到服务商受理不能替代这组验收。
