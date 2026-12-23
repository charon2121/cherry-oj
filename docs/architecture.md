# cherry-oj 系统架构

> 产品范围：[`product.md`](./product.md)
> 实现、验证与发布记录：[`status.md`](./status.md)
> 后端技术基线：[backend.md](./backend.md)
> 数据与一致性：[data-model.md](./data-model.md)
> judge、执行层与 sandbox 执行器内部设计：[engine.md](./engine.md)

Cherry OJ 的业务后端由五个 Java 服务组成，正式提交通过 Kafka 异步推进。Go judge 进程包含判题编排与执行层，
原生 Linux 隔离由 C sandbox 执行器提供。

---

## 1. 架构原则

1. **产品事实与执行事实分开。** 题目、语言模板和当前测试数据地址属于 problem-service。判题节点、
   运行限制、标定和判题任务属于 judging-service。
2. **一次提交先冻结，再异步执行。** submission-service 在自己的事务中保存 Submission、不可变
   JudgeInput 和 Outbox；Kafka 消息不携带源码或隐藏数据。
3. **每个服务只写自己的数据库。** 跨服务不连表、不共享 Mapper、不直接读取对方 schema。
4. **长流程使用至少一次消息。** Outbox、Inbox、条件更新和 fencing token 保证重复投递与迟到结果
   不破坏状态，不声称 MySQL + Kafka 能“恰好一次”。
5. **跨边界契约先行。** 浏览器公开 REST 以 `contracts/web-api.openapi.json` 为唯一真源；内部服务、
   Kafka 和 Java/Go DTO 使用各自的 `contracts/*.json`，不能把公开 BFF envelope 扩散到内部协议。
6. **执行层只执行命令。** 编译、测试点编排、checker 和 verdict 都在判题编排；执行层与 sandbox
   执行器不知道题目、Submission、ACM 或 CORE。
7. **源码模式在进入 judge 前消失。** ACM 源码直接冻结；CORE 在 Java 服务中把语言前缀与用户代码合并成用户文件，
   JudgeRequest 携带驱动文件与用户文件。judge 只知道"一个程序由驱动文件和用户文件组成"，不知道 CodeMode；
   报错中用户文件行号的换算也在 Java 服务（judging-service）完成。

---

## 2. 系统拓扑

```text
浏览器
  │ HTTPS / REST / Session Cookie
  ▼
apps/web                         React + TypeScript + Vite
  │ /api
  ▼
gateway-service                 BFF、Session、CSRF、路由、统一错误
  ├──────── HTTP ───────► user-service
  ├──────── HTTP ───────► problem-service
  ├──────── HTTP ───────► judging-service（管理端查询判题节点）
  └──────── HTTP ───────► submission-service
                              │
                              ├─ HTTP 读取 problem-service 的可判题快照
                              ├─ HTTP 读取 judging-service 的执行配置
                              └─ 本地事务：Submission + JudgeInput + Outbox
                                            │
                                            ▼
                                      Kafka judge.requests.v1
                                            │
                                            ▼
                                      judging-service
                                            │ 内部 HTTP 拉取 JudgeInput
                                            │ HTTP /judge
                                            ▼
                                      Go judge（判题编排 + 进程内执行层）
                                            │ 每次执行 exec 一次
                                            ▼
                                      sandbox 执行器（C, setuid-root）

judging-service ── Kafka judge.lifecycle.v1 ──► submission-service
submission-service：Pending → Judging → Done + verdict
```

基础设施：

- MySQL 8.4：每个有状态 Java 服务独立 schema 和账号。
- Redis：Gateway Session；不作为业务事实真源。
- Kafka：正式提交的判题请求和生命周期事件。
- 测试数据目录：problem-service 按[测试数据协议](./protocols/testdata.md)写出的目录（`testdata.json` + 成对 `.in/.out`），
  本地路径或 http(s) 地址；judge 节点按请求里的地址读取，不预先安装。

---

## 3. 服务职责与数据所有权

### 3.1 gateway-service

负责：

- 浏览器唯一后端入口和 BFF 路由。
- Redis Session、Cookie、CSRF、CORS、基础限流。
- 按会话代表用户调用下游：每次调用用 gateway 的私钥签发调用令牌，带上用户（见 §11）。
- 生成公开 request ID、关联内部 trace、统一外部错误格式并隐藏内部服务拓扑。

