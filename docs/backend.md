# Cherry OJ 后端技术栈与架构基线

> 本文记录已经确认的后端技术选型和工程基线。验证与发布情况见[模块状态](./status.md)。
> 服务拓扑和数据所有权已与 [architecture.md](./architecture.md)、[data-model.md](./data-model.md)
> 统一；三者发生偏差时必须先更新设计，不允许实现自行选择其中一套。

## 1. 设计目标

Cherry OJ 是学习型项目，后端直接采用微服务，不以单体作为最终形态。拆分的目的不是追求服务数量，
而是完整实践服务边界、独立数据所有权、身份传递、异步消息、幂等消费、故障恢复和可观测性。

落地遵循以下原则：

- 服务按业务能力拆分，不按 Controller、Service、DAO 等技术层拆分。
- 每个服务只写自己的数据库；跨服务不连表、不共享 Mapper、不直接访问对方数据库。
- 用户请求优先走同步 HTTP，跨事务状态推进走 Kafka 事件。
- 不承诺分布式“恰好一次”；采用至少一次投递，并通过 Outbox、Inbox 和条件更新保证业务正确。
- 数据库事务必须短小，事务内不执行长时间 HTTP、Kafka 发送或判题。
- 跨服务与跨语言的共享 DTO 继续以 `contracts/*.json` 为唯一真源。

## 2. 总体技术栈

### 2.1 Java 业务后端

- **Java 21 LTS**：业务微服务的运行时与语言版本。该版本在 Spring Boot 4.1 的支持范围内，
  同时兼容当前开发使用的 IntelliJ IDEA；父 POM、IDE Project SDK、Maven Runner 和部署环境统一为 21。
- **Spring Boot 4.1**：服务基础框架、配置、Web、数据访问和生产能力。
- **Spring Cloud 2025.1.2**：Gateway、服务间调用及微服务基础设施的统一版本基线。
- **Spring MVC**：user、problem、submission、judging 四个业务服务的 HTTP 栈。
- **Spring Cloud Gateway / WebFlux**：只用于 gateway-service；不把响应式编程扩散到普通业务服务。
- **Maven**：Java 服务统一构建工具。每个服务可独立构建、测试和生成容器镜像。
- **Jakarta Validation**：HTTP DTO 的结构校验；业务不变量仍由应用层显式检查。

版本统一放在父 POM / BOM 中管理，子服务不得分别声明 Spring 组件版本。稳定正式版优先，
主链路不使用 alpha、beta 或 RC 依赖。

### 2.2 Go 判题后端

- **Go 1.26.3**：`apps/judge-engine` 当前模块版本。
- Go module 产出一个进程 **judge**：判题编排负责编译、逐测试点运行、checker 和 verdict 汇总；
  进程内的**执行层**只负责执行命令以及返回时间、内存、退出状态和输出，不理解题目与 verdict。
- 两者是同一进程里的两个包，边界由包级依赖检查守住，共享 Go 内部契约类型。
- 隔离由每次执行调用一次的 setuid-root C 执行器（`apps/sandbox`）完成，基础为 namespace、cgroup v2；
  本地开发可使用零隔离的 devhost 后端。

Go 侧继续保持标准库优先。目前外部运行时依赖只有 `gopkg.in/yaml.v3`，用于配置解析。

### 2.3 基础设施

- **MySQL 8.4 LTS**：业务数据的唯一关系型数据库。
- **Redis**：Gateway 登录 Session 等短生命周期共享状态；不作为业务事实的真源。
- **Apache Kafka**：提交判题等跨服务异步事件。
- **Docker / Docker Compose**：本地开发与多服务联调。
- **Linux + cgroup v2**：生产判题环境；特权只在 sandbox 每次执行调用的 setuid-root 执行器（`apps/sandbox`）里，没有常驻的特权服务。

## 3. 微服务边界

业务后端由五个 Java 服务组成。Go judge 包含判题编排和进程内执行层，原生 Linux 使用 C sandbox 执行器。

