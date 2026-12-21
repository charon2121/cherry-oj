# Cherry OJ Server

Cherry OJ 的 Java 后端由五个 Spring Boot 服务组成，承载会话与鉴权、题库运营、自测、提交和异步判题。
各服务可独立启动、测试和打包。版本与实测范围见[模块状态](../../docs/status.md)。

如果你想理解 Maven、Spring Boot Starter、WebMVC 和 WebFlux 分别做什么，请看 [`TOOLCHAIN.md`](./TOOLCHAIN.md)。本页只讲怎样运行和验收现有工程。

## 五个服务的职责与默认端口

- `gateway-service`，端口 8080，负责浏览器 API、会话、CSRF 和统一错误响应。
- `user-service`，端口 8081：用户、认证与角色。
- `problem-service`，端口 8082：题目（题面、样例、语言模板，没有版本）和测试数据：按[测试数据协议](../../docs/protocols/testdata.md)
  把上传的 ZIP 写成目录，数据库保存当前地址与限制组，曾公开题目的旧目录按指纹索引。
- `submission-service`，端口 8083：提交记录、不可变 JudgeInput 和判题状态。
- `judging-service`，端口 8084：判题节点注册与租约、限制标定、任务编排，以及与 Go judge 的通信。

这些职责也是模块边界。进程健康不等于产品功能完成，具体能力仍须验证完整调用链。

## 先完成一次全量构建

需要 JDK 21，以及供 Testcontainers 使用的 Docker。项目自带 Maven Wrapper，固定使用 Maven 3.9.16。

```bash
cd apps/server
java -version
./mvnw clean verify
```

第一次运行 Wrapper 会下载 Maven 和项目依赖，需要能访问 Maven Central。构建成功后，五个模块都会完成编译、测试和打包。

Windows PowerShell 使用：

```powershell
cd apps/server
.\mvnw.cmd clean verify
```

## 启动一个服务

