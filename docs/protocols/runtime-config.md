# 环境配置 v2

一个环境维护一份非敏感 `.env`，修改后重新启动相应服务。本地参照[根目录示例](../../.env.example)，原生 Linux 参照[多节点示例](../../config/linux.env.example)。两者分开保存。
[字段契约](../../contracts/runtime-config.schema.json)描述解析后的类型、映射和上限，节点容量引用[注册协议](../../contracts/judge-node.schema.json)。文件中无需填写版本号。

```bash
docker compose up -d --wait
# 可选的离线检查与非敏感预览
python3 scripts/runtime_config.py check
python3 scripts/runtime_config.py show --config config/linux.env.example
```

## 读取与校验

- UTF-8，每行一个 `KEY=值`，键名大写。允许空行、整行注释、等号左右的空白、一对单或双引号及空白后的 `#` 注释。省略表示沿用默认值。不要留空、重复写键、执行命令或跨行。只有整栈的 `DEV_ORIGIN` 可使用前面定义的 `${DEV_PORT}` 或 `${DEV_PORT:-5174}`，这种写法不要加单引号。
- 根 Compose 默认读取根目录 `.env`，不依赖宿主机 Python。Compose 的终端同名变量优先，指定另一文件用 `docker compose --env-file 路径 up -d --wait`，需先清除终端里冲突的变量。预构建 Compose 使用相同变量，默认站点为 `cherry-oj.localhost:17050`，默认节点为 `judge-local-1`。
- 开发脚本与检查命令按 `--config`、`CHERRY_CONFIG`、仓库根 `.env` 的顺序选择一个文件。显式选择时只读该文件和默认值。自动选择本地环境时，允许的同名终端变量优先。缺省文件不存在时仍能启动。凭据、工具链和基础设施连接另行提供。
- `check` 检查整份配置，包含未选中的节点。显式文件不可读、重复或未知键、空值、混用环境、语法和边界错误均失败。原生环境不继承本地终端的开发参数。`show` 只展示已识别的配置、开发端口或合并后的各节点参数，不检查在线状态。直接运行 Compose 时由 Compose 和服务校验各自收到的值，未知键可能被忽略，建议发布前执行 `check`。
- 开发脚本的 `up`、`init`、`start` 先校验配置。`stop`、`status` 按工作区记录操作，文件损坏时仍可执行。原有账号、数据卷、任务和模型连接独立于环境文件。

## 本地映射

| 配置 | 联动范围 |
|---|---|
| `DEV_PORT` | 根 Compose 的 Web 发布和 Spring 登录来源，默认 5174。分开启动时 Vite 与 Spring 共用 `http://cherry.localhost` 加此端口。开发脚本工作区首次初始化不能与 `--port` 冲突，变更后用 `up` 应用，省略时保留已记住的端口 |
| `CHERRY_SERVER_PORT` | 分开开发时 Java 监听、Vite 代理、Go 回连，默认 9080。整栈内部 Java 只用 8080 |
| `JUDGE_PORT` | 整栈 Go 监听、注册回访、健康检查和出题构建器，默认 5051。分开开发映射到容器内的 5051，回访与构建器使用同一宿主端口 |
| `JVM_PROCESSORS`、`JVM_MAX_HEAP` | 只生成 JVM 的处理器数量和最大堆两个选项。Docker 默认 2 和 512m。直接分开运行和原生部署仅应用显式值 |
| Spring 业务变量 | [示例](../../.env.example)中登录、自测、接收提交、消费并发、上传、题包、超时与租约按原名传给单体。省略时沿用 [Spring 默认值](../../apps/server/cherry-server/src/main/resources/application.yaml) |
| `CHERRY_FORMAL_PARALLELISM`、`CHERRY_AUTHORING_PARALLELISM`、`CHERRY_AGENT_PARALLELISM` | 正式提交、出题、助手的消费并发。与自测上限和节点容量分别生效。`CHERRY_SUBMISSION_ACCEPTING=false` 仅暂停新提交，任务系统未启用时不能通过此项开启 |
| `JUDGE_PARALLELISM`、`JUDGE_QUEUE_SIZE` | 执行与排队容量，Go 按实际值注册。本地默认 2、8 |
| `CHERRY_OJ_JUDGE_NODE_HEARTBEAT_INTERVAL`、`CHERRY_OJ_JUDGE_NODE_LANGUAGES` | 本地默认 3s 和 cpp,c,java,pypy。开发镜像的 pypy 使用 Debian pypy3，独立于原生 Linux 工具链。节点启动时核对工具链，按心跳和租约三分之一中较短者续租 |
| `JUDGE_CPUS`、`JUDGE_MEMORY_LIMIT`、`JUDGE_PIDS_LIMIT`、`ENGINE_LOG_LEVEL` | 判题容器 CPU、总内存、进程数和 Go 日志级别。不会改变单次执行的硬上限 |
| `JUDGE_STORE_SIZE`、`JUDGE_WORKSPACE_SIZE` | 前者同时用于 Docker 临时盘与 Go 的 `CHERRY_OJ_EXECUTION_STORE_MAX_TOTAL_BYTES`，最少 64 MiB。后者为编译和运行工作区。Docker 容量用字节数或正整数加 k、m、g，按 1024 进位。Go 文件配置仍用整数字节 |
| `*_HEALTH_*`、`*_STOP_GRACE_PERIOD` | 每个容器独立使用相应健康检查和停机参数，详见示例 |

