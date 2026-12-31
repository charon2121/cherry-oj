# cherry-oj 业务数据模型

> 状态：MVP 目标设计，contracts v2 已对齐；2026-10-07 起题目没有版本、测试数据按[协议](./protocols/testdata.md)交付
> 产品需求真源：[`product.md`](./product.md)
> 系统拓扑：[architecture.md](./architecture.md)
> 后端技术基线：[backend.md](./backend.md)
> MySQL 物理模型：[database-design.md](./database-design.md)
> 契约字段真源：[`../contracts/`](../contracts/)——contracts v2 已按 §13 对齐本模型。

本文说明模块化单体的数据所有权、提交冻结和一致性。
[默认开发和测试架构](./architecture.md#目标架构)将单一写入者的职责落实到业务模块，异步任务由 RabbitMQ 推送。

## 业务模块的数据边界

下表按[模块协作规则](./architecture.md#模块如何协作)列出模块写入方。表名取自单体 Flyway 迁移，
用于定位事实来源。入口、应用层协调代码和消息消费者都通过负责模块操作数据。

| 目标写入方 | 当前来源 | 业务表 |
| --- | --- | --- |
| 账号 | V1 | `user_account`、`user_login_session`、`user_audit_event` |
| 题目 | V2 | `problem`、`problem_sample`、`language`、`problem_language`、`problem_retired_test_data`、`problem_audit_event` |
| 题目（助手编辑记录） | V11 | `problem_agent_edit` |
| 题目（题包） | V2 | `problem_package_material`、`problem_package_language`、`problem_package_import` |
| 出题任务与数据验证 | V2、V17 | `problem_authoring_job`、`problem_authoring_queue`、`problem_verification_program` |
| 提交 | V4 | `submission`、`judge_input`、`submission_request` |
| 判题（节点和容量） | V3 | `judge_node_registry_lock`、`judge_node`、`judge_node_session`、`judge_node_dispatch` |
| 判题（限制和执行） | V3、V4 | `language_calibration`、`judging_audit_event`、`judge_task`、`judge_attempt` |
| 私有文件 | V8 | `stored_file` |
| AI 助手 | V6、V9、V10、V12、V13、V14、V15、V16、V18 | `agent_bot`、`agent_conversation`、`agent_message`、`agent_run`、`agent_step`、`agent_artifact`、`agent_memory`、`agent_trigger`、`agent_condition_wait` |
| AI 助手（个人模型目录） | V7、V10 | `agent_connection`、`agent_model_profile` |
| AI 助手（模型用量） | V19 | `agent_model_usage` |

单体的 40 张业务表与共用的 `task_outbox` 位于[同一业务库](./database-design.md#模块化单体的目标库)，合计 41 张表。
`problem_authoring_queue` 的单行记录负责出题并发控制和租约，排队任务本身保存在 `problem_authoring_job`。
`problem_verification_program` 按题目和验证类型保存当前版本，历史程序快照、所选数据指纹及报告保存在 VERIFY 任务中。

Bot 与模型目录按管理员隔离。`agent_connection` 保存目录版本和默认连接编号，每份命名连接及密钥密文保存在 `agent_model_profile`。
`agent_bot.connection_id` 为空时跟随默认连接，否则固定使用本人指定的连接。Bot 的执行模式和题目范围与工具授权共同决定可执行操作。

一位 Bot 对应唯一聊天。记忆属于单个 Bot，消息、任务、步骤、产物和触发器受会话归属约束。`agent_step.id` 只标识一次决策、工具或唤醒步骤。
`agent_model_usage` 按模型步骤和尝试号记录可核实的输入、输出 token 数。子任务的用量同时计入根任务，预算以 `agent_run` 的根任务汇总为准。
启停状态由 `agent_bot.enabled` 保存。清空聊天时原编号退役，未取消的提醒和订阅转到新会话。删除 Bot 同时删除其个人数据，题目模块的操作审计独立保留。
同一会话中的消息按序号读取，增量文字在回复完成前不进入消息历史。审批关联原步骤、参数和对象基线。

模块间传递业务标识，由各自的持久化代码处理存储差异。

- 账号和题目主键是 `BINARY(16)`，提交中的用户和题目引用是 `CHAR(36)`。同一 UUID 必须往返一致。
- 题目和历史目录以 `NULL` 表示默认限制组，判题的 `language_calibration` 用零长度字节串参与唯一约束。
  默认组和任意一个显式的 16 字节编号都要区分，不能用全零 UUID 代替默认组。
- `judge_task.id` 是任务编号，`judge_task.submission_id` 才是冻结输入的查询依据。重试沿用原提交和任务，
  由 `judge_attempt` 的任务编号与尝试号确定具体执行。

## 1. 数据所有权总图

见[业务模块的数据边界](#业务模块的数据边界)与[模块如何协作](./architecture.md#模块如何协作)。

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

助手把对话输入序号、后台工作区、修正次数、仅发布范围与最近修订时间保存在 `agent_run`。工作区记录目标、计划、补充要求、进展、题号及交付检查的快照，题目模块仍是实际业务状态的来源。`agent_step.held` 标记等待会话调度的操作，投递时在同一事务解除等待并安排任务通知。

助手修改在用公开题面后，题目模块以原操作编号保存实际变化字段的前后值，供原管理员和 Bot 撤销。
只有题目仍在用且公开、行版本与变更后的值均匹配时才能恢复这些字段。撤销仍是对当前题目的普通写入，既有提交的冻结输入保持不变。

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

JudgeInput 与 Submission 在同一个提交模块本地事务创建。修改题目、替换测试数据或调整运行限制
都不会改变已有 JudgeInput。

### 2.3 删除规则

- 从未公开过的题目（`published_at` 为空）可以删除。题面、样例、语言和审计事件一并删除，已发出的测试数据地址
  按[测试数据协议](./protocols/testdata.md)保留和回收。
- 公开过的题目只能归档，不得物理删除。
- 被 JudgeInput 引用的 LanguageCalibration 不得物理删除，替代或撤销时将旧记录标为 `SUPERSEDED`。
- Submission、JudgeInput、JudgeTask、JudgeAttempt 和审计事件默认不级联删除。
- 跨模块删除不依赖数据库 cascade；将来实现用户数据删除时单独设计保留与匿名化流程。

---

## 3. 账号模块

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

Web 入口将浏览器会话保存在 Redis。账号模块保存会话标识摘要和登录记录，通过 `sessionVersion` 和安全事件使已有会话失效。

### 3.2 账号模块表

```text
user_account
user_login_session
user_audit_event
```

其他模块只保存 `userId` 和必要展示快照，不对 user_account 建数据库外键。

---

## 4. 题目模块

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
| `createdBy` | 是 | 账号模块的 userId，仅作外部引用 |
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
| `problemId` | 是 | 题目模块内的外键，指向 `problem.id` |
| `ordinal` | 是 | 从 1 开始的展示顺序 |
| `inputText` | 是 | stdin 文本 |
| `expectedOutputText` | 是 | 期望 stdout |
| `explanationMarkdown` | 否 | 样例解释 |

私有草稿可暂存未填写的样例。公开题每组样例的输入和输出至少有一侧非空，保留空格和换行。

`(problemId, ordinal)` 唯一。ACM 与 CORE 都使用文本 stdin/stdout。

### 4.3 ProblemLanguage

| 字段 | 必填 | 含义 |
|---|---:|---|
| `problemId` | 是 | 题目模块内的外键，指向 `problem.id` |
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

这是题目模块提供给提交模块的内部只读 DTO，不单独建表：

```text
ProblemJudgeSnapshot {
  problemId,
  problemTitle,
  languageId,
  codeMode,
  judgeTemplate?,      // CORE 必填，驱动代码仅在模块间传递
  solutionPrefix?      // CORE 必填：该语言的前缀代码
}
```

解析条件：Problem ACTIVE/PUBLIC、语言已允许、测试数据此刻可读。响应不含测试数据地址（地址由判题模块
判题时按冻结指纹向题目模块取）。

### 4.7 公开流程与跨模块检查

题目模块在公开前校验题目和数据，并调用判题模块的批量就绪检查。

1. 校验题面、样例、已配置语言和测试数据（`CONTENT / SAMPLES / LANGUAGE / TEST_DATA`）。
2. 逐门语言检查配置、在线节点和当前数据下的生效限制（`LANGUAGE / ONLINE_JUDGE_NODE / CALIBRATION`）。
   至少一门语言须同时通过三项。ACM 不要求起始代码或标程，CORE 还要有驱动与前缀配置。
3. 检查成功后，仅在题目模块本地事务写 PUBLIC、首次公开时间和审计事件；若检查之后测试数据被替换，拒绝公开。

公开检查在题目写入事务外完成。就绪结果只用于本次公开，最终创建 Submission 时仍会重新解析 ExecutionProfile。取消公开把题目变回
PRIVATE，已有提交保留。

### 4.8 题目模块表

```text
problem
problem_sample
problem_language
problem_audit_event
problem_agent_edit
problem_package_material
problem_package_language
problem_package_import
```

生成方案和显式限额建议归题目所有。各语言的私有标程单独保存，关闭作答时保留该语言最后保存的起始代码和驱动。标定时临时提交的参考源码只有管理员明确保存为题目材料后才随题包导出。导入回执按管理员与幂等键唯一，记录原请求指纹与新题标识，支持网络中断后重试。[题包协议](./protocols/problem-package.md)

---

## 5. 判题模块：节点、运行限制与调度

### 5.1 JudgeNode

判题节点声明身份与运行容量，不记录机器事实，也不归并成「判题环境」。

| 字段 | 必填 | 含义 |
|---|---:|---|
| `nodeId` | 是 | 部署配置给出的稳定标识 |
| `sessionId` | 是 | 节点进程每次启动新生成；新会话注册即接替旧进程 |
| `endpoint` | 是 | 节点对控制面的 HTTP(S) 源地址，不含凭证 |
| `languages` | 是 | 节点能判的语言，如 `["cpp"]` |
| `parallelism` / `queueSize` | 是 | 执行并发数 1–256 和排队容量 1–1024 |
| `clockRatio` | 是 | 与判题模块一致的正整数墙钟倍率 |
| `cooldownUntil` | 否 | 当前会话故障冷却截止时间 |
| `leaseExpiresAt` | 是 | 心跳租约到期时间，倍率一致且未过期时在线 |
| `createdAt` / `updatedAt` | 是 | 首次注册与最近注册/心跳时间 |

已接受过的会话记在 `judge_node_session`，已被接替的旧会话不能再夺回 nodeId。

### 5.2 LanguageCalibration

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | UUIDv7 |
| `problemId` | 是 | 题目模块外部引用 |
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
| `supersedesId` | 否 | 同表中被替代的限制记录 |

同一题目同一限制组内最多一条 `VALID` 基准，每门语言最多一条 `VALID` 显式限制。换基准时替代旧基准及新基准语言的旧覆盖，
其他语言的覆盖保留。撤销覆盖后，有可用基准和语言模型时恢复推导。推导值不单独插入本表。

手动设置时，管理员提交当前数据指纹和所选语言生效记录的 `expectedCalibrationId`，推导时传基准 ID，
尚无生效记录时显式传 `null`。题目在用、语言已配置且数据可读时即可设置，不依赖完整题面、参考程序或在线节点。
判题模块校验并发前提和平台上限后直接写入 `VALID`，不生成标定摘要。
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

判题模块向提交模块返回的只读 DTO：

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

任务的提交编号唯一，状态依次为 `READY`、`RUNNING`、按需进入的 `RETRY_WAITING` 和终态 `DONE`。
尝试号、租约与截止时间控制并发。原始受理时间和冻结预算决定任务期限，重复投递不得重置期限。
物理字段见[单体 V4 迁移](../apps/server/cherry-server/src/main/resources/db/migration/V4__submissions_and_judging.sql)。

### 5.6 JudgeAttempt

每次尝试由任务编号和尝试号唯一确定。记录租约、实际派发的节点、起止时间、执行状态、故障码和实际数据指纹。
等待容量用 `WAITING_NODE`，不增加尝试次数。完成记 `COMPLETED`，执行失败记 `FAILED`。
执行者失联导致租约过期时记 `ABANDONED` 和 `LEASE_EXPIRED`，不将中断归因给判题节点。
迟到结果不能覆盖有效租约或终态。

## 6. 提交模块

### 6.1 Submission

| 字段 | 必填 | 含义 |
|---|---:|---|
| `id` | 是 | UUIDv7 |
| `userId` | 是 | 账号模块外部引用 |
| `problemId` | 是 | 题目模块外部引用 |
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
| `createdAt` | 是 | 创建时间 |
| `startedAt` | 否 | 首次开始判题的时间 |
| `finishedAt` | 否 | DONE 时间 |
| `rowVersion` | 是 | 条件更新，防止状态回退 |

### 6.2 JudgeInput

JudgeInput 与 Submission 一对一，由提交模块保存，判题任务通过模块接口按提交编号读取。

| 字段 | 必填 | 含义 |
|---|---:|---|
| `submissionId` | 是 | 主键，同时是指向 `submission.id` 的外键 |
| `contractVersion` | 是 | JudgeRequest 契约版本 |
| `problemId` | 是 | 日志与对账，和指纹一起定位测试数据 |
| `testDataDigest` | 是 | 取自同一执行配置，判题与重试按此指纹读取数据 |
| `languageId` | 是 | language registry token |
| `completeSource` | 是 | ACM 为用户程序；CORE 为驱动文件（驱动代码） |
| `sourceSha256` | 是 | completeSource 完整性摘要 |
| `solutionSource` | 条件 | CORE 必填：用户文件 = 前缀 + 用户代码；ACM 禁止 |
| `solutionSha256` | 条件 | solutionSource 完整性摘要 |
| `solutionPrefixLineCount` | 条件 | 前缀行数（前缀中换行符的个数）；判题模块改写报错行号用 |
| `languageCalibrationId` | 是 | 本次限制依据的记录 ID，推导时为基准 ID |
| `effectiveLimits` | 是 | 绝对限制快照 |
| `limitSource` | 是 | `BASE`、`OVERRIDE` 或 `DERIVED` |
| `limitDerivation` | 是 | 推导时的参数、计算与截断记录，非推导时显式为 `null` |
| `createdAt` | 是 | 冻结时间 |

JudgeInput 创建后禁止 UPDATE。它不包含密码、令牌、题面、隐藏输入或标准答案。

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

Go judge 逐点返回执行判定和资源用量。正式提交按[读模型](../contracts/submission.json)投影，
不返回逐点隐藏输入、标准答案、程序输出或差异。自测只使用用户本次提供的输入。

## 7. 任务通知模型

[任务通知](./protocols/task-messages.md)引用判题任务、出题任务或助手步骤。一次尝试对应一条通知，改期沿用原事件编号，发布确认与业务结清分开记录。
正式提交的可见状态由对应的任务事务直接更新。出题产物仍需审核，生成完成不能自动应用。

## 8. 核心流程

正式提交先核对幂等键，冻结题目、语言、限制和数据指纹，与任务及通知一起写入。执行时锁定指定任务，复核尝试号和期限，
结束事务后按指纹取得数据并调用 Go judge。回写核对租约，原子更新任务、尝试、提交读模型与通知。
详见[正式提交流程](./architecture.md#6-正式提交流程)与[事务边界](./database-design.md#记录与事务)。

### 8.1 公开题目

1. 题目模块检查内容、样例、语言、模板和测试数据。
2. 调用判题模块验证至少一门已配置语言同时具有在线节点和适用于当前数据的生效限制。
3. 本地事务写 PUBLIC、首次公开时间、追加审计；检查之后数据被替换则拒绝。

### 8.2 更换测试数据

管理员可上传 ZIP 或在工作台按当前指纹明确保存文件修改。题目模块校验后写成新的协议目录并原子切换地址，立即生效。
在线编辑未改动的文件保留原始字节。私有题换数据后需重新设置或标定。公开题由管理员核对直接限制后，先准备独立的新限制组，再一次切换地址与组号。
已冻结的 JudgeInput 不变，排队及重试的判题仍使用原指纹对应的完整数据。

### 8.3 更换或升级判题节点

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

Go judge 不知道：userId、codeMode、LanguageCalibration、Submission 状态、RabbitMQ 或 Java
数据库，也不改写报错。它只按请求执行；JudgeResult 带回 `testDataDigest`（这次读取的数据指纹）。

judge 进程内的执行层与 sandbox 执行器只接收执行所需的文件和参数，无需了解业务模块、测试数据的交付方式或代码模式。

---

## 10. 面向前端的读模型

### 10.1 ProblemSummary

题目模块返回题目事实：

```text
problemId, slug,
title, difficulty, tags, codeMode, allowedLanguages
```

个人作答进度属于提交模块。浏览器通过 `GET /api/submissions/progress` 批量查询，再按题号与题库列表关联。题目模块不读取提交表。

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

提交模块可独立返回：

```text
id, userId,
problemId, problemTitle,
languageId, codeMode,
status, verdict?, cpuNs?, memoryBytes?, score?, message?,
createdAt, startedAt?, finishedAt?
```

因为标题已在创建时快照，查询不需要跨模块 JOIN。用户默认只能读取自己的 source。

### 10.4 管理读模型

管理页面通过[单体 Web 入口](../contracts/web-api.openapi.json)读取账号、题目和判题节点信息。
题目工作台按题号读取题目模块的题面、语言、测试数据指纹和出题任务。查询生效限制和公开条件时，
题目模块在进程内调用判题模块。各模块只读取自己负责的表，组合查询不写入业务数据。

---

## 11. 数据库与索引清单

见[物理模型](./database-design.md)和[单体迁移](../apps/server/cherry-server/src/main/resources/db/migration)。

## 12. ACM 与 CORE 示例

### 12.1 ACM A+B

```text
题目模块:
  p-1(codeMode=ACM, testDataLocation=<root>/.store/published/<题号>-<上传编号>)
  p-1/cpp(starterCode="", judgeTemplate=null)

判题模块:
  p-1 + cpp → cal-1 VALID(kind=BASE, sourceType=MANUAL, cpuNs=1000000000, memoryBytes=268435456, testDataDigest=d-1)

提交模块:
  source = 完整 C++
  completeSource = source
  Submission + JudgeInput + JudgeTask + task_outbox

判题模块 → Go judge（判题时才向题目模块取地址）:
  source=完整 C++，testDataLocation=<root>/.store/published/<题号>-<上传编号>
```

### 12.2 CORE A+B

```text
题目模块:
  language cpp: solutionPrefix = "#include <bits/stdc++.h>\nusing namespace std;\n"（2 行）
  p-core-1(codeMode=CORE, testDataLocation=<root>/.store/published/<题号>-<上传编号>)
  p-core-1/cpp:
    starterCode   = "class Solution {\npublic:\n    int add(int a, int b) {\n\n    }\n};\n"
    judgeTemplate = "#include \"solution.cpp\"\nint main() { ... Solution().add(a, b) ... }"

用户 source:
  "class Solution {\npublic:\n    int add(int a, int b) { return a + b; }\n};\n"

提交模块:
  completeSource = judgeTemplate                    （驱动文件 Main.cpp）
  solutionSource = solutionPrefix + source          （用户文件 solution.cpp）
  solutionPrefixLineCount = 2
  原 source 存 Submission，其余存 JudgeInput

判题模块 → Go judge:
  source = 驱动文件，solutionSource = 用户文件 + 文本 .in/.out
  judge 写入 Main.cpp 与 solution.cpp，编译 Main.cpp

判题模块改写报错:
  solution.cpp:5:20: error: ...  →  solution.cpp:3:20: error: ...（用户第 3 行）
  Main.cpp:6:...                 →  原样保留
```

驱动代码或前缀修改后立即对新提交生效；旧 Submission 的 JudgeInput 已保留实际送判的两个文件与前缀行数，
不会被重新解释。

---

## 13. 契约基线

字段与协议入口见[协议总览](./protocols/README.md)。`JudgeInput` 与 `ExecutionProfile` 的数据指纹均必填。
