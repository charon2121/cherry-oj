# 后端配置

通用配置由 `cherry-server/src/main/resources/application.yaml` 提供。凭据从进程环境注入，
本机私有配置不进版本库和发布包。构建后可用 `python3 scripts/check-config-artifacts.py` 检查。

## 模块化单体入口

[`cherry-server`](./README.md#单独运行模块化单体) 装配浏览器入口、账号、题目、提交与判题模块。
[一键开发环境](../../README.md#一键启动本地开发环境)已配置独立库、Redis、RabbitMQ、文件卷和判题节点。手动启动另一套实例时，请为它分配独立的存储和队列。以下配置由进程环境提供。

| 配置 | 用途 |
|---|---|
| `CHERRY_SERVER_DB_URL`、`CHERRY_SERVER_DB_USERNAME`、`CHERRY_SERVER_DB_PASSWORD` | JDBC URL、数据库用户和密码。离线初始化和 Web 进程使用同一组值。Flyway 应用单体库 V1–V5 迁移 |
| `CHERRY_SERVER_TEST_DATA_ROOT` | 测试数据根目录，默认 `./data/cherry-server/testdata`。同一实例每次启动使用同一目录，接入判题节点时将该目录只读挂载给节点 |
| `CHERRY_CUSTOM_RUN_ENABLED` | 默认 `true`，同步自测仍需在线节点。可单独关闭自测，不影响正式判题和历史查询 |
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

## 本地开发

手动启动时 `scripts/dev-server.sh` 按根目录 `ports.env` 设置单体端口和浏览器来源。
`scripts/dev-judge.sh` 读取相同的服务端口。判题程序和单体的控制令牌必须匹配，
测试目录须以同一绝对路径只读提供给判题程序。开发镜像只可用于可信代码。

- `CHERRY_SUBMISSION_ACCEPTING=false` 暂停受理新提交，已受理请求仍可重放和查询。
- `CHERRY_GATEWAY_TRUSTED_PROXIES` 和 `CHERRY_GATEWAY_LOGIN_IP_RATE_LIMIT_PER_MINUTE` 由单体 Web 入口读取，默认不信任上游代理，登录 IP 限流默认每分钟 120 次。
- `CHERRY_CUSTOM_RUN_MAX_EXECUTION_BUDGET` 默认 180s，`CHERRY_CUSTOM_RUN_MAX_CONCURRENCY` 默认为 1。
- 测试数据归档、展开、单文件默认上限分别为 100MB、1GB、64MB，文件数上限 2000，压缩比上限 100。调整时同步核对[测试数据协议](../../docs/protocols/testdata.md)和代理限制。
- 生产安装的路径、账号、监听和备份边界见[应用发布协议](../../docs/protocols/app-release.md)。
