# 环境配置 v1

每个环境维护一份非敏感 JSON。开发启动器和原生节点渲染器负责将它转换为各进程已有的输入。
[字段、类型与取值上限](../../contracts/runtime-config.schema.json)以契约为准，节点容量引用[注册协议](../../contracts/judge-node.schema.json)。
应用和判题进程不需要直接访问这份文件。

```bash
python3 scripts/runtime_config.py check --config config/local.example.json
python3 scripts/runtime_config.py show --config config/linux.example.json
```

## 读取与失败处理

- 使用 UTF-8，根对象必填整数 `version`，当前仅支持 `1`。`server`、`judge`、`nodes` 都是可省略的对象。
  空的 `nodes` 表示本地开发，含节点时为原生环境。两者不能混用。
- 显式 `--config` 优先于 `CHERRY_CONFIG`，未指定时检查仓库下的 `.local/runtime.json`。缺省文件不存在时使用原开发默认值。
  显式路径不可读、JSON 语法错误、重复键、未知字段、空值、类型不符或越界均返回非零退出码。先修正文件再重试。
- `check` 对整份配置做静态检查，包含未选中的节点。成功退出 0。`show` 输出允许分发的参数和分开开发的端口或各台原生节点的合并值。
  两者都不访问在线服务，不打印凭据，也不能证明端口空闲、镜像可用或节点在线。
- `up`、`init` 和 `start` 在启动前校验。文件损坏时仍可执行 `stop` 或 `status`。直接运行裸 Compose、JAR、Go 二进制或 Vite 会沿用各自的配置入口。

## 本地开发

参考[本地示例](../../config/local.example.json)。在仓库根执行 `./start.command` 或 `python3 scripts/dev.py up`。
配置变更通过再次启动生效。启动器比较上一次成功应用的非敏感参数，只有参数变化时复用程序制品，由 Compose 更新受影响的容器。
撤回业务参数后再次启动，恢复程序默认值。原有工作区名称、数据库、队列、文件卷与凭据继续使用。

| 配置 | 生效范围 |
|---|---|
| `server.CHERRY_WEB_PORT` | 初次默认来自 `ports.env`。一键启动直接派生 Web 绑定及浏览器来源。变更已存在工作区的端口请执行 `up`，就绪后记住新端口。省略时保留这个端口。首次 `--port` 与配置不得冲突 |
| `server.CHERRY_SERVER_PORT` | 分开运行时，Java 监听、Vite 代理、Go 回连共享该宿主端口。整栈内部 Java 固定使用 8080，不向宿主发布 |
| `server` 下其他字段 | 按原变量名注入 Spring。支持自测开关、并发与预算、会话期限、登录 IP 限流、节点租约、判题超时、上传、解压和题包上限。省略时由 [application.yaml](../../apps/server/cherry-server/src/main/resources/application.yaml) 提供默认值 |
| `judge.port` | 整栈的 Go 监听、回访地址、健康检查、出题构建器共用同一端口。独立 Compose 将该宿主端口映射到容器内的 5051，同时更新回访地址 |
| `judge.parallelism`、`queueSize` | 分别映射至 `SANDBOX_PARALLELISM`、`SANDBOX_QUEUE_SIZE`，Go 按实际容量注册。它们与 Java 自测并发上限分别生效 |
| `judge.heartbeatInterval`、`languages` | 设置节点心跳间隔与开发语言。默认 3s、cpp/c/java。Go 按设置间隔和租约三分之一中较短者续租，启动时实测工具链 |
| `judge.cpus`、`memoryBytes`、`pidsLimit`、`logLevel` | 开发判题容器的 CPU、总内存字节数、进程数及 Go 日志级别。容器配额不改变单次执行的硬上限 |

