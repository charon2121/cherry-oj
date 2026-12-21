# cherry-oj MVP MySQL 物理数据模型

> 状态：MVP 目标设计；2026-10-07 起题目没有版本，当前数据保存地址和限制组，旧数据按指纹保留索引（见[测试数据协议](./protocols/testdata.md)）
> 产品需求真源：[`product.md`](./product.md)
> 服务与数据所有权：[architecture.md](./architecture.md)
> 领域模型：[data-model.md](./data-model.md)
> 后端技术基线：[backend.md](./backend.md)
> 跨服务字段真源：[`../contracts/`](../contracts/)

本文把 `data-model.md` 中的领域实体落成 MySQL 8.4 LTS 可实施的物理模型。它确定表、列、类型、
主键、服务内外键、唯一约束、检查约束、索引、事务边界和 Flyway 拆分方式；Java 实体、Mapper 和
Migration 必须以本文为依据，但跨服务 DTO 的字段与可选性仍以 `contracts/*.json` 为最高优先级。
各服务实际使用的表结构以其 `src/main/resources/db/migration/` 下已合入的 Flyway 迁移为准。

---

## 1. 范围与结论

### 1.1 本次覆盖

MVP 有四个持久化服务，每个服务拥有独立 database/schema 和账号：

```text
user-service        → cherry_oj_user
problem-service     → cherry_oj_problem
submission-service  → cherry_oj_submission
judging-service     → cherry_oj_judging
```

`gateway-service` 的浏览器 Session 存 Redis，不建立业务表。Go judge 与 sandbox 不读取 Java 服务
数据库。测试数据按协议写成目录，生成产物和大报告进入私有文件/对象存储，MySQL 只保存目录地址和必要状态。

本设计覆盖传统 OJ 纵向 MVP：用户、题目（无版本）、ACM/CORE 模板、测试数据地址、判题节点、
绑定数据指纹的运行限制、提交快照、Outbox/Inbox、判题任务与尝试。PRD 阶段 2 的生成器、校验器、oracle、参考程序、
原始基准样本和验证报告需要在题目工厂开工前另行扩展，不在首批 migration 中提前建空表。

### 1.2 明确不做

- 不建立 workspace、tenant、班级、竞赛、Agent 或多管理员协作表。
- 不跨 database 建外键、JOIN、视图或共享 Mapper。
- 不使用 XA/2PC、数据库触发器、存储过程或事件调度器承载业务流程。
- 不用 JPA `ddl-auto` 或应用启动时自动改表；所有 DDL 只通过 Flyway。
- 不把测试数据正文、标准答案、完整编译产物、JWT、Cookie 或密钥写入业务表；测试数据内容以地址下的 `testdata.json` 和文件为准。限制、执行快照与历史目录通过指纹关联。
- 不为 `testcaseResults` 提前建立子表；MVP 保持受限 JSON 快照。

---

## 2. 全局物理约定

### 2.1 引擎、字符集与时区

- MySQL 版本固定为 8.4 LTS，存储引擎固定为 InnoDB。
- database 默认字符集为 `utf8mb4`，默认排序规则为 `utf8mb4_0900_ai_ci`。
- 稳定 token、hash、slug、语言 ID、节点 ID 和事件类型列显式使用 `ascii_bin`，避免大小写折叠。
- 用户名使用 `utf8mb4_0900_as_ci`：大小写不敏感但重音敏感；应用层还要在写入前做 Unicode 规范化。
- 所有连接会话固定 `time_zone = '+00:00'`；时间点使用 `DATETIME(6)`，Java 使用 `Instant`。
- 不依赖 `ON UPDATE CURRENT_TIMESTAMP` 隐式写时间，所有时间由应用显式传入。

database 由部署层创建，而不是由某个业务服务创建：

```sql
CREATE DATABASE cherry_oj_user
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE cherry_oj_problem
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE cherry_oj_submission
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE cherry_oj_judging
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

生产环境建议把 Flyway 迁移账号与运行账号分开：迁移账号拥有本 schema DDL 权限；运行账号只拥有本
schema 所需的 `SELECT / INSERT / UPDATE / DELETE`，没有其它 schema 权限。

### 2.2 类型映射

| 语义 | MySQL 类型 | 说明 |
|---|---|---|
| UUIDv7 | `BINARY(16)` | Java/API 使用标准 UUID 字符串；统一 MyBatis TypeHandler |
| SHA-256 | `BINARY(32)` | API 输出时编码为 64 位小写 hex |
| 时间点 | `DATETIME(6)` | UTC，微秒精度 |
| CPU/墙钟 ns | `BIGINT` | 正值限制或非负测量值，必须带 `CHECK` |
| 内存 bytes | `BIGINT` | 正值限制或非负测量值，必须带 `CHECK` |
| 状态/类型 | `VARCHAR` + `CHECK` | 不使用 MySQL `ENUM`，降低兼容演进成本 |
| Markdown/源码 | `MEDIUMTEXT` | API 仍必须在入库前执行更小的业务大小限制 |
| 结构化快照 | `JSON` | 仅用于 tags、manifest、结果、事件 payload 和审计详情 |
| 乐观锁 | `BIGINT` | 从 0 开始，更新使用 `WHERE row_version = ?` |

UUID 以 RFC 4122/9562 网络字节序原样保存，不使用 `UUID_TO_BIN(uuid, 1)` 的时序重排模式。UUIDv7 本身
已经时间有序；Java TypeHandler、测试数据和排障 SQL 必须使用同一种 16 字节布局。

### 2.3 命名、外键与删除

- 表、列、约束和索引统一 `lower_snake_case`；表名必须使用单数形式。用户主表使用
  `user_account`，不使用含义容易与数据库账号混淆的 `user`。
- 主键名为 `PRIMARY`；唯一索引使用 `uq_<table>_<meaning>`；普通索引使用
  `idx_<table>_<meaning>`；外键使用 `fk_<child>_<parent>`。
- 服务内稳定关系建立外键，默认 `ON DELETE RESTRICT ON UPDATE RESTRICT`。
- 跨服务 UUID 只保存值，不建立外键。例如 `submission.user_id` 不引用 user-service 数据库。
- 不使用 `CASCADE` 删除历史。公开过的题目、提交、JudgeInput、任务、Attempt 和审计默认不物理删除。
- 从未公开过的题目（`published_at` 为空）的删除由应用按依赖顺序显式执行（审计、样例、语言、题目），便于记录审计并避免意外级联。

### 2.4 JSON 使用边界

以下内容使用 JSON：

- `problem.tags_json`
- `language_calibration.benchmark_summary_json`
- `submission.testcase_results_json`
- `judge_attempt.judge_result_json`
- `outbox_event.payload_json`
- 各服务审计详情

核心关联、状态、绝对限制、租约和查询条件必须使用普通列。事件和结果 JSON 在进入数据库前
先按 contracts 校验；Outbox 整条序列化消息以及生命周期结果均限制为 1 MiB。

---

## 3. user-service：`cherry_oj_user`

### 3.1 表关系

```text
user_account
  ├─ user_login_session（user_id）
  └─ user_audit_event（actor/target；允许系统事件为空）
