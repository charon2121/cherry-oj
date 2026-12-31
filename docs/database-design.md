# cherry-oj MVP MySQL 物理数据模型

> 状态：MVP 目标设计；2026-10-07 起题目没有版本，当前数据保存地址和限制组，旧数据按指纹保留索引（见[测试数据协议](./protocols/testdata.md)）
> 产品需求真源：[`product.md`](./product.md)
> 服务与数据所有权：[architecture.md](./architecture.md)
> 领域模型：[data-model.md](./data-model.md)
> 后端技术基线：[backend.md](./backend.md)
> 跨模块字段真源：[`../contracts/`](../contracts/)

本文把 `data-model.md` 中的领域实体落成 MySQL 8.4 LTS 可实施的物理模型。它确定表、列、类型、
主键、服务内外键、唯一约束、检查约束、索引、事务边界和 Flyway 拆分方式；Java 实体、Mapper 和
Migration 必须以本文为依据，但跨模块 DTO 的字段与可选性仍以 `contracts/*.json` 为最高优先级。
业务表结构以单体 `src/main/resources/db/migration/` 下已合入的 Flyway 迁移为准。

## 模块化单体的目标库

一个 MySQL 8.4 业务库保存[各模块的 40 张业务表](./data-model.md#业务模块的数据边界)和一张共用的
`task_outbox`，共 41 张应用表。模块独占各自的写入接口。应用层组合事务时，各模块使用同一个数据源和事务管理器。

独立运行的 [`cherry-server`](../apps/server/README.md#单独运行模块化单体) 在自己的业务库使用 19 份 Flyway 迁移。
[单体迁移目录](../apps/server/cherry-server/src/main/resources/db/migration)中的账号 V1 创建账号、登录会话和审计三张表，
[题目 V2](../apps/server/cherry-server/src/main/resources/db/migration/V2__problems_and_authoring.sql) 增加题库、语言、出题和数据管理的 11 张表，
[限制 V3](../apps/server/cherry-server/src/main/resources/db/migration/V3__node_registry_and_limits.sql) 增加节点、租约和限制相关的 6 张表。
[提交与判题 V4](../apps/server/cherry-server/src/main/resources/db/migration/V4__submissions_and_judging.sql) 增加提交、冻结输入、幂等、判题任务和执行尝试五张表，
[通知 V5](../apps/server/cherry-server/src/main/resources/db/migration/V5__task_outbox.sql) 增加共用的任务 Outbox。
[AI 助手 V6](../apps/server/cherry-server/src/main/resources/db/migration/V6__agent.sql) 增加八张助手表并允许 Outbox 写入 `AGENT`。
[个人模型连接 V7](../apps/server/cherry-server/src/main/resources/db/migration/V7__agent_connection.sql) 增加 `agent_connection`，按管理员编号保存地址、模型、密钥密文和版本。
清除连接后保留版本计数。主密钥保存在[独立文件](../apps/server/CONFIGURATION.md#ai-助手)。已有单体库由 Flyway 继续升级。
私有文件迁移 `V8__files.sql` 保存文件归属、摘要、用途、引用与到期时间，文件内容由独立存储持久化。
联系人迁移 `V9__agent_contacts.sql` 为每位 Bot 限定唯一聊天，分离配置版本与执行策略版本，增加已读位置及头像文件引用。
**V9 为破坏性迁移。** 清空旧 Bot、对话、记忆、触发器、任务、审批、产物和对应的 AGENT 通知，保留个人模型连接、账号和其他业务数据。

模型目录迁移 `V10__agent_model_profiles.sql` 将已有连接保留为默认模型，原样迁移密文，沿用原主密钥和目录版本。V9 已有 Bot 继续跟随默认模型。
公开题面修改迁移 `V11__problem_agent_edit.sql` 由题目模块记录助手操作的实际字段差异。
执行策略迁移 `V12__agent_autonomy.sql` 为已有 Bot 设置协作模式和私有题写入范围。
启停迁移 `V13__agent_bot_enabled.sql` 为 `agent_bot` 添加 `enabled BOOLEAN NOT NULL DEFAULT TRUE`。已有 Bot 保持启用，升级保留聊天和模型绑定。
工作区迁移 `V14__agent_workspaces.sql` 为 `agent_run` 添加前台对话标识、输入序号、工作区快照、修正次数和当前问题，为 `agent_step` 添加暂缓派发标识。已有任务保持原状态，不回放历史消息。
范围迁移 `V15__agent_work_scope.sql` 在 `agent_run` 保存只核对并发布的约束和用户最近修订的时间。历史任务默认不锁定。
`V16__agent_authoring_recovery.sql` 在 `agent_run.authoring_interrupted` 保存本次出题工作是否因超时或输出截断进入恢复模式。标记与重试安排同事务写入，历史任务默认关闭。
`V17__test_data_verification.sql` 允许 `problem_authoring_job` 存储 VERIFY 任务，新增 `problem_verification_program`。
主键为题号和验证类型。程序按版本并发保存，源码最多 65,536 字节。运行快照和结果随任务保存，不回写原测试数据和运行限制。
`V18__agent_condition_wait.sql` 用 `agent_condition_wait` 按语言或作业编号索引尚未结束的条件等待。主键引用原步骤，步骤删除时级联移除。截止时间随工作区保存，原任务的 Outbox 事件保留至唤醒、超时或取消。
`V19__agent_model_usage.sql` 新增 `agent_model_usage`，以 `step_id` 和 `attempt_no` 为联合主键。尝试号为 1–3，`input_tokens` 和 `output_tokens` 各为 0–10,000,000 的整数。
清空聊天或删除 Bot 时，用量明细随 `agent_step` 级联删除。迁移保留 `agent_run` 的历史汇总，不反推旧的尝试明细。

### 助手模型目录与执行策略

| 表 | 字段及约束 |
| --- | --- |
| `agent_connection` | 管理员 `owner_id CHAR(36)` 为主键。`default_connection_id CHAR(36)` 可空，目录变更递增 `version BIGINT` 并更新 `updated_at DATETIME(6)`。删除最后一个模型后保留版本 |
| `agent_model_profile` | `owner_id` 与 `id` 两个 `CHAR(36)` 组成主键。保存 `name VARCHAR(60)`、`base_url VARCHAR(1024)`、`model VARCHAR(128)`、`encrypted_key VARBINARY(4125)`、`created_at DATETIME(6)`，均非空 |
| `agent_bot` | `connection_id CHAR(36)` 为空时跟随默认模型。`autonomy VARCHAR(16)` 取 `ADVISOR`、`COPILOT` 或 `AUTONOMOUS`。`problem_scope VARCHAR(8)` 取 `PRIVATE` 或 `ALL`。两项策略均非空 |

目录的默认连接、Bot 的固定连接分别与管理员编号组成外键，指向同一管理员的模型记录。
服务在目录锁内核对每人最多 32 个连接。主密钥单独备份，恢复时须与业务库中的密文匹配，详见[后端配置](../apps/server/CONFIGURATION.md#ai-助手)。

### 记录与事务

| 操作 | 同一事务提交的内容 |
| --- | --- |
| 受理正式提交 | 以用户和幂等键确定唯一请求。写提交、冻结输入、幂等记录、判题任务及首个通知。幂等重放不再创建通知 |
| 受理出题任务 | 校验当前题目与出题容量，写冻结任务及通知。已存在的相同任务沿用原记录 |
| 受理助手消息 | 按会话与客户端消息编号去重。分配消息序号并持久化消息、任务和后续决策安排，提交后通知订阅者 |
| 清空聊天或删除 Bot | 在锁内核对 Bot 和会话版本，终止未完成的任务和审批，清除原会话及其内容。清空时将提醒与订阅迁移到新会话，删除时清除记忆与触发器并解除头像引用 |
| 变更助手连接 | 按管理员锁定目录并核对版本。仅停止实际服务地址变化的 Bot 的未完成工作，撤销其待审批操作、提醒和订阅。编辑 Bot、受理新消息和创建触发器时先取目录共享锁，再锁定会话 |
| 补充工作要求 | 在会话锁内更新根工作区，使正在执行的旧计划和待批准操作失效，保留已提交结果。按新要求继续原工作，追问进度不改变工作区 |
| 审批助手操作 | 核对归属、任务、Bot 版本、参数摘要与对象基线，记录决定并按结果安排执行或继续对话 |
| 助手编辑公开题面 | 题目模块在同一事务更新题面、写入操作差异和审计。撤销时核对原操作、题目状态和写入后的行版本与字段值，同步记录撤销时间和审计 |
| 开始执行 | 按通知查指定任务，锁内复核状态、尝试号和时限，建立租约。正式判题同时写执行尝试和提交进度 |
| 完成或终止 | 在有效租约下写业务结果、终态和通知处理时间。判题模块写任务与尝试，提交模块写用户可见结果。出题模块写产物并释放出题租约 |
| 重试 | 核对前次尝试，结束旧尝试与通知，更新任务并为下一次尝试写新通知。出题重试需要管理员明确触发 |

通知以 `event_id` 为主键，`(kind, task_id, attempt_no)` 唯一。编号使用 16 字节 UUID。
`available_at` 是最早发布时间，`published_at` 只表示已确认路由和发布，`settled_at` 表示该通知已完成业务处理或已经有持久化的后续安排。
三者均为 UTC 时间。消费者可能先于发布方回写，发布方只能修改发布状态，不能重开已结束的任务。
同一次尝试等待节点时复用原通知，保留尝试号和期限。若需要再次派发，事务中更新到期时间、清除发布标记，按同一编号安排唤醒。

### 无轮询交付

1. 新建或改期时在业务事务内写入 `task_outbox`，注册 Spring 事务完成回调。明确回滚时不触发投递。
   提交成功或结果未知时，异步发布方按原事件编号在独立事务中从主库读取已提交的记录。查询失败不能当作记录不存在。
   按最新状态和可用时间决定发布或安排到期唤醒，结清和发布确认的回写都不触发新通知。
2. 进程在提交后、发布前中断时，已提交的通知仍在业务库中。启动和连接恢复时，按索引核对 `settled_at IS NULL` 的通知，
   包括已发布但未结清的任务，恢复投递与定时器。回调异常或调度失败时也必须恢复。重叠窗口允许重复通知，消费者按原尝试复核执行权。
3. 每个到期动作带上对应编号及尝试或租约。回调按主键复查当前状态。续租、取消、完成、换尝试后旧回调失效。
   期限取自首次受理，判题预算不足时结束任务。运行租约过期按原故障规则恢复，出题执行中断不能自动重跑。
4. 发布失败只重试相应事件。数据库连接或订阅中断时停止依赖该连接的操作，恢复连接后执行一次核对。
   禁止定时查询待执行任务、Outbox 或全量租约。正常运行时没有工作就等待回调。

常规任务写入必须经单体的任务模块完成。绕过模块直接写表不会触发事务回调。
应用通过业务库的 JDBC 连接读写通知，数据库日志策略由运维按备份和恢复需求独立决定。

## 1. 范围与结论

物理类型与约束以 [V1–V19 迁移](../apps/server/cherry-server/src/main/resources/db/migration)为准。
一套应用实例使用同一业务库、队列和文件根。测试与开发、部署环境相互隔离。

## 2. 全局物理约定

时间戳按 UTC 读写，业务时间和内存限制使用 ns、bytes。账号与题目主键为二进制 UUID，
提交与任务主键为规范的 UUID 文本，通知行采用二进制 UUID。模块间传递业务编号，持久化映射负责转换。
仅在同一写入方管理的表内使用外键。密码散列、凭据、源码、隐藏数据及审计细节不向无权限主体开放。

## 3. 账号模块

### 3.1 表关系

```text
user_account
  ├─ user_login_session（user_id）
  └─ user_audit_event（actor/target；允许系统事件为空）
```

Web 入口 Session 在 Redis。账号模块按会话标识摘要查询登录记录，要求账号启用、会话未撤销、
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
| `trace_id` | `VARCHAR(128)` | 是 | 跨模块调用与日志关联标识。 |
| `detail_json` | `JSON` | 是 | 受控审计详情；不得包含密码、源码、令牌或其他敏感正文。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |

## 4. 题目模块

### 4.1 表关系

```text
problem
  ├─ problem_sample
  ├─ problem_language
  ├─ problem_agent_edit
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
| `created_by` | `BINARY(16)` | 否 | 创建者的账号模块用户 UUID，仅作跨模块引用。 |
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
| `actor_user_id` | `BINARY(16)` | 否 | 执行题目操作的账号模块用户 UUID，仅作跨模块引用。 |
| `action` | `VARCHAR(64)` | 否 | 稳定的审计操作类型，包括测试数据上传、设置限制、公开与取消公开。 |
| `trace_id` | `VARCHAR(128)` | 是 | 跨模块调用与日志关联标识。 |
| `detail_json` | `JSON` | 是 | 受控审计详情；不得包含密码、源码、令牌或其他敏感正文。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，UTC。 |

#### `problem_agent_edit`

| 字段 | MySQL 类型 | 可空 | 功能 |
|---|---|---:|---|
| `action_id` | `BINARY(16)` | 否 | 原助手工具步骤编号，主键。 |
| `problem_id` | `BINARY(16)` | 否 | 题目模块内部外键，关联当前题目。 |
| `owner_id`、`bot_id`、`run_id` | `BINARY(16)` | 否 | 原管理员、Bot 和任务编号，仅作跨模块引用。 |
| `before_version`、`after_version` | `BIGINT` | 否 | 保存前后的题目行版本，后者比前者大 1。 |
| `before_json`、`after_json` | `JSON` | 否 | 规范化后实际改变的公开题面字段及其前后值。两个对象均非空，字段集合相同。 |
| `created_at`、`reverted_at` | `DATETIME(6)` | 仅后者 | 写入时间、撤销时间。重复撤销不再写入题面。 |

### 4.4 数据库不能单独表达的不变量

以下规则由题目模块校验，跨模块检查在本地写事务外执行。

1. 代码模式创建后不可修改。ACM 的 `judge_template` 必须为空。CORE 语言要有非空驱动代码和平台前缀才能作答。
2. 公开题目的修改立即生效，但不能被改成空题面或没有样例（数据库只约束「PUBLIC 必有地址和首次公开时间」）。
3. 公开时要求题面、样例、测试数据完整，且至少一门语言同时通过配置、在线节点和当前数据下的运行限制检查。
   检查之后测试数据被替换则拒绝公开。
4. 上传测试数据：在事务外读 ZIP、写目录及预备限制，事务内复核并切换地址和限制组、登记曾公开的旧数据、更新时间及审计。
5. 只有 `published_at` 为空的题目可以删除；删除时样例、语言、审计事件一并删除，测试数据目录在提交后清理。
6. 手动设置限制时，用题目主键和 `problem_language` 联合主键检查题目在用、语言已配置，并核对当前测试数据指纹。
   调用判题模块期间不持有本地事务。远端成功后，在题目审计事务内用 `FOR SHARE` 复核上述条件，再写 `PROBLEM_LIMITS_SET`。
   复核发现归档、语言移除或数据变更时，审计同时记录复核冲突码，事务提交后返回 409。旧指纹的限制不能用于新数据。

---

## 5. 提交模块

表结构见[提交与判题迁移](../apps/server/cherry-server/src/main/resources/db/migration/V4__submissions_and_judging.sql)。

| 表 | 业务主键及内容 |
|---|---|
| `submission` | `id` 唯一。持有用户和题目编号、状态、读模型、本人原文、任务和尝试号、乐观锁计数及创建时间。按用户和题目查询历史 |
| `judge_input` | `submission_id` 一对一关联提交。`payload` 保存[冻结输入](../contracts/judge-input.schema.json)，包含送判文件、来源限制、执行预算及数据指纹 |
| `submission_request` | `user_id + idempotency_key` 唯一。保存请求摘要、提交编号和创建时间 |

## 6. 判题模块

节点与限制采用[限制迁移](../apps/server/cherry-server/src/main/resources/db/migration/V3__node_registry_and_limits.sql)。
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
| `clock_ratio` | `BIGINT` | 否 | 墙钟倍率，必须与判题模块一致。 |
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
| `problem_id` | `BINARY(16)` | 否 | 题目模块的题目 UUID；跨模块表中仅保存值。 |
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
| `approved_by` | `BINARY(16)` | 是 | 批准该限制生效的账号模块用户 UUID。 |
| `approved_at` | `DATETIME(6)` | 是 | 该记录成为 VALID 的时间。 |
| `supersedes_id` | `BINARY(16)` | 是 | 被替代的旧记录 UUID。更换基准且同时替代旧覆盖时指向旧基准。 |
| `error_message` | `TEXT` | 是 | 标定失败的安全摘要。 |
| `created_at` | `DATETIME(6)` | 否 | 记录创建时间，使用 UTC。 |
| `updated_at` | `DATETIME(6)` | 否 | 记录最后更新时间，使用 UTC。 |
| `row_version` | `BIGINT` | 否 | 乐观锁版本；每次成功更新递增。 |

#### `judge_task` 与 `judge_attempt`

`judge_task.submission_id` 唯一。任务保存尝试号、租约、下次尝试时间、执行预算、截止时间和追踪标识。
`judge_attempt` 以任务编号与尝试号作联合主键，记录执行租约、派发节点、状态、故障码、实际数据指纹与起止时间。
判题任务和尝试与提交表同在 V4。事件表只存任务通知，不复制执行结果。

### 6.4 ExecutionProfile 解析

1. 取得当前测试数据指纹、测试点数与 `maxTestcaseIoBytes`，并确认有支持目标语言的在线节点。
2. 优先取目标语言匹配当前指纹的 VALID 覆盖或基准。否则从当前基准按语言参数与 IO 规模推导，
   规则见[运行限制协议](./protocols/limits.md)。无法解析时拒绝提交。
3. 按用途检查[执行预算](./protocols/limits.md#41-正式判题预算与任务期限)，返回必填的 `executionBudgetNs`、依据记录 ID、绝对限制、来源与推导依据。推导时记录 ID 指向基准。

### 6.5 运行限制生效

- 手动保存核对 `expectedCalibrationId` 与所选语言的生效记录 ID。推导时传基准 ID，无生效记录时显式传 `null`。
  校验通过后直接写入 `MANUAL` 的 VALID 记录和 `MANUAL_LIMITS_SET` 审计，无需在线节点或标程。
- 标程标定以 `BENCHMARK` 记录运行过程。实际数据指纹缺失或不匹配时记为 FAILED，旧限制保留。
- 替代不同指纹的旧记录时，先在事务外向题目模块确认当前指纹。写事务按基准、目标语言的顺序加锁并复核，
  记录变化时拒绝写入。新基准取代旧基准及目标语言原有覆盖，其他语言的覆盖保留。
- 设置覆盖只替代该语言的旧覆盖。当前基准语言不能单独覆盖。撤销覆盖按 ID 和指纹匹配当前 VALID 覆盖，
  将其置为 SUPERSEDED 并保留历史。能推导时恢复推导。
- `problem_id`、`approved_by` 只保存外部 UUID。限制不绑定节点，历史 JudgeInput 不随限制变化。

### 6.6 租约、Attempt 与迟到结果

1. 消费者通过任务编号加锁，校验尝试号、通知状态、可执行时间和期限。
2. 记录租约和执行尝试后结束数据库事务，再调用 Go judge。执行中的续租仅更新对应任务。
3. 按任务、尝试和租约核验返回结果，过期执行者不能写入终态。
4. 将成功结果或重试安排与提交进度、通知状态一起提交。租约和期限由逐任务定时器唤醒，锁内复核。

## 7. 关键查询与索引依据

按所有者、题号和提交时间查询历史，幂等查找使用账号与幂等键。按任务编号和尝试号校验通知，
启动与断线恢复使用未结清通知索引。题目读取和回收必须核对数据指纹、现行地址及未完成提交引用。

## 8. 事务、锁与幂等边界

参见[记录与事务](#记录与事务)。同一提交只受理一次。消费者复查租约和尝试号，重复投递或旧执行者迟到时不重复生效。

## 9. Flyway 落地方案

单体拥有一条迁移历史。已发布迁移保持不可变，新变更按顺序追加。禁止在部署时自动清库、
跳过校验或自动修复历史。回滚按[应用发布协议](./protocols/app-release.md)核对迁移文件和数据库历史。