### 3.1 gateway-service

职责：

- 浏览器访问后端的唯一入口，提供 BFF 边界。
- 路由、统一 REST 成功/错误格式、公开 request ID 与内部 trace 关联、基础限流和跨域处理。
- 接收登录、退出、改密和管理员账号管理请求。账号与认证由 user-service 管理。
- 登录成功后持有浏览器 Session；代表用户调用下游时，用自己的私钥签发调用令牌并带上用户。
- 隐藏内部微服务拓扑；前端不直接访问任何内部服务。

技术：Spring Cloud Gateway、WebFlux、Spring Security、Spring Session Redis。

### 3.2 user-service

职责：

- 提供管理员开通账号、账号状态管理、登录、退出和改密能力。首个管理员由离线命令初始化。
- 持有用户、密码摘要、角色、权限以及登录会话的唯一真源。
- 校验账号密码，向 Gateway 返回认证结果与 `sessionId`，并提供会话的核对与吊销。
- 不签发任何令牌：服务之间的调用身份由各服务自己的密钥证明（见 §4.3）。
- 不接入外部身份提供商，不依赖第三方用户系统，也不提供社交账号登录。

技术：Spring MVC、Spring Security 7、MyBatis、MySQL、Flyway。

### 3.3 problem-service

职责：

- 题目（没有版本，改了就是改了）、样例、checker 配置和测试数据：上传 ZIP 写成协议目录，库里记录地址、限制组和已退出当前使用的目录索引。
- 保存题目允许的语言、起始代码，以及 CORE 的驱动代码（judgeTemplate）；保存每门语言的 CORE 前缀代码（所有题目复用）。
- 公开/取消公开题目；向 submission-service 提供 `ProblemJudgeSnapshot`，向 judging-service 提供当前或指定指纹的测试数据地址。
- 保存自动出题任务、冻结输入和产物，并按管理员审核结果应用测试数据。详见[自动出题协议](./protocols/problem-authoring.md)。
- 代表管理员核对在用题目、已配置语言与当前测试数据，向 judging-service 转发手动设置、撤销覆盖或标程标定请求。
  手动设置无需完整题面、参考程序或在线节点。公开时仍要求题面、样例及数据完整，且至少一门语言通过全部检查。
- 不保存用户提交，不选择判题节点，不负责解析生效限制，不执行判题。

技术：Spring MVC、MyBatis、MySQL、Flyway。

### 3.4 submission-service

职责：

- 接收提交、请求幂等、保存用户原始源码和冻结后的 JudgeInput。
- 调用 problem-service 解析不可变题目快照，调用 judging-service 解析 ExecutionProfile。
- ACM 直接冻结用户源码；CORE 冻结驱动文件与用户文件（前缀 + 用户代码），并记下前缀行数。
- 持有用户可见的 Submission 状态和逐测试点结果。
- 通过 Outbox 发布 `JudgeRequested`，消费判题生命周期事件并更新投影。
- 对前端暴露提交创建与结果查询 API。
- 通过受服务身份保护的内部 API 向 judging-service 提供 JudgeInput；源码不进入 Kafka。

技术：Spring MVC、MyBatis、MySQL、Flyway、Kafka、Outbox / Inbox。

### 3.5 judging-service

职责：

- 消费判题请求，创建和调度 JudgeTask / JudgeAttempt。
- 持有判题节点（身份、租约、语言）和绑定测试数据指纹的运行限制记录（`LanguageCalibration`）。
  手动设置与标程标定都可建立每题的基准限制或单语言覆盖。推导值按需计算，详见[运行限制协议](./protocols/limits.md)。