```

Gateway Session 在 Redis。user-service 按会话标识摘要查询登录记录，要求账号启用、会话未撤销、
未到固定过期时间且与账号的 `session_version` 一致。服务私钥属于部署 Secret，不进入 MySQL。

### 3.2 字段字典

每张物理表都必须维护字段字典；DDL 增删或改变字段语义时，本节与 migration 同步更新。

#### `user_account`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 该记录的 UUIDv7 主键。 |
| `username` | `VARCHAR(64)` | 否 | 登录用户名。 |
| `username_normalized` | `VARCHAR(64)` | 否 | 规范化后的用户名，全局唯一。 |
| `password_hash` | `VARCHAR(255)` | 否 | Spring Security 自适应密码摘要；禁止通过 API、日志或事件返回。 |
| `role` | `VARCHAR(16)` | 否 | 用户角色，MVP 仅允许 USER 或 ADMIN。 |
| `status` | `VARCHAR(16)` | 否 | 该记录当前状态；允许值和必需字段组合由 CHECK 约束。 |
| `password_change_required` | `BOOLEAN` | 否 | 是否要求修改密码。 |
| `failed_login_count` | `SMALLINT UNSIGNED` | 否 | 登录失败计数。 |
| `last_failed_login_at` | `DATETIME(6)` | 是 | 最近一次登录失败时间。 |
| `locked_until` | `DATETIME(6)` | 是 | 登录锁定截止时间。 |
| `session_version` | `BIGINT` | 否 | 会话失效版本；密码修改或封禁时递增，使已有登录会话失效。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |
| `updated_at` | `DATETIME(6)` | 否 | 记录最后更新时间，使用 UTC。 |
| `row_version` | `BIGINT` | 否 | 乐观锁版本；每次成功更新递增。 |

#### `user_login_session`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 登录记录主键。 |
| `user_id` | `BINARY(16)` | 否 | 所属账号主键。 |
| `session_id_hash` | `BINARY(32)` | 否 | 会话标识摘要，全局唯一。 |
| `session_version` | `BIGINT` | 否 | 创建会话时的账号会话版本。 |
| `created_at` | `DATETIME(6)` | 否 | 会话创建时间。 |
| `last_used_at` | `DATETIME(6)` | 否 | 最近使用时间，更新时不延长登录期限。 |
| `absolute_expires_at` | `DATETIME(6)` | 否 | 创建时确定的过期时间。 |
| `revoked_at` | `DATETIME(6)` | 是 | 撤销时间。 |
| `revoke_reason` | `VARCHAR(32)` | 是 | 撤销原因，与撤销时间同时填写。 |
| `row_version` | `BIGINT` | 否 | 行版本号。 |

#### `user_audit_event`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 该记录的 UUIDv7 主键。 |
| `actor_user_id` | `BINARY(16)` | 是 | 执行该操作的用户 UUID；系统自动操作时可以为空。 |
| `target_user_id` | `BINARY(16)` | 是 | 安全审计所针对的用户 UUID；无法解析用户时可以为空。 |
| `action` | `VARCHAR(64)` | 否 | 稳定的审计操作类型。 |
| `subject_digest` | `BINARY(32)` | 是 | 审计主体摘要。 |
| `trace_id` | `VARCHAR(128)` | 是 | 跨服务调用与日志关联标识。 |
| `detail_json` | `JSON` | 是 | 受控审计详情；不得包含密码、源码、JWT 或其它敏感正文。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |

### 3.3 DDL

[user-service 的建库脚本](../apps/server/user-service/src/main/resources/db/migration/V1__create_user_identity_tables.sql)定义账号、固定期限登录会话和审计记录。

审计详情禁止包含密码、密码摘要、JWT、Cookie 或完整登录请求。未知用户名的失败登录可以让
`target_user_id` 为空，使用 `subject_digest` 记录主体摘要，禁止保存明文登录输入。

---

## 4. problem-service：`cherry_oj_problem`

### 4.1 表关系

```text
problem
  ├─ problem_sample
  ├─ problem_language
  └─ problem_audit_event
```

题目没有版本：题面、样例、语言、模板都直接属于 `problem`。`problem.test_data_location` 和 `limit_set_id` 一起标识当前数据和限制组，
地址指向[测试数据协议](./protocols/testdata.md)规定的目录；指纹、测试点数和文件清单从目录里的 `testdata.json` 读取，
曾公开题目的旧目录在 `problem_retired_test_data` 中按题号和指纹索引。`ProblemJudgeSnapshot` 不建表，由 `problem` 与目标语言在一个只读查询中组装。

### 4.2 字段字典

每张物理表都必须维护字段字典；DDL 增删或改变字段语义时，本节与 migration 同步更新。

#### `problem`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 稳定题目 UUIDv7 主键。 |
| `slug` | `VARCHAR(128)` | 否 | 全局唯一短名，用于公开访问地址。 |
| `visibility` | `VARCHAR(16)` | 否 | `PRIVATE` 或 `PUBLIC`。 |
| `status` | `VARCHAR(16)` | 否 | `ACTIVE` 或 `ARCHIVED`；归档后只读。 |
| `code_mode` | `VARCHAR(8)` | 否 | `ACM` 或 `CORE`。 |
| `title` | `VARCHAR(512)` | 否 | 标题。 |
| `statement_markdown` / `input_description_markdown` / `output_description_markdown` | `MEDIUMTEXT` | 否 | 题面、输入说明、输出说明。 |
| `constraints_markdown` / `hint_markdown` | `MEDIUMTEXT` | 是 | 约束与提示。 |
| `difficulty` | `VARCHAR(16)` | 否 | `UNRATED`、`EASY`、`MEDIUM`、`HARD`。 |
| `tags_json` | `JSON` | 否 | 标签字符串数组。 |
| `checker_type` | `VARCHAR(16)` | 否 | MVP 固定 `DEFAULT`。 |
| `test_data_location` | `VARCHAR(1024)` | 是 | 测试数据目录的地址（本地绝对路径或 http(s)）；公开前必填。 |
| `limit_set_id` | `BINARY(16)` | 是 | 生效限制组，NULL 为初始组。 |
| `limit_write_id` | `BINARY(16)` | 是 | 同题限制写入或数据切换的临时持有者编号。 |
| `limit_write_until` | `DATETIME(6)` | 是 | 按数据库 UTC 时钟计算的写入权到期时间。 |
| `test_data_updated_at` | `DATETIME(6)` | 是 | 最近一次替换测试数据的时间；与地址同有同无。 |
| `created_by` | `BINARY(16)` | 否 | 创建者的 user-service 用户 UUID，仅作跨服务引用。 |
| `created_at` / `updated_at` | `DATETIME(6)` | 否 | 创建与最近修改时间，UTC。 |
| `published_at` | `DATETIME(6)` | 是 | **第一次**公开的时间；为空表示从未公开过，只有这样的题目可以物理删除。 |
| `row_version` | `BIGINT` | 否 | 乐观锁计数，与题目版本无关；上传测试数据不递增它。 |

#### `problem_retired_test_data`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `problem_id` | `BINARY(16)` | 否 | 曾公开题目的外键，与指纹构成主键。 |
| `digest` | `CHAR(64)` | 否 | 已退出当前地址的测试数据指纹。 |
| `location` | `VARCHAR(1024)` | 否 | 对应的完整目录，读取时再校验清单。 |
| `limit_set_id` | `BINARY(16)` | 是 | 原限制组，初始组为空。 |
| `retired_at` | `DATETIME(6)` | 否 | 退出当前地址的 UTC 时间。至少 24 小时后核对未完成提交引用。 |

#### `problem_sample`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | UUIDv7 主键。 |
| `problem_id` | `BINARY(16)` | 否 | 所属题目（服务内外键）。 |
| `ordinal` | `INT UNSIGNED` | 否 | 从 1 开始的展示顺序；`(problem_id, ordinal)` 唯一。 |
| `input_text` / `expected_output_text` | `MEDIUMTEXT` | 否 | 样例的 stdin 与期望 stdout。 |
| `explanation_markdown` | `MEDIUMTEXT` | 是 | 样例解释。 |

#### `problem_language`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `problem_id` | `BINARY(16)` | 否 | 所属题目；与 `language_id` 组成主键。 |
| `language_id` | `VARCHAR(32)` | 否 | 稳定语言 token，例如 cpp。 |
| `display_order` | `SMALLINT UNSIGNED` | 否 | 前端展示顺序。 |
| `starter_code` | `MEDIUMTEXT` | 否 | 用户编辑器起始内容，可为空字符串。 |
| `judge_template` | `MEDIUMTEXT` | 是 | CORE 语言就绪时必需的驱动代码，按固定文件名引用用户文件。ACM 必须为空。 |
| `judge_template_updated_at` | `DATETIME(6)` | 是 | 驱动代码最近一次修改时间，晚于限制生效时间时提示重新检查。 |

#### `language`

每门语言一行，CORE 前缀代码所有题目复用。在管理端"语言"页修改，保存时以 `updated_at` 作为并发前提并更新它；直接改库时也要同时更新 `updated_at`。

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `language_id` | `VARCHAR(32)` | 否 | 主键，稳定语言 token，例如 cpp。 |
| `display_name` | `VARCHAR(64)` | 否 | 展示名。 |
| `solution_prefix` | `MEDIUMTEXT` | 否 | CORE 前缀代码：挑选过的常用库 include/import，以换行结尾。 |
| `updated_at` | `DATETIME(6)` | 否 | 最近修改时间，晚于限制生效时间时提示重新检查。 |

#### `problem_audit_event`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | UUIDv7 主键。 |
| `problem_id` | `BINARY(16)` | 否 | 所属题目（服务内外键）。 |
| `actor_user_id` | `BINARY(16)` | 否 | 执行题目操作的 user-service 用户 UUID，仅作跨服务引用。 |
| `action` | `VARCHAR(64)` | 否 | 稳定的审计操作类型，包括测试数据上传、设置限制、公开与取消公开。 |
| `trace_id` | `VARCHAR(128)` | 是 | 跨服务调用与日志关联标识。 |
| `detail_json` | `JSON` | 是 | 受控审计详情；不得包含密码、源码、JWT 或其它敏感正文。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，UTC。 |

### 4.3 DDL

[problem-service 的建库脚本](../apps/server/problem-service/src/main/resources/db/migration/V1__create_problem_tables.sql)定义题目、样例、四门初始语言、测试数据引用和出题任务。

### 4.4 数据库不能单独表达的不变量

以下规则由 problem-service 校验，跨服务检查在本地写事务外执行。

1. 代码模式创建后不可修改。ACM 的 `judge_template` 必须为空。CORE 语言要有非空驱动代码和平台前缀才能作答。
2. 公开题目的修改立即生效，但不能被改成空题面或没有样例（数据库只约束「PUBLIC 必有地址和首次公开时间」）。
3. 公开时要求题面、样例、测试数据完整，且至少一门语言同时通过配置、在线节点和当前数据下的运行限制检查。
   检查之后测试数据被替换则拒绝公开。
4. 上传测试数据：在事务外读 ZIP、写目录及预备限制，事务内复核并切换地址和限制组、登记曾公开的旧数据、更新时间及审计。
5. 只有 `published_at` 为空的题目可以删除；删除时样例、语言、审计事件一并删除，测试数据目录在提交后清理。
6. 手动设置限制时，用题目主键和 `problem_language` 联合主键检查题目在用、语言已配置，并核对当前测试数据指纹。
   调用判题服务期间不持有本地事务。远端成功后，在题目审计事务内用 `FOR SHARE` 复核上述条件，再写 `PROBLEM_LIMITS_SET`。
   复核发现归档、语言移除或数据变更时，审计同时记录复核冲突码，事务提交后返回 409。旧指纹的限制不能用于新数据。

---

## 5. submission-service：`cherry_oj_submission`

### 5.1 表关系

```text
submission
  ├─ judge_input             1:1，不可变完整送判输入
  └─ submission_request      创建幂等记录

