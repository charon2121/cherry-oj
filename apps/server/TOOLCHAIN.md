# Server 工具链说明

这份文档解释 `apps/server` 中已经实际使用的 Java 构建工具和 Spring 依赖。阅读重点是职责边界：谁负责统一版本、谁负责启动 Web 服务、谁只在测试阶段出现，以及产品审核需要看到什么结果。

## 一次后端改动怎样变成交付物

```text
Java 源码和 application.yaml
        │
Maven Wrapper 启动固定版本的 Maven
        │
根 pom 统一 Java、Spring Boot、Spring Cloud 和模块清单
        │
子模块 Starter 提供 Web、校验、健康检查与测试能力
        │
compile → test → package → verify
        │
各服务 target/ 中的可执行 Spring Boot JAR
```

业务功能由 Java 代码和配置决定；Maven 与插件负责把它稳定地检查、测试和打包。产品负责人通常审核 API 与故障行为，技术负责人审核版本管理和构建链路。

## JDK 21

JDK 是编译和运行 Java 的基础环境。根 `pom.xml` 通过 `java.version` 固定为 21，保证开发机、CI 和部署环境使用同一语言级别。

JDK 不是 Maven 依赖，不能通过 `pom.xml` 自动安装。若本地 JDK 版本错误，构建会在业务测试之前失败。

## Maven Wrapper 与 Maven 3.9.16

`mvnw`、`mvnw.cmd` 和 `.mvn/wrapper/maven-wrapper.properties` 组成 Maven Wrapper。它让开发者运行 `./mvnw` 时自动使用项目固定的 Maven 3.9.16，避免“我的 Maven 能构建、你的不能”。

优先使用 `apps/server/mvnw` 从聚合工程执行命令。各子模块也保留 Wrapper，可用于模块独立场景，但日常验收应从根工程运行，确保五个服务都进入构建。

## 根 `pom.xml` 为什么存在

根 POM 的 `packaging` 是 `pom`，它本身不生成业务服务，主要承担四件事：

- 聚合五个服务与 `logging-support`、`identity-token-support`、`identity-resource-support`、`http-support`、`persistence-support`、`messaging-support` 六个基础库，以及仅参与测试的 `message-contract-tests` 模块。
- 继承 Spring Boot Parent 的通用版本和 Maven 默认配置。
- 用 Spring Cloud BOM 统一 Cloud 组件版本。
- 统一 Java 版本和 Spring Boot 打包插件。

子模块把根工程声明为 `parent`，因此不需要各自重复这些配置。

## Parent、BOM、Dependency 和 Plugin 的区别

### Spring Boot Parent

`spring-boot-starter-parent` 4.1.0 是根 POM 的父工程。它提供经过协调的依赖版本、编译参数和常用插件默认值。它的作用类似“全项目基础配置”，不是一个会被业务代码调用的类库。

### Spring Cloud BOM

`spring-cloud-dependencies` 2025.1.2 通过 `dependencyManagement` 导入。BOM 只管理兼容版本，不会因为被导入就把所有 Spring Cloud 组件装进服务；只有子模块显式声明的 Gateway Starter 才会进入构建。

### Dependency

`dependencies` 中的 Starter 和测试库会进入模块的编译或测试 classpath。Starter 通常会继续带入一组经过验证的传递依赖，因此 POM 不需要逐个列出 Web 服务器、JSON 等底层包。

### Spring Boot Maven Plugin

`spring-boot-maven-plugin` 是构建插件，不是运行时代码。它支持 `spring-boot:run`，并把普通 JAR 重新打包成包含运行依赖、可直接启动的 Spring Boot JAR。

## Gateway 使用的依赖

### `spring-cloud-starter-gateway-server-webflux`

这是浏览器入口 Gateway 的响应式网关能力，负责后续的请求匹配、转发和过滤器链。它基于 WebFlux 的非阻塞模型，适合入口层处理大量短连接与转发。

Gateway 的 browser-facing 路由只承载公开业务 API；每条路由都须明确 URI、拥有服务、
失败语义和权限。统一异常处理将格式错误、校验错误、明确业务错误和未知故障映射为脱敏的 RFC 9457
`application/problem+json`。8080 的 Actuator 健康检查继续服务运维，页面不直接耦合其响应结构。

Gateway 不应同时引入 WebMVC Starter。WebFlux 与 WebMVC 是两套不同的服务器模型，入口层保持 WebFlux，业务服务保持 WebMVC。

