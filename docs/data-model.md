# cherry-oj 微服务数据模型

> 状态：MVP 目标设计，contracts v2 已对齐；2026-10-07 起题目没有版本、测试数据按[协议](./protocols/testdata.md)交付
> 产品需求真源：[`product.md`](./product.md)
> 系统拓扑：[architecture.md](./architecture.md)
> 后端技术基线：[backend.md](./backend.md)
> MySQL 物理模型：[database-design.md](./database-design.md)
> 契约字段真源：[`../contracts/`](../contracts/)——contracts v2 已按 §13 对齐本模型。

本文把 PRD 的领域模型落到五个 Java 微服务和 Kafka 异步判题链路中。它同时回答三件事：一条事实由
哪个服务拥有、一次提交如何冻结可复现输入、跨服务在没有共享数据库和分布式事务时如何保持正确。

---

## 0. 已确认边界

- 单工作空间；MVP 不建立 Workspace / Tenant。
- 普通答题角色统一叫 `USER`，管理员叫 `ADMIN`。
- 支持 `ACM | CORE`；CORE 由驱动代码（题目 × 语言）、前缀代码（每门语言一份）与模板代码组成，用户文件 = 前缀 + 用户代码，
  驱动文件单独成文件；不建立通用函数类型系统。代码模式在创建题目时选定，之后不可修改。
- C++ 优先。
- 题目**没有版本**：题面、样例、语言、测试数据都直接属于 Problem，改了就是改了；只有 PRIVATE/PUBLIC 与 ACTIVE/ARCHIVED 两组状态。
- 每题可选一门语言设置基准限制，其他语言可按模型推导或单独覆盖。手动设置和标程标定都绑定当前测试数据指纹。
  判题节点声明身份与运行容量，不归并成「判题环境」。详见[运行限制协议](./protocols/limits.md)。
- 正式提交通过 Kafka 异步判题；web 轮询 Submission。
- Kafka 至少一次投递；Outbox、Inbox、条件更新和租约负责幂等。
- 每个服务独立 MySQL schema；不跨库 JOIN，不共享 Mapper，不建立跨服务数据库外键。
- 测试数据文件不进数据库或 Kafka，数据库记录地址和关联指纹；源码不进 Kafka。
- Agent 不属于 MVP。

命名约定：

- JSON 字段 `camelCase`，数据库列 `snake_case`。
- ID 使用 UUIDv7；Java/API 使用标准 UUID 字符串，MySQL 使用 `BINARY(16)`。
- 时间点使用 UTC，运行时长使用 ns，内存使用 bytes，字段名必须包含单位。
- 本文中的“外部引用”只保存另一个服务生成的 UUID，不代表数据库外键。

---

## 1. 数据所有权总图

```text
user-service
  └─ User / 用户安全审计

problem-service
  ├─ Problem ──► ProblemSample[]
  │            ├─ ProblemLanguage[]
  │            └─ test_data_location（协议目录的地址；指纹等在目录里的 testdata.json）
  └─ 题目审计

judging-service
  ├─ JudgeNode ──► JudgeNodeSession[]
  ├─ Problem(ref) + Language ──► LanguageCalibration（带 testDataDigest）
  └─ JudgeTask ──► JudgeAttempt[]（带实际读取的 testDataDigest）

submission-service
  ├─ Submission ──1:1──► JudgeInput
  ├─ SubmissionRequest（创建幂等）
  ├─ Outbox / Inbox
  └─ 用户可见 JudgeResult
```

唯一写入者：

| 事实 | 唯一写入服务 | 其它服务如何读取 |
|---|---|---|
| 用户、密码、角色、账号状态 | user-service | 会话接口 / 受权用户接口 |
| 题目、样例、CORE 驱动代码、语言前缀 | problem-service | ProblemJudgeSnapshot HTTP |
| 测试数据（协议目录）与它的地址 | problem-service | 内部 `GET /internal/judging/problems/{id}/test-data`（地址、指纹、测试点数） |
| 判题节点、基准及覆盖限制 | judging-service | 运行限制、就绪检查与 ExecutionProfile HTTP |
| 用户原始源码与 Submission 状态 | submission-service | Gateway API；内部 JudgeInput API |
| 完整送判源码与限制快照 | submission-service | judging-service 内部拉取 |
| 调度、租约、尝试与重试 | judging-service | 管理 API / 生命周期事件 |
| verdict 与用户可见测试点结果 | submission-service | lifecycle event 写入后查询 |

跨服务 UUID 不设置数据库外键。完整性由创建时同步校验、不可变快照、事件幂等和巡检保证。

---

## 2. 题目没有版本：快照与删除规则

### 2.1 题目就是它此刻的样子

```text
Problem p-a-plus-b  （PUBLIC / ACTIVE）
  ├─ 题面、样例、语言（起始代码、CORE 驱动代码）
  └─ test_data_location → <root>/.store/published/<problemId>-<uploadId>/
```

管理员改了题目，改动立即生效。公开题目须保留完整题面和至少一组样例，每组输入或输出至少有一侧非空。在线编辑、ZIP 导入和生成产物应用成功后，题目的测试数据地址指向新的完整目录。追加时先保留原顺序，再放入新增测试点。判题按提交冻结的指纹
读对应的完整目录，结果记录实际读取的数据指纹（`testDataDigest`）。
当前指纹变更后，旧指纹下的基准、推导和覆盖都不适用于新数据。公开题同步切换到新限制组，私有题可手动设置或通过标程标定恢复可用限制。

### 2.2 Submission 与 JudgeInput