outbox_event                发布 JudgeRequested
inbox_event                 消费 JudgeStarted/Completed/Failed
```

下列字段字典保留首期设计。现行 [submission-service 基线](../apps/server/submission-service/src/main/resources/db/migration/V1__create_formal_submissions.sql)
使用 `submission.read_model` 存展示快照，`judge_input.payload` 冻结 `languageCalibrationId`、`effectiveLimits`、
`limitSource`、`limitDerivation`、`testDataDigest` 和送判文件。用户原文在 `submission.source`。源码与限制快照均不进入 Kafka。

### 5.2 字段字典

每张物理表都必须维护字段字典；DDL 增删或改变字段语义时，本节与 migration 同步更新。

#### `submission`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 该记录的 UUIDv7 主键。 |
| `user_id` | `BINARY(16)` | 否 | user-service 用户 UUID；仅作跨服务引用。 |
| `problem_id` | `BINARY(16)` | 否 | 稳定题目 UUID；跨服务表中仅保存值，不建立跨库外键。 |
| `problem_title` | `VARCHAR(512)` | 否 | 创建 Submission 时冻结的题目标题。 |
| `language_id` | `VARCHAR(32)` | 否 | 稳定语言 token，例如 cpp。 |
| `code_mode` | `VARCHAR(8)` | 否 | 提交代码模式，ACM 或 CORE。 |
| `language_calibration_id` | `BINARY(16)` | 否 | 本次绝对限制来源的语言标定 UUID。 |
| `limit_cpu_ns` | `BIGINT` | 否 | 每个测试点 CPU 时间绝对上限，单位 ns。 |
| `limit_memory_bytes` | `BIGINT` | 否 | 每个测试点内存绝对上限，单位 bytes。 |
| `limit_clock_ns` | `BIGINT` | 是 | 可选墙钟绝对上限，单位 ns。 |
| `source` | `MEDIUMTEXT` | 否 | 用户提交的原始源码；CORE 不包含服务端模板。 |
| `status` | `VARCHAR(16)` | 否 | 用户可见生命周期状态：PENDING、JUDGING 或 DONE。 |
| `verdict` | `VARCHAR(8)` | 是 | 用户程序最终判题结论。 |
| `cpu_ns` | `BIGINT` | 是 | 全部测试点 CPU 时间最大值，单位 ns。 |
| `memory_bytes` | `BIGINT` | 是 | 全部测试点内存峰值最大值，单位 bytes。 |
| `score` | `INT UNSIGNED` | 是 | 用户可见得分；MVP 为 AC 100、其它 0。 |
| `message` | `TEXT` | 是 | 受长度和泄密规则限制的用户可见判题摘要。 |
| `testcase_results_json` | `JSON` | 是 | 受 contracts 和 reveal 策略约束的测试点结果数组。 |
| `testcase_results_bytes` | `INT UNSIGNED` | 是 | testcase_results_json 序列化字节数，用于执行 1 MiB 上限。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |
| `started_at` | `DATETIME(6)` | 是 | 首次开始处理或执行的时间。 |
| `finished_at` | `DATETIME(6)` | 是 | 记录进入终态或执行完成的时间。 |
| `row_version` | `BIGINT` | 否 | 乐观锁版本；每次成功更新递增。 |

#### `judge_input`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `submission_id` | `BINARY(16)` | 否 | Submission UUID；在相关服务中作为稳定外部关联键。 |
| `contract_version` | `VARCHAR(8)` | 否 | JudgeInput 跨服务契约版本。 |
| `problem_id` | `BINARY(16)` | 否 | 稳定题目 UUID；跨服务表中仅保存值，不建立跨库外键。 |
| `language_id` | `VARCHAR(32)` | 否 | 稳定语言 token，例如 cpp。 |
| `complete_source` | `MEDIUMTEXT` | 否 | ACM 为用户程序；CORE 为驱动文件（驱动代码）。 |
| `source_sha256` | `BINARY(32)` | 否 | complete_source UTF-8 字节的 SHA-256 摘要。 |
| `solution_source` | `MEDIUMTEXT` | 是 | CORE 的用户文件 = 前缀 + 用户代码；ACM 为空。 |
| `solution_sha256` | `BINARY(32)` | 是 | solution_source 的 SHA-256 摘要。 |
| `solution_prefix_line_count` | `INT UNSIGNED` | 是 | 冻结时的前缀行数；judging-service 改写报错行号用。 |
| `language_calibration_id` | `BINARY(16)` | 否 | 本次绝对限制来源的语言标定 UUID。 |
| `limit_cpu_ns` | `BIGINT` | 否 | 每个测试点 CPU 时间绝对上限，单位 ns。 |
| `limit_memory_bytes` | `BIGINT` | 否 | 每个测试点内存绝对上限，单位 bytes。 |
| `limit_clock_ns` | `BIGINT` | 是 | 可选墙钟绝对上限，单位 ns。 |
| `created_at` | `DATETIME(6)` | 否 | JudgeInput 与 Submission 同事务冻结的时间。 |

#### `submission_request`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `user_id` | `BINARY(16)` | 否 | user-service 用户 UUID；仅作跨服务引用。 |
| `idempotency_key` | `VARCHAR(128)` | 否 | 客户端创建请求幂等键；同一次网络重试必须复用。 |
| `request_digest` | `BINARY(32)` | 否 | problemId、languageId 与 source 的规范化请求摘要。 |
| `submission_id` | `BINARY(16)` | 否 | Submission UUID；在相关服务中作为稳定外部关联键。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |

#### `outbox_event`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `event_id` | `BINARY(16)` | 否 | Kafka 事件 UUIDv7；同时作为 Inbox 幂等键。 |
| `topic` | `VARCHAR(128)` | 否 | 目标或来源 Kafka Topic。 |
| `message_key` | `VARCHAR(128)` | 否 | Kafka message key；判题链路固定为 submissionId 字符串。 |
| `event_type` | `VARCHAR(64)` | 否 | 稳定事件类型。 |
| `event_version` | `INT UNSIGNED` | 否 | 事件 payload 版本。 |
| `aggregate_id` | `BINARY(16)` | 否 | 事件聚合 UUID；判题链路固定为 submissionId。 |
| `trace_id` | `VARCHAR(128)` | 否 | 跨服务调用与日志关联标识。 |
| `occurred_at` | `DATETIME(6)` | 否 | 业务事件发生时间。 |
| `payload_json` | `JSON` | 否 | 事件 payload JSON；不包含信封列和敏感正文。 |
| `payload_bytes` | `INT UNSIGNED` | 否 | 完整事件序列化字节数，用于执行 1 MiB 上限。 |
| `status` | `VARCHAR(16)` | 否 | 事件发布状态：PENDING、PUBLISHING、PUBLISHED 或 FAILED。 |
| `attempt_count` | `INT UNSIGNED` | 否 | Outbox 已执行的发布尝试次数。 |
| `next_attempt_at` | `DATETIME(6)` | 否 | 下一次允许领取或重试的时间。 |
| `lease_token` | `BINARY(16)` | 是 | 当前 Relay 领取事件的 fencing token。 |
| `lease_until` | `DATETIME(6)` | 是 | 当前 Relay 领取租约到期时间。 |
| `last_error_message` | `TEXT` | 是 | 最近一次失败的安全摘要。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |
| `published_at` | `DATETIME(6)` | 是 | Outbox 事件成功发布到 Kafka 的时间。 |

#### `inbox_event`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `event_id` | `BINARY(16)` | 否 | Kafka 事件 UUIDv7；同时作为 Inbox 幂等键。 |
| `topic` | `VARCHAR(128)` | 否 | 目标或来源 Kafka Topic。 |
| `kafka_partition` | `INT` | 否 | 消息所在 Kafka 分区。 |
| `kafka_offset` | `BIGINT` | 否 | 消息在分区内的 offset。 |
| `event_type` | `VARCHAR(64)` | 否 | 稳定事件类型。 |
| `event_version` | `INT UNSIGNED` | 否 | 事件 payload 版本。 |
| `aggregate_id` | `BINARY(16)` | 否 | 已消费事件的聚合 UUID；判题链路固定为 submissionId。 |
| `trace_id` | `VARCHAR(128)` | 否 | 跨服务调用与日志关联标识。 |
| `occurred_at` | `DATETIME(6)` | 否 | 业务事件发生时间。 |
| `processed_at` | `DATETIME(6)` | 否 | Inbox 事件和业务更新成功提交的时间。 |

### 5.3 DDL

[submission-service 的建库脚本](../apps/server/submission-service/src/main/resources/db/migration/V1__create_formal_submissions.sql)定义提交、冻结输入、幂等记录和消息收发。

submission-service 和 judging-service 各自创建同名 Outbox/Inbox 表；它们是不同 database 中的独立表，
不通过共享 Java 业务模块复用实体或 Mapper。

### 5.4 创建提交事务

创建正式提交必须按以下顺序执行：

1. 先完成 problem-service 与 judging-service 的同步解析，事务内不发 HTTP。
2. 开启 submission-service 本地事务。
3. 插入 `submission`、`judge_input`、`submission_request` 和 `JudgeRequested` 对应的
   `outbox_event`。
4. 任一唯一约束冲突或写入失败则整体回滚。
5. 同一 `(user_id, idempotency_key)` 冲突后读取既有记录：摘要相同返回原 Submission，摘要不同返回
   409；不能先查后插来代替唯一约束。

`judge_input` 创建后禁止 UPDATE。该不变量不通过触发器实现，而是通过 Mapper 不提供更新方法、代码
审查和 Testcontainers 集成测试保证。

### 5.5 生命周期事件投影

- 消费事件时先尝试插入 `inbox_event`；主键冲突表示已处理，事务幂等返回。
- Inbox 插入与 Submission 条件更新在同一个事务。
- `JudgeStarted` 只允许 `PENDING → JUDGING`，重复 Started 不覆盖 `started_at`。
- `JudgeCompleted/JudgeFailed` 只允许非终态进入 `DONE`；条件为 `status <> 'DONE' AND row_version = ?`。
- 最终基础设施失败保存为 `DONE + SE`。`DONE` 永不回退。

---

## 6. judging-service：`cherry_oj_judging`

### 6.1 表关系

```text
judge_node_registry_lock   串行化注册
judge_node
  └─ judge_node_session
       └─ judge_node_dispatch

