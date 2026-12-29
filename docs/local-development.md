# 本地开发指南

在仓库根目录使用 [Compose](../compose.yaml) 启动完整网站。需要示例题或浏览器验收时，使用[开发脚本工作区](#启停与示例题)。只调试判题接口时，见[单独启动判题节点](#用-docker-compose-启动开发判题节点)。

> [!WARNING]
> 本地环境均使用没有沙箱隔离的 devhost，只能运行可信代码。接收不可信提交前，请在原生 Linux 上[安装隔离的判题节点](../deploy/sandbox-linux/install/README.md)，通过后端私网接入。

## 从本地源码启动

使用本机 Docker Desktop，或支持 BuildKit、`additional_contexts` 和 `pull_policy: build` 的 Docker Engine 与 Compose 插件。首次构建需要联网，无需在宿主机安装 Python、Java、Go、Node.js 或准备配置文件。

```sh
docker compose up -d --wait
```

默认打开 [Cherry OJ](http://cherry-local.localhost:5174/)。请用站点的实际地址登录，浏览器按主机名区分 Cookie。新站账号为 `admin`，首次登录后修改密码。下列第二条命令会显示初始密码，请勿分享输出。

```sh
docker compose exec -T server printenv CHERRY_WEB_ORIGIN
docker compose exec -T server cat /state/admin-password
```

| 操作 | 命令 |
| --- | --- |
| 修改源码后更新、停机后启动 | `docker compose up -d --wait` |
| 查看状态 | `docker compose ps -a` |
| 查看应用日志 | `docker compose logs -f server judge web` |
| 停止并保留数据 | `docker compose down` |

Compose 复用 Docker 构建缓存。首次启动由 `setup` 初始化随机凭据和存储，正常结束为 `Exited (0)`。Web、单体、判题、MySQL、Redis 和 RabbitMQ 共六个服务常驻。仅 Web 绑定本机回环地址。

### 调整根 Compose 配置

根目录的 `.env` 只需写想覆盖的项。省略的项使用各服务默认值，恢复默认时请删除或注释整行，终端里已导出的同名变量优先。首次配置可执行 `cp -n .env.example .env`。已有文件请保留，尤其是迁移时写入的站点和节点编号。

例如，以下三行可将 Web 改到 15174 端口，同时调整判题并发和队列容量。

```dotenv
DEV_PORT=15174
JUDGE_PARALLELISM=3
JUDGE_QUEUE_SIZE=12
```

保存后执行 `docker compose config --quiet` 检查解析，再用 `docker compose up -d --wait` 应用。Compose 检查文件能否解析，应用启动时会继续检查业务参数。有 Python 时可先运行 `python3 scripts/runtime_config.py check`，它还会拦截未知键、重复配置、混用环境和超限值。

- **站点和节点**默认随项目名 `cherry-local` 派生。迁移后如需保留旧主机名，把 `DEV_PORT` 写在 `DEV_ORIGIN=http://原主机名:${DEV_PORT:-5174}` 前面，并保留 `CHERRY_OJ_JUDGE_NODE_ID`。
- **账号与任务**可调整登录有效期、登录频率、自测和三类任务的消费并发。设置 `CHERRY_SUBMISSION_ACCEPTING=false` 暂停接收新提交，已入队的任务继续执行。Spring 可选项已在[示例](../.env.example)中注明默认值，去掉行首的 `#` 即可覆盖。
- **测试数据**可调低 ZIP、展开、单文件、文件数、压缩比和题包上限。上传请求还包含表单开销，须大于 ZIP 上限。
- **判题资源**包括语言、心跳、并发、队列、CPU、内存、进程数和临时存储。临时文件也占用容器内存。配额不会改变单次执行上限。健康检查和停机宽限时间可按需调整，完整变量见 `.env.example`。
- **本机边界**保持不变。服务间的地址、卷挂载和 devhost 执行模式由 Compose 管理。不要把密码、令牌或模型密钥放进 `.env`。

**不要运行 `docker compose down -v`。** 这会删除包括数据库、测试数据、模型主密钥及上传文件在内的数据卷。备份时停机并一起保存本项目的所有卷，尤其是 `mysql-data`、`assets` 和 `state`。更换项目名会选择另一组卷。

### 已有开发脚本工作区

根 Compose、开发脚本和预构建发行版使用各自的卷。已有脚本工作区须先停写、备份并迁移，直接运行根 Compose 不会导入旧数据。两个工作区默认都使用 5174，不能同时占用该端口。

如果切换时保留了原工作区和快照，回退前先执行 `docker compose down`，再运行 `python3 scripts/dev.py start`。恢复使用新环境时，先运行 `python3 scripts/dev.py stop`，再执行根 Compose 启动命令。两套环境的后续写入不会自动同步。

## 启停与示例题

以下命令只管理开发脚本工作区。准备 Python 3.9+ 和 Docker Desktop，Linux 也可使用 Docker Engine、BuildKit 和支持 `!reset` 的 Compose。请使用本机 Docker 的 Unix 套接字。首次构建需联网，Docker 提供 Java 21、Go 和 Node.js 26。

| 命令 | 用途 |
| --- | --- |
| `python3 scripts/dev.py up` | 构建并启动完整环境，输出专属的 `.localhost` 地址 |
| `python3 scripts/dev.py status` | 查看服务状态和地址 |
| `python3 scripts/dev.py examples` | 创建 ACM 和 CORE 两道私有 C++ 示例题 |
| `python3 scripts/dev.py stop` | 停止服务，保留账号、题目、文件和提交记录 |

- macOS 可运行 `python3 scripts/dev.py up --open` 自动启动 Docker Desktop 和应用，服务就绪后打开浏览器。
- Web 端口由 `DEV_PORT` 指定，默认 5174。未设置时也可以用 `python3 scripts/dev.py up --port 15174` 初始化。
- 初始管理员为 `admin`，密码在 `.local/dev/admin-password`。请勿分享或提交 `.local/dev`。
- 新库没有题目。首次创建时用 `python3 scripts/dev.py examples --publish` 可在通过公开检查后直接公开。重跑会跳过同标识的题目，已有草稿需手动公开。

## 服务与构建

开发脚本组合 [判题配置](../scripts/compose.judge.yaml) 和 [单体配置](../scripts/compose.monolith.yaml)，启动 Web（Nginx）、Java 单体、Go 判题节点、MySQL 8.4、Redis 和 RabbitMQ 4.2。
首次自动建库并创建管理员。启动时检查判题节点注册、题库响应和各任务队列的订阅。

再次启动时沿用原有配置、地址与数据卷。源码未变时复用构建结果，已运行时检查就绪状态。
原有单体工作区首次使用、构建文件不全或源码变化时先用 Docker 重新构建。构建成功后才短暂停止并更新应用，启动时自动执行数据库迁移。
构建失败可修复后重试同一命令。若提示缺少原有配置或数据卷，请检查 Docker 上下文和备份。

## 调整运行配置

开发脚本与根 Compose 共用一份 `.env`。旧版 JSON 中启用过的覆盖项需按[映射表](./protocols/runtime-config.md)移到环境文件。不要覆盖已有的站点和卷名。

```bash
python3 scripts/runtime_config.py check
python3 scripts/runtime_config.py show
python3 scripts/dev.py up
```

仅参数变化时复用构建结果和数据卷。改变 `DEV_PORT` 后用 `up` 应用，成功后工作区会记住新地址。脚本工作区有独立身份，不继承根 Compose 的项目名、站点、节点编号和卷名。
用 `python3 scripts/dev.py up --config .local/trial.env` 可以只选用指定的环境文件。分开开发的 `scripts/dev-server.sh`、`scripts/dev-judge.sh` 和 `scripts/dev-web.sh` 也接受同一个 `--config`，也可以在终端一次设置 `CHERRY_CONFIG` 为绝对路径。

原生 Linux 判题机从[多节点示例](../config/linux.env.example)开始，按节点生成安装审核材料。**口令、节点令牌和模型密钥始终单独提供。**

## 连接模型

管理员可在「管理中心 → AI 助手」中维护多个模型连接。连接和密钥的备份与恢复见[服务端配置](../apps/server/CONFIGURATION.md#ai-助手)。本地开发环境固定关闭助手执行程序的能力。

自动出题的模型提案独立使用 `CHERRY_SERVER_AUTHORING_OPENAI_MODEL` 和 `CHERRY_SERVER_AUTHORING_OPENAI_API_KEY`。
开发脚本只将自动出题的模型参数注入单体容器，不写入工作区设置。

## 本机工具链与浏览器验收

- 使用本机工具链时，准备 Python 3.10+、JDK 21、[Go](../apps/judge-engine/go.mod)、Node.js 26、npm 和 Docker。仅开发和测试 Web 时也可以使用 [Node.js 24](../apps/web/README.md#先把页面跑起来)。
  `python3 scripts/dev.py init` 在本机构建，更新前先执行 `python3 scripts/dev.py stop`。`python3 scripts/dev.py start` 只启动原有快照，源码更新后建议改用 `up`。
  已有可信的本地判题镜像时可在首次 `init` 或 `up` 加 `--judge-image 镜像名`。同时已有 Maven 和 Web 制品时可在 `init` 加 `--built`，单体仍从当前源码编译两个 Go 程序。
- 浏览器验收使用本机 Node.js 26 和 npm。从 `apps/web` 运行 `npm ci` 和 `npx playwright install --only-shell chromium`，再回到根目录执行
  `python3 scripts/dev.py check`。每次都会在这个工作区新建普通账号和公开题，并保留一次正式提交。
  `check` 和 `examples` 使用本机密码文件，若手动改过管理员密码，需同步更新该文件。
- 仅在全新的一次性工作区，可预装 Chromium 后运行 `python3 scripts/dev.py init --two-admins`。
  它创建一个临时管理员，与初始管理员分别登录，验证并发编辑、过期 ZIP 保护和写入审计，再完成普通账号作答。
  测试退出时撤下临时权限并停用账号。已有工作区仍用 `check` 验证同一管理员的两个会话。

## 用 Docker Compose 启动开发判题节点

独立判题使用 [scripts/compose.judge.yaml](../scripts/compose.judge.yaml)。单独启动时，按[Java 服务开发说明](../apps/server/README.md#单独运行模块化单体)配置数据库、会话、队列与节点，再按 [Web 开发说明](../apps/web/README.md)启动前端。

judge 按[测试数据协议](./protocols/testdata.md)读取测试数据。每次判题请求带一个测试数据目录的地址。
Compose 把 `CHERRY_TEST_DATA_ROOT` 指定的宿主机目录**按同一个绝对路径**只读挂进 judge 容器，所以题目上记的
本地路径在容器里同样有效。该变量必须设置，没有默认值。

```bash
export CHERRY_TEST_DATA_ROOT=$HOME/cherry-oj-testdata   # cherry-server 将测试数据写入仓库外的绝对路径
mkdir -p "$CHERRY_TEST_DATA_ROOT"
docker compose -p cherry-oj-engine --project-directory . -f scripts/compose.judge.yaml up -d --build --wait
```

默认运行配置如下。

- judge 暴露在宿主机 `127.0.0.1:5051`。
- `CHERRY_TEST_DATA_ROOT` 只读挂载到 judge。每次判题把用到的测试数据复制到容器内的 `judge-testdata` volume，判完删除。
- 执行层的 blob store 和执行工作区使用 tmpfs，容器停止后自动清空。
- judge 的 JSON 文件日志写入 `engine-logs` volume，并按 UTC 日期拆分。stdout 日志仍然保留。
- 容器使用非 root 用户、只读根文件系统、移除 Linux capabilities。

先准备一份 A+B 测试数据。将 `.in` 和 `.out` 文件配对，再用 `scripts/testdata_pack.py` 写出 `testdata.json`。

```bash
mkdir -p "$CHERRY_TEST_DATA_ROOT/a-plus-b"
printf '1 2\n' > "$CHERRY_TEST_DATA_ROOT/a-plus-b/1.in";   printf '3\n'  > "$CHERRY_TEST_DATA_ROOT/a-plus-b/1.out"
printf '100 -7\n' > "$CHERRY_TEST_DATA_ROOT/a-plus-b/2.in"; printf '93\n' > "$CHERRY_TEST_DATA_ROOT/a-plus-b/2.out"
python3 scripts/testdata_pack.py "$CHERRY_TEST_DATA_ROOT/a-plus-b"
```

发送一个 A+B 判题请求。若修改过 `JUDGE_PORT`，把以下地址的 5051 换成实际端口。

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

和本地 Java 服务联调时改用 `scripts/dev-judge.sh`，按环境配置中的 `CHERRY_SERVER_PORT` 向 cherry-server 注册，默认端口为 9080。
额外参数原样交给 `docker compose`（如 `scripts/dev-judge.sh down`）。

查看状态和日志。

```bash
docker compose -p cherry-oj-engine --project-directory . -f scripts/compose.judge.yaml ps
docker compose -p cherry-oj-engine --project-directory . -f scripts/compose.judge.yaml logs -f judge
```

停止服务。

```bash
docker compose -p cherry-oj-engine --project-directory . -f scripts/compose.judge.yaml down
```

### 开发判题节点参数

独立节点沿用[根目录配置](../.env.example)里的判题端口、资源、日志、心跳、语言、并发和队列。上面的独立 Compose 命令另需从终端设置 `CHERRY_TEST_DATA_ROOT`，提供与 Java 相同的绝对路径。使用 `scripts/dev-judge.sh` 时可只提供 `CHERRY_SERVER_TEST_DATA_ROOT`。节点仅发布到 `127.0.0.1`，单个临时文件仍限 64 MiB。
`JUDGE_NODE_ID` 和 `JUDGE_TESTDATA_VOLUME` 只选择独立判题容器的身份与卷，根 Compose 使用自己的节点和数据卷。

标准答案只由判题编排读取，执行层与用户程序接触不到它。

## 相关文档

- [Web 开发](../apps/web/README.md) · [Web 工具链](../apps/web/TOOLCHAIN.md) · [Java 服务](../apps/server/README.md) · [Java 工具链](../apps/server/TOOLCHAIN.md) · [Go 判题引擎](../apps/judge-engine/README.md)
- [自动验题](./protocols/problem-authoring.md) · [运行限制标定](./protocols/limits.md) · [应用发布](../deploy/app/README.md)
