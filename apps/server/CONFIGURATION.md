# 后端配置

通用配置由 `cherry-server/src/main/resources/application.yaml` 提供。基础设施凭据从进程环境注入，
本机私有配置不进版本库和发布包。构建后可用 `python3 scripts/check-config-artifacts.py` 检查。

## 模块化单体入口

[`cherry-server`](./README.md#单独运行模块化单体) 装配浏览器入口、账号、题目、提交与判题模块。
[一键开发环境](../../README.md#一键启动本地开发环境)已配置独立库、Redis、RabbitMQ、文件卷和判题节点。手动启动另一套实例时，请为它分配独立的存储和队列。以下配置由进程环境提供。

| 配置 | 用途 |
|---|---|
| `CHERRY_SERVER_DB_URL`、`CHERRY_SERVER_DB_USERNAME`、`CHERRY_SERVER_DB_PASSWORD` | JDBC URL、数据库用户和密码。离线初始化和 Web 进程使用同一组值。Flyway 应用单体库 V1–V9 迁移 |
| `CHERRY_SERVER_FILES_ROOT` | 私有上传文件根目录，默认 `./data/cherry-server/files`。一键启动使用仅单体挂载的卷 `private-files`，位于 `/var/lib/cherry-files` |
| `CHERRY_SERVER_TEST_DATA_ROOT` | 测试数据根目录，默认 `./data/cherry-server/testdata`。同一实例每次启动使用同一目录，接入判题节点时将该目录只读挂载给节点 |
| `CHERRY_CUSTOM_RUN_ENABLED` | 默认 `true`，同步自测仍需在线节点。关闭后同时禁用常规自测和助手自测工具，不影响标定、正式判题和历史查询 |
| `CHERRY_SERVER_NODE_ENABLED`、`CHERRY_SERVER_NODE_TOKEN` | 默认关闭。设为 `true` 时须提供独立的非空控制令牌，用于节点注册和心跳。节点需能访问单体监听地址 |
| `CHERRY_REDIS_HOST`、`CHERRY_REDIS_PORT`、`CHERRY_REDIS_PASSWORD` | Web 会话和登录限流。地址默认 `127.0.0.1:6379`，会话使用 `cherry:server:sessions` 前缀。离线初始化无需 Redis |
| `SERVER_PORT`、`CHERRY_WEB_ORIGIN` | 监听端口默认由操作系统分配。允许携带凭据的浏览器来源默认 `http://cherry.localhost:5173`，只允许一个精确来源 |
| `CHERRY_SESSION_SECURE`、`CHERRY_AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS` | 本机 HTTP 默认关闭 Secure，`prod` 和 `production` 配置启用 Secure。登录会话默认固定 30 天 |

### 独立单体的异步任务

| 配置 | 用途 |
|---|---|
| `CHERRY_SERVER_TASKS_ENABLED` | 默认 `false`。设为 `true` 才启用正式提交、任务发布与消费。离线管理员初始化不会连接队列 |
| `CHERRY_SERVER_RABBIT_URI` | 任务专用 RabbitMQ URI。使用独立的 vhost 和有权声明交换机、队列、绑定以及发布、订阅的账号。凭据通过运行环境注入 |
| `CHERRY_SERVER_BINLOG_HOST`、`CHERRY_SERVER_BINLOG_PORT` | 与 JDBC 业务库相同的 MySQL 主库。端口默认 3306。要求启用未压缩的 ROW / FULL binlog |
| `CHERRY_SERVER_BINLOG_USER`、`CHERRY_SERVER_BINLOG_PASSWORD` | 复制连接专用账号和密码，需要读取当前日志位置与接收复制事件的权限。普通 JDBC 账号无需复制权限 |
| `CHERRY_SERVER_BINLOG_ID` | 复制客户端的唯一编号，取 1–4294967295，不能与其他实例或数据库复制节点重复 |
| `CHERRY_SERVER_AUTHORING_BINARY`、`CHERRY_SERVER_AUTHORING_JUDGE_URL`、`CHERRY_SERVER_AUTHORING_TOOLCHAIN_ROOT`、`CHERRY_SERVER_AUTHORING_WORK_ROOT` | 可选。提供 problem-build 可执行文件绝对路径、判题地址、工具链和隔离工作目录的绝对路径后开放构建 |
| `CHERRY_SERVER_AUTHORING_OPENAI_MODEL`、`CHERRY_SERVER_AUTHORING_OPENAI_API_KEY` | 可选。只有两者都提供时才开放模型提案 |

复制流可能包含源码、凭据和隐藏测试数据，仅在受信任的私有网络内运行。使用临时环境时不要复用已有的账号、队列或工作目录。
检查 `tasks.subscribed` 确认订阅建立。数据库或队列断开时已受理的事件由业务库保留，重连后重新核对。HTTP 就绪探针只检查数据库和 Redis。

浏览器仍按 Web 契约发送 `CHERRY_SESSION`。同一主机的不同端口可共用 Cookie，联调时请用独立浏览器配置或不同主机名。

### 私有上传文件

单体按文件编号写入本地目录，所有权、内容摘要和引用关系保存在业务库的 `stored_file` 表。
Bot 头像仅保存裁剪后重新编码的 PNG，上传后未使用及更换后解除引用的文件在 24 小时后回收。
请使用服务账号独占的私有目录，权限设为 `0700`，与测试数据、密钥和静态资源分开。多个实例须使用同一份文件。
备份和恢复时应同时保留业务库及对应的文件目录。开发工作区首次升级时创建独立卷，已初始化后发现卷缺失会中止启动。

### AI 助手

[管理端助手](../../docs/protocols/agent.md)与自动出题的模型提案分别配置。默认保留 Bot 管理与历史读取，关闭模型请求。
每位管理员在后台「AI 助手 → 设置模型」或 Bot 设置中保存本人的连接。旧环境的模型名和密钥不会自动导入。
填写公网 HTTPS Base URL，例如 `https://api.openai.com/v1`，输入 API Key，确认模型名后保存。可修改预填的 `gpt-4.1-mini`。
服务需支持 OpenAI Responses、流式输出和严格函数调用。保存不发起模型请求。后续调用直接读取数据库，无需重启。

| 配置 | 用途 |
|---|---|
| `CHERRY_SERVER_TASKS_ENABLED` | 需为 `true` 并按上表配好 binlog 与 RabbitMQ。任务服务会订阅 `agent.v1`，即使模型尚未开启 |
| `CHERRY_AGENT_KEY_FILE` | 仅指定用于加密的主密钥文件路径。默认 `./data/cherry-server/private/agent.key`，首次保存时自动创建。一键开发使用单体专用卷 `agent-keys` 下的 `/var/lib/cherry-agent/agent.key` |
| `CHERRY_AGENT_SANDBOX_ENABLED` | 默认 `false`。仅在所有可达执行路径都经过原生 Linux sandbox 时开启。包括自测、标定和 problem-build 调用的节点。构建还须按上表配置出题器。禁止在本地直接执行模式开启 |

**备份和恢复**。主密钥是 32 字节原始二进制文件，需位于支持 POSIX 权限的私有目录，文件权限 `0600` 或 `0400`。
不能使用符号链接，直接父目录不能允许组或其他用户写入。多实例必须使用同一份主密钥。应在独立的安全位置备份，不放进数据库、判题数据目录、镜像或应用发布包。
恢复业务库时同时恢复对应文件。若文件丢失，已有密钥无法解密，须恢复备份或由每位管理员重新填写。不要删除已初始化工作区的 `agent-keys` 卷。

服务端设置 `store=false`，只发送[已授权上下文](../../docs/protocols/agent.md#模型和工具)。管理员主动输入的内容会送往模型，请勿在聊天中粘贴密钥、隐藏用例或用户源码。
部署代理应及时转发 SSE 事件，保留 `X-Expected-User-Id` 头并允许超过 15 秒的读空闲时间。

## 本地开发

一键启动和分开运行的入口共用[环境配置](../../docs/protocols/runtime-config.md)。在 `.local/runtime.json` 的 `server` 下按原变量名设置自测、会话、上传限制等，未填写的业务参数沿用 Spring 默认值。
分开开发时，`scripts/dev-server.sh`、`scripts/dev-web.sh` 与 `scripts/dev-judge.sh` 共用宿主端口，缺省取自 `ports.env`。
在同一终端设置一次 `CHERRY_SERVER_NODE_TOKEN` 和 `CHERRY_SERVER_TEST_DATA_ROOT` 即可，Go 启动脚本会转换为对应的控制令牌与只读挂载。
测试目录须为绝对路径。开发镜像只可用于可信代码。

- `CHERRY_SUBMISSION_ACCEPTING=false` 暂停受理新提交，已受理请求仍可重放和查询。
- `CHERRY_GATEWAY_TRUSTED_PROXIES` 和 `CHERRY_GATEWAY_LOGIN_IP_RATE_LIMIT_PER_MINUTE` 由单体 Web 入口读取，默认不信任上游代理，登录 IP 限流默认每分钟 120 次。
- `CHERRY_CUSTOM_RUN_MAX_EXECUTION_BUDGET` 默认 180s，`CHERRY_CUSTOM_RUN_MAX_CONCURRENCY` 默认为 1。
- 测试数据归档、展开、单文件默认上限分别为 100MB、1GB、64MB，文件数上限 2000，压缩比上限 100。调整时同步核对[测试数据协议](../../docs/protocols/testdata.md)和代理限制。
- 生产安装的路径、账号、监听和备份边界见[应用发布协议](../../docs/protocols/app-release.md)。