language_calibration        基准或覆盖限制，带设置时的测试数据指纹，不关联节点

judge_task
  └─ judge_attempt

outbox_event     发布 JudgeStarted/Completed/Failed
inbox_event      消费 JudgeRequested
judging_audit_event
```

`ExecutionProfile` 按需解析，不建表。判题节点声明身份与运行容量，按请求里的地址读取数据。
`language_calibration` 同时存手动设置与标程标定的显式限制。推导值不单独存表。
[现行 V1 迁移](../apps/server/judging-service/src/main/resources/db/migration/V1__create_judging_tables.sql)
定义 `kind`、`source_type` 和生成列，并将限制组号纳入唯一约束。
同题同组每门语言最多一条 VALID，整组最多一条 VALID 基准。

### 6.2 字段字典

每张物理表都必须维护字段字典；DDL 增删或改变字段语义时，本节与 migration 同步更新。

#### `judge_node`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `node_id` | `VARCHAR(64)` | 否 | 部署配置给出的稳定节点标识，主键。 |
| `session_id` | `BINARY(16)` | 否 | 当前进程的会话 UUID；进程每次启动都会换新。 |
| `endpoint` | `VARCHAR(512)` | 否 | 节点的 HTTP(S) 源地址；禁止包含凭证、路径、查询或片段。 |
| `languages_json` | `JSON` | 否 | 节点声明能判的语言数组，例如 `["cpp"]`。 |
| `parallelism` | `SMALLINT UNSIGNED` | 否 | 同时执行数，1–256。 |
| `queue_size` | `SMALLINT UNSIGNED` | 否 | 排队容量，1–1024。 |
| `clock_ratio` | `BIGINT` | 否 | 墙钟倍率，必须与判题服务一致。 |
| `cooldown_until` | `DATETIME(6)` | 是 | 当前会话在此之前不接收新请求。 |
| `lease_expires_at` | `DATETIME(6)` | 否 | 心跳租约到期时间，倍率一致且未过期时在线。 |
| `created_at` | `DATETIME(6)` | 否 | 首次注册时间，使用 UTC。 |
| `updated_at` | `DATETIME(6)` | 否 | 最近一次注册或心跳时间，使用 UTC。 |

#### `judge_node_session`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `node_id` | `VARCHAR(64)` | 否 | 所属节点。 |
| `session_id` | `BINARY(16)` | 否 | 曾被接受的会话；已被接替的会话不能再夺回 nodeId。 |
| `registered_at` | `DATETIME(6)` | 否 | 该会话首次注册时间，使用 UTC。 |

#### `judge_node_dispatch`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `token` | `BINARY(16)` | 否 | 单次派发的唯一租约 UUID，主键。 |
| `node_id` | `VARCHAR(64)` | 否 | 目标节点，与会话号一起引用已登记会话。 |
| `session_id` | `BINARY(16)` | 否 | 派发时的进程会话，重启后不占用新会话容量。 |
| `workload` | `VARCHAR(16)` | 否 | 正式判题 `FORMAL`、自测 `TRIAL` 或标定 `CALIBRATION`。 |
| `expires_at` | `DATETIME(6)` | 否 | 租约到期时刻，过期自动释放容量。 |

#### `language_calibration`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 该记录的 UUIDv7 主键。 |
| `problem_id` | `BINARY(16)` | 否 | problem-service 的题目 UUID；跨服务表中仅保存值。 |
| `language_id` | `VARCHAR(32)` | 否 | 稳定语言 token，例如 cpp。 |
| `limit_set_id` | `VARBINARY(16)` | 否 | 16 字节组号，初始组为空字节串，避免 NULL 绕过唯一约束。 |
| `test_data_digest` | `CHAR(64)` | 否 | 设置限制时的数据指纹。指纹不匹配时忽略该行，可重新设置或标定。 |
| `status` | `VARCHAR(16)` | 否 | 标定状态：DRAFT、RUNNING、VALID、FAILED 或 SUPERSEDED。 |
| `kind` | `VARCHAR(16)` | 否 | 基准 `BASE` 或单语言覆盖 `OVERRIDE`。 |
| `valid_slot` | `TINYINT` | 生成列 | 记录为 VALID 时取 1，其余取 NULL。与 `problem_id`、`limit_set_id`、`language_id` 组成唯一索引。 |
| `base_valid_slot` | `TINYINT` | 生成列 | 记录为 VALID 且为 BASE 时取 1，其余取 NULL。与 `problem_id`、`limit_set_id` 组成唯一索引。 |
| `source_type` | `VARCHAR(16)` | 否 | 手动设置 `MANUAL` 或标程标定 `BENCHMARK`。管理接口通过 `method` 返回设置方式。 |
| `cpu_ns` | `BIGINT` | 是 | 批准的每测试点 CPU 时间上限，单位 ns。 |
| `memory_bytes` | `BIGINT` | 是 | 批准的每测试点内存上限，单位 bytes。 |
| `clock_ns` | `BIGINT` | 是 | 可选墙钟上限，单位 ns。 |
| `benchmark_summary_json` | `JSON` | 是 | 标程运行的统计摘要，手动设置时为 NULL。 |
| `approved_by` | `BINARY(16)` | 是 | 批准该限制生效的 user-service 用户 UUID。 |
| `approved_at` | `DATETIME(6)` | 是 | 该记录成为 VALID 的时间。 |
| `supersedes_id` | `BINARY(16)` | 是 | 被替代的旧记录 UUID。更换基准且同时替代旧覆盖时指向旧基准。 |
| `error_message` | `TEXT` | 是 | 标定失败的安全摘要。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |
| `updated_at` | `DATETIME(6)` | 否 | 记录最后更新时间，使用 UTC。 |
| `row_version` | `BIGINT` | 否 | 乐观锁版本；每次成功更新递增。 |

#### `judge_task`

下表与后续 DDL 展示首期模型。当前实现以 `DONE` 记录任务结束，通过生命周期事件区分完成和失败。
实际列定义见 [judging-service 迁移](../apps/server/judging-service/src/main/resources/db/migration/)。

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 该记录的 UUIDv7 主键。 |
| `submission_id` | `BINARY(16)` | 否 | Submission UUID；在相关服务中作为稳定外部关联键。 |
| `judge_input_contract_version` | `VARCHAR(8)` | 否 | JudgeRequested 指定的 JudgeInput 契约版本。 |
| `status` | `VARCHAR(32)` | 否 | 内部调度状态：READY、RUNNING、RETRY_WAITING、SUCCEEDED 或 DEAD。 |
| `attempt_no` | `INT UNSIGNED` | 否 | 该任务已经开始的尝试次数。 |
| `lease_token` | `BINARY(16)` | 是 | 当前 Worker 的 fencing token。 |
| `lease_until` | `DATETIME(6)` | 是 | 当前 Worker 租约到期时间。 |
| `execution_budget_ns` | `BIGINT` | 是 | 首次解析冻结输入及测试数据前为空，之后跨尝试保留整题预算。 |
| `deadline_at` | `DATETIME(6)` | 否 | 到期扫描使用的 UTC 时刻。初值为事件时间加 8 分钟，取得预算时按公式缩短。 |
| `next_attempt_at` | `DATETIME(6)` | 否 | READY 或 RETRY_WAITING 任务最早可领取时间。 |
| `last_error_code` | `VARCHAR(64)` | 是 | 最近一次稳定、可聚合的系统错误码。 |
| `last_error_message` | `TEXT` | 是 | 最近一次失败的安全摘要。 |
| `trace_id` | `VARCHAR(128)` | 否 | 跨服务调用与日志关联标识。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |
| `updated_at` | `DATETIME(6)` | 否 | 记录最后更新时间，使用 UTC。 |
| `finished_at` | `DATETIME(6)` | 是 | 任务进入 SUCCEEDED 或 DEAD 的时间。 |
| `row_version` | `BIGINT` | 否 | 乐观锁版本；每次成功更新递增。 |

#### `judge_attempt`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 该记录的 UUIDv7 主键。 |
| `task_id` | `BINARY(16)` | 否 | 本服务 JudgeTask UUID。 |
| `attempt_no` | `INT UNSIGNED` | 否 | 该 Attempt 在所属任务中的递增序号。 |
| `lease_token` | `BINARY(16)` | 否 | 创建本 Attempt 时冻结的 Worker fencing token。 |
| `node_id` | `VARCHAR(64)` | 是 | 本次派发的节点；派发前失败时为空。 |
| `test_data_digest` | `CHAR(64)` | 是 | 这次判题实际读取的测试数据指纹（judge 随结果返回），用于追溯「拿哪份数据判的」。 |
| `started_at` | `DATETIME(6)` | 否 | 首次开始处理或执行的时间。 |
| `finished_at` | `DATETIME(6)` | 是 | 本次调用完成或失败的时间。 |
| `outcome` | `VARCHAR(32)` | 是 | 本次 Attempt 的完成结果分类。 |
| `judge_result_json` | `JSON` | 是 | Go judge 返回且通过 contracts 校验的结果快照。 |
| `judge_result_bytes` | `INT UNSIGNED` | 是 | judge_result_json 序列化字节数。 |
| `error_code` | `VARCHAR(64)` | 是 | 本次 Attempt 的稳定系统错误码。 |
| `error_message` | `TEXT` | 是 | 本次 Attempt 的安全失败摘要。 |

#### `outbox_event`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `event_id` | `BINARY(16)` | 否 | Kafka 事件 UUIDv7；同时作为 Inbox 幂等键。 |
| `topic` | `VARCHAR(128)` | 否 | 目标或来源 Kafka Topic。 |
| `message_key` | `VARCHAR(128)` | 否 | Kafka message key；判题链路固定为 submissionId 字符串。 |
| `event_type` | `VARCHAR(64)` | 否 | 稳定事件类型。 |
| `event_version` | `INT UNSIGNED` | 否 | 事件 payload 版本。 |
| `aggregate_id` | `BINARY(16)` | 否 | 事件聚合 UUID；判题链路固定为 submissionId。 |
| `trace_id` | `VARCHAR(128)` | 否 | 跨服务调用与日志关联标识。 |
| `occurred_at` | `DATETIME(6)` | 否 | 业务事件发生时间。 |
| `payload_json` | `JSON` | 否 | 事件 payload JSON；不包含信封列和敏感正文。 |
| `payload_bytes` | `INT UNSIGNED` | 否 | 完整事件序列化字节数，用于执行 1 MiB 上限。 |
| `status` | `VARCHAR(16)` | 否 | 事件发布状态：PENDING、PUBLISHING、PUBLISHED 或 FAILED。 |
| `attempt_count` | `INT UNSIGNED` | 否 | Outbox 已执行的发布尝试次数。 |
| `next_attempt_at` | `DATETIME(6)` | 否 | 下一次允许领取或重试的时间。 |
| `lease_token` | `BINARY(16)` | 是 | 当前 Relay 领取事件的 fencing token。 |
| `lease_until` | `DATETIME(6)` | 是 | 当前 Relay 领取租约到期时间。 |
| `last_error_message` | `TEXT` | 是 | 最近一次失败的安全摘要。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |
| `published_at` | `DATETIME(6)` | 是 | Outbox 事件成功发布到 Kafka 的时间。 |

#### `inbox_event`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `event_id` | `BINARY(16)` | 否 | Kafka 事件 UUIDv7；同时作为 Inbox 幂等键。 |
| `topic` | `VARCHAR(128)` | 否 | 目标或来源 Kafka Topic。 |
| `kafka_partition` | `INT` | 否 | 消息所在 Kafka 分区。 |
| `kafka_offset` | `BIGINT` | 否 | 消息在分区内的 offset。 |
| `event_type` | `VARCHAR(64)` | 否 | 稳定事件类型。 |
| `event_version` | `INT UNSIGNED` | 否 | 事件 payload 版本。 |
| `aggregate_id` | `BINARY(16)` | 否 | 已消费事件的聚合 UUID；判题链路固定为 submissionId。 |
| `trace_id` | `VARCHAR(128)` | 否 | 跨服务调用与日志关联标识。 |
| `occurred_at` | `DATETIME(6)` | 否 | 业务事件发生时间。 |
| `processed_at` | `DATETIME(6)` | 否 | Inbox 事件和业务更新成功提交的时间。 |

#### `judging_audit_event`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `id` | `BINARY(16)` | 否 | 该记录的 UUIDv7 主键。 |
| `aggregate_type` | `VARCHAR(32)` | 否 | 审计对象类型：部署、标定或任务。 |
| `aggregate_id` | `BINARY(16)` | 否 | 被审计的部署、标定或任务 UUID。 |
| `actor_user_id` | `BINARY(16)` | 是 | 触发管理操作的 user-service 用户 UUID；系统任务时为空。 |
| `action` | `VARCHAR(64)` | 否 | 稳定的审计操作类型。 |
| `trace_id` | `VARCHAR(128)` | 是 | 跨服务调用与日志关联标识。 |
| `detail_json` | `JSON` | 是 | 受控审计详情；不得包含密码、源码、JWT 或其它敏感正文。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |

### 6.3 DDL

[judging-service 的建库脚本](../apps/server/judging-service/src/main/resources/db/migration/V1__create_judging_tables.sql)定义节点、限制组、判题任务、尝试记录和消息收发。

### 6.4 ExecutionProfile 解析

1. 取得当前测试数据指纹、测试点数与 `maxTestcaseIoBytes`，并确认有支持目标语言的在线节点。
2. 优先取目标语言匹配当前指纹的 VALID 覆盖或基准。否则从当前基准按语言参数与 IO 规模推导，
   规则见[运行限制协议](./protocols/limits.md)。无法解析时拒绝提交。
3. 按用途检查[执行预算](./protocols/limits.md#41-正式判题预算与任务期限)，返回必填的 `executionBudgetNs`、依据记录 ID、绝对限制、来源与推导依据。推导时记录 ID 指向基准。

### 6.5 运行限制生效

- 手动保存核对 `expectedCalibrationId` 与所选语言的生效记录 ID。推导时传基准 ID，无生效记录时显式传 `null`。
  校验通过后直接写入 `MANUAL` 的 VALID 记录和 `MANUAL_LIMITS_SET` 审计，无需在线节点或标程。
- 标程标定以 `BENCHMARK` 记录运行过程。实际数据指纹缺失或不匹配时记为 FAILED，旧限制保留。
- 替代不同指纹的旧记录时，先在事务外向题目服务确认当前指纹。写事务按基准、目标语言的顺序加锁并复核，
  记录变化时拒绝写入。新基准取代旧基准及目标语言原有覆盖，其他语言的覆盖保留。
- 设置覆盖只替代该语言的旧覆盖。当前基准语言不能单独覆盖。撤销覆盖按 ID 和指纹匹配当前 VALID 覆盖，
  将其置为 SUPERSEDED 并保留历史。能推导时恢复推导。
- `problem_id`、`approved_by` 只保存外部 UUID。限制不绑定节点，历史 JudgeInput 不随限制变化。

### 6.6 租约、Attempt 与迟到结果

任务领取分两步，外部 HTTP 调用不在数据库事务内：

1. 使用 `(status, next_attempt_at, id)` 索引选择 READY/RETRY_WAITING 且已到期的任务，短事务内条件更新为
   RUNNING，写入新 UUIDv7 `lease_token`、`lease_until`，递增 `attempt_no` 和 `row_version`。
2. 插入对应 `judge_attempt` 后提交事务，再拉 JudgeInput、调用 Go judge。
3. 完成时使用 `WHERE id = ? AND status = 'RUNNING' AND lease_token = ?` 条件更新；匹配失败说明租约已过期，
   该 Attempt 记为 STALE，不能发布完成事件。
4. 成功结果、Task 终态和 lifecycle Outbox 在同一事务提交；可重试失败清空租约并设置
   `RETRY_WAITING + next_attempt_at`。
5. Worker 每轮在执行槽之外按 `(status, deadline_at)` 分批检查到期任务。
   首次取到冻结数据后，在派发前按当前租约保存预算与期限。重试重新核对预算，不能重置期限。
   到期扫描与领取、结果写回互斥，锁内按原事件时间和纳秒预算判断。到期后原租约失效，任务和失败事件一起提交。

---

## 7. 关键查询与索引依据

索引只为 MVP 已知查询建立，不为每列机械添加单列索引。分页统一追加主键作为稳定排序尾键，优先使用
keyset pagination；管理后台确需跳页时才使用受限 offset pagination。

### 7.1 problem-service

- 题库列表：`visibility + status + updated_at + id` 使用 `idx_problem_listing`。
- 可判题解析：由 Problem 主键读取题目，`problem_language` 的复合主键直接支持语言解析。
- 题目审计：`idx_problem_audit_problem_created(problem_id, created_at, id)`。

### 7.2 submission-service

- 我的提交：`idx_submission_user_created(user_id, created_at, id)`。
- 某题尝试历史/通过状态：`idx_submission_user_problem_created(user_id, problem_id, created_at, id)`；通过状态
  用是否存在 `verdict = 'AC'` 派生，规模增长后再根据 EXPLAIN 决定是否增加专用索引或投影表。
  当前实现使用 [提交服务基线](../apps/server/submission-service/src/main/resources/db/migration/V1__create_formal_submissions.sql)
  的 `submission_owner_problem(user_id, problem_id)` 查询题库个人进度，按题聚合正式提交，只有已完成的 AC 计为通过。
- 题目结果分布：`idx_submission_problem_created(problem_id, created_at, id)`。
- 旧数据回收核查使用 `submission_problem_status(problem_id, status)` 缩小到该题未完成的提交，再核对 `judge_input.payload` 中的指纹。
- 状态巡检：`idx_submission_status_created(status, created_at, id)`。
- Outbox Relay：`idx_outbox_delivery(status, next_attempt_at, created_at, event_id)`；过期 Relay 租约使用
  `idx_outbox_lease`。

### 7.3 judging-service

- 在线节点：`idx_node_online(lease_expires_at, node_id)`；语言用 `JSON_CONTAINS` 在在线节点上过滤。
- 解析 ExecutionProfile 时，`uq_calibration_one_valid(problem_id, limit_set_id, language_id, valid_slot)` 支持目标语言查询，
  `uq_calibration_one_valid_base(problem_id, limit_set_id, base_valid_slot)` 支持基准查询。
- 可领取任务：`idx_judge_task_available(status, next_attempt_at, id)`。
- 任务到期扫描使用 `task_deadline(status, deadline_at)`。
- 节点任务/Attempt 排障：`idx_judge_attempt_node_started`。

任何新联合索引都必须附带真实 SQL、`EXPLAIN ANALYZE` 和代表性数据量。不能只因为管理页面可能筛选某列
就提前增加索引；每个二级索引都会放大 Submission、Task 和 Outbox 的写成本。

---

## 8. 事务、锁与幂等边界

### 8.1 本地事务清单

必须原子提交的组合：

- problem-service：公开/取消公开 + 题目审计；上传测试数据的「切换地址 + 更新时间 + 审计」。
- submission-service：Submission + JudgeInput + SubmissionRequest + JudgeRequested Outbox。
- judging-service：JudgeRequested Inbox + 唯一 JudgeTask。
- judging-service：Attempt 完成 + Task 状态 + lifecycle Outbox。
- submission-service：lifecycle Inbox + Submission 条件更新。
- judging-service 以本地事务提交手动设置、标定生效或撤销覆盖及对应审计。

HTTP、Kafka 发布、对象存储传输和 Go judge 调用都不允许发生在上述数据库事务内部。

### 8.2 隔离级别

- 默认使用 MySQL `READ COMMITTED`，减少长事务和范围锁；需要稳定多表快照的只读解析显式在同一事务中
  完成。
- 发布、运行限制生效和任务领取通过精确主键或唯一键执行 `SELECT ... FOR UPDATE`。节点注册与心跳共用单行 registry lock。
- Relay 和 Worker 批量领取允许使用 `FOR UPDATE SKIP LOCKED`，批次必须小，领取后立即提交。
- 乐观更新同时校验 `row_version`；状态机更新还必须在 `WHERE` 中带当前状态，不能只按 ID 覆盖。

### 8.3 数据库约束与应用约束分工

数据库直接约束：

- 本服务内引用存在性、唯一用户名/slug/幂等键/Submission Task。
- 状态和基础字段取值、正数资源限制、终态字段组合。
- 同题同组最多一条 VALID 基准，每门语言最多一条 VALID 显式限制。
- EventId Inbox 去重、Kafka position 唯一、任务和 Attempt 次数唯一。

应用事务约束：

- ACM/CORE 驱动代码条件；代码模式创建后不可修改；CORE 的 judge_input 必须带用户文件且与 submission 的 code_mode 一致。
- 公开题目的修改不能清空题面或样例；只有从未公开过的题目可以删除。
- 手动设置须匹配当前数据指纹与所选语言的生效记录。标程标定还须匹配 judge 实际读取的指纹。
- JudgeInput 和历史有效事实不可修改。
- lifecycle 事件的 `aggregateId`、Kafka key 与 payload submissionId 一致。
- 只有当前 fencing token 可以接受 Attempt 结果。

禁止用“先 SELECT 看起来不存在，再 INSERT”代替唯一约束。并发正确性以数据库唯一约束或条件更新作为
最后防线。

---

## 9. Flyway 落地方案

上线前每个服务独立维护一份 V1 空库基线。

```text
apps/server/user-service/src/main/resources/db/migration/
  V1__create_user_identity_tables.sql