Submission 是用户可见事实，JudgeInput 是内部执行事实：

```text
Submission
  ├─ 用户原始 source
  ├─ 题目标识与提交时的标题快照
  └─ PENDING / JUDGING / DONE + result

JudgeInput
  ├─ completeSource（ACM 为用户程序；CORE 为驱动文件）
  ├─ CORE：solutionSource（前缀 + 用户代码）与 solutionPrefixLineCount
  ├─ problemId / languageId / testDataDigest（判题时按题号和指纹取地址）
  ├─ languageCalibrationId / effectiveLimits / limitSource / limitDerivation
  └─ 创建后永久不可修改
```

JudgeInput 与 Submission 在同一个 submission-service 本地事务创建。修改题目、替换测试数据或调整运行限制
都不会改变已有 JudgeInput。

### 2.3 删除规则

- 从未公开过的题目（`published_at` 为空）可以删除。题面、样例、语言和审计事件一并删除，已发出的测试数据地址
  按[测试数据协议](./protocols/testdata.md)保留和回收。
- 公开过的题目只能归档，不得物理删除。
- 被 JudgeInput 引用的 LanguageCalibration 不得物理删除，替代或撤销时将旧记录标为 `SUPERSEDED`。
- Submission、JudgeInput、JudgeTask、JudgeAttempt 和审计事件默认不级联删除。
- 跨服务删除不依赖数据库 cascade；将来实现用户数据删除时单独设计保留与匿名化流程。

---

## 3. user-service

### 3.1 User

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | UUIDv7 |
| `username` | 是 | 登录名，全局唯一 |
| `passwordHash` | 是 | 自适应密码摘要，不通过 API 返回 |
| `role` | 是 | `USER | ADMIN` |
| `status` | 是 | `ACTIVE | DISABLED` |
| `sessionVersion` | 是 | 密码修改、封禁等事件使已有登录会话失效 |
| `createdAt` | 是 | 创建时间 |
| `updatedAt` | 是 | 修改时间 |
| `rowVersion` | 是 | 乐观锁 |

单管理员是部署策略，不用“全表只能有一个 ADMIN”的脆弱约束。注册接口只能创建 USER；管理员由初始化
流程或受控管理操作创建。

Gateway 的浏览器 Session 存在 Redis，不复制到 user-service 业务表。user-service 通过 sessionVersion
和安全事件支持失效已有会话。

### 3.2 用户服务表

```text
user_account
user_audit_event
```

其它服务只保存 `userId` 和必要展示快照，不对 user_account 建数据库外键。

---

## 4. problem-service

### 4.1 Problem

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | 稳定题目 UUIDv7 |
| `slug` | 是 | 全局唯一短名 |
| `visibility` | 是 | `PRIVATE | PUBLIC` |
| `status` | 是 | `ACTIVE | ARCHIVED` |
| `codeMode` | 是 | `ACM | CORE` |
| `title` | 是 | 标题 |
| `statementMarkdown` | 是 | 题面 |
| `inputDescriptionMarkdown` | 是 | 输入说明 |
| `outputDescriptionMarkdown` | 是 | 输出说明 |
| `constraintsMarkdown` | 否 | 约束 |
| `hintMarkdown` | 否 | 提示 |
| `difficulty` | 是 | `UNRATED | EASY | MEDIUM | HARD` |
| `tags` | 是 | JSON 字符串数组 |
| `checkerType` | 是 | MVP 固定 DEFAULT |
| `testDataLocation` | 否 | 测试数据目录的地址（本地路径或 http(s)）；公开前必填。指纹、测试点数、清单都在地址下的 `testdata.json` |
| `limitSetId` | 否 | 当前限制组，缺省为初始组。公开题更换数据时与地址一起切换 |
| `testDataUpdatedAt` | 否 | 最近一次替换测试数据的时间，与地址同有同无 |
| `createdBy` | 是 | user-service 的 userId，仅作外部引用 |
| `publishedAt` | 否 | **首次**公开的时间；为空表示从未公开过（只有这样的题目允许删除） |
| `createdAt` / `updatedAt` | 是 | 创建与最近修改时间 |
| `rowVersion` | 是 | 乐观锁（与「题目版本」无关；测试数据保存不递增它） |

不变量：

- PUBLIC Problem 必须有测试数据地址和 `publishedAt`（数据库约束）。
- 公开题目的修改立即生效，但必须保留完整题面和至少一个样例，每组样例的输入和输出不能同时为空字符串。
- 归档后只读。

### 4.2 ProblemSample

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | UUIDv7 |
| `problemId` | 是 | 本库外键 |
| `ordinal` | 是 | 从 1 开始的展示顺序 |
| `inputText` | 是 | stdin 文本 |
| `expectedOutputText` | 是 | 期望 stdout |
| `explanationMarkdown` | 否 | 样例解释 |

私有草稿可暂存未填写的样例。公开题每组样例的输入和输出至少有一侧非空，保留空格和换行。

`(problemId, ordinal)` 唯一。ACM 与 CORE 都使用文本 stdin/stdout。

### 4.3 ProblemLanguage

| 字段 | 必填 | 含义 |
|---|---:|---|
| `problemId` | 是 | 本库外键 |
| `languageId` | 是 | 稳定 token，例如 cpp |
| `displayOrder` | 是 | 前端顺序 |
| `starterCode` | 是 | 用户编辑器起始内容，允许空字符串 |
| `judgeTemplate` | 条件 | CORE 语言就绪时必须有驱动代码，ACM 必须为空 |
| `judgeTemplateUpdatedAt` | 否 | 驱动代码最近一次修改时间，晚于限制生效时间时提示重新检查 |

