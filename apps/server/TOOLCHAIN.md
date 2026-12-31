# Server 工具链说明

这份文档解释 `apps/server` 中已经实际使用的 Java 构建工具和 Spring 依赖。阅读重点是职责边界：谁负责统一版本、谁负责启动 Web 服务、谁只在测试阶段出现，以及产品审核需要看到什么结果。

## 一次后端改动怎样变成交付物

```text
Java 源码和 application.yaml
        │
Maven Wrapper 启动固定版本的 Maven
        │
根 pom 统一 Java、Spring Boot 和模块清单
        │
cherry-server 通过 Starter 装配 Web、校验、数据访问和健康检查
        │
compile → test → package → verify
        │
cherry-server/target/ 中的可执行 Spring Boot JAR
```

业务功能由 Java 代码和配置决定；Maven 与插件负责把它稳定地检查、测试和打包。产品负责人通常审核 API 与故障行为，技术负责人审核版本管理和构建链路。

## JDK 21

JDK 是编译和运行 Java 的基础环境。根 `pom.xml` 通过 `java.version` 固定为 21，保证开发机、CI 和部署环境使用同一语言级别。

JDK 不是 Maven 依赖，不能通过 `pom.xml` 自动安装。若本地 JDK 版本错误，构建会在业务测试之前失败。

## Maven Wrapper 与 Maven 3.9.16

`mvnw`、`mvnw.cmd` 和 `.mvn/wrapper/maven-wrapper.properties` 组成 Maven Wrapper。它让开发者运行 `./mvnw` 时自动使用项目固定的 Maven 3.9.16，避免“我的 Maven 能构建、你的不能”。

优先使用 `apps/server/mvnw` 从聚合工程执行命令。日常验收应从根工程运行，确保应用与各模块都进入构建。

## 根 `pom.xml` 为什么存在

聚合八个子模块，包括一个应用、五个业务模块、任务基础设施和公共库。根 POM 使用 Spring Boot Parent 4.1.0 管理依赖版本与构建默认值。
普通库通过 Maven 依赖引入，只有应用入口需要打包成 Spring Boot 可执行 JAR。

## 模块化单体的构建边界