在 Apple Silicon 上使用原生 JDK 构建 Gateway 时，Maven 自动激活 `macos-arm64-dns`，补充 Netty 的
`osx-aarch_64` 运行时解析器。版本由 Spring Boot 引入的 Netty BOM 管理。缺少匹配架构的原生库时，
Netty 会记录加载错误并改用系统默认 DNS。此依赖只读取本机解析配置，不需要新增服务凭据或端口。

## 四个业务服务使用的依赖

### `spring-boot-starter-webmvc`

`user-service`、`problem-service`、`submission-service` 和 `judging-service` 使用它建立常规 HTTP API。它提供 Controller、JSON 转换、异常处理和内嵌 Web 服务器等基础能力。

WebMVC 只解决请求进入 Java 服务后的同步 Web 处理，不自动提供数据库、鉴权、消息队列或跨服务通信；
各服务必须按职责显式引入这些能力。

## problem-service 的数据工具

problem-service 单独引入 MyBatis Spring Boot Starter 4.0.1、Flyway、MySQL Connector/J 和测试阶段的
Testcontainers MySQL。Flyway 从 `src/main/resources/db/migration` 加载本服务的 V1 空库基线。
MyBatis 的 XML mapper 负责题库键集分页和详情批量读取；Connector/J 只让该服务连接
`cherry_oj_problem`，不会扩大到其它服务数据库。

Apache Commons Compress 只在 problem-service 内处理私有测试数据 ZIP。它让服务在不解压到
业务目录的前提下识别 symlink/非普通文件，并配合实际流量、解压总量、单文件和压缩比
限额拒绝 ZIP 穿越与解压炸弹。原包在 `CHERRY_TEST_DATA_ROOT` 内私有暂存，校验后写出独立的协议目录。
数据库事务提交当前地址和上传审计，judging-service 通过内部 HTTP 取得地址。

题包导入与导出使用 `com.networknt:json-schema-validator`，在运行时校验 JSON Schema 2020-12。构建时从仓库打包[题包契约](../../contracts/problem-package.schema.json)。文件大小、原始字节指纹、样例序号和跨字段引用由 problem-service 另外核对。

## judging-service 的标定与判题调度

judging-service 独立引入 Spring JDBC、Flyway、MySQL Connector/J 与测试阶段的 Testcontainers MySQL。
构建时从仓库 `contracts/` 打包语言目录到 classpath，统一读取编译阶段声明、CORE 文件名与限制推导参数，
不在 Java 中复制语言静态表；目录缺字段、参数越界或文件名不安全时拒绝启动。
Go 的契约测试校验目录声明与实际编译命令、文件名一致。
它只连接 `cherry_oj_judging`，保存节点与租约、按「题目 × 限制组 × 语言」的标定（带标定时的测试数据指纹）、
判题任务（含每次尝试实际读取的数据指纹）和审计；不读取 problem-service 数据库。

测试数据不再由 Java 推送给节点：problem-service 按[测试数据协议](../../docs/protocols/testdata.md)写成目录，
judging-service 带调用令牌向 problem-service 取地址与指纹，正式判题按冻结指纹读取，标定取当前数据。地址交给任意在线、
声明了该语言的节点，节点自己按地址读取。Java 不创建 Judge 数据目录，也不要求共享 Unix UID；
节点需要能读到该地址（本地路径要挂载同一路径）。

节点上线自行注册，声明节点身份、地址、语言、并发数、队列容量及墙钟倍率。各实例通过判题服务的 MySQL 共享派发租约与故障冷却。默认心跳 10 秒、租约 35 秒；
节点重启换新会话重新注册，不需要重新交付任何数据（测试数据由节点按地址读取）。参数分别为
`JUDGE_HEARTBEAT_INTERVAL` 和 `CHERRY_JUDGE_NODE_LEASE_DURATION`。

控制 token 通过 `CHERRY_JUDGE_CONTROL_TOKEN` 配给两端，本地默认值仅用于本机开发；生产必须显式
提供 token 和数据库连接，节点 advertise URL 必须能被 Java 访问。测试用临时 MySQL 8.4 验证
约束、并发注册、租约边界、标定过期和任务租约；真实五服务 Compose 回归入口为
`scripts/e2e.py`。

## 本地启动默认与生产配置边界