`(problemId, languageId)` 唯一。

驱动代码是一个完整的驱动文件：读输入、调用用户代码、输出结果，并通过契约规定的固定文件名引用用户文件
（C++ 为 `#include "solution.cpp"`）。没有占位符。平台不解析函数签名、参数和返回值。驱动代码不下发给普通用户，
但报错中带出时照常显示，因此不放答案。

### 4.4 测试数据

题目当前使用 `Problem.testDataLocation` 指向的目录。目录格式由
[测试数据协议](./protocols/testdata.md)规定：`testdata.json`（`schemaVersion`、`testcaseCount`、`totalBytes`、`digest`、
`testcases[]`）加成对的 `<name>.in/.out`。上传完成后，题目地址与审计在一个事务里提交，旧地址在保留期内仍可读。
指纹、测试点数和清单从目录读取。

### 4.5 Language

每门语言一行，所有题目复用：

| 字段 | 必填 | 含义 |
|---|---:|---|
| `languageId` | 是 | 主键，例如 cpp |
| `displayName` | 是 | 展示名 |
| `solutionPrefix` | 是 | CORE 前缀代码：挑选过的常用库 include/import，以换行结尾 |
| `updatedAt` | 是 | 最近修改时间，晚于限制生效时间时提示重新检查 |

在管理端"语言"页（`/admin/languages`，接口 `GET /api/admin/languages`、`PUT /api/admin/languages/{languageId}`）修改：手动保存，保存时以读到的 `updatedAt` 作为并发前提（过期返回 409），页面补齐末尾换行，服务端拒绝 `\r` 与空字符；修改留一条只含 sha256 的结构化日志 `language.prefix_changed`（语言不是题目，不进题目审计表）。CORE 题的工作台只读展示当前前缀（`AdminProblemLanguage.solutionPrefix`）。前缀挑选常用库而不是"所有库"，
避免名字冲突（如 Java 的 `java.util.*` 与 `java.awt.*` 都有 `List`）。

### 4.6 ProblemJudgeSnapshot

这是 problem-service 提供给 submission-service 的内部只读 DTO，不单独建表：

```text
ProblemJudgeSnapshot {
  problemId,
  problemTitle,
  languageId,
  codeMode,
  judgeTemplate?,      // CORE 必填：驱动代码；内部接口字段
  solutionPrefix?      // CORE 必填：该语言的前缀代码
}
```

解析条件：Problem ACTIVE/PUBLIC、语言已允许、测试数据此刻可读。响应不含测试数据地址（地址由 judging-service
判题时按冻结指纹向 problem-service 取）。

### 4.7 公开流程与跨服务检查

problem-service 在公开前完成本库检查，并调用 judging-service 的只读 readiness API：

1. 校验题面、样例、已配置语言和测试数据（`CONTENT / SAMPLES / LANGUAGE / TEST_DATA`）。
2. 逐门语言检查配置、在线节点和当前数据下的生效限制（`LANGUAGE / ONLINE_JUDGE_NODE / CALIBRATION`）。
   至少一门语言须同时通过三项。ACM 不要求起始代码或标程，CORE 还要有驱动与前缀配置。
3. 检查成功后，仅在 problem-service 本地事务写 PUBLIC、首次公开时间和审计事件；若检查之后测试数据被替换，拒绝公开。

没有跨服务事务。readiness 是公开前置证据，最终创建 Submission 时仍会重新解析 ExecutionProfile。取消公开把题目变回
PRIVATE，已有提交保留。

### 4.8 problem-service 表

```text
problem
problem_sample
problem_language
problem_audit_event
problem_package_material
problem_package_language
problem_package_import
```

生成方案和显式限额建议归题目所有。各语言的私有标程单独保存，关闭作答时保留该语言最后保存的起始代码和驱动。标定时临时提交的参考源码只有管理员明确保存为题目材料后才随题包导出。导入回执按管理员与幂等键唯一，记录原请求指纹与新题标识，支持网络中断后重试。[题包协议](./protocols/problem-package.md)

---

## 5. judging-service：节点、运行限制与调度

### 5.1 JudgeNode

判题节点声明身份与运行容量，不记录机器事实，也不归并成「判题环境」。

| 字段 | 必填 | 含义 |
|---|---:|---|
| `nodeId` | 是 | 部署配置给出的稳定标识 |
| `sessionId` | 是 | 节点进程每次启动新生成；新会话注册即接替旧进程 |
| `endpoint` | 是 | 节点对控制面的 HTTP(S) 源地址，不含凭证 |
| `languages` | 是 | 节点能判的语言，如 `["cpp"]` |
| `parallelism` / `queueSize` | 是 | 执行并发数 1–256 和排队容量 1–1024 |
| `clockRatio` | 是 | 与判题服务一致的正整数墙钟倍率 |
| `cooldownUntil` | 否 | 当前会话故障冷却截止时间 |
| `leaseExpiresAt` | 是 | 心跳租约到期时间，倍率一致且未过期时在线 |
| `createdAt` / `updatedAt` | 是 | 首次注册与最近注册/心跳时间 |

已接受过的会话记在 `judge_node_session`，已被接替的旧会话不能再夺回 nodeId。