apps/server/problem-service/src/main/resources/db/migration/
  V1__create_problem_tables.sql

apps/server/submission-service/src/main/resources/db/migration/
  V1__create_formal_submissions.sql

apps/server/judging-service/src/main/resources/db/migration/
  V1__create_judging_tables.sql
```

首次启动在空库执行 V1。同一基线再次启动时保留所有数据和管理员设置。
不兼容的开发库使用新库重建，不对旧库执行 `repair` 或跳过校验。开发环境重建时同时隔离消息、会话和测试数据目录，
避免旧任务或旧会话进入新环境。[日常 CI](./git-workflow.md#43-ci-会检查什么) 校验建库行为及打包结果。

### 9.1 Migration 规则

- 一个 migration 只操作本服务 database，不写 `USE other_database`。
- 不在业务 migration 中 `CREATE DATABASE`、`CREATE USER` 或 `GRANT`；这些属于部署层。
- 建表顺序遵守服务内外键依赖。
- DDL 明确写 `ENGINE = InnoDB`、字符集敏感列的 collation 和全部约束名。
- migration 不夹带演示用户、密码或业务题目。开发服务启动也不写入题目。C++ A+B 示例由
  [开发命令](../README.md#一键启动本地开发环境)按需调用管理员接口创建，公开时走正常检查。
- 禁止 `flyway.clean` 连接非临时数据库；测试每次使用 Testcontainers 新实例。

### 9.2 集成测试最低集合

每个服务至少使用 Testcontainers MySQL 8.4 验证：

1. 空库 Flyway 全量迁移成功，重复 `migrate` 幂等。
2. 所有 `CHECK`、唯一约束和服务内 FK 确实拒绝非法数据；不使用 H2 替代。
3. UUIDv7 TypeHandler 写入/读取的 16 字节布局一致，标准字符串可往返。
4. problem 公开并发只有一个结果；上传测试数据并发收敛到一致状态；公开题目不能被改成空题面；只有从未公开过的题目可删除。
5. Submission 创建事务在任一步故障时不留下半条数据；幂等键并发只产生一个 Submission。
6. Inbox 重投不重复推进状态；DONE 不回退。
7. 并发设置或标定时，同题同组最多一条 VALID 基准，每门语言最多一条 VALID 显式限制。旧指纹限制不能用于新数据。
8. 两个 Worker 竞争只会有一个租约成功；旧 token 的迟到结果不能改变 Task 或发布完成事件。
9. Outbox `SKIP LOCKED` 多 Relay 领取不重复占用同一行，过期租约可以恢复。
10. 关键查询使用预期索引；准备代表性数据后保存 `EXPLAIN ANALYZE` 断言或基线报告。

---

## 10. 安全、容量与保留

### 10.1 敏感数据

- `user_account.password_hash`、`submission.source`、`judge_input.complete_source` 是敏感列；普通日志、审计详情、
  Kafka payload 和错误消息不得复制其正文。
- `judge_template` 只允许 problem-service 内部和受保护的快照接口读取，不进入普通用户 API。
- `endpoint_ref` 只能是受控路由标识，不能嵌入用户名、密码、token 或私钥。
- 数据库备份、传输和磁盘需要加密；生产账号使用最小权限，并分别轮换。
- `testcase_results_json` 和 `judge_result_json` 在入库前执行 reveal 策略，禁止隐藏输入和标准答案全文。

### 10.2 大字段与大小限制

`MEDIUMTEXT` 是数据库物理上限，不是 API 允许值。首个实现必须在应用配置中给 source、completeSource、
Markdown、模板、样例和错误摘要设置更小的业务上限。Outbox 与判题结果保存序列化字节数，并强制不超过
1 MiB；测试数据正文不进入任何 JSON 列。

### 10.3 保留与归档

MVP 不自动物理删除以下记录：

- 公开过的题目及其样例、语言模板（只能归档，不能删除）。
- Submission、JudgeInput、SubmissionRequest。
- JudgeTask、JudgeAttempt、Inbox、审计事件。

Outbox 的 PUBLISHED 行可以在具备监控和备份后按策略归档；Inbox 保留时间必须覆盖 Kafka 最大重放窗口和
运维回放窗口。具体天数要依据容量数据另行决定，不能在无测量时写死。用户删除、源码保留期限和合规
匿名化属于后续独立设计，不通过 cascade 临时解决。

---

## 11. 从物理表到服务 DTO

### 11.1 ProblemJudgeSnapshot

由以下表查询组装，不单独持久化：

```text
problem（ACTIVE/PUBLIC，测试数据此刻可读）
  → problem_language(languageId)