- `cherry-server` 使用 Spring MVC、Security、Session Redis 和 Actuator 提供 Web 入口、会话与健康检查。
  [节点入口](cherry-server/src/main/java/com/cherryoj/server/nodes/JudgeNodeModule.java)使用独立的控制令牌鉴权，按配置启用注册和心跳。
  应用入口解析 Servlet 请求和文件上传，将[业务失败原因映射到 HTTP 状态码](cherry-server/src/main/java/com/cherryoj/server/web/api/HttpFailures.java)。
  Web 入口注册 Servlet 完成日志过滤器，通过 OpenTelemetry 关联追踪信息。离线初始化不加载该过滤器。
  自测和提交的[请求正文上限](cherry-server/src/main/java/com/cherryoj/server/web/ExecutionBodyLimit.java)根据契约中的源码和输入上限计算。
  Flyway 按 V1 账号、V2 题目、V3 运行限制、V4 提交与判题、V5 任务通知、V6 AI 助手、V7 个人模型连接、V8 私有文件、
  V9 联系人、V10 模型目录、V11 公开题面修改记录、V12 Bot 执行策略、V13 Bot 启停、V14 对话与工作区、V15 仅发布范围、V16 出题工作恢复状态、V17 独立数据验证、V18 助手条件等待、V19 模型用量明细的顺序建库。各次迁移对已有数据的影响见[物理模型](../../docs/database-design.md#模块化单体的目标库)。
- `account-module` 管理密码、登录会话、账号与离线初始化。
- `problem-module` 负责题目、测试数据、题包、出题任务及候选，以及助手的公开题面修改记录与撤销。Commons Compress 用于按条校验 ZIP，限制解压规模。
- `judging-module` 负责节点租约、容量、限制、标定、就绪、自测和正式判题。
- `submission-module` 管理提交、幂等、冻结输入和读模型。
- `agent-module` 管理个人模型目录、Bot、对话、任务、产物、记忆和触发器，核对执行策略和工具授权，按 JSON Schema 校验工具参数。
  私有题测试点工具的嵌套参数由 `scripts/generate_contracts.py` 从 Web 契约提取到 `cherry-server` 的 `agent-testdata.generated.json`，模型与服务端校验使用同一份定义。
  工作协调、环境查询、条件等待、语言配置、驱动验证、设置限制和发布工具共用从 Web 契约生成的 `agent-module` 资源 `agent-work.generated.json`。
  模型请求使用 Spring Boot BOM 管理的 Apache HttpClient 5，专用 DNS 解析器将核验过的地址直接交给连接器，保留 TLS 主机名校验。
  关闭重定向、自动重试、Cookie、请求头与报文调试日志。API Key 通过 JDK 的 AES-GCM 加密，主密钥单独保管。
- `task-support` 在 Spring 事务完成后按事件编号异步核实 Outbox 记录，使用 RabbitMQ 的确认与订阅推送。
- `common` 提供共享契约、业务失败类型、JSON 解析规则、文本与字段校验、UUIDv7 和 JDK HTTP 响应限长读取。
  [独立测试](common/src/test/java/com/cherryoj/CommonClasspathTests.java)检查契约在没有 Spring、Servlet、Tomcat、Flyway、Redis 和 RabbitMQ 的环境下可用。

仅供单个模块使用的工具留在调用方。例如自测并发控制和发往判题节点的请求构造都在 `judging-module`。
五个业务模块各自声明所需的 Spring、MyBatis、校验和测试库，独立管理自己的数据映射。
Spring Boot Starter 和 MyBatis Starter 集中在应用入口。业务模块无需 Servlet、MVC、Tomcat 或会话鉴权库即可编译和测试。
账号模块使用独立的 `spring-security-crypto` 处理密码。

题目、提交与判题之间共用的 Java 数据类型放在 [contract.judging](common/src/main/java/com/cherryoj/contract/judging)。
同进程传递题目快照、执行配置和冻结输入时复用这些类型。持久化记录、Go 节点的原始响应与浏览器视图仍由各自边界定义。
新增共享字段前先核对 `contracts/`，不把业务服务、Mapper 或 Spring 配置引入 `common`。

运行所需的凭据与开关见[配置说明](./CONFIGURATION.md)。验证依赖包括 JUnit、Mockito 和 Testcontainers。

### 契约资源与模块测试

运行时的 JSON 由 Maven 从仓库 [contracts](../../contracts/) 原样打包，统一从类路径的 `contracts/` 读取。
每份资源只由一个模块提供，`cherry-server` 负责组装并校验最终类路径。

| 提供模块 | 资源 | 使用场景 |
| --- | --- | --- |
| `common` | `execution-profile.schema.json`、`languages.json` | 提交与判题校验限制推导依据，判题和出题读取同一份语言目录 |
| `problem-module` | `problem-package.schema.json` | 题包导入导出校验 |
| `task-support` | `task-message.schema.json` | 任务路由、报文解析与校验 |
| `cherry-server` | `runtime-config.schema.json` | 启动前校验环境配置 v2 的 Spring 生效值 |

父 POM 管理 `json-schema-validator` 的版本。直接调用校验库的四个模块各自声明依赖。
`common` 的契约校验需要该库，提交与判题模块通过它获得运行依赖。

从仓库根目录运行 `python3 scripts/generate_contracts.py --check` 核对生成内容。
共享枚举和上限由 `common` 提供，账号角色与状态属于 `account-module`，题目与运行限制的 Web 写入类型属于 `problem-module`。
迁移时同步修改生成路径和 Java 包名。生成器会列出仍带有其标记的旧 Java 文件，需核对后手动清理。

### 测试归属与独立验证

业务测试放在被测模块的 `src/test/java`，包名与被测代码一致。测试专用的样例数据随测试放在同模块的 `src/test/resources`。

| 模块 | Java 根包 | 独立验证内容 |
|---|---|---|
| `account-module` | `com.cherryoj.account` | 认证、账号规则、密码和会话 |
| `problem-module` | `com.cherryoj.problem` | 题目契约、公开检查、出题、题包与文件存储 |
| `judging-module` | `com.cherryoj.judging` | 限制、节点路由、判题、编译诊断和自测 |
| `submission-module` | `com.cherryoj.submission` | 提交契约、源码组装和冻结前校验 |

从 `apps/server` 执行以下命令可独立验证应用入口以外的六个模块，包括 `common` 和 `task-support`。
也可将 `-pl` 后的列表换成单个模块名。测试读取仓库中的 `contracts/` 和[题包协议示例](../../docs/protocols/problem-package.md)，
通过本机回环地址模拟模型服务和判题节点，无需外部凭据或 Docker。

```sh
./mvnw -pl account-module,submission-module,judging-module,problem-module,task-support -am clean verify
```

依赖完整应用、实际数据库或消息队列的集成测试放在 `cherry-server`。完整的 `./mvnw clean verify` 还会检查组装后的每份资源只有一份且与仓库原文一致，并验证跨模块事务和任务恢复。
真实 Go 节点和跨实例题包重建也由 `cherry-server` 集成测试覆盖，需单独提供运行环境。Benchmark 会检查两项测试均执行且没有跳过。

[CI 同款构建](./README.md#先完成一次全量构建)要求每个子模块都有测试。Maven 为各模块分别导出运行类路径，
[打包测试](./scripts/modules_test.py)据此检查模块间的依赖方向和 Web、数据库迁移、消息客户端的归属。
它还会打开可执行 JAR，逐一比对本轮构建的模块包和迁移脚本，检查重复的项目类、契约资源及私有配置。

### 单体任务通知测试

`cherry-server` 的[任务通知测试](../../docs/protocols/task-messages.md)用 Testcontainers 启动
`rabbitmq:4.2-alpine` 和 MySQL 8.4。测试使用随机主机端口和容器内账号，由 Flyway 直接执行单体的数据库迁移。
Spring 事务同步机制负责提交和回滚通知，`com.rabbitmq:amqp-client` 用于确认、退回和订阅推送。

从聚合目录可单独运行任务通知测试。

```sh
./mvnw -pl cherry-server -am -Dtest=TaskMessageTests,TaskOutboxTests,TaskDeliveryTests,RabbitDeliveryTests -Dsurefire.failIfNoSpecifiedTests=false clean verify
```

### Spotless Maven Plugin 与 Palantir Java Format

`spotless-maven-plugin`（3.10.4）在根 `pom.xml` 中对全部模块生效，用 Palantir Java Format（2.102.0，4 空格、120 列）
决定排版。`./mvnw spotless:apply` 改写全部 Java 文件；`spotless:check` 绑定在 `verify` 阶段，没格式化的代码会让
`clean verify` 失败；pre-commit 只检查暂存的 Java 文件。它是构建插件，不进入任何 JAR。

## Maven 命令分别做什么

- `./mvnw clean verify`：清理旧产物，编译、测试、打包并完成全部验证；提交前主命令。
- `./mvnw test`：编译并执行测试，不生成最终交付包；开发中快速反馈。
- `./mvnw package`：执行测试并生成 JAR，但不会执行 `verify` 之后可能增加的检查。
- `./mvnw -pl problem-module -am test`：只选择一个模块运行测试。
- `./mvnw dependency:tree`：查看直接和传递依赖，用于排查版本来源，不是日常验收命令。
- `./mvnw spotless:apply`：按 Palantir 格式改写全部 Java 文件；`./mvnw spotless:check` 只检查不改。

`-DskipTests` 会跳过测试执行，应只用于明确的本地排查。它不能作为任务完成证据。

## 产品经理怎样审核后端工具变更

看到“新增 Starter”或“升级 Spring”时，可以要求任务把技术语言翻译成下面这些结果：

- 它支撑哪条用户、运营或部署能力。
- 会改变哪个服务、接口或错误表现。
- 是线上运行依赖、测试依赖，还是只影响构建。
- 是否扩大服务的数据权限或网络边界。
- 用什么请求、测试或部署检查证明变更有效。

如果只是无行为变化的补丁版本升级，产品负责人不必审核每个传递依赖；技术负责人需要给出全量 `verify` 和兼容性证据。如果升级改变接口、鉴权、路由或故障恢复，才进入产品验收。

## 新增、升级或删除依赖前

1. 先确认依赖应放在根 POM、`dependencyManagement`，还是某一个子模块。
2. 避免把一个服务的数据库、业务实体或客户端共享给其他服务。
3. 判断它是直接依赖、版本 BOM、构建插件还是测试依赖，不要混放。
4. 记录配置入口、运行时权限、故障方式和可观测信号。
5. 为业务行为补测试，从 `apps/server` 运行 `./mvnw clean verify`。
6. 同步更新本说明；涉及跨语言 DTO 时，同时核对 `contracts/`，不能在 Java 侧另造字段。