五个服务默认启用 local Profile，从各自资源目录的 application-local.yaml 读取本机私有值。
application-local.example.yaml 提供填写示例，application.yaml 保留公共字段和安全默认值；
无需注入配置用途的启动参数或环境变量。发布 JAR 排除私有配置；测试选择非 local Profile。
详见 [CONFIGURATION.md](./CONFIGURATION.md)。judging 的开发预置现在只保留在测试资源中。

服务之间的调用身份见 [CONFIGURATION.md](./CONFIGURATION.md#服务之间的调用身份)：每个服务一把私钥，
本地由 `scripts/dev-server.sh` 自动生成，不需要手工准备任何令牌或密钥。

`prod` 或 `production` profile 提供生产安全默认值：Gateway Session Cookie 默认启用 `Secure`，必要时仍可由
明确的高优先级部署配置覆盖；
数据库密码没有默认值，必须由部署 Secret 注入；服务私钥只能来自部署环境或本地生成目录，不能打包进 jar。
服务间调用接受 HTTP 或 HTTPS，以适配可信内网和已有反向代理；
基础配置不再包含本地数据库口令。真实密码只写入本机 application-local.yaml 或由部署环境提供，不能进入 Git、JAR、镜像或测试配置。

## 五个服务共有的依赖

### `logging-support`

仓库内共享基础库，统一提供 Spring 原生 JSON 日志、MVC/WebFlux HTTP 完成事件和 W3C Trace 关联。
它只处理日志与传播，不包含业务 DTO、Metrics、远端 exporter 或采集后端；五个服务仍独立打包部署。
日志文件目录通过 `CHERRY_LOG_PATH` 配置，并按 UTC 日期滚动。

### `identity-token-support` 与 `identity-resource-support`

服务之间的调用身份（[服务身份协议](../../docs/protocols/service-identity.md)）。`identity-token-support`
签发与校验调用令牌、加载本服务私钥和公钥目录，不依赖 Web 栈，gateway 与 servlet 服务都用；它的 test-jar
带五个服务各一对仅供测试的密钥和 `TestCallTokens`。`identity-resource-support` 给 servlet 服务提供主安全链：
校验调用令牌、执行本服务声明的 `EndpointPolicies`，业务代码从 `CurrentCall` 取调用方与用户。

### `http-support`

提交服务和判题服务的自测入口共用实际请求字节的限长读取。各服务用自己的 Controller Advice 指定适用入口及上限。
下游 HTTP 读取在接收字节时检查上限，超时覆盖响应头与正文。两个自测入口分别持有并发额度，
执行结束归还额度后才通知调用方。取消已开始的任务时，等待工作线程真正退出再归还。

`ContractDefinition` 通过可选的 `networknt/json-schema-validator` 加载本地 Draft-07 定义。
提交与判题服务显式引入校验器，分别将 `contracts/execution-profile.schema.json` 打入 classpath，
在冻结与接收推导限制时核对原始字段。校验无需网络或运行时语言目录，缺少打包资源或推导依据不完整时拒绝继续。

### `persistence-support`

四个有数据库的服务显式导入 `PersistenceConfiguration`，复用 UTC 时钟、UUIDv7 生成器和 Flyway 初始化。
每个服务使用自己的数据源及 `classpath:db/migration`，独立管理迁移、事务与 SQL。

### `messaging-support`

提交与判题服务复用 Kafka 发送、退避、租约交还和死信摘要。两端分别维护自己的事件结构、消费者、
收件箱去重和发件箱存储。发送超时仍可能送达，消费端必须按事件编号幂等处理。

发送连续失败 20 次后记录 `outbox.dead_lettered` 错误。此后每隔 15 分钟可重投一次，每批至多一条，
成功记录 `outbox.recovered`。消费时发现格式不合法的消息只向 DLT 写安全摘要。
提交服务每分钟核对超过 10 分钟仍未完成的提交，每批最多重投 32 条已确认送达的原请求。
若判题任务已经完成，判题服务只补投原终态事件，并对重复请求保留一分钟的发送间隔。
可按提交编号关联 `submission.reconcile.request` 与 `judging.reconcile.terminal` 日志。

### `spring-boot-starter-actuator`

提供运行状态与运维端点。当前配置只暴露 `/actuator/health` 和 `/actuator/info`，并启用健康探针。它回答“进程是否健康”，不回答“某个产品流程是否正确”。

### `spring-boot-starter-validation`

提供 Bean Validation，使后续 Controller 可以通过注解声明必填、长度和数值范围，并在业务逻辑前拒绝非法输入。仅仅引入依赖不会自动完成 API 校验，DTO 仍需明确约束并测试错误响应。

### `spring-boot-starter-test`

提供 Spring Boot 测试、JUnit 和常用断言、Mock 能力。它的 `scope` 是 `test`，只在测试编译与执行时可用，不会进入生产运行 classpath。

### `message-contract-tests`

测试模块以 test 作用域依赖提交服务和判题服务。两端分别使用临时 MySQL 8.4 的独立数据库。
测试传递真实发件箱事件和冻结输入，覆盖编译错误、矛盾判定、重复与乱序消息、非法消息隔离和丢失结果补投。
Kafka 传输和执行节点由测试替代，两个服务各自的 Kafka 集成测试另用真实 broker。

从聚合目录运行 `./mvnw -pl message-contract-tests -am -Dtest=MessageContractTests -Dsurefire.failIfNoSpecifiedTests=false verify`。
模块将两个服务的原始编译产物和数据库建表脚本放入测试类路径，以便在 Spring Boot 已重新打包后测试。
生产服务之间没有增加运行时依赖。

### Spotless Maven Plugin 与 Palantir Java Format

`spotless-maven-plugin`（3.10.4）在根 `pom.xml` 中对全部模块生效，用 Palantir Java Format（2.102.0，4 空格、120 列）
决定排版。`./mvnw spotless:apply` 改写全部 Java 文件；`spotless:check` 绑定在 `verify` 阶段，没格式化的代码会让
`clean verify` 失败；pre-commit 只检查暂存的 Java 文件。它是构建插件，不进入任何 JAR。

## 当前明确还没有的工具

数据库与资源服务器能力只按服务职责引入：user-service、problem-service 和 judging-service 已拥有各自
MySQL 持久化/Flyway 与 Spring Security，submission-service 在 C++ ACM 首个切片中新增 MyBatis + MySQL/Flyway 与 Kafka，用于冻结输入、幂等请求、Outbox/Inbox 和结果查询。
Kafka 依赖只进入正式消息链所在模块；未引入新的服务注册或可观测性后端。这不是遗漏说明，而是当前实施阶段的真实边界。

当任务需要这些能力时，应单独说明：由哪个服务拥有、解决哪个业务问题、失败策略是什么、怎样测试，以及是否改变跨服务契约。不要因为架构路线图提过某项技术，就提前把依赖装进所有模块。

## Maven 命令分别做什么

- `./mvnw clean verify`：清理旧产物，编译、测试、打包并完成全部验证；提交前主命令。
- `./mvnw test`：编译并执行测试，不生成最终交付包；开发中快速反馈。
- `./mvnw package`：执行测试并生成 JAR，但不会执行 `verify` 之后可能增加的检查。
- `./mvnw -pl problem-service test`：只选择一个模块运行测试。
- `./mvnw -pl gateway-service spring-boot:run`：从源码启动一个服务，适合本地联调。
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

## 提交服务新增配置

submission-service 使用 `spring-boot-starter-kafka` 与 MyBatis 4.0.1，版本由已有 Spring Boot BOM/既有 MyBatis 版本决定；
Flyway 按同仓服务显式初始化，新增迁移不清理既有数据。Testcontainers MySQL/Kafka 仅用于测试。

`CHERRY_SUBMISSION_ACCEPTING` 与 `CHERRY_SUBMISSION_MESSAGING_ENABLED` 默认 false：先配置独立数据库、Kafka
与服务身份密钥，再启用消息处理和新受理；关闭新受理仍允许本人查询和幂等恢复。

数据库通过 `CHERRY_SUBMISSION_DB_URL/USERNAME/PASSWORD` 注入，Kafka 使用 `CHERRY_KAFKA_BOOTSTRAP_SERVERS`，
两个 topic 可由 `CHERRY_JUDGE_REQUESTS_TOPIC` 与 `CHERRY_JUDGE_LIFECYCLE_TOPIC` 隔离。
Outbox 失败保留并重试；Inbox 与结果原子更新。非法 lifecycle 仅将 topic/partition/offset 的安全定位信息写入 DLT，
不转发原始不可信正文。数据库临时失败不采用默认有限重试后丢弃。