- 根据题目和语言解析当前可用 ExecutionProfile；正式判题按提交时冻结的指纹向 problem-service 取地址。
- 通过租约领取任务，调用 Go judge，并处理超时、退避重试和死任务。
- Worker 根据 submissionId 从 submission-service 内部 API 拉取不可变 JudgeInput。
- CORE：按 JudgeInput 冻结的前缀行数，把编译诊断与运行错误片段中的用户文件行号换算成编辑器行号，路径只留文件名；
  不改标准输出，不遮掩驱动代码。自测与标定使用同一套改写。
- 通过 fencing token 拒绝旧 Worker 的迟到结果。
- 发布 `JudgeStarted`、`JudgeCompleted`、`JudgeFailed`。

技术：Spring MVC、MyBatis、MySQL、Flyway、Kafka、Outbox / Inbox、租约调度。

### 3.6 judge 与 sandbox

- **judge（Go）**：从 judging-service 取得一次判题请求，完成编译、运行、比对和汇总。
- **sandbox 执行器（C）**：原生 Linux 上由 judge 的进程内执行层逐次调用，隔离执行命令并返回执行事实。
- Java 与 Go 之间使用 HTTP/JSON；请求字段、单位和可选语义由 JSON Schema 约束。

## 4. API、鉴权与身份传递

用户系统和认证能力均由 Cherry OJ 自建，不采用第三方 IdP、OIDC 登录跳转或独立的 OAuth 授权服务器。
服务之间的调用令牌与会话接口以[服务身份协议](./protocols/service-identity.md)为准。

### 4.1 登录链路

1. 浏览器向 Gateway 的 `/api/auth/login` 提交账号和密码。
2. Gateway 调用 user-service 的内部认证 API；密码和完整登录请求体不得记录。
3. user-service 从自己的 MySQL 读取用户和密码摘要，使用 Spring Security `PasswordEncoder` 校验。
4. 认证成功后，user-service 建立登录会话，返回 `sessionId` 与最小用户主体；失败统一返回模糊错误，避免泄露账号是否存在。
5. Gateway 在 Redis 创建登录 Session 并保存 `sessionId`，浏览器只收到随机 Session Cookie，不接触 `sessionId`。
6. 后续请求由 Gateway 从 Session 取得用户（距上次核对超过 30 秒时先向 user-service 核对），再签发调用令牌访问目标服务。
7. 退出登录时 Gateway 销毁 Redis Session；user-service 同步失效对应登录会话。密码修改、封禁等安全事件
   必须使已有会话失效。

### 4.2 密码与会话边界

- 密码仅经相应身份流程传递给 user-service，并排除在 Kafka 与其他业务服务的调用数据之外。
- 密码只保存带算法标识的自适应哈希摘要；使用 Spring Security `PasswordEncoder`，禁止自制加密或明文可逆存储。
- Gateway Session 存在 Redis。Cookie 至少启用 `HttpOnly`、`Secure` 和合适的 `SameSite`，并对基于 Cookie
  的写请求启用 CSRF 防护。
- 登录失败需要按账号和来源做限速；连续失败、账号锁定和安全审计由 user-service 负责。
- Session Cookie 是浏览器认证凭据；`sessionId` 只在 Gateway 与 user-service 之间使用；调用令牌只在服务之间使用，三者不能混用。

### 4.3 调用令牌

- 每个服务一把 RSA 私钥，调用其他服务时现签调用令牌：`aud` 为被调方，60 秒有效；代表用户时带 `user {id, role}`。
- 被调方用公钥目录里调用方的公钥校验，再按自己声明的端点策略放行：允许哪些调用方、是否需要用户、需要什么角色。
  端点策略写在各服务 `security/SecurityConfig` 的 `EndpointPolicies`，是"谁能调谁"的唯一出处。
- 代表用户调用下游时只能原样转发收到的 `user`，不能换成别的用户或提升角色。
- 业务 userId 只能从校验后的调用令牌读取（`CurrentCall`），不使用可伪造的 `X-User-Id`。
- 共用实现：`identity-token-support`（签发、校验、公钥目录，不依赖 Web 栈）与 `identity-resource-support`
  （servlet 服务的安全链与端点策略）。