不负责：密码校验、签发用户身份、业务表写入、聚合跨服务事务。

### 3.2 user-service

唯一写入：

- User、密码摘要、账号状态、角色。
- 登录会话（`sessionId`）与会话版本：登录、核对、吊销只对 gateway 开放。
- 用户安全审计。

MVP 角色为 `USER | ADMIN`。单管理员是部署策略，不用数据库约束限制管理员记录数。

### 3.3 problem-service

唯一写入：

- Problem（题面、模式、难度、标签、公开状态都在题目本身，**没有版本**）、ProblemSample、ProblemLanguage，包括 `starterCode` 与 CORE 的驱动代码 `judgeTemplate`。
- Language：每门语言一份 CORE 前缀代码（常用库的 include/import），所有题目复用；在管理端"语言"页（`/admin/languages`，接口 `GET /api/admin/languages`、`PUT /api/admin/languages/{languageId}`）修改。
- 测试数据：当前目录地址与限制组保存在题目行。以目录下的 `testdata.json` 为准。曾公开题目的旧目录按题号、指纹保留索引，供已受理的提交读取。
- 出题任务、冻结的草稿输入、验题报告和待应用产物。审核后应用测试数据时，同一事务记录任务回执和题目当前数据地址。
- 题目审计。

提供以下接口：