```

UUID 转标准带连字符字符串；CORE 返回 `judge_template`（驱动代码）与 `language.solution_prefix`，ACM 都不返回。快照不含测试数据地址；judging-service 判题时通过
独立的内部接口取地址与指纹。普通用户题目详情只能返回 starterCode，不能复用内部快照序列化器下发驱动代码。

### 11.2 ExecutionProfile

由以下表查询组装，不单独持久化：

```text
online judge_node declaring the language
  → matching VALID OVERRIDE or BASE for the target language
  → otherwise derive from the matching VALID BASE and language models
```

显式限制直接使用 `cpu_ns / memory_bytes / clock_ns`，推导使用模型计算出的绝对值。
submission-service 将 `effectiveLimits`、`languageCalibrationId`、`limitSource` 和 `limitDerivation` 冻结到
`judge_input.payload`，后续调整不回写历史。

### 11.3 JudgeInput 与 JudgeRequest

`judge_input.payload` 保存内部 contracts v2 所需的完整源码、限制与 `testDataDigest`。judging-service 只为具有有效指纹的输入构造 Go JudgeRequest。

- `completeSource` → `source`
- `effectiveLimits` → `limits`
- 测试数据地址不在 `judge_input` 里：判题时由 judging-service 按题号和冻结指纹向 problem-service 取，放进 `testDataLocation`

---

## 12. 设计验收清单

- [x] 四个有状态服务分别拥有独立 database/schema；Gateway 无业务数据库。
- [x] 服务内关系有 FK，跨服务 UUID 无 FK、无 JOIN。
- [x] UUIDv7 使用 `BINARY(16)`；hash 使用 `BINARY(32)`；UTC 时间使用 `DATETIME(6)`。
- [x] 题目没有版本；ACM/CORE 模板按 Problem × Language 保存。
- [x] 测试数据文件不进 MySQL，数据库记录目录地址和关联指纹，读取时核对 `testdata.json`。
- [x] 判题节点和显式限制属于 judging-service，每条基准或覆盖都带测试数据指纹。
- [x] 数据库约束同题同组最多一条 VALID 基准，每门语言最多一条 VALID 显式限制。
- [x] Submission 保存题目标题和语言，JudgeInput 冻结限制、依据与测试数据指纹，执行时再取地址。
- [x] 用户源码与完整送判源码分开；JudgeInput 与 Submission 一对一且同事务创建。
- [x] 创建幂等键、Inbox eventId、Task submissionId 和 Attempt 次数都有唯一约束。
- [x] Outbox/Inbox、任务租约、fencing token 和迟到结果边界可由物理列支持。
- [x] DONE 不回退、有效限制为正数、READY/VALID/终态所需字段有检查约束。
- [x] 关键查询都有基于真实访问路径的联合索引，不为所有列机械建索引。
- [x] Flyway 按服务拆分，Testcontainers MySQL 8.4 是 DDL、Mapper、锁和索引的验证边界。

---

## 13. 后续实现顺序

```text
1. 评审本物理模型并冻结首批 DDL
2. 父 POM 统一 MyBatis / Flyway / Connector/J / Testcontainers 版本
3. 四个服务分别加入 datasource 与 Flyway；先做空库 migration 测试
4. 实现 UUIDv7 生成器与各服务自己的 MyBatis UUID TypeHandler
5. 实现 problem-service 的 ProblemJudgeSnapshot 查询
6. 实现 judging-service 的 ExecutionProfile 查询
7. 实现 submission-service 的 Submission + JudgeInput + 幂等 + Outbox 事务
8. 实现 judging-service 的 Inbox + JudgeTask + 租约 + Attempt + lifecycle Outbox
9. 跑通 C++ ACM A+B，再加入 CORE（驱动文件 + 前缀合并 + 报错行号改写）
```

不得跳过 migration/约束测试直接靠 Java 内存模型模拟数据库；也不得把本文 DDL 复制成一个所有服务共享
的 schema。正式上线后如需保留既有数据库，结构变更应追加迁移。

### 2026-10-07：去掉题目版本与测试数据版本

problem-service 的 `problem_version`、`test_data_version` 两张表合并进 `problem`（题面、模式、标签、测试数据地址、首次公开时间），
样例、语言、审计事件改挂在题目上。judging-service 把原 V1–V5 合并为一个新的 V1：保留 `judge_node`（只留 `languages_json`）、
`judge_node_session`、`judge_node_registry_lock`、`judge_task`、`judge_attempt`（新增 `test_data_digest`）、`outbox_event`、
`inbox_event`、`judging_audit_event`（类型 `CALIBRATION`、`TASK`）；`language_calibration` 的键改为（`problem_id`、`language_id`、
`valid_slot`）并新增 `test_data_digest`；`test_data_node_deployment` 及相关逻辑删除。已有数据一律不保留。
