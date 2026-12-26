# cherry-oj

面向学习者、教师和题库运营者的 Online Judge。Web 提供题库、作答、自测、正式提交和题目管理，
模块化单体 `cherry-server` 负责认证、题目和提交，RabbitMQ 推送正式判题与出题任务。支持 C、C++、PyPy 和 Java 的 ACM 与 CORE 题，
配置后台执行器后，私有题可以通过[自动验题](./docs/protocols/problem-authoring.md)生成测试数据和报告，经管理员审核后应用。
各能力的验证范围与测试环境发布记录见[模块状态](./docs/status.md)。

- 浏览器通过 Web 代理访问 `cherry-server`。模块分工和消息路径见[系统架构](./docs/architecture.md#目标架构)。
- `judge`：判题编排、测试数据读取、答案比对；进程内的执行层负责执行编译与运行命令、返回资源用量与输出。
- `sandbox`：原生 Linux 节点上的 C 执行器，每次在隔离环境里运行一条命令。安装方式见
  [原生节点安装说明](./deploy/sandbox-linux/install/README.md)。

## 项目文档

项目只维护一套文档 [`docs/`](./docs/README.md)：已经确认、长期有效的全局产品与技术文档。
跨进程、跨语言的约定写成[协议](./docs/protocols/README.md)，改动时只审核协议这一关键节点；
开发过程不另写需求、方案或验证文档，原因与取舍写进提交说明。

## 应用开发入口

前后端的启动方式和工具解释分别维护在应用目录中：

- [Web 开发说明](./apps/web/README.md)：怎样运行、开发和验收一个页面。
- [Web 工具链说明](./apps/web/TOOLCHAIN.md)：`package.json` 中每个直接依赖和开发依赖的职责。
- [Java 服务开发说明](./apps/server/README.md)：模块化单体的构建、启动与健康检查。
- [Java 服务工具链说明](./apps/server/TOOLCHAIN.md)：Maven、Spring Boot Parent、BOM、Plugin 和 Starter 的区别。

这些应用文档解释“怎样工作、工具为何存在”；全局产品边界见 [`docs/product.md`](./docs/product.md)，
功能的来由与取舍见对应提交说明。

## 一键启动本地开发环境

**macOS 在 Finder 中双击 [start.command](./start.command)**。脚本会按需启动 Docker Desktop，待服务就绪后打开浏览器。
双击 [stop.command](./stop.command) 停止本工作区的服务，保留账号、题目、测试文件和提交记录。

本机需有 Python 3.9+（只用标准库）和 Docker Desktop，或 Linux 上的 Docker Engine、BuildKit 和支持 `!reset` 的 Compose。
请使用本机 Unix 套接字。Java 21、Go 和 Node.js 24 均由 Docker 提供。首次构建需要联网下载镜像和依赖。
开发判题节点使用 **无沙箱隔离的 devhost**，仅限可信代码。

```bash
./start.command
```

在终端也可用 `python3 scripts/dev.py up` 启动，不自动打开浏览器。首次可加 `--port 15174` 选择端口。

- **登录**　打开命令输出的专属 `.localhost` 地址。只在本机开放 Web，默认端口从 `ports.env` 读取（5174）。
  初始管理员为 `admin`，初始密码保存在 `.local/dev/admin-password`。请勿分享或提交 `.local/dev`。
- **再次启动**　沿用原有配置、地址与数据卷。源码未变时复用构建结果，已运行时检查就绪状态。
  原有单体工作区首次使用、构建文件不全或源码变化时先用 Docker 重新构建。构建成功后才短暂停止并更新应用，启动时自动执行数据库迁移。
  构建失败可修复后重试同一命令。若提示缺少原有配置或数据卷，请检查 Docker 上下文和备份。
- **检查和停止**　使用以下命令。停止后再次运行 `./start.command` 即可。

```bash
python3 scripts/dev.py status
./stop.command
```

开发命令组合 `compose.yaml` 和 `compose.monolith.yaml`，启动 Web（Nginx）、Java 单体、Go 判题节点、MySQL 8.4、Redis 和 RabbitMQ 4.2。
首次自动建库并创建管理员。启动时检查判题节点注册、题库响应和各任务队列的订阅。直接运行根目录 `docker compose up` 只会启动下文的判题节点。

### 调整运行配置

默认启动无需准备文件。需要改参数时，复制一次[本地示例](./config/local.example.json)，以后只编辑 `.local/runtime.json`。

```bash
mkdir -p .local
cp -n config/local.example.json .local/runtime.json
python3 scripts/runtime_config.py check
python3 scripts/runtime_config.py show
./start.command
```

将 `server.CHERRY_CUSTOM_RUN_ENABLED` 设为 `false` 可关闭自测，将 `judge.parallelism` 设为 `4` 可让 Go 节点同时执行 4 个任务。
保存后重新启动，仅运行参数变化时会复用构建结果和数据卷。要换 Web 端口，在 `server` 里填写 `CHERRY_WEB_PORT`，成功后工作区会记住新地址。
一键模式忽略根目录 `.env`，用 `./start.command --config 环境文件.json` 可单次选用其他配置。以命令输出的地址为准。

分开开发时使用 `scripts/dev-server.sh`、`scripts/dev-judge.sh` 和 `scripts/dev-web.sh`，三者读取同一份文件。
原生 Linux 判题机从[多节点示例](./config/linux.example.json)开始，按节点生成安装审核材料。
详见[环境配置规则与完整字段](./docs/protocols/runtime-config.md)。**口令、节点控制令牌和模型密钥都不写进环境 JSON。**

### 可选功能与其他启动方式

在后台 **AI 助手 → 设置模型** 中填写支持 OpenAI Responses 的公网 HTTPS 地址和 API Key，确认模型名后保存。本人所有 Bot 共用，保存后无需重启。
旧版升级后需在这里重新设置。连接保存在数据库中，主密钥保存在独立的 `agent-keys` 卷，备份与恢复见[服务端配置](./apps/server/CONFIGURATION.md#ai-助手)。
自动出题的模型提案独立使用 `CHERRY_SERVER_AUTHORING_OPENAI_MODEL` 和 `CHERRY_SERVER_AUTHORING_OPENAI_API_KEY`。
开发脚本只将自动出题的模型参数注入单体容器，不写入工作区设置。开发判题节点没有原生 Linux 沙箱，助手执行程序的开关固定关闭。

- 使用本机工具链时，准备 Python 3.10+、JDK 21、[Go](./apps/judge-engine/go.mod)、Node.js 24、npm 和 Docker。
  `python3 scripts/dev.py init` 在本机构建，更新前先执行 `python3 scripts/dev.py stop`。`python3 scripts/dev.py start` 只启动原有快照，源码更新后建议改用 `up`。
  已有可信的本地判题镜像时可在首次 `init` 或 `up` 加 `--judge-image 镜像名`。同时已有 Maven 和 Web 制品时可在 `init` 加 `--built`，单体仍从当前源码编译两个 Go 程序。
- 新库初始没有题目。运行 `python3 scripts/dev.py examples` 会通过管理 API 创建 ACM 和 CORE 两道私有 A+B，
  带 C++ 配置、测试数据和手动限制。希望直接公开时，首次创建使用 `python3 scripts/dev.py examples --publish`。
  公开检查仍生效，重跑会跳过同名标识的题目，已有草稿需在后台公开。
- 浏览器验收另需本机 Node.js 24 和 npm。从 `apps/web` 运行 `npm ci` 和 `npx playwright install --only-shell chromium`，再回到根目录执行
  `python3 scripts/dev.py check`。每次都会在这个工作区新建普通账号和公开题，并保留一次正式提交。
  `check` 和 `examples` 使用本机密码文件，若手动改过管理员密码，需同步更新该文件。
- 仅在全新的一次性工作区，可预装 Chromium 后运行 `python3 scripts/dev.py init --two-admins`。
  它创建一个临时管理员，与初始管理员分别登录，验证并发编辑、过期 ZIP 保护和写入审计，再完成普通账号作答。
  测试退出时撤下临时权限并停用账号。已有工作区仍用 `check` 验证同一管理员的两个会话。

## 用 Docker Compose 启动开发判题节点

单独使用仓库根目录的 `compose.yaml` 只启动开发用的 judge，需 Docker Engine 或 Docker Desktop 与 Compose v2。
完整联调可使用上面的开发命令。单独启动时，按[Java 服务开发说明](./apps/server/README.md#单独运行模块化单体)配置数据库、会话、队列与节点，再按 [Web 开发说明](./apps/web/README.md)启动前端。

judge 按[测试数据协议](./docs/protocols/testdata.md)读取测试数据：每次判题请求带一个测试数据目录的地址。
Compose 把 `CHERRY_TEST_DATA_ROOT` 指定的宿主机目录**按同一个绝对路径**只读挂进 judge 容器，所以题目上记的
本地路径在容器里同样有效。该变量必须设置，没有默认值：

```bash
export CHERRY_TEST_DATA_ROOT=$HOME/cherry-oj-testdata   # 任意绝对路径（放在仓库外）；cherry-server 往这里写测试数据
mkdir -p "$CHERRY_TEST_DATA_ROOT"
docker compose build
docker compose up -d --wait
```

默认运行配置如下。

- judge 暴露在宿主机 `127.0.0.1:5051`。
- `CHERRY_TEST_DATA_ROOT` 只读挂载到 judge；每次判题把用到的测试数据复制到容器内的 `judge-testdata` volume，判完删除。
- 执行层的 blob store 和执行工作区使用 tmpfs，容器停止后自动清空。
- judge 的 JSON 文件日志写入 `engine-logs` volume，并按 UTC 日期拆分；stdout 日志仍然保留。
- 容器使用非 root 用户、只读根文件系统、移除 Linux capabilities。

先准备一份 A+B 测试数据：成对的 `.in`/`.out`，再用 `scripts/testdata_pack.py` 写出 `testdata.json`：

```bash
mkdir -p "$CHERRY_TEST_DATA_ROOT/a-plus-b"
printf '1 2\n' > "$CHERRY_TEST_DATA_ROOT/a-plus-b/1.in";   printf '3\n'  > "$CHERRY_TEST_DATA_ROOT/a-plus-b/1.out"
printf '100 -7\n' > "$CHERRY_TEST_DATA_ROOT/a-plus-b/2.in"; printf '93\n' > "$CHERRY_TEST_DATA_ROOT/a-plus-b/2.out"
python3 scripts/testdata_pack.py "$CHERRY_TEST_DATA_ROOT/a-plus-b"
```

发送一个 A+B 判题请求：

```bash
curl -sS -X POST http://127.0.0.1:5051/judge \
  -H 'Content-Type: application/json' \
  -d '{
    "submissionId":"docker-smoke",
    "problemId":"problem-a-plus-b",
    "testDataLocation":"'"$CHERRY_TEST_DATA_ROOT"'/a-plus-b",
    "languageId":"cpp",
    "source":"#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<\"\\n\";}",
    "limits":{"cpuNs":1000000000,"memoryBytes":268435456}
  }'
```

期望返回 `"verdict":"AC"`，`testcaseResults` 中两个测试点全部为 AC，并带有 `testDataDigest`（这份数据的指纹）。

和本地 Java 服务联调时改用 `scripts/dev-judge.sh`，按环境配置中的 `CHERRY_SERVER_PORT` 向 cherry-server 注册，端口默认取自 `ports.env`。
额外参数原样交给 `docker compose`（如 `scripts/dev-judge.sh down`）。

查看状态和日志：

```bash
docker compose ps
docker compose logs -f judge
```

停止服务：

```bash
docker compose down
```

## 开发判题节点参数

直接运行根 Compose 时可用环境变量或项目根目录的 `.env`。使用环境 JSON 的开发脚本请参考[配置映射](./docs/protocols/runtime-config.md)。

| 变量 | 默认值 | 用途 |
|---|---:|---|
| `CHERRY_TEST_DATA_ROOT` | 无，必须设置 | 宿主机上存放测试数据的绝对路径，按同一路径只读挂载给 judge |
| `JUDGE_BIND_ADDRESS` | `127.0.0.1` | judge 的宿主机监听地址 |
| `JUDGE_PORT` | `5051` | judge 的宿主机端口 |
| `JUDGE_CPUS` | `3.0` | judge 容器 CPU 配额（含执行层运行的用户程序） |
| `JUDGE_MEMORY_LIMIT` | `2560m` | judge 容器总内存上限 |
| `JUDGE_PIDS_LIMIT` | `640` | judge 容器进程数上限 |
| `SANDBOX_PARALLELISM` | `2` | 执行层同时执行的命令数 |
| `SANDBOX_QUEUE_SIZE` | `8` | Go 节点执行队列容量 |
| `SANDBOX_MAX_BLOB_BYTES` | `67108864` | 执行层 store 单个 blob 上限 |
| `SANDBOX_STORE_SIZE` | `256m` | blob store tmpfs 大小 |
| `SANDBOX_WORKSPACE_SIZE` | `1g` | 编译和运行工作区 tmpfs 大小 |
| `ENGINE_LOG_LEVEL` | `INFO` | judge 的 JSON 日志级别 |

标准答案只由判题编排读取，执行层与用户程序接触不到它。

> Compose 的 devhost 后端只适合可信代码的开发与联调。不可信提交只能由受信的原生 Linux 判题节点执行。
> 原生节点通过 sandbox 执行器提供逐任务的 namespace、pivot_root、cgroup 与 seccomp 隔离，业务服务通过后端私网访问节点。