需要从空库走完出题和作答时，可从仓库根目录[启动整套开发环境](../../README.md#一键启动本地开发环境)。
服务使用 `dev` 配置启动时不会创建或公开示例题。下文适用于单独启动和调试服务。

上线前的四个业务服务各自从[空库基线](../../docs/database-design.md#9-flyway-落地方案)初始化。
从旧开发版切换时先做一次 `./mvnw clean verify`，为四个服务使用新的空库和隔离的 Kafka、Redis、测试数据目录。
旧库不能原地升级。正常重启不会清库。要验证完整流程，可从仓库根目录运行 `python3 scripts/e2e.py`，
它会在独立环境创建账号、题目和测试数据，需先按下文准备开发判题镜像。

首次按 [配置说明](./CONFIGURATION.md) 填写本地文件后，在 `apps/server` 目录中运行：

```bash
./mvnw -pl gateway-service spring-boot:run
```

另开终端检查健康状态：

```bash
curl -sS http://127.0.0.1:8080/actuator/health
```

期望看到包含 `"status":"UP"` 的 JSON。停止服务时在运行它的终端按 `Ctrl+C`。

端口集中在仓库根目录的 `ports.env`。要按它的端口启动，用 `scripts/dev-server.sh gateway-service`（它先加载 `ports.env` 再启动）；
直接用 `./mvnw` 启动则使用默认端口。`dev-server.sh` 首次运行时还会生成服务之间调用用的身份密钥到
`.local/service-identity/`，不需要手工配任何服务令牌，见[配置说明](./CONFIGURATION.md#服务之间的调用身份)。
用 `-pl` 单独启动某个服务前，先把共享模块装进本地 Maven 仓库一次：
`./mvnw -pl logging-support,identity-token-support,identity-resource-support,http-support,persistence-support,messaging-support -am install -DskipTests`。
judge 用 `scripts/dev-judge.sh` 启动，同样读取 `ports.env`。服务之间的地址、网关的跨域来源都由这些端口推出，只改 `ports.env` 一处即可。

把命令中的模块名替换为 `user-service`、`problem-service`、`submission-service` 或 `judging-service`，即可分别启动其他服务。需要联调全部服务时，应在五个终端中分别启动，避免后台进程的日志和生命周期无人管理。

## 常用命令

### 构建全部模块

```bash
./mvnw clean verify
```

`clean` 先删除旧构建产物，`verify` 会走完编译、测试、打包和验证阶段。这是提交前的主要后端检查。

### 只测试一个模块

```bash
./mvnw -pl problem-service test
```

适合开发中快速反馈。提交前仍应回到根目录执行全量 `verify`，避免只验证到局部模块。

### 打包但跳过测试

```bash
./mvnw package -DskipTests
```

只适合已经单独跑过测试后的本地排查，不是正常验收命令。产物位于各模块的 `target/`。

## 配置在哪里

每个服务的 `src/main/resources/application.yaml` 定义基础服务信息与日志策略：

- `spring.application.name`：服务名。
- `server.port`：本地监听端口。
- `management.endpoints`：开放 `health` 和 `info`，并启用健康探针。
- `logging`：console/file 使用相同 JSON 字段，文件目录由 `CHERRY_LOG_PATH` 覆盖并按 UTC 日期滚动。
- `management.tracing`：HTTP 使用 W3C Trace Context；本地只关联日志，不启用 OTLP 导出。

根目录 `pom.xml` 统一定义 Java 版本、Spring Boot 父工程、Spring Cloud 版本、五个服务和共享的
`logging-support` 模块。服务通过该模块获得 MVC/WebFlux HTTP 完成日志与 Trace 关联，不复制过滤器。
完整字段、传播边界和 Go 对齐规则见 [`../../docs/logging.md`](../../docs/logging.md)。

### 本地配置与容器环境

基础配置不再内置数据库密码或服务秘密。按 [CONFIGURATION.md](./CONFIGURATION.md)
准备本地私有文件；容器通过 Compose 选择非 local Profile 并提供环境变量。
发布 JAR 不包含本地配置；缺少必要凭据不能用开发默认密码启动。

## 产品审核时看什么

后端任务不应只提供“服务启动成功”的截图。产品负责人优先审核：

- 新增了哪个用户或运营能力，对应什么 API 行为。
- 正常、参数错误、无权限、资源不存在和服务异常时分别返回什么。
- 哪些服务和数据参与这条链路，失败后用户能否理解和恢复。
- 是否有可复现的请求示例和验收证据。

Maven 版本、BOM 或构建插件属于技术审核范围；只有它们改变了可部署性、接口行为或故障表现时，才需要上升为产品验收点。

## 常见问题

### `release version 21 not supported`

当前终端使用的不是 JDK 21。先检查 `java -version` 和 `JAVA_HOME`，切换 JDK 后重新运行 Wrapper，不要修改项目的 Java 版本来适配个人电脑。

### 端口已被占用

错误日志会出现 `Port 808x was already in use`。先关闭旧进程，或确认是否已经有同一服务在运行；也可以在 `ports.env` 里换一个端口，再用 `scripts/dev-server.sh` 启动。

### Wrapper 下载失败

确认当前网络能访问 Maven Central。Wrapper 固定下载 Maven 3.9.16，随后 Maven 还会下载 Spring 依赖；离线环境需要提前准备本地仓库。

### 怎样检查 Gateway 的业务接口

`/api` 是接口前缀。要检查 Gateway 与 problem-service 的调用链，可访问 `GET /api/problems`，
并检查响应中的题库数据或错误码。按 `ports.env` 启动时使用其中配置的 Gateway 端口。
完整路径与响应见 [`web-api.openapi.json`](../../contracts/web-api.openapi.json)。

全仓架构与服务边界以 [`AGENTS.md`](../../AGENTS.md) 为准，跨语言请求结构以 [`contracts/`](../../contracts/) 为唯一真源。

## 判题节点与测试数据

本地完整联调需要 MySQL、Redis、Kafka 和五个 Java 服务。正式提交还需启用 submission-service 的
`cherry.submission.accepting`、`cherry.submission.messaging-enabled` 和 judging-service 的 `cherry.formal.enabled`。
启动前将 `CHERRY_TEST_DATA_ROOT` 设为 problem-service 写入数据的绝对路径，使应用和判题节点使用相同地址。
五个 Java 服务启动后，从仓库根运行 `scripts/dev-judge.sh` 启动供可信代码联调用的 devhost 判题节点。
原生隔离节点见 [Linux 安装说明](../../deploy/sandbox-linux/install/README.md)。
Judge 自动注册并续租。注册携带 `JUDGE_NODE_ID`、每次启动新生成的会话号、访问地址、
能判的语言、执行并发数、队列容量和墙钟倍率。`judge.clockRatio` 必须等于 Java 的 `cherry.formal.wall-ratio`。
两端使用相同的
`CHERRY_JUDGE_CONTROL_TOKEN`。根 Compose 默认使用 `local-judge-control-token`，judging-service 需配置对应值。
部署环境使用单独配置的控制令牌。
Compose 的 `judge-testdata` 卷用于节点的临时测试数据副本。
`scripts/dev-judge.sh` 从 `ports.env` 读取 judging-service 端口。自定义注册或节点访问地址时可设置
`JUDGE_CONTROL_PLANE_URL` 和 `JUDGE_ADVERTISE_URL`。
Judge 注册前核对进程内执行层的类型并逐门语言试运行。原生 Linux 部署还会核对部署清单及发布文件摘要。
自检失败会拒绝节点上线。

判题、自测与标定按[可用容量](../../docs/data-model.md#53-可用节点)选择在线节点。judging-service 向 problem-service 按冻结指纹取正式判题数据，标定时取当前
测试数据地址与指纹（使用[服务身份调用令牌](../../docs/protocols/service-identity.md)），
把地址交给节点，节点按[测试数据协议](../../docs/protocols/testdata.md)读取；节点要能读到该地址
（本地路径需挂载同一路径，见 Compose 的 `CHERRY_TEST_DATA_ROOT`）。
限制按「题目 × 限制组 × 语言」记录并绑定数据指纹。私有题换数据后需重新设置或标定。
公开题换数据时管理员核对限制，一次切换到新组，历史标定只沿用数值。详见[运行限制协议](../../docs/protocols/limits.md)。

## 隔离端到端验证

从仓库根目录复现 CI 的 `recovery` 任务。需要 JDK 21、Python 3、Docker Compose 和 OpenSSL。
开发节点使用 devhost，只能运行可信代码。

```bash
(cd apps/server && ./mvnw -B -ntp -DskipTests package)
docker build --target judge -t cherry-oj-judge:recovery apps/judge-engine
python3 scripts/e2e.py --judge-image cherry-oj-judge:recovery
```

默认节点镜像为 `cherry-oj-judge:local`。正常运行时 Compose 会补齐缺少的 MySQL、Redis 和 Kafka 镜像。
加 `--preflight` 可只检查本地镜像、应用包及配置。脚本会另建一套数据库、端口、卷、服务身份和五个 Java 进程。

- 停下 Kafka，等到提交事件实际投递失败再恢复，核对同一提交仅产生一次判题尝试并通过。
- 在排队期间停掉节点，核对三次失败都因没有匹配节点，最终返回 SE。节点恢复后再次提交应得 AC。
- 在首次尝试分配到节点后终止判题进程，核对旧租约过期，后继进程接管同一提交并得到 TLE。
- 在公开题先上传 ZIP 再在线编辑，核对切换前、中、后三批提交使用各自冻结的数据，原提交仍可追溯。

脚本还覆盖 AC、WA、CE、TLE、多语言、覆盖撤销、重新标定、账号隔离和暂停受理。
退出时回收本次创建的服务、卷、私钥和应用包副本，日志与 `evidence.json` 保存在打印的临时目录。
如已构建 Web，可加 `--keep` 保留环境供浏览器验证，在输出目录创建 `stop` 文件即可结束。

## 原生 Linux 判题验证

[Benchmark 工作流](../../.github/workflows/benchmark.yml) 在一次性 Linux 主机上安装原生节点，
用仓库中的 A+B 输入输出重新打包测试数据，再用生产 Java HTTP 客户端核对 AC、WA、CE 与原始清单。
本地已有可访问的原生测试节点时，在 `apps/server` 设置 `CHERRY_REAL_JUDGE_URL` 和
`CHERRY_REAL_JUDGE_TEST_DATA_LOCATION`（节点可读的 A+B 数据目录）。
将 `CHERRY_REAL_JUDGE_MANIFEST` 设为本机对应 `testdata.json` 的绝对路径，可同时核对数据指纹和测试点数。

```bash
./mvnw -B -ntp -pl judging-service -am -Dtest=RealLinuxJudgeIntegrationTests \
  -Dsurefire.failIfNoSpecifiedTests=false test
```

未配置节点地址时 JUnit 会跳过该用例。核对 judging-service 的 Surefire 报告，确认实际执行且没有跳过。


## 配置与本地启动

五服务统一使用 `application.yaml`、`application-local.example.yaml` 和不入库的
`application-local.yaml`。默认 Profile 为 local；首次填写本地文件后，直接运行主类即可，
不配置 VM 参数、Program 参数或环境变量。原 .local/*.properties 和 IDE 参数已移除。
完整配置说明、凭据配对及 Compose 操作见 [CONFIGURATION.md](./CONFIGURATION.md)。