### 4.4 浏览器 REST 协议

响应信封、RFC 9457 错误、状态码选择、`X-Request-Id` 归属和兼容演进规则见
[`coding-standards/frameworks/spring.md`](./coding-standards/frameworks/spring.md) §2。

外部 API 使用 HTTPS + REST/JSON。普通查询和立即需要结果的命令使用同步 HTTP；判题这种长流程使用
Kafka 异步推进。**HTTP 状态码描述本次协议交互是否成功，verdict 描述用户程序的运行结果**：
AC、WA、TLE 等正常判题结论不是 HTTP 错误。


## 5. 数据访问与 MySQL

### 5.1 数据访问组件

- **MyBatis Spring Boot Starter 4**：Java 服务的数据访问入口。
- **Mapper XML**：SQL 的主要承载方式，SQL 保持可见、可审查、可直接复制到数据库执行。
- **Flyway**：数据库结构和基础数据迁移的唯一方式。
- **MySQL Connector/J**：MySQL JDBC 驱动。
- **HikariCP**：由 Spring Boot 管理的连接池。
- **Testcontainers MySQL**：验证 Mapper、事务、索引和 MySQL 方言的集成测试。

初期不引入 MyBatis-Plus、JPA / Hibernate、jOOQ，也不建立通用 Repository 抽象。选择 MyBatis 的目的
就是让 SQL 与性能边界保持明确，不再叠加另一套查询 DSL 或 ORM 心智模型。

### 5.2 SQL 规范

已迁至 [`coding-standards/frameworks/spring.md`](./coding-standards/frameworks/spring.md) §3——表名列名风格、
`SELECT` 显式列、`#{}` 绑定、稳定排序、联合索引最左前缀、禁止跨服务 JOIN 等具体写法都在那里。
本文只保留选型理由（为什么是 MyBatis 而不是 JPA / jOOQ）和数据所有权边界。


### 5.3 数据所有权

使用 MySQL 的服务各有独立 schema 和数据库账号。账号只获得本服务库的权限。即使本地开发阶段
多个 schema 共用一个 MySQL 实例，也不能跨库查询。共享数据通过 API 或带版本的事件传播。

## 6. ID 方案

业务聚合根和所有会跨服务、进入 URL、Kafka 或日志关联的数据使用 **UUIDv7**：

- Java 领域模型/API 表示为 UUID；JSON 使用标准带连字符字符串。
- MySQL 使用 `BINARY(16)` 保存，不使用 `CHAR(36)`。
- 统一提供 MyBatis `TypeHandler` 负责 UUID 与 16 字节之间的转换。
- UUIDv7 的时间有序特性比完全随机 UUID 更适合 B-Tree 聚簇索引，同时不依赖中心发号服务。
- 生成发生在创建聚合的服务内部；ID 一旦生成，全链路原样传递，其他服务不得重新编号。

Outbox 事件的 `eventId` 同样使用 UUIDv7。只在完全不出服务、没有外部引用的小型内部表中，才允许使用
MySQL `BIGINT AUTO_INCREMENT`，例如纯内部流水号或字典明细。不要把两种 ID 同时用于同一个业务身份。

## 7. Kafka 与可靠消息

### 7.1 Topic 基线

- `judge.requests.v1`：submission-service 生产，judging-service 消费；事件为 `JudgeRequested`。
- `judge.lifecycle.v1`：judging-service 生产，submission-service 消费；事件为
  `JudgeStarted`、`JudgeCompleted`、`JudgeFailed`。
- 两个 Topic 都使用 `submissionId` 作为消息 key，保证同一提交进入同一分区。
- 无法解析的判题请求或生命周期消息进入各自 Topic 的 `.dlt` 后缀。死信只保存错误码和消息位置。

Topic 名和事件名带显式版本。兼容性变更升级 `eventVersion`；破坏性变更创建新 Topic，不原地改变旧消费者语义。

### 7.2 事件信封