- 面向用户和管理员的题库、详情、编辑和公开 API。测试数据支持在线编辑和 ZIP 整套替换，出题任务提供报告查询和产物追加、替换接口。
- 面向 submission-service 的 `ProblemJudgeSnapshot`：题目、标题、语言和代码模式（CORE 另含驱动代码与前缀代码），不含测试数据地址。
- 面向 judging-service 的内部读取 `GET /internal/judging/problems/{id}/test-data`，返回地址、指纹、用量和可选 `limitSetId`。不带参数读取当前数据，指定 `testDataDigest` 必须精确匹配。
- 后台公开检查和公开作答分别调用判题服务的[批量就绪接口](./protocols/limits.md#122-公开检查与作答语言)。前者代表管理员，可读取执行配置和标定时间。后者只用服务身份，按语言读取检查结果。
  两者使用同一份数据的指纹、测试点数和最大单点 I/O。判题服务按语言检查整题预算，超限原因归入后台运行限制项。
- 代理管理员读取和设置运行限制、撤销覆盖、发起标定。手动设置时，在调用 judging-service 前后核对题目在用、语言已配置及测试数据指纹一致，跨服务请求期间不持有本地事务。

problem-service 不保存 Submission，不选择判题节点，不维护生效的绝对限制，不执行判题。
后台出题调用独立的验题工具，由部署方指定受信原生节点。AI 提案与验题任务共用队列，公开由管理员通过现有入口发起。
出题输入、进度和产物见[自动出题协议](./protocols/problem-authoring.md)。

### 3.4 submission-service

唯一写入：

- Submission：用户可见生命周期与原始源码。
- JudgeInput：创建提交时冻结的一次完整判题输入。
- SubmissionRequest：创建接口幂等记录。
- Outbox / Inbox。
- 最终 JudgeResult 和用户可见测试点结果。

它是正式提交的业务编排者：

1. 从 problem-service 取得题目快照（题目必须公开、有可读的测试数据）。
2. 从 judging-service 取得该题目×语言的 ExecutionProfile。
3. ACM 直接使用用户源码；CORE 把前缀代码与用户代码合并成用户文件，与驱动代码一起冻结，并记下前缀行数。
4. 在一个本地事务内写 Submission、JudgeInput、幂等记录和 `JudgeRequested` Outbox。
5. 消费生命周期事件，以条件更新推进用户可见状态。

JudgeInput 只能通过受服务身份保护的内部接口提供给 judging-service，不通过浏览器 API 返回。

### 3.5 judging-service

唯一写入：

- JudgeNode：节点身份、心跳租约、声明的语言、执行容量、墙钟倍率、冷却与派发租约（没有逐节点的数据安装记录）。
- LanguageCalibration 保存题目的基准限制与各语言可选的覆盖限制，区分手动设置与参考解标定，绑定测试数据指纹。其余语言通过参数推导，见[运行限制推导协议](./protocols/limits.md)。
- JudgeTask、JudgeAttempt、租约和重试状态。
- Outbox / Inbox 与执行侧审计。

它提供：

- `ResolveExecutionProfile`：输入 `problemId + languageId`，向 problem-service 取当前测试数据的指纹和测试点数，
  在同一限制组内确认当前指纹有可用限制、存在在线节点，正式提交按整题核对预算后返回指纹、绝对限制和必填的 `executionBudgetNs`。
- 管理端运行限制接口接受 problem-service 的管理员委托。读取、手动设置和撤销覆盖均不执行程序，也不要求节点在线。
- 正式判题 Worker：消费 JudgeRequested、拉取 JudgeInput，按题号和冻结指纹向 problem-service 取测试数据地址，
  任选一个在线节点调用 Go judge，并保存判题实际读取的数据指纹。
- 自定义测试内部接口：接收已经准备好的源码（CORE 为驱动文件与用户文件）和文本 testcases，同步调用 Go judge 的 trial 模式。
- 报错改写：正式判题、自测与标定返回的编译诊断和运行错误片段，按冻结的前缀行数把用户文件的行号换算成编辑器行号，
  路径只保留文件名；不改程序的标准输出，不遮掩驱动代码。改写不区分语言，只认用户文件名后面的行号。
- 节点自注册/心跳和标定能力（标定请求带 problem-service 给出的地址与指纹，判题结果指纹不一致则标定作废）。

节点控制协议以 `contracts/judge-node.schema.json` 为准。节点注册时声明 nodeId、每次进程启动新生成的
sessionId、访问地址、能判的语言、执行并发数、队列容量和墙钟倍率。倍率必须与判题服务一致。同一 nodeId 的新进程以
新 sessionId 注册即接替旧进程；已被接替的旧 sessionId 不能再夺回 nodeId。租约过期只停止路由，不删除节点或
历史事实。节点不需要交付任何数据：它按请求里的地址自己读取。

就绪检查要求在线节点支持该语言。正式判题、自测和标定派发前，还要检查冷却和可用容量。
判题服务在自己库内为当前会话[预留请求名额](./data-model.md#53-可用节点)，事务结束后调用节点。
所有调度实例共用预留记录，节点仍独立做最终准入。
换机器或升级判题机不会让已有运行限制失效。测试数据指纹变化时，旧指纹的限制对新数据失效。

judging-service 不读取 problem-service 或 submission-service 数据库；需要的内容来自版本化 HTTP
响应或 Kafka 事件。

### 3.6 Go judge

输入一个完整 JudgeRequest，负责：

- 正式判题按 `testDataLocation` 先读 `testdata.json`。通过编译或无需编译时，再加载成对的 `.in/.out`，可按指纹复用已校验的副本。数据读取或校验最终失败时返回 SE。
- 根据 language registry 编译完整源码。
- 逐测试点调用进程内执行层。
- 使用 checker 比对 stdout 与标准答案。
- 汇总 AC/WA/TLE/MLE/CE/SE 等 verdict。

judge 不读 Java 服务数据库，不知道 CodeMode，不改写报错，不决定哪套限制生效。CORE 请求多带一个用户文件，
judge 按契约中每门语言固定的驱动文件名与用户文件名写入后一起编译运行。

### 3.7 执行层与 sandbox 执行器

执行层是 judge 进程内的库（`apps/judge-engine/execution`），不是独立服务：

- 准备文件、排队、调用执行器执行不可信进程。隔离由每次执行调用一次的 setuid-root C 执行器
  （`apps/sandbox`）完成，judge 进程本身非 root。
- 返回退出事实、CPU、墙钟、内存和受限 stdout/stderr。
- 不加载题目数据，不读取标准答案，不产生 OJ verdict；「执行层不懂判题」由包级依赖检查守住。

---

## 4. 同步 HTTP 边界

### 4.1 浏览器 API

浏览器只访问 Gateway。主要入口按下游服务归属如下，具体路径见 [Web API 契约](../contracts/web-api.openapi.json)。

- `/api/auth/**` 由 Gateway 管理会话并通过 user-service 认证。`/api/admin/users/**` 由 user-service 管理账号。
- `/api/problems/**`、`GET /api/languages` → problem-service
- `/api/submissions/**`、`/api/submission-requests/**` → submission-service
- `/api/custom-runs` → submission-service → judging-service
- `/api/admin/problems/**`、`/api/admin/languages/**` → problem-service
- `/api/admin/judging/**` → judging-service（Gateway 做前置检查，服务自身仍验权）

前端不能直接访问 Kafka、内部微服务或 judge。

公开题库与个人进度分开查询。登录后，浏览器通过 `GET /api/submissions/progress` 查询当前页的进度，
每个题目使用一个 `problemId` 参数，每次传入 1–100 个不同的 UUID。Gateway 用 `X-Expected-User-Id`
核对会话账号，submission-service 只按调用令牌中的用户汇总本人正式提交。Gateway 按请求顺序在
`data.items` 中逐题返回 `problemId` 和 `status`，并设置 `Cache-Control: no-store`。

`GET /api/submissions` 沿用相同的账号校验和缓存策略。浏览器传 `problemId` 查单题，或传 `scope=ALL`
查本人全部正式提交。submission-service 在提交时的题名中按字面查找 `q`，与语言 `languageId`、
判定 `verdict` 和 UTC 时间区间 `[createdFrom, createdBefore)` 取交集，再按提交时间和提交 ID 降序分页。
列表不含源码，查看源码仍由提交服务核对记录归属。返回做题时，浏览器通过 `GET /api/problems?problemId=…`
查找题目当前的公开入口。未公开、已归档或不存在的题目均返回空列表，历史记录不依赖题目当前的可见性。

匿名只读的 `GET /api/languages` 由 Gateway 调用题目服务的 `GET /internal/public/languages`。
目录只含语言编号和显示名，包含已停用语言，供历史记录识别语言，不表示某道题当前可以使用它作答。

浏览器请求 body 直接使用 endpoint DTO，不增加通用 wrapper。普通 JSON 成功响应统一为
`{ data, meta: { requestId, pagination? } }`；失败使用 RFC 9457 `application/problem+json`，在标准
字段之外携带稳定 `code`、`meta.requestId` 和可选 `violations`。Gateway 返回的 `X-Request-Id`
必须与 body 相同，并对内部异常和下游 5xx 脱敏。HTTP status 保留协议语义，不能把错误统一伪装为
200。`204`、二进制下载、SSE 和自动验题的纯文本报告使用接口声明的响应格式。

公开响应允许增加未知可选字段；删除、改名、改类型、收紧 enum 或改变 status/code 语义属于破坏性
变更。初期保持 `/api`，只有无法兼容迁移时才启用 `/api/v2`。

### 4.2 可判题题目快照（不含测试数据地址）

submission-service 调用 problem-service：

```text
ResolveProblemJudgeSnapshot(problemId, languageId)
  → problemId / title
  → languageId / codeMode
  → judgeTemplate（仅 CORE：驱动代码）
  → solutionPrefix（仅 CORE：该语言的前缀代码）
```

题目没有版本，快照只是校验题目此刻公开、语言可用、数据可读。客户端不能提交驱动代码或前缀来覆盖它。

### 4.3 执行配置解析

submission-service 调用 judging-service：

```text
ResolveExecutionProfile(problemId, languageId, purpose?)
  → languageCalibrationId（直接记录或推导所依赖的基准记录）
  → limitSource + limitDerivation
  → effectiveLimits { cpuNs, memoryBytes, clockNs? }
  → executionBudgetNs   （正式提交按该份数据的测试点数计算，自测按一组计算）
  → testDataDigest      （解析运行限制所用数据的指纹，两种执行配置都必填）
```

只有同时满足以下条件才成功：

- 有在线节点声明了目标语言。
- 题目有可读的测试数据（judging-service 向 problem-service 取到当前指纹）。
- 对当前测试数据存在有效的单语言覆盖、基准限制或可推导限制，选择顺序与截断规则见[运行限制推导协议](./protocols/limits.md)。

失败时不创建 Submission，不用默认限制降级。

### 4.4 JudgeInput 内部读取

judging-service 收到 JudgeRequested 后，使用服务身份调用 submission-service：

```text
GetJudgeInput(submissionId)
  → 完整、不可变 JudgeRequest 所需字段
```

源码不进入 Kafka。内部接口必须有超时、鉴权、大小上限和安全日志策略；不得记录源码正文。

#### 为什么源码不进 Kafka

这条规则在 2026-08-19 把正式判题改为「先冻结 JudgeInput、再经 Kafka 异步判题」时一并确定
（提交 891f0b8），当时只写下了规则，没有写理由。下面把理由补全：前两条在当时的文档里有明确
依据，后两条是事后根据上下文整理的，标注为推断。

1. **消息只推进流程，不搬运数据（当时明确）。** Kafka 只传推进流程所需的标识符和有大小上限的
   小型结果；事件 schema 用封闭字段和 1 MiB 总消息语义禁止源码与隐藏数据（见 `data-model.md`
   §13.2）。源码与合并模板后的完整输入可能很大，塞进消息会拖累 broker 与所有消费者。
2. **读取源码必须可控（当时明确）。** 源码只能经受服务身份保护的内部接口读取，接口有超时、
   鉴权、大小上限，且不得记录源码正文。Kafka 消息会被保留、复制，任何有 topic 读权限的消费者、
   运维工具和排障时的消息导出都能看到，做不到同样的控制；比赛期间的源码属于敏感数据。
3. **唯一真源、只冻结一次（推断）。** JudgeInput 只在 submission-service 的本地事务里冻结一次。
   消息只带 `submissionId`，消费和重试都读取同一份 JudgeInput，其中保存实际送判的源码和限制。
   每次尝试按冻结指纹读取测试数据。源码只需在 submission-service 管理。
4. **数据归属（推断）。** 源码归 submission-service 所有，与「每个服务只写自己的数据库」一致：
   其他服务只通过它的接口读取，不在消息流里保留副本。

这条规则同样适用于将来的任何任务分发方式：无论判题任务经 Kafka 还是经 HTTP 租约下发给判题机，
任务里只放引用，源码始终按引用从 submission-service 拉取。

---

## 5. Kafka 边界

### 5.1 Topic

- `judge.requests.v1`：submission-service → judging-service。
- `judge.lifecycle.v1`：judging-service → submission-service。
- 当前实现将无法解析的请求和生命周期消息的安全摘要分别写入各自 Topic 的 `.dlt` 后缀，例如
  `judge.requests.v1.dlt` 和 `judge.lifecycle.v1.dlt`。

所有事件以 `submissionId` 为 Kafka key。

### 5.2 事件信封

```text
EventEnvelope {
  eventId,
  eventType,
  eventVersion,
  occurredAt,
  traceId,
  aggregateId,   // submissionId
  payload
}
```

`JudgeRequested` 只携带 `submissionId` 和必要的路由/对账标识，不携带源码、模板、测试数据或 JWT。

`JudgeStarted` 携带 submissionId、taskId、attemptNo 和开始时间。

`JudgeCompleted` 携带受契约大小限制的 JudgeResult。结果只包含 verdict、资源用量、受控诊断和测试点
摘要，不包含隐藏输入或标准答案全文。

`JudgeFailed` 携带稳定错误码和安全摘要；submission-service 将最终失败映射为 `DONE + SE`。

### 5.3 可靠性

- 生产者在业务事务中写 Outbox，Relay 独立发布。
- 消费者在本地事务中先写 Inbox，再推进业务状态。
- `eventId` 唯一约束负责去重。
- JudgeTask 使用 `leaseToken + leaseUntil + attemptNo`；只有当前 token 能落结果。
- 暂时不可执行的判题任务在尝试次数和[动态期限](./protocols/limits.md#41-正式判题预算与任务期限)内重试。
  每次派发须留足一次完整判题的时间。无效的 JudgeInput 或无法满足的执行预算直接结束任务。
- Submission 的 DONE 状态不可回退；重复完成事件不覆盖已经接受的终态。

---

## 6. 正式提交流程

```text
1. 浏览器 POST /api/submissions { problemId, languageId, source }，携带幂等键和当前作答账号
2. Gateway 校验 Session、CSRF 和账号一致性，签发带用户的调用令牌
3. submission-service 从调用令牌取得 userId，检查是否为幂等重放
4. HTTP → problem-service：解析 ProblemJudgeSnapshot
5. HTTP → judging-service：解析 ExecutionProfile
6. submission-service 准备送判源码
     ACM  = source
     CORE = 驱动文件 judgeTemplate + 用户文件 (solutionPrefix + source)，记下前缀行数
7. 本地事务：Submission(PENDING) + JudgeInput + 幂等记录 + Outbox(JudgeRequested)
8. 首次创建返回 201 Created。同键同内容返回已有提交和 200 OK，Gateway 在两种响应中返回 Location
9. judging-service Inbox 去重，创建 JudgeTask(READY)
10. Worker 领取租约，发布 JudgeStarted
11. Worker HTTP 拉取 JudgeInput，向 problem-service 取冻结指纹对应的地址，选一个可用节点调用 Go judge
12. Go judge 按 testDataLocation 读取数据，用冻结的限制判题，结果带回读取的数据指纹
13. 保存 attempt（含数据指纹），发布 JudgeCompleted 或 JudgeFailed
14. submission-service Inbox 去重并条件更新 Submission
15. web 轮询看到 PENDING → JUDGING → DONE + verdict
```

同键同内容的重放在步骤 3 返回已有提交。步骤 4、5 失败时不创建提交。步骤 7 成功后，即使 Kafka、Worker 或 judge
暂时不可用，也由 Outbox、租约和重试继续推进，不让 HTTP 请求持有长事务。

首次执行和重试均按同一 JudgeInput 的指纹领取数据，按匹配的测试点数重算预算，并核对 Go judge 实际读取的指纹。
缺少有效指纹时拒绝执行。找不到指定指纹或结果不匹配时不得采用其他数据的判定。

---

## 7. CORE 模式

CORE 不是一种新的判题协议。一次 CORE 判题由两个文件组成（2026-10-17 取代原"唯一占位符替换"；
LeetCode/LintCode 实测与 13 门语言的输出样例见提交 `97e4626` 及其后的 CORE 提交）：

| 文件 | 内容 | 来源 |
|---|---|---|
| 用户文件（C++ 为 `solution.cpp`） | 前缀代码 + 用户代码 | 前缀属于语言（problem-service 语言表，所有题目复用）；用户代码来自提交 |
| 驱动文件（C++ 为 `Main.cpp`） | 驱动代码：读输入、调用用户代码、输出结果，并引用用户文件 | 题目 × 语言的 `ProblemLanguage.judgeTemplate` |

C++ 示例（A+B）：

```cpp
// solution.cpp
#include <bits/stdc++.h>          // ┐ 前缀代码：C++ 所有题目共用，用户编辑器里不显示
using namespace std;              // ┘
class Solution {                  // ← 用户代码，编辑器里的第 1 行
public:
    int add(int a, int b) { return a + b; }
};
```

```cpp
// Main.cpp —— 这道题的驱动代码
#include "solution.cpp"

int main() {
    int a, b;
    cin >> a >> b;
    cout << Solution().add(a, b) << "\n";
}
```

规则：

- **合并：** 前缀以换行结尾，前缀行数 = 前缀中换行符的个数，用户文件 = 前缀 + 用户代码。submission-service（正式提交、自测）
  与 problem-service（标定参考解）按同一规则合并。
- **冻结：** 用户原文存 Submission；驱动文件、合并后的用户文件与前缀行数存 JudgeInput。之后修改驱动代码或前缀不影响已有提交。
- **文件名：** 每门语言的驱动文件名与用户文件名写在契约里，judge 与 judging-service 共用，不接受外部传入。
- **报错改写：** judging-service 把展示给用户的编译诊断和运行错误片段中，用户文件的行号减去前缀行数（落在前缀里的行显示为
  `[预置代码]:行`），路径只保留文件名；驱动文件的位置与源码行照常显示；程序的标准输出不改。
- **可见性：** 驱动代码不通过任何接口下发给普通用户，也不刻意遮掩报错中带出的驱动代码，因此驱动代码里不放答案。
- **运行限制。** 手动设置不需要参考核心代码。选择标定时，参考核心代码按同一规则合并，与驱动文件一起在判题节点上运行正式数据。
  修改驱动代码或前缀不会让限制自动失效。公开和作答仍需对应语言的驱动配置完整。
- **代码模式：** 创建题目时选定，之后不可修改。
- judge、执行层、测试数据格式和 checker 不区分 ACM/CORE；两者都使用 stdin/stdout `.in/.out`。

---

## 8. 测试数据、节点与运行限制

### 8.1 测试数据（协议目录）

题目只有一个当前测试数据地址。ZIP 按整套替换，私有题核对选择文件时的基线，公开题更换指纹前核对沿用的限制。
problem-service 把数据写成[测试数据协议](./protocols/testdata.md)规定的目录：

```text
<root>/.store/published/<problemId>-<uploadId>/
  testdata.json          schemaVersion、testcaseCount、totalBytes、digest、testcases[]（含每个文件的大小与 SHA-256）
  1.in  1.out
  2.in  2.out
```

完整目录先落盘。公开题指纹变化时，judging-service 先在独立组准备管理员确认的限制，problem-service 复核写入权及基线，
在本地事务里切换地址与限制组、登记旧地址并记录审计。未切换的组不参与解析。具体见[运行限制协议](./protocols/limits.md)。
旧目录至少保留 24 小时。problem-service 通过 judging-service 向 submission-service 查询未完成提交的引用。
仅明确无引用才释放对应索引，文件回收还会核对数据库引用。

### 8.2 节点读取

节点无需预装测试数据。每次正式判题都读取清单；文件的加载、复用和重新校验见[引擎读取流程](./engine.md#52-测试数据在磁盘上长什么样)。
`.out` 不进入沙箱，`.in` 作为标准输入。节点从服务端指定的地址取数。

- 本地路径要求节点能读到同一绝对路径。Compose 用 `CHERRY_TEST_DATA_ROOT` 只读挂载。读取时不跟随文件本身的软链接，只接受普通文件。
- HTTP(S) 地址禁止凭据、非空查询串和片段，不跟随重定向。当前读取器没有限定目标主机或本地发布根目录，部署时仍需控制地址来源及隐藏数据的访问范围。

### 8.3 LanguageCalibration

judging-service 保留历史记录。同一题目同一限制组最多一条有效基准记录，每门语言最多一条有效直接记录。

```text
problemId + limitSetId + languageId + testDataDigest
  → kind（BASE 或 OVERRIDE）
  → source_type（MANUAL 或 BENCHMARK）
  → cpuNs + memoryBytes + clockNs?
```

管理员可通过 `PUT /api/admin/problems/{problemId}/limits` 直接设置基准或单语言覆盖。
problem-service 用当前数据补齐参数，委托 `PUT /internal/admin/limits` 写入 `MANUAL` 记录，无实测摘要。
可选的参考解标定在正式数据上通过且指纹匹配后写入有效的 `BENCHMARK` 记录。两者共用推导与就绪规则。

手动设置核对所选语言当前生效的记录编号，推导时核对基准编号。跨指纹替换前，judging-service 向
problem-service 回查当前指纹。手动设置和标定生效时都在本地事务内锁定并复核基准与目标记录，
把被替换的记录标记为 `SUPERSEDED`，同时写入有效记录和审计。首次并发写入由唯一索引裁决。
若测试数据指纹变化，私有题需重新设置或标定，公开题须核对沿用值并转为新数据的手动限制。已冻结进 JudgeInput 的限制不受影响。
管理员可核对同一语言尚未撤销或替换的旧限制。它仅出现在管理端的 `previous`，不进入执行配置。
推导、撤销和冲突处理见[运行限制推导协议](./protocols/limits.md)。

---

## 9. 自定义测试

自定义测试不创建正式 Submission，也不进入 Kafka 和通过状态统计：

1. submission-service 解析当前 ProblemJudgeSnapshot 和 ExecutionProfile（trial 用单测试点预算）。
2. CORE 使用相同规则合并前缀与用户代码；judging-service 用同一套规则改写报错行号。
3. submission-service 同步调用 judging-service 的内部 trial API。
4. judging-service 调用 Go judge，使用请求内文本 testcases。
5. 返回 stdout/stderr、资源用量和运行状态。

自定义测试需要独立限流和更短超时，不能挤占正式判题 Worker。

---

## 10. 仓库与部署单元

仓库结构：

```text
cherry-oj/
├── contracts/                         跨服务、跨语言与事件契约
├── apps/
│   ├── web/                           React SPA
│   ├── server/                        Java Maven 聚合工程
│   │   ├── gateway-service/
│   │   ├── user-service/
│   │   ├── problem-service/
│   │   ├── submission-service/
│   │   └── judging-service/
│   ├── judge-engine/                  Go module
│   │   ├── cmd/judge/
│   │   ├── cmd/problem-build/          自动验题工具
│   │   ├── judge/                     判题编排
│   │   └── execution/                 进程内执行层
│   └── sandbox/                       C 执行器（setuid-root，每次执行一个进程）
└── compose.yaml
```

每个 Java 服务独立构建和运行。使用 MySQL 的服务各有独立数据库账号。可共享父 POM/BOM 和纯技术工具，
业务实体、Mapper 和数据库表归各服务独立管理。

根 `compose.yaml` 启动开发用 judge。完整联调还需要 Web、五个 Java 服务、MySQL、Redis 和 Kafka。
[`deploy/backend/compose.yaml`](../deploy/backend/compose.yaml) 可运行五个 Java 服务，依赖由环境提供。
测试环境的 [Web 与 Java 应用发布](../deploy/app/README.md) 和[原生 Linux 判题节点安装](../deploy/sandbox-linux/install/README.md)
使用独立的发布流程。

---

## 11. 安全与可观测性

- 浏览器持有 Session Cookie。Gateway 在会话中保存 user-service 给的 `sessionId`，不将该编号发给浏览器。
  普通会话可复用 30 秒内的核验结果，管理端读写均向 user-service 重新核验，同一会话可合并在途核验。
  管理写入还核对 `X-Expected-User-Id` 与当前账号，避免页面打开后切换账号导致操作归属错误。
- 服务之间的每次调用只有一种身份：**调用令牌**。调用方用自己的私钥现签（`aud` 为被调方，60 秒），代表用户时
  带 `user {id, role}`；被调方用公钥目录里调用方的公钥校验，再按自己声明的端点策略（允许的调用方、是否需要
  用户、所需角色）放行。代表用户调用下游时只能原样转发收到的 `user`。规则见
  [服务身份协议](./protocols/service-identity.md)。
- 每个资源服务自行校验调用令牌，不信任裸 `X-User-Id`。
- 服务之间没有共享密钥，也没有令牌签发中心：每个服务只持有自己的私钥，公钥目录里是五个服务的公钥。
  判题节点的控制令牌另属节点控制协议。
- 源码、密码、Cookie、`sessionId`、调用令牌、隐藏数据和标准答案不得进入日志或 Kafka。
- 日志统一包含 traceId；判题链路包含 submissionId、taskId、attemptNo 和 nodeId。
- 公开 request ID 由 Gateway 生成，用于关联一次同步 HTTP 请求。Gateway 丢弃外部 Trace 上下文并新建内部根 Trace。
  内部 HTTP 使用 W3C `traceparent`/`tracestate`，不传播 baggage。request ID、Trace ID、幂等键和业务 ID 各有独立语义。
- HTTP/Kafka 的 Trace 父子传播只认 transport header。`judge-events.traceId` 是当前 32 位小写十六进制
  Trace ID 的可查询副本，不能单凭它重建 parent；JudgeRequest、RunSpec 等业务 body 不增加 Trace 字段。
- Java/Go 已实现统一 JSON 日志和 HTTP W3C Trace 传播。Kafka 正式判题链已传递部分 Trace 上下文，
  具体范围见 [`logging.md`](./logging.md)。指标、日志采集和远端 Trace 后端仍待接入。
- 用户提交和自动出题任务中的不可信代码必须用原生 Linux sandbox 隔离执行。根 Compose 的 devhost 用于可信代码联调。
  公网运行不可信代码前须单独完成[安全验收](./product.md#73-安全)。
- Gateway、内部 HTTP、Kafka consumer 和 judge 调用都必须有界超时与大小限制。