### 5.2 LanguageCalibration

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | UUIDv7 |
| `problemId` | 是 | problem-service 外部引用 |
| `languageId` | 是 | 如 cpp |
| `limitSetId` | 否 | 限制组编号，未切换时为初始组 |
| `testDataDigest` | 是 | 设置限制所用数据的指纹，与当前指纹不符时不可用 |
| `status` | 是 | `DRAFT | RUNNING | VALID | FAILED | SUPERSEDED` |
| `kind` | 是 | `BASE` 为基准，`OVERRIDE` 为单语言覆盖 |
| `sourceType` | 是 | `MANUAL` 为手动设置，`BENCHMARK` 为标程标定。管理端读取限制时用 `method` 表达 |
| `cpuNs` | 条件 | VALID 时正整数 |
| `memoryBytes` | 条件 | VALID 时正整数 |
| `clockNs` | 否 | 显式墙钟限制 |
| `benchmarkSummary` | 否 | 参考程序的判题摘要 |
| `approvedBy` | 否 | VALID 时外部 userId |
| `approvedAt` | 否 | VALID 时必填 |
| `createdAt` | 是 | 创建时间 |
| `supersedesId` | 否 | 被替代的本库记录 |

同一题目同一限制组内最多一条 `VALID` 基准，每门语言最多一条 `VALID` 显式限制。换基准时替代旧基准及新基准语言的旧覆盖，
其他语言的覆盖保留。撤销覆盖后，有可用基准和语言模型时恢复推导。推导值不单独插入本表。

手动设置时，管理员提交当前数据指纹和所选语言生效记录的 `expectedCalibrationId`，推导时传基准 ID，
尚无生效记录时显式传 `null`。题目在用、语言已配置且数据可读时即可设置，不依赖完整题面、参考程序或在线节点。
判题服务校验并发前提和平台上限后直接写入 `VALID`，不生成标定摘要。
标程标定另需在线运行参考程序。判题结果的指纹与请求不符时，本次标定失败，旧记录保留。

### 5.3 可用节点

正式判题、自测和标定只选择在线、声明了该语言、未冷却且有容量的节点。
各实例按节点与当前会话统计未过期的请求租约。总数不得超过执行并发数加排队容量，自测最多占总容量的一半，向下取整。
调度优先选择此前未尝试、每个执行槽位平均在途请求较少的节点，自测优先避开已有正式任务的节点。
锁定节点行后复核条件并写入租约，提交事务后再发请求。无可用节点时不派发。

请求结束按唯一令牌释放。异常退出时，租约在对应调用的最长等待时间加 15 秒后失效，后续派发可清理。
节点故障使当前会话冷却 15 秒。重新注册同一会话保留冷却，旧会话的迟到响应不影响当前会话。
短时满载或冷却不改变在线状态。节点独立执行最后的请求准入。

### 5.4 ExecutionProfile

judging-service 向 submission-service 返回的只读 DTO：

```text
ExecutionProfile {
  problemId,
  languageId,
  languageCalibrationId,
  effectiveLimits { cpuNs, memoryBytes, clockNs? },
  limitSource,            // BASE、OVERRIDE 或 DERIVED
  limitDerivation,        // 仅 DERIVED 有推导记录，其他情况为 null
  executionBudgetNs,      // 必填，正式提交按同一份数据的测试点数计，自测按一个测试点计
  testDataDigest          // 解析限制所用的数据指纹，自测仍使用本次提供的输入
}
```

解析需要支持该语言的在线节点和可读的测试数据。仅采用同组中匹配当前指纹的 `VALID` 记录，优先取语言自身的覆盖或基准。
其他语言按基准、语言参数和 `maxTestcaseIoBytes` 推导。推导时 `languageCalibrationId` 指向基准记录，
`method` 也继承基准的设置方式，仅用于管理端展示。无法解析时拒绝提交，不生成默认值。

### 5.5 JudgeTask

下表保留首期领域设计。当前 Worker 使用 `DONE` 表示任务结束，通过 `JudgeCompleted` 或 `JudgeFailed`
区分结束结果。现有数据库列见 [judging-service 的 Flyway 迁移](../apps/server/judging-service/src/main/resources/db/migration/)。

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | task UUIDv7 |
| `submissionId` | 是 | submission-service 外部引用，全局唯一 |
| `status` | 是 | `READY | RUNNING | RETRY_WAITING | SUCCEEDED | DEAD` |
| `attemptNo` | 是 | 已开始尝试次数 |
| `leaseToken` | 否 | 当前租约 fencing token |
| `leaseUntil` | 否 | 租约到期时间 |
| `nextAttemptAt` | 否 | 退避后可领取时间 |
| `executionBudgetNs` | 否 | 首次解析冻结数据后保存的单次整题预算，重试复用 |
| `deadlineAt` | 是 | 从原事件时间计算的到期扫描时刻，解析前按最长 8 分钟计算 |
| `lastErrorCode` | 否 | 稳定错误码 |
| `lastErrorMessage` | 否 | 安全摘要 |
| `createdAt` | 是 | 创建时间 |
| `updatedAt` | 是 | 修改时间 |
| `finishedAt` | 否 | SUCCEEDED/DEAD 时间 |
| `rowVersion` | 是 | 条件更新 |

JudgeRequested 重复投递时依靠 Inbox.eventId 和 `judge_task(submission_id)` unique 去重。

### 5.6 JudgeAttempt

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | attempt UUIDv7 |
| `taskId` | 是 | 本库外键 |
| `attemptNo` | 是 | 题内递增 |
| `leaseToken` | 是 | 本次 fencing token |
| `nodeId` | 否 | 实际派发的节点 |
| `testDataDigest` | 否 | 这次判题实际读取的测试数据指纹（judge 随结果返回） |
| `startedAt` | 是 | 开始时间 |
| `finishedAt` | 否 | 结束时间 |
| `outcome` | 否 | `COMPLETED | RETRYABLE_FAILURE | TERMINAL_FAILURE | STALE` |
| `judgeResult` | 否 | 受 schema 和大小限制的 JSON |
| `errorCode` | 否 | 稳定错误码 |
| `errorMessage` | 否 | 安全摘要 |

