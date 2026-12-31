# 后端配置

本机统一在仓库根目录的 `.env` 覆盖[环境配置 v2](../../docs/protocols/runtime-config.md)，可调整项见
[.env.example](../../.env.example)。缺少文件时仍可直接运行 `docker compose up -d --wait`。
Compose 和开发脚本按服务传入配置，裸 JAR 读取进程环境并使用 [application.yaml](cherry-server/src/main/resources/application.yaml)
中的缺省值。凭据、个人模型连接和私有配置不写入 `.env`、版本库或发布包。构建后可用 `python3 scripts/check-config-artifacts.py` 检查。

## 模块化单体入口

[`cherry-server`](./README.md#单独运行模块化单体) 装配浏览器入口、账号、题目、提交、判题与助手模块。
[根 Compose](../../compose.yaml) 已配置独立库、Redis、RabbitMQ、文件卷和判题节点。手动启动另一套实例时，请为它分配独立的存储和队列。下表列出单体进程的输入，基础设施参数由各自的启动入口提供。

| 配置 | 用途 |
|---|---|
| `CHERRY_SERVER_DB_URL`、`CHERRY_SERVER_DB_USERNAME`、`CHERRY_SERVER_DB_PASSWORD` | JDBC URL、数据库用户和密码。离线初始化和 Web 进程使用同一组值。Flyway 应用单体库 [V1–V19 迁移](../../docs/database-design.md#模块化单体的目标库) |
| `CHERRY_SERVER_FILES_ROOT` | 私有上传文件根目录，默认 `./data/cherry-server/files`。根 Compose 使用 `state` 卷中的 `/state/files`，开发脚本工作区使用独立卷 `private-files` |
| `CHERRY_SERVER_TEST_DATA_ROOT` | 测试数据根目录，默认 `./data/cherry-server/testdata`。同一实例每次启动使用同一目录，接入判题节点时将该目录只读挂载给节点 |
| `CHERRY_CUSTOM_RUN_ENABLED` | 默认 `true`，同步自测仍需在线节点。关闭后同时禁用常规自测和助手自测工具，不影响标定、正式判题和历史查询 |
| `CHERRY_SERVER_NODE_ENABLED`、`CHERRY_SERVER_NODE_TOKEN` | 默认关闭。设为 `true` 时须提供独立的非空控制令牌，用于节点注册和心跳。节点需能访问单体监听地址 |
| `CHERRY_REDIS_HOST`、`CHERRY_REDIS_PORT`、`CHERRY_REDIS_PASSWORD` | Web 会话和登录限流。地址默认 `127.0.0.1:6379`，会话使用 `cherry:server:sessions` 前缀。离线初始化无需 Redis |
| `SERVER_PORT`、`CHERRY_WEB_ORIGIN` | 裸 JAR 监听端口默认由操作系统分配，浏览器来源默认 `http://cherry.localhost:5174`。启动入口按环境注入实际端口和唯一允许携带凭据的来源 |
| `CHERRY_SESSION_SECURE`、`CHERRY_AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS` | 本机 HTTP 默认关闭 Secure，`prod` 和 `production` 配置启用 Secure。登录会话默认固定 30 天 |

### 独立单体的异步任务

| 配置 | 用途 |
|---|---|
| `CHERRY_SERVER_TASKS_ENABLED` | 默认 `false`。设为 `true` 才启用正式提交、任务发布与消费。离线管理员初始化不会连接队列 |
| `CHERRY_SUBMISSION_ACCEPTING` | 默认跟随任务开关。设为 `false` 暂停受理新提交，已收请求仍可重放、查询和完成判题。单独设为 `true` 无法在任务关闭时受理提交 |
| `CHERRY_FORMAL_PARALLELISM`、`CHERRY_AUTHORING_PARALLELISM`、`CHERRY_AGENT_PARALLELISM` | 正式判题、出题和 AI 助手分别使用独立的消费者，默认并发为 2、1、4，各允许 1–32。调整消费者数不会增加 Go 节点容量或自测并发 |
| `CHERRY_SERVER_RABBIT_URI` | 任务专用 RabbitMQ URI。使用独立的 vhost 和有权声明交换机、队列、绑定以及发布、订阅的账号。凭据通过运行环境注入 |
| `CHERRY_SERVER_AUTHORING_BINARY`、`CHERRY_SERVER_AUTHORING_JUDGE_URL`、`CHERRY_SERVER_AUTHORING_TOOLCHAIN_ROOT`、`CHERRY_SERVER_AUTHORING_WORK_ROOT` | 可选。提供 problem-build 可执行文件绝对路径、判题地址、工具链和隔离工作目录的绝对路径后开放构建 |
| `CHERRY_SERVER_AUTHORING_OPENAI_MODEL`、`CHERRY_SERVER_AUTHORING_OPENAI_API_KEY` | 可选。只有两者都提供时才开放模型提案 |

每个消费者只预取一条消息。RabbitMQ 客户端的回调线程池按三组并发数之和分配，默认最多 7 个线程。
Docker 使用 `JVM_PROCESSORS` 和 `JVM_MAX_HEAP` 调整 Java 可用处理器数与最大堆，默认分别为 2 和 `512m`。
增加并发时也要核对可用内存、数据库连接和判题节点容量。

同一套业务库和队列由一个 `cherry-server` 实例运行。投递使用业务库的 JDBC 连接，需连接可写主库。
应用无需数据库复制权限。升级时从服务环境移除旧的复制连接参数。停用旧版后，先核对备份、复制和回退流程是否仍使用原账号，
再撤销仅供旧版投递使用的权限。使用临时环境时不要复用已有的账号、队列或工作目录。
检查 `tasks.subscribed` 确认订阅建立。数据库或队列断开时已受理的事件由业务库保留，重连后重新核对。HTTP 就绪探针只检查数据库和 Redis。

浏览器仍按 Web 契约发送 `CHERRY_SESSION`。同一主机的不同端口可共用 Cookie，联调时请用独立浏览器配置或不同主机名。

### 私有上传文件

单体按文件编号写入本地目录，所有权、内容摘要和引用关系保存在业务库的 `stored_file` 表。
Bot 头像仅保存裁剪后重新编码的 PNG，上传后未使用及更换后解除引用的文件在 24 小时后回收。
请使用服务账号独占的私有目录，权限设为 `0700`，与测试数据、密钥和静态资源分开。多个实例须使用同一份文件。
备份和恢复时应同时保留业务库及对应的文件目录。开发工作区首次升级时创建独立卷，已初始化后发现卷缺失会中止启动。

### AI 助手

[管理端助手](../../docs/protocols/agent.md)与自动出题的模型提案分别配置。未设置模型时仍可管理 Bot、读取历史。单体只从数据库读取管理员自己的连接。

1. 在后台「AI 助手 → 添加模型」或 Bot 设置中填写公网 HTTPS Base URL、API Key 与模型标识。预填的 `https://api.openai.com/v1` 和 `gpt-4.1-mini` 都可修改。
   显示名称默认使用模型标识。若标识超过 60 个字符，请另填一个较短的显示名称。
   服务需支持 OpenAI Responses、流式输出、严格函数调用及工作中追问所需的 `tool_choice=required`。保存仅做本地校验，无需重启，也不会向服务商发请求。
2. 首个模型自动成为默认模型。每位管理员可在「模型管理」中维护最多 32 个连接。Bot 可以跟随默认模型或固定使用其中一个。
   添加同一地址的模型时可复制本人的已有密钥，复制后分别加密保存，后续更新互不影响。更换地址需重新填写密钥。
3. 切换默认模型或修改连接时，实际服务地址发生变化的 Bot 会停止未完成的任务，并撤销待审批操作、提醒和订阅。
   删除固定使用中的连接前须先调整相关 Bot。存在其他连接时，删除默认模型前须先指定新的默认模型。

V10 自动将数据库中已有的个人连接设为默认模型，保留原密文与目录版本。升级前的 Bot 跟随默认模型。V12 为已有 Bot 保留协作模式和私有题写入范围。V13 增加启停状态，原有 Bot 保持启用。V14、V15 保存对话工作区及其执行范围，不为旧 Bot 增加运行限制或发布权限。V16 记录同一出题工作的[模型恢复状态](../../docs/protocols/agent.md)，无需配置开关。
V17 保存独立数据验证程序和作业，V18 为条件等待增加索引表。升级后在 Bot 设置的「环境感知」中逐项授权，同时勾选相应的[领域读取权限](../../docs/protocols/agent.md#环境感知)。例如等待语言上线需要「等待条件」和语言目录或节点查询权限。无需额外队列。
V19 开始记录每次模型尝试的有效用量，保留历史任务汇总，无需新增配置。

| 配置 | 用途 |
|---|---|
| `CHERRY_SERVER_TASKS_ENABLED` | 需为 `true` 并按[异步任务配置](#独立单体的异步任务)接入 RabbitMQ。任务服务会订阅 `agent.v1`，即使模型尚未开启 |
| `CHERRY_AGENT_KEY_FILE` | 仅指定用于加密的主密钥文件路径。默认 `./data/cherry-server/private/agent.key`，首次保存时自动创建。根 Compose 使用 `/state/agent.key`，开发脚本工作区使用独立卷 `agent-keys` |
| `CHERRY_AGENT_SANDBOX_ENABLED` | 默认 `false`。仅在所有可达执行路径都经过原生 Linux sandbox 时开启。包括自测、管理员及 Bot 的独立数据验证、驱动验证、标定和 problem-build 调用的节点。独立验证使用 C++ 节点和出题队列，构建还须按上表配置出题器。禁止在本地直接执行模式开启，关闭时管理员仍可保存程序和查看报告 |

**备份和恢复**。主密钥是 32 字节原始二进制文件，需位于支持 POSIX 权限的私有目录，文件权限 `0600` 或 `0400`。
不能使用符号链接，直接父目录不能允许组或其他用户写入。多实例必须使用同一份主密钥。应在独立的安全位置备份，不放进数据库、判题数据目录、镜像或应用发布包。
恢复业务库时同时恢复对应的主密钥文件。若文件丢失，已有连接的密钥均无法解密，须恢复备份或由各管理员逐个更新连接密钥。
不要删除根 Compose 的 `state` 卷或已初始化开发脚本工作区的 `agent-keys` 卷。仅导出业务库不能恢复助手连接、头像文件和判题数据，备份还应覆盖对应的私有文件、测试数据目录与独立保管的主密钥。

服务端设置 `store=false`，只发送[已授权上下文](../../docs/protocols/agent.md#模型和工具)。管理员主动输入的内容会送往模型，请勿在聊天中粘贴密钥、隐藏用例或用户源码。
部署代理应及时转发 SSE 事件，保留 `X-Expected-User-Id` 头并允许超过 15 秒的读空闲时间。

## 本地开发

根 Compose 从 `DEV_PORT` 派生站点地址，单体在容器内使用 8080，判题节点与构建器共用 `JUDGE_PORT`。
分开开发时，`scripts/dev-server.sh`、`scripts/dev-web.sh` 与 `scripts/dev-judge.sh` 共用 `.env` 中的
`DEV_PORT`、`CHERRY_SERVER_PORT` 与 `JUDGE_PORT`，默认分别为 5174、9080 和 5051。
在同一终端设置一次 `CHERRY_SERVER_NODE_TOKEN` 和 `CHERRY_SERVER_TEST_DATA_ROOT` 即可，Go 启动脚本会转换为对应的控制令牌与只读挂载。
测试目录须为绝对路径。开发镜像只可用于可信代码。

- 单体在数据库迁移和订阅启动前核对[配置契约](../../contracts/runtime-config.schema.json)中的 Spring 参数。设置时长请带 `s`、`m` 或 `h` 单位，标有 `SECONDS` 的参数直接填整数秒。容量单位为 `B`、`KB`、`MB` 或 `GB`，按 1024 进位。
- 单体 Web 入口默认不信任上游代理。部署时按需注入 `CHERRY_GATEWAY_TRUSTED_PROXIES`。登录 IP 限流 `CHERRY_GATEWAY_LOGIN_IP_RATE_LIMIT_PER_MINUTE` 默认每分钟 120 次，最低 10 次。
- `CHERRY_CUSTOM_RUN_MAX_EXECUTION_BUDGET` 默认 180s，`CHERRY_CUSTOM_RUN_MAX_CONCURRENCY` 默认为 1。
- `CHERRY_JUDGE_NODE_LEASE_DURATION` 默认 35s，`CHERRY_JUDGE_TIMEOUT` 控制同步标定调用，默认 10m。正式判题沿用[任务期限规则](../../docs/protocols/limits.md#41-正式判题预算与任务期限)。
- 测试数据的请求上限须大于 ZIP 上限，默认分别为 101MB、100MB。单文件上限不得超过展开上限，默认分别为 64MB、1GB。文件数上限 2000，压缩比上限 100，题包上限 128MB。调整时同步核对[测试数据协议](../../docs/protocols/testdata.md)和代理限制。
- 生产安装的路径、账号、监听和备份边界见[应用发布协议](../../docs/protocols/app-release.md)。