每个事件至少包含：

- `eventId`：UUIDv7，用于 Inbox 去重。
- `eventType` 和 `eventVersion`：事件类型与契约版本。
- `occurredAt`：UTC 时间。
- `traceId`：全链路追踪关联。
- `aggregateId`：本链路固定为 submissionId。
- `payload`：事件自身数据。

Kafka 只传递推进流程所需的标识符和有大小上限的小型结果，不传源码、题目模板、测试数据或 JWT。
源码及合并后的完整 JudgeInput 保存在 submission-service 的 MySQL 中，由 judging-service 使用内部
服务身份按 submissionId 拉取。测试数据由 problem-service 写入协议目录，Go judge 按当次请求携带的地址读取。

### 7.3 Outbox / Inbox

- 业务写入与 Outbox 事件在同一个 MySQL 本地事务中提交。
- Relay 独立轮询待发布事件。正式判题 Worker 使用 `FOR UPDATE SKIP LOCKED` 领取待执行任务。
- Kafka 发布成功但 Outbox 未标记时允许重复发布，消费者必须按 `eventId` 幂等。
- 消费者在同一事务写 Inbox 和业务结果，事务提交后再确认 Kafka offset。
- Inbox 的 `eventId` 必须有唯一约束，不能只在应用内先查再插。
- 不追求 Kafka 与 MySQL 的跨系统恰好一次，也不引入 XA / 2PC。

## 8. 提交判题可靠性模型