三个开发端口须互异且在 1024–65535 之间，判题端口另须避开 8080。时长用正整数加 s、m 或 h，名称带 SECONDS 的字段直接填整数秒。
Spring 容量用正整数加 B、KB、MB 或 GB，按 1024 进位。请求上限须大于 ZIP 上限，单文件不得超过展开上限。调低上限可能使已有数据无法再次导入或编辑。
开发 Nginx 的 128 MiB、660 秒上限分别覆盖题包与最长请求。浏览器只使用同源 `/api`，开发服务器仅取两个端口，构建产物不包含环境文件。

整栈的项目名、来源和节点编号可为迁移保留。独立判题容器的 `JUDGE_NODE_ID`、`JUDGE_TESTDATA_VOLUME` 不传给整栈。开发脚本工作区单独管理身份、地址、卷和凭据。
分开启动时在同一终端使用 `scripts/dev-server.sh`、`scripts/dev-judge.sh`、`scripts/dev-web.sh`。只需提供一次 `CHERRY_SERVER_NODE_TOKEN` 和 `CHERRY_SERVER_TEST_DATA_ROOT`。
如同时设置 `CHERRY_JUDGE_CONTROL_TOKEN` 或 `CHERRY_TEST_DATA_ROOT`，对应值须一致。按[单体配置说明](../../apps/server/CONFIGURATION.md)准备基础设施并启用节点。开发节点只执行可信代码，助手的程序执行能力保持关闭。

## 原生 Linux

```bash
python3 scripts/runtime_config.py server-env --config config/linux.env.example
python3 deploy/sandbox-linux/install/render.py --config config/linux.env.example \
  --node-id judge-a --release "$RELEASE" --output "$REVIEW_DIR" --toolchain "cpp=$CPP_MANIFEST_SHA256"
```

- `server-env` 仅输出校验过的 Spring 变量，显式配置 JVM 时另以 `JDK_JAVA_OPTIONS` 输出固定选项。供应用环境文件使用，不会改写系统文件或重启服务。发布固定端口见[发布协议](./app-release.md)。
- 以 `NATIVE_NODE_1_ID`、`NATIVE_NODE_2_ID` 等正整数序号分组，ID 必填且唯一。每组可设置 `CONTROL_URL`、`ADVERTISE_URL`、`PARALLELISM`、`QUEUE_SIZE` 和 `HEARTBEAT_INTERVAL` 后缀。并发、队列、心跳依次取本节点、共享判题参数、原生默认值 1、4、10s。日志级别共用 `ENGINE_LOG_LEVEL`。
- 控制地址供节点访问单体，回访地址供单体访问节点。只接受带端口的 HTTP(S) 回环地址 127.0.0.1，端口 1–65535。控制端口须避开监听端口 15051。回访端口在同一控制面内唯一，避开应用的 18084 和 18080。跨机器时先按[安装说明](../../deploy/sandbox-linux/install/README.md)配置隧道。
- 渲染时同时指定 `--config` 和 `--node-id`。发布编号与真实工具链摘要随发布提供。Go 并发、C 的 `box_count` 和对应账号数量来自同一个值。C 继续读取受信的 `executor.conf`。并发变更需要重装，其他变更也须重新渲染和审核。环境文件不复制到判题机，安装器继续核对权限、路径与摘要。

## 从 v1 迁移

原 JSON 与独立端口表退出启动流程。已使用旧配置的环境，将 server 下的变量原名移到环境文件，原 Web 端口改为 `DEV_PORT`。
judge 下的参数按上表映射，语言列表用逗号连接，原节点编号写入对应的 `NATIVE_NODE_序号_ID`。先核对 `show` 输出再切换，旧文件不会被自动删除。

## 凭据边界

数据库、队列、节点令牌与模型密钥不进入环境文件。根 Compose 在首次启动时生成并持久化凭据，为 Java 和 Go 分发同一控制令牌。
自动出题提案的模型与密钥按开发脚本要求成对从终端注入。[AI 助手的个人模型连接](./agent.md#个人模型连接)通过后台保存，密钥加密入库。
原生安装单独使用私有令牌文件，升级复用已装令牌。直接导出容器配置可能包含凭据，分享前请使用 `show` 并复核输出。

## 实测记录

2026-12-26，macOS 本机独立 Docker 栈，修改配置后两道 A+B 保留，节点并发和队列从 3、9 变为 4、6。
关闭自测得到 HTTP 503，重新开启后 3 + 7 输出 10。撤回判题覆盖后恢复 2、8，4 MiB 上传上限对多一个字节的文件返回 HTTP 413。
原生节点在临时目录验证审核材料、升级与回滚，未操作已部署的机器。