三个开发端口须互异，`judge.port` 也不能占用容器内的 8080。时间用正整数加 `s`、`m` 或 `h`，名称带 `SECONDS` 的字段直接填整数秒。
Spring 文件容量用正整数加 `B`、`KB`、`MB` 或 `GB`，按 1024 进位。请求上限须大于归档上限，单文件上限不得超过展开上限。
调低这些值可能使已有数据无法再次导入或编辑。文件容量与时长换算后再核对契约中的 `x-maxBytes` 和 `x-maxSeconds`。
配置不允许修改存储位置、判题结论规则、受信路径或沙箱模式。

分开启动时，在同一终端使用 `scripts/dev-server.sh`、`scripts/dev-judge.sh`、`scripts/dev-web.sh`。
设置一次 `CHERRY_SERVER_NODE_TOKEN` 和 `CHERRY_SERVER_TEST_DATA_ROOT` 即可供两端使用。
如同时设置旧的 `CHERRY_JUDGE_CONTROL_TOKEN` 或 `CHERRY_TEST_DATA_ROOT`，对应值须一致。
仍须按[单体配置说明](../../apps/server/CONFIGURATION.md)准备基础设施、启用节点。开发节点只执行可信代码。
选择 JSON 后，脚本忽略根 `.env` 和旧判题地址等覆盖，强制关闭开发环境的助手程序执行能力。
未选择 JSON 时，分开启动保留原有环境变量及独立 Compose 的 `.env` 用法。

## 原生 Linux

参考[多节点示例](../../config/linux.example.json)。可以从同一文件导出应用参数、生成各判题机的审核材料。

```bash
python3 scripts/runtime_config.py server-env --config config/linux.example.json
python3 deploy/sandbox-linux/install/render.py --config config/linux.example.json \
  --node-id judge-a --release "$RELEASE" --output "$REVIEW_DIR" --toolchain "cpp=$CPP_MANIFEST_SHA256"
```

- `server-env` 只输出经验证的 Spring 非敏感覆盖项，每行一个 `KEY=VALUE`，可供应用的环境文件使用。
  与现有基础设施、密钥配置分开管理。命令不会改写应用系统文件或重启服务。应用发布的固定端口见[发布协议](./app-release.md)。
- `nodes` 用注册编号索引。节点可覆盖 `judge` 的并发、队列及心跳，未提供时依次取环境值、原生默认值 1、4、10s。
  `controlUrl` 是节点访问单体的回环地址，`advertiseUrl` 是单体回访该节点的回环地址。只允许 HTTP(S)、显式 127.0.0.1 和 1–65535 的端口。
  控制端口须避开判题监听端口 15051，回访端口在同一控制面内唯一且须避开应用的 18084 和 18080。
  跨机器时先按[安装说明](../../deploy/sandbox-linux/install/README.md)配置隧道。
- 生成审核材料时必须显式提供 `--config` 和 `--node-id`，不可混用旧参数。发布编号与真实工具链清单摘要仍随发布提供。
  Linux 只按安装的工具链声明语言。配置文件不随应用发布，不复制到判题机。安装器仍核查权限、路径和摘要。
  更改并发涉及账号与沙箱数量，需要重装。其他变更也须重新渲染并审核，按安装或升级流程生效。

## 凭据边界

工作区私有状态由启动器管理。数据库、队列、控制令牌及模型凭据不能出现在环境 JSON 中。
一键启动为 Java 与 Go 分发同一控制令牌。自动出题提案的模型及密钥成对从终端注入单体。
[AI 助手的个人模型连接](./agent.md#个人模型连接)通过后台保存，密钥加密入库。仅单体挂载独立的主密钥卷。
原生安装使用与控制面一致的私有令牌文件，升级复用已装令牌。
部署检查或分享配置请用 `show`，直接导出容器配置可能包含凭据。

## 实测记录

2026-12-26，macOS 本机独立 Docker 栈，修改配置后两道 A+B 保留，节点并发和队列从 3、9 变为 4、6。
关闭自测得到 HTTP 503，重新开启后 3 + 7 输出 10。撤回判题覆盖后恢复 2、8，4 MiB 上传上限对多一个字节的文件返回 HTTP 413。
原生节点在临时目录验证审核材料、升级与回滚，未操作已部署的机器。