完整流程与系统边界见 [`architecture.md` §6「正式提交流程」](./architecture.md#6-正式提交流程)。核心边界如下：

1. submission-service 向 problem-service 读取可判题 ProblemJudgeSnapshot。读取失败时不创建提交。
2. submission-service 向 judging-service 解析匹配的 ExecutionProfile。测试数据不可读、没有支持该语言的
   在线节点或无法解析有效限制时不创建提交。
3. submission-service 准备送判源码：ACM 直接使用用户源码；CORE 以驱动代码为驱动文件，前缀 + 用户代码为用户文件。
   判题后 judging-service 按冻结的前缀行数改写报错中的用户文件行号。
4. 本地事务同时保存 Submission、冻结的 JudgeInput、幂等记录与 JudgeRequested Outbox。首次创建返回
   `201 Created`，同键同内容重放返回已有提交和 `200 OK`。Gateway 返回 `Location`。
5. judging-service 消费事件并创建 `READY` 状态的 JudgeTask。Worker 独立执行判题。
6. Worker 通过 `leaseToken`、`leaseUntil` 和 `attemptNo` 领取任务，再拉取不可变 JudgeInput 和冻结指纹对应的
   测试数据地址。派发时选择在线且支持该语言的节点，由节点按地址读取数据。
7. Go judge 按 JudgeInput 冻结的限制判题；没有可用节点时本次 Attempt 按系统故障处理。
8. 暂时不可执行的任务默认最多尝试 3 次，前两次失败后分别等待 1 秒和 5 秒。从原始事件起算，
   排队和重试共用 [5 至 8 分钟的任务期限](./protocols/limits.md#41-正式判题预算与任务期限)。
   单次整题预算最多 3 分钟。JudgeInput 无效、剩余时间不足完整预算或已超期时，任务直接以平台错误结束。
9. 只有匹配当前 `leaseToken` 的 Worker 可以落结果和发布完成事件，旧 Worker 的迟到结果必须丢弃。
10. submission-service 幂等消费生命周期事件，使用条件更新保证 `DONE` 永不回退。

用户只观察 `PENDING → JUDGING → DONE + verdict`。内部 JudgeTask 状态为 `READY`、`RUNNING`、
`RETRY_WAITING`、`DONE`。判题任务最终失败时，对用户映射为 `DONE + SE`。

## 9. 测试策略

Java 侧的测试要求（Spring Boot Test、Testcontainers 而非 H2、Kafka 集成测试、契约对齐）见
[`coding-standards/frameworks/spring.md`](./coding-standards/frameworks/spring.md) §5；Go 侧见
[`coding-standards/languages/go.md`](./coding-standards/languages/go.md)。

**关键故障必须可重复测试**：Relay 重发、Kafka 重投、Worker 租约过期、旧 token 迟到、Judge 超时
与毒消息。这条是架构层要求——如果这些路径只能靠线上事故验证，可靠性模型就只是纸面承诺。


## 10. 配置、部署与工程约束

配置注入、健康检查、超时与重试、时间与单位、日志字段和 Trace 传播的具体规则见
[`coding-standards/frameworks/spring.md`](./coding-standards/frameworks/spring.md) §4。

开发 Compose 提供 devhost judge，隔离联调脚本另起 MySQL、Redis、Kafka 和五个 Java 服务。
测试环境的应用与原生 Linux 判题节点各自发布，入口见[部署单元](./architecture.md#10-仓库与部署单元)。
Java/Go 已接入统一 JSON 日志和 HTTP W3C Trace 传播，Kafka 正式判题链传递 `traceparent`。
指标、采集器、远端 Trace 和日志存储仍待接入，日志与上下文范围见 [`logging.md`](./logging.md)。


## 11. 当前明确不采用

- 单体业务后端作为最终架构。
- JPA / Hibernate、jOOQ、MyBatis-Plus。
- PostgreSQL；业务关系库统一为 MySQL 8.4 LTS。
- 数据库触发器、存储过程承载业务流程。
- 服务共享数据库、跨服务 JOIN、共享 Mapper。
- XA / 2PC 和对 MySQL + Kafka “恰好一次”的错误承诺。
- 在 Kafka 消息中传输源码或测试数据。
- 浏览器直接保存 JWT 或直接访问内部微服务。
- 第三方身份平台、外部 IdP、社交登录，以及 OIDC / OAuth 授权服务器式登录链路。
- 由 Gateway 自行读取用户表、校验密码或签发用户令牌；认证真源只在 user-service。
- 为了“以后可能用到”提前引入多个缓存、搜索或工作流引擎。

## 12. 尚未敲定的选型

以下能力需要，但具体产品尚未最终确认，初始化时不要擅自锁定：

- 生产环境编排与发布平台（Kubernetes 或其他方案）。
- 服务注册与集中配置方案；本地阶段可以使用 Compose 服务名和环境变量。
- 可观测性后端的具体组合，包括指标、日志、链路追踪和告警平台。
- API 文档生成工具和外部接口版本管理细节。
- 对象存储、题目搜索和长期归档方案。
- Redis 除 Gateway Session 之外的缓存范围与失效策略。

这些选型需要单独形成 ADR；在有真实需求和容量数据之前，不进入核心链路。

## 节点生命周期与测试数据读取

节点控制协议以 `contracts/judge-node.schema.json` 为准。Judge 注册时声明稳定的 nodeId、
每次进程启动新生成的 sessionId、访问地址、支持语言、执行并发数、排队容量和墙钟倍率。
判题服务按[当前会话的可用容量](./data-model.md#53-可用节点)派发。
注册前先核对进程内执行层并逐门语言试运行，原生部署还要核对部署清单。后台心跳失败时
重试且不关闭健康入口；控制面租约过期后停止路由。

测试数据**不再由控制面推送**：problem-service 按[测试数据协议](./protocols/testdata.md)写出目录，judging-service
判题时只把目录地址放进 `JudgeRequest.testDataLocation`，Go judge 自己读 `testdata.json`、复制并校验文件。
没有安装接口、没有逐节点回执，节点重启也不需要重新交付数据。本地路径要求节点能读到同一个路径：
Compose 用必填的 `CHERRY_TEST_DATA_ROOT` 按同一绝对路径只读挂载（`judge-testdata` 卷只是每次判题的私有工作目录）。
具体参数见 `apps/server/README.md`。