`(taskId, attemptNo)` 唯一。只有 task 当前 leaseToken 与本 attempt 一致时才能把结果落为有效；迟到
Worker 记录 STALE 或直接丢弃，不能发布完成事件。

### 5.7 judging-service 表

节点与运行限制互相独立。`judge_node` 以稳定 nodeId 记录节点身份、语言、容量、倍率与心跳租约，已接受会话由 `judge_node_session` 留存，
拒绝旧进程抢回身份。`language_calibration` 按题目 × 限制组 × 语言保存显式限制与数据指纹。


```text
judge_node_registry_lock
judge_node
judge_node_session
judge_node_dispatch
language_calibration
judge_task
judge_attempt
outbox_event
inbox_event
judging_audit_event
```

---

## 6. submission-service

### 6.1 Submission

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | UUIDv7 |
| `userId` | 是 | user-service 外部引用 |
| `problemId` | 是 | problem-service 外部引用 |
| `problemTitle` | 是 | 展示快照，避免历史页面显示新标题 |
| `languageId` | 是 | 如 cpp |
| `codeMode` | 是 | `ACM | CORE` 快照 |
| `source` | 是 | 用户原始源码；CORE 不含前缀与驱动代码 |
| `status` | 是 | `PENDING | JUDGING | DONE` |
| `verdict` | 否 | DONE 后必填 |
| `cpuNs` | 否 | 所有测试点最大 CPU 时间 |
| `memoryBytes` | 否 | 所有测试点峰值最大值 |
| `score` | 否 | MVP AC=100，其它=0 |
| `message` | 否 | 受限安全摘要 |
| `testcaseResults` | 否 | 受 schema 约束 JSON |
| `createdAt` | 是 | 创建时间 |
| `startedAt` | 否 | 首次 JudgeStarted 时间 |
| `finishedAt` | 否 | DONE 时间 |
| `rowVersion` | 是 | 条件更新，防止状态回退 |

### 6.2 JudgeInput

JudgeInput 与 Submission 一对一，只能由 submission-service 内部读取：

| 字段 | 必填 | 含义 |
|---|---:|---|
| `submissionId` | 是 | 主键、本库外键 |
| `contractVersion` | 是 | JudgeRequest 契约版本 |
| `problemId` | 是 | 日志与对账，和指纹一起定位测试数据 |
| `testDataDigest` | 是 | 取自同一执行配置，判题与重试按此指纹读取数据 |
| `languageId` | 是 | language registry token |
| `completeSource` | 是 | ACM 为用户程序；CORE 为驱动文件（驱动代码） |
| `sourceSha256` | 是 | completeSource 完整性摘要 |
| `solutionSource` | 条件 | CORE 必填：用户文件 = 前缀 + 用户代码；ACM 禁止 |
| `solutionSha256` | 条件 | solutionSource 完整性摘要 |
| `solutionPrefixLineCount` | 条件 | 前缀行数（前缀中换行符的个数）；judging-service 改写报错行号用 |
| `languageCalibrationId` | 是 | 本次限制依据的记录 ID，推导时为基准 ID |
| `effectiveLimits` | 是 | 绝对限制快照 |
| `limitSource` | 是 | `BASE`、`OVERRIDE` 或 `DERIVED` |
| `limitDerivation` | 是 | 推导时的参数、计算与截断记录，非推导时显式为 `null` |
| `createdAt` | 是 | 冻结时间 |

JudgeInput 创建后禁止 UPDATE。它不包含密码、JWT、题面、隐藏输入或标准答案。

### 6.3 SubmissionRequest

创建接口要求 Idempotency-Key：

| 字段 | 必填 | 含义 |
|---|---:|---|
| `userId` | 是 | 外部 userId |
| `idempotencyKey` | 是 | 客户端请求键 |
| `requestDigest` | 是 | problemId + languageId + source 的摘要 |
| `submissionId` | 是 | 已创建 Submission |
| `createdAt` | 是 | 创建时间 |

`(userId, idempotencyKey)` 唯一。同键同摘要返回原 Submission；同键不同摘要返回冲突。

### 6.4 TestcaseResult

MVP 保存在 Submission.testcaseResults JSON：

```text
TestcaseResult {
  idx,
  name?,
  verdict,
  cpuNs?,
  memoryBytes?,
  message?,
  output?,     // 受 reveal 和大小策略控制
  diff?
}
```

不得保存或返回正式隐藏输入、标准答案全文。以后只有明确查询需求出现时才正规化子表。

### 6.5 Outbox / Inbox

Outbox 至少包含 eventId、topic、messageKey、eventType、eventVersion、payload、状态、尝试次数和时间。
Inbox 以 eventId 唯一，消费事件时与业务更新在同一个本地事务提交。

### 6.6 submission-service 表

```text
submission
judge_input
submission_request
outbox_event
inbox_event
```

---

## 7. Kafka 事件模型

### 7.1 EventEnvelope

```text
EventEnvelope {
  eventId,
  eventType,
  eventVersion,
  occurredAt,
  traceId,
  aggregateId,  // submissionId
  payload
}
```

所有事件用 submissionId 作 Kafka key。

### 7.2 judge.requests.v1

```text
JudgeRequested {
  submissionId
}
```

可以携带 contractVersion 等小型路由信息，但不得携带 source、completeSource、judgeTemplate、测试数据、
密码或 JWT。judging-service 通过内部 HTTP 拉取 JudgeInput。

### 7.3 judge.lifecycle.v1

```text
JudgeStarted {
  submissionId,
  taskId,
  attemptNo,
  startedAt
}

JudgeCompleted {
  submissionId,
  taskId,
  attemptNo,
  finishedAt,
  result { verdict, cpuNs?, memoryBytes?, score?, message?, testcaseResults? }
}

JudgeFailed {
  submissionId,
  taskId,
  attemptNo,
  finishedAt,
  errorCode,
  message
}
```

JudgeCompleted 只能携带受大小限制、可进入用户结果的数据；不携带隐藏输入或完整标准答案。

### 7.4 Submission 状态投影

```text
PENDING ──JudgeStarted──► JUDGING ──JudgeCompleted──► DONE + verdict
    │                         └──────JudgeFailed────► DONE + SE
    └────────────最终 JudgeFailed──────────────────► DONE + SE
```

条件更新规则：

- DONE 永不回退。
- 重复 JudgeStarted 不重复写 startedAt。
- 重复 JudgeCompleted 返回幂等成功，不覆盖已接受的终态。
- 失败重试由 judging-service 内部 JudgeTask 表达，不让 Submission 在 PENDING/JUDGING 间抖动。

---

## 8. 核心流程

### 8.1 创建正式提交

浏览器只提交：

```text
CreateSubmissionRequest { problemId, languageId, source }
```

流程：

1. Gateway 验证 Session；submission-service 从已校验的调用令牌取得 userId。
2. 校验 Idempotency-Key 和 source 大小。
3. HTTP 调 problem-service 获取 ProblemJudgeSnapshot。
4. HTTP 调 judging-service，按题目和语言解析 ExecutionProfile。
5. ACM 令 completeSource=source；CORE 令 completeSource=judgeTemplate、solutionSource=solutionPrefix+source，
   并记下前缀行数。
6. 分别校验大小并计算 sha256。
7. 本地事务插入 Submission、JudgeInput、SubmissionRequest 和 JudgeRequested Outbox。
8. Gateway 返回 Submission 和 `Location`。首次创建返回 `201 Created`，同一幂等键及请求内容的重放返回 `200 OK`。

步骤 3/4/5 任一失败都不创建 Submission。步骤 7 成功后不再依赖请求线程完成判题。

### 8.2 judging-service 执行

1. Inbox 去重 JudgeRequested，并以 submissionId unique 创建 JudgeTask(READY)。
2. Worker 通过条件更新领取 leaseToken，提交事务后执行外部调用。
3. 发布 JudgeStarted。
4. 使用服务身份从 submission-service 拉取 JudgeInput；校验 sha256（CORE 两份都校验）。
5. 按题号与冻结指纹向 problem-service 取地址（取不到按可重试故障处理），按对应测试点数重算执行预算。
   [任务期限](./protocols/limits.md#41-正式判题预算与任务期限)从原事件计时，剩余时间须覆盖完整预算。
   选一个可用节点（在线、支持该语言），构造带 `testDataLocation` 的 JudgeRequest；没有可用节点按可重试故障处理。
6. Go judge 按地址读取数据并按冻结的限制返回 JudgeResult（含实际读取的数据指纹）。CORE 时 judging-service
   按冻结的前缀行数改写编译诊断与运行错误片段中的用户文件行号，再保存。
7. 当前 leaseToken 匹配、租约和任务期限均有效时保存 Attempt（含数据指纹），任务置为 DONE 并发布 JudgeCompleted。
8. 可重试故障在退避后仍有足够预算时进入 RETRY_WAITING。期限或重试次数耗尽、预算不足或不可重试时，任务置为 DONE 并发布 JudgeFailed。

Worker 每轮独立检查到期任务，无须等待判题槽位。到期扫描与正常写回共用任务行锁，只能产生一次终态事件。
节点在线但暂时满载或冷却时，当前尝试标记为 WAITING_NODE，任务进入 RETRY_WAITING。
再次领取时更换租约并恢复原尝试编号，沿用同一条 JudgeStarted。尚未发起调用的等待不消耗执行重试次数。
节点全部离线、实际派发返回过载或传输失败仍按原次数上限执行。预留节点后、派发前再次核对当前任务租约。

RETRY_WAITING 再次领取时沿用已存预算与期限，JudgeInput 仍取提交时冻结的记录。每次尝试均须匹配同一数据指纹，缺少指纹时拒绝执行。

### 8.3 自定义测试

自定义测试不创建 Submission、JudgeTask 或 Kafka 事件：

```text
CustomRunRequest { problemId, languageId, source, inputText }
```

submission-service 复用 ProblemJudgeSnapshot、ExecutionProfile 和 CORE 合并规则，然后同步调用
judging-service trial API（CORE 带上驱动文件、用户文件与前缀行数）。judging-service 同样改写报错行号。judging-service 使用独立限流调用 Go judge `mode=trial`，返回 stdout/stderr、
资源用量和运行状态。结果不影响通过状态。

### 8.4 公开题目

1. problem-service 做本库检查（内容、样例、语言、模板、测试数据）。
2. 调 judging-service 验证至少一门已配置语言同时具有在线节点和适用于当前数据的生效限制。
3. 本地事务写 PUBLIC、首次公开时间、追加审计；检查之后数据被替换则拒绝。

### 8.5 更换测试数据

管理员可上传 ZIP 或在工作台按当前指纹明确保存文件修改。problem-service 校验后写成新的协议目录并原子切换地址，立即生效。
在线编辑未改动的文件保留原始字节。私有题换数据后需重新设置或标定。公开题由管理员核对直接限制后，先准备独立的新限制组，再一次切换地址与组号。
已冻结的 JudgeInput 不变，排队及重试的判题仍使用原指纹对应的完整数据。

### 8.6 更换或升级判题节点

新节点以自己的 nodeId 注册后即可参与路由，不需要环境切换，也不需要交付任何数据（它按地址自己读）。运行限制不绑定机器。
性能差异需要调整时，可重新设置或标定。已有 JudgeInput 冻结的限制不受影响。

---

## 9. Go judge 边界

目标 JudgeRequest：

```text
JudgeRequest {
  submissionId,
  problemId,             // 日志/对账
  testDataLocation,      // 测试数据目录的地址（submit 必填，trial 不用）
  languageId,
  source,                // ACM 为完整程序；CORE 为驱动文件
  solutionSource?,       // CORE：用户文件；文件名由契约按语言固定
  limits { cpuNs, memoryBytes, clockNs? },
  mode?,                 // submit | trial
  testcases?             // trial 文本 testcases
}
```

Go judge 不知道：userId、codeMode、LanguageCalibration、Submission 状态、Kafka 或 Java
数据库，也不改写报错。它只按请求执行；JudgeResult 带回 `testDataDigest`（这次读取的数据指纹）。

执行层（judge 进程内）与 sandbox 执行器不需要因微服务、测试数据交付方式或 CORE 改变。

---

## 10. 面向前端的读模型

### 10.1 ProblemSummary

problem-service 返回题目事实：

```text
problemId, slug,
title, difficulty, tags, codeMode, allowedLanguages
```

用户 solveStatus 属于 submission-service。Gateway 需要时通过批量接口组合，不让 problem-service 跨库
查询 Submission。

### 10.2 ProblemDetail

```text
problemId, slug, codeMode,
title, statementMarkdown,
inputDescriptionMarkdown, outputDescriptionMarkdown,
constraintsMarkdown?, hintMarkdown?, samples[],
allowedLanguages[] { languageId, starterCode }
```

驱动代码、测试数据地址与指纹、manifest、标定和隐藏数据不返回普通用户。前缀代码目前也不返回。

### 10.3 SubmissionDetail

submission-service 可独立返回：

```text
id, userId,
problemId, problemTitle,
languageId, codeMode,
status, verdict?, cpuNs?, memoryBytes?, score?, message?, testcaseResults?,
createdAt, startedAt?, finishedAt?
```

因为标题已在创建时快照，查询不需要跨服务 JOIN。用户默认只能读取自己的 source。

### 10.4 管理读模型

管理页面可以由 Gateway/BFF 组合：

- problem-service：题目、语言、驱动代码、前缀修改时间、测试数据指纹。
- judging-service：节点、生效限制及其设置方式、标定、任务和 Attempt。
- submission-service：结果与失败分布。

组合查询不是跨服务写事务；各响应必须保留 source service。

---

## 11. 数据库与索引清单

### user-service schema

```text
user_account(username) unique
user_audit_event(actor_user_id, created_at) index
```

### problem-service schema

```text
problem(slug) unique
problem(visibility, status, updated_at, id) index
problem_sample(problem_id, ordinal) unique
problem_language(problem_id, language_id) unique
```

### submission-service schema

```text
submission(user_id, created_at) index
submission(problem_id, created_at) index
submission(status, created_at) index
judge_input(submission_id) primary key
submission_request(user_id, idempotency_key) unique
outbox_event(status, next_attempt_at) index
inbox_event(event_id) unique
```

### judging-service schema

```text
judge_node(node_id) primary key
judge_node_session(node_id, session_id) primary key
judge_node_dispatch(token) primary key
judge_node_dispatch(node_id, session_id, expires_at, workload)
language_calibration(problem_id, language_id, valid_slot) unique
language_calibration(problem_id, base_valid_slot) unique
judge_task(submission_id) unique
judge_task(status, next_attempt_at, lease_until) index
judge_task(status, deadline_at) index
judge_attempt(task_id, attempt_no) unique
outbox_event(status, next_attempt_at) index
inbox_event(event_id) unique
```

服务内外键默认 RESTRICT。跨服务引用不建立外键，也不把 UUID 重新编号。

---

## 12. ACM 与 CORE 示例

### 12.1 ACM A+B

```text
problem-service:
  p-1(codeMode=ACM, testDataLocation=<root>/p-1)
  p-1/cpp(starterCode="", judgeTemplate=null)

judging-service:
  p-1 + cpp → cal-1 VALID(kind=BASE, sourceType=MANUAL, cpuNs=1000000000, memoryBytes=268435456, testDataDigest=d-1)

submission-service:
  source = 完整 C++
  completeSource = source
  Submission + JudgeInput + JudgeRequested

judging-service → Go judge（判题时才向 problem-service 取地址）:
  source=完整 C++，testDataLocation=<root>/p-1
```

### 12.2 CORE A+B

```text
problem-service:
  language cpp: solutionPrefix = "#include <bits/stdc++.h>\nusing namespace std;\n"（2 行）
  p-core-1(codeMode=CORE, testDataLocation=<root>/p-core-1)
  p-core-1/cpp:
    starterCode   = "class Solution {\npublic:\n    int add(int a, int b) {\n\n    }\n};\n"
    judgeTemplate = "#include \"solution.cpp\"\nint main() { ... Solution().add(a, b) ... }"

用户 source:
  "class Solution {\npublic:\n    int add(int a, int b) { return a + b; }\n};\n"

submission-service:
  completeSource = judgeTemplate                    （驱动文件 Main.cpp）
  solutionSource = solutionPrefix + source          （用户文件 solution.cpp）
  solutionPrefixLineCount = 2
  原 source 存 Submission，其余存 JudgeInput

judging-service → Go judge:
  source = 驱动文件，solutionSource = 用户文件 + 文本 .in/.out
  judge 写入 Main.cpp 与 solution.cpp，编译 Main.cpp

judging-service 改写报错:
  solution.cpp:5:20: error: ...  →  solution.cpp:3:20: error: ...（用户第 3 行）
  Main.cpp:6:...                 →  原样保留
```

驱动代码或前缀修改后立即对新提交生效；旧 Submission 的 JudgeInput 已保留实际送判的两个文件与前缀行数，
不会被重新解释。

---

## 13. contracts v2 基线

实现顺序：

```text
contracts → Go contract/实现 → Java DTO/服务 → Gateway OpenAPI → web
```

### 13.1 已更新契约

`contracts/submission.json`：

- 新增 languageCalibrationId。题目没有版本，不含 problemVersionId 或 testDataVersionId。
- 新增 codeMode、effectiveLimits。
- language 统一为 languageId。
- time/memory 统一为 cpuNs/memoryBytes。
- 测试点结果统一为 testcaseResults。
- CreateSubmissionRequest 仍只有 problemId、languageId、source。

`contracts/judge.schema.json`：

- submit 使用 testDataLocation 定位测试数据目录（协议见 protocols/testdata.md）；problemId 只作日志。
- JudgeResult 新增可选 testDataDigest。
- source：ACM 为完整程序，CORE 为驱动文件；CORE 另带 solutionSource（2026-10-17）。
- time/memory 迁移到 cpuNs/memoryBytes。

### 13.2 已新增契约

- `problem-judge-snapshot.schema.json`
- `execution-profile.schema.json`
- `judge-events.schema.json`
- `judge-input.schema.json`（submission-service 内部读取）
- `problem-test-data.schema.json`（problem-service → judging-service：测试数据的地址、指纹、测试点数）

事件 schema 通过封闭 payload 字段、诊断长度/结果数量约束和 1 MiB 总消息语义明确禁止源码与隐藏数据；
总序列化字节上限由 producer 和 broker 执行。

### 13.3 不变化

- 执行层的 `RunSpec`（`internal/contract`）不知道题目或 CORE。
- `contracts/verdict.json` 保持 verdict 集合真源。
- 执行层 Status 与 judge Verdict 继续分离。

---

## 14. MVP 明确不做

- 多工作空间与完整 RBAC。
- SPJ、交互题、部分分、子任务和 hack 数据。
- 通用 CORE 函数签名和值编解码框架；驱动代码自动生成。
- 修改驱动代码或前缀时自动作废运行限制（目前只提示重新检查）。
- 改前缀前用样例程序试编译或新增语言。
- 自动重判和面向用户的重判任务。
- WebSocket/SSE 推送；web 先轮询。
- Agent、模型供应商和提示词模型。
- 语言倍率作为最终限制。
- testcaseResults 正规化子表。
- Kafka 携带源码、模板、测试数据或完整标准答案。
- 服务共享数据库、跨服务 JOIN 或 XA/2PC。

---

## 15. 验收清单

- [ ] 每个核心实体只有一个写入服务。
- [ ] role 枚举严格使用 USER/ADMIN。
- [ ] 公开题目的修改立即生效，须保留完整题面和至少一组样例，每组输入或输出至少有一侧非空；只有从未公开过的题目可以删除。
- [ ] ProblemJudgeSnapshot 只在题目公开且测试数据可读时返回，不含测试数据地址。
- [ ] ExecutionProfile 同时验证在线节点、可读测试数据和适用于当前数据的有效限制。
- [ ] 创建提交失败时不留下半条 Submission。
- [ ] Submission、JudgeInput、幂等记录和 JudgeRequested Outbox 同事务创建。
- [ ] CORE 的驱动文件、用户文件（前缀 + 用户代码）与前缀行数冻结在 JudgeInput；报错中的用户文件行号与编辑器一致。
- [ ] Kafka 不包含源码、模板、JWT 或隐藏数据。
- [ ] 重复 JudgeRequested 只产生一个 JudgeTask。
- [ ] 租约过期 Worker 的迟到结果不能覆盖当前结果。
- [ ] Submission DONE 不回退，最终基础设施失败映射为 DONE + SE。
- [x] judge 按 testDataLocation 读取数据，结果带回数据指纹。
- [ ] 调整运行限制不修改旧 JudgeInput，旧任务仍按冻结的限制判题。
- [ ] 普通用户 API 不返回驱动代码、隐藏数据或完整标准答案。
- [x] contracts 先于 Go/Java/web 实现迁移。

---

## 16. 相关文档

| 文档 | 作用 |
|---|---|
| [`product.md`](./product.md) | 产品范围、优先级和全局验收基线 |
| [architecture.md](./architecture.md) | 服务拓扑和通信边界 |
| [backend.md](./backend.md) | Java 技术栈、可靠消息和安全基线 |
| [database-design.md](./database-design.md) | MySQL 表、列、约束、索引、事务与 Flyway 迁移基线 |
| [engine.md](./engine.md) | Go judge / sandbox 内部执行模型 |
| [`../contracts/`](../contracts/) | 已迁移的跨服务与跨语言字段真源 |
