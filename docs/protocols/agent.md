# 管理员 AI 助手

浏览器使用管理员登录会话访问单体。以下示例需要设置站点地址 `BASE`、本机登录 Cookie 文件 `COOKIE_JAR` 和当前管理员 UUID `OWNER`。
读取配置不会发起模型请求。

```sh
curl --fail-with-body --cookie "$COOKIE_JAR" -H "X-Expected-User-Id: $OWNER" \
  "$BASE/api/admin/agent/config"
```

从本人 Bot 的 `conversationId` 读取唯一的会话 UUID，赋给 `CHAT`，`CSRF` 设置为当前会话令牌。发送会在模型启用时消耗额度。
每条新消息使用新 UUID，重试同一条消息沿用原值。

```sh
CLIENT_ID=$(uuidgen | tr 'A-F' 'a-f')
curl --fail-with-body --cookie "$COOKIE_JAR" -H "X-Expected-User-Id: $OWNER" \
  -H "X-CSRF-Token: $CSRF" -H 'Content-Type: application/json' \
  --data "{\"clientMessageId\":\"$CLIENT_ID\",\"text\":\"查看题库概况\"}" \
  "$BASE/api/admin/agent/conversations/$CHAT/messages"
curl --no-buffer --cookie "$COOKIE_JAR" -H "X-Expected-User-Id: $OWNER" \
  -H 'Accept: text/event-stream, application/problem+json' \
  "$BASE/api/admin/agent/events"
```

## 请求与身份

[Web API](../../contracts/web-api.openapi.json)的 `/api/admin/agent` 路径和 `Agent*` 模型规定字段、类型、上限、状态和响应头。
沿用 Web API 版本，前后端同步升级。请求对象封闭，未知字段和无效枚举拒绝。新工具从配置目录发现，未注册或未授权的调用拒绝执行。
步骤通知独立采用 [RabbitMQ v1](./task-messages.md)，仅传执行标识。

- 所有请求包括读取和事件订阅必须携带单个 `X-Expected-User-Id`，写请求还要通过 CSRF 校验。响应均为 `no-store`。
  服务器按登录账号限定对象范围，Bot、会话、产物和操作记录不可跨管理员读取或修改。
- `GET /config` 返回本人的模型连接状态、任务与沙箱开关和工具目录。`POST /bots` 同事务创建一位已启用的 Bot 和唯一聊天。仅清空聊天记录时更换 `conversationId`。
  更新 Bot 需提交原版本。仅修改昵称或头像保留任务及审批。变更指令、工作模式、题目范围、授权工具、记忆开关或执行预算会取消未完成工作及提醒、订阅。
- `GET /conversations` 按最后一条消息时间倒序，同一时间按编号倒序，无消息用创建时间排序。返回 `lastMessage`（最多 100 个码点）、`lastMessageAt`（无消息时两者均为空）、`unreadCount` 及工作、审批状态。
- `PUT /conversations/{conversationId}/read` 提交 `{"sequence":5}`，只推进本人已读位置。0 和已读序号幂等，成功 204，负数和超出当前末尾的序号返回 422。未读只计已读位置之后的非 USER 消息。
- `POST /conversations/{conversationId}/messages` 只接收客户端消息 UUID、1–16000 个 Unicode 码点的非空正文和可选的同会话产物 UUID。
  会话内同编号同内容返回原消息，内容不同返回 409。202 与 `Location` 表示已受理，客户端可以立即继续发送。
- 详情按消息序号升序返回最近 100 条，使用 `before` 读取严格早于某序号的消息，`hasEarlier` 表示仍有更早的记录。
  同时返回任务、操作、产物和触发器。操作和产物正文按编号单独读取。
- 一个会话最多同时保留 24 个未完成任务。每个根任务及子任务合计最多 16 个任务，共享 Bot 配置的步数与 token 预算。
  停止指定任务及其子任务会使旧执行回写失效，已经完成的业务操作保留。外部作业可能已开始，须按对应业务记录核对。
- 操作详情提供具体参数、基线、摘要和状态。批准或拒绝时提交该步的 `digest` 和 `approve`。相同决定可重放，反向决定或已变化的目标不可复用旧批准。
  需要审批的操作执行前须再核对授权和基线。自动操作不伪造人工批准，成功时 `digest` 和 `approved` 都为空。
- 记忆按 Bot 隔离，每个 Bot 最多 64 条，修改和删除需原版本。每个会话最多 16 项提醒与订阅。
  `ONCE` 的到期时刻在未来 365 天内，`NODE_REGISTERED` 不携带到期时间，同一订阅一小时内最多触发一次。可按编号取消。
  节点注册信号在单体内分发，未送达的注册信号不回放，已入队的工作按任务协议恢复。

## Bot 生命周期

以下路径均相对于 `/api/admin/agent/bots/{botId}`，仅操作当前管理员本人的 Bot。写入须核对 Bot 的 `version`。
清空和删除还须核对当前会话的 `revision`，确认期间有新消息或其他变更时返回 409，重新读取联系人和会话并核对后再操作。不存在或不属于自己的对象返回 404。

| 方法和相对路径 | 请求 | 效果与成功响应 |
| --- | --- | --- |
| `PUT /enabled` | `{"version":0,"enabled":false}` | 启用或停用，200 返回 Bot。同版本同状态无需变更。 |
| `POST /copy` | `{"version":0,"name":"几何助手"}` | 名称为 1–40 个 Unicode 码点，200 返回新 Bot 和独立会话编号。 |
| `DELETE /history` | 查询参数 `version`、`revision` | 保留当前启停状态、设置、记忆、提醒和订阅，200 返回新版本 Bot 和新会话编号。 |
| `DELETE` | 查询参数 `version`、`revision` | 同时删除 Bot、长期记忆、提醒和订阅，解除头像和模型绑定，204 无正文。 |

- Bot 的 `enabled` 表示联系人是否启用，独立于模型可用性和会话是否有正在执行的任务。停用停止未完成的任务、取消待审批操作，
  暂停提醒与订阅。停用期间不能发送、审批或新建触发器，返回 409。仍可查看历史、编辑设置、管理记忆、取消触发器及按原权限手动撤销题面变更。
  重新启用只接受新工作，恢复未到期提醒与订阅，过期提醒不补发。停用期间调整策略或切换模型地址仍遵循原失效规则。
- 复制读取已保存的头像、指令、工具权限、执行模式、题目范围、连接选择、记忆开关和预算。副本总是启用，上传头像使用独立文件。
  不复制连接密钥、记忆内容、历史、任务、审批、提醒或订阅。复制请求结果未知时先查看联系人，避免重复创建。
- 清空与删除都停止未完成任务和待审批操作，永久清除原聊天消息、任务、产物及操作详情，原聊天的撤销入口一同移除。
  原会话编号失效，旧请求和迟到结果不能写入新会话。本人页面通过原会话的 `CHANGE` 通知重读联系人。
  已发出的外部请求无法撤回。题目、测试数据、独立出题作业、模型连接和业务审计保留，已生效的修改不会自动撤销。

## 对话与工作区

消息始终是自由文本。每个会话的回复可与后台决策并行，工作按顺序推进。已有工作时，新消息的模型请求只提供对话和工作协调能力，不能直接调用业务工具。询问进度时直接根据已保存的事实回答。协调调用各自独占一轮，参数见 Web 契约中的 `AgentWork*Arguments`。

- 有工作在进行时，前台使用 Responses 的 `tool_choice=required`，由模型在 `work_reply`、`work_update`、`work_start` 中选择一项。有创建题目、配置语言、设置限制、发布、验证驱动、验证数据或条件等待任一有效授权的 Bot，空闲时首轮同样要求在 `work_reply` 和 `work_start` 中选择一项。单独的纯文本承诺不能作为已经接单或修订的答复。接单消息、工作区和后台调度同事务生效。
- `work_reply(text, evidenceRunIds)` 仅发送一条完整答复，不修改已有工作。两个参数均必填，均不接受 null。此约定只适用于模型工具，Web 消息格式不变。
  - 普通交谈时 `evidenceRunIds` 填 `[]`，`text` 须提供非空答复。多项工作无法区分时向管理员确认。
  - 引用工作事实时 `text` 填空字符串，`evidenceRunIds` 填 1–8 个互不重复的工作 UUID。服务端仅允许引用本人在当前会话中有权查看的工作，按实际工作区、待办步骤和执行回执生成答复，忽略模型自报的数字和结论。
- `work_start(objective, plan, delivery, publishOnly, languageIds)` 把当前请求转为后台工作，先发完整的接单回复。交付目标为普通工作 `GENERAL`、私有草稿 `DRAFT`、已保存测试点 `TEST_DATA`、通过公开检查 `READY` 或已公开可作答 `PUBLISHED`。新建题目、配置语言、设置限制和公开必须先建立工作区。只有明确要求公开或能正式提交才设为 PUBLISHED。
- `work_update(runId, requirement, publishOnly, languageIds)` 向本会话未结束的根工作追加要求。工作区版本递增，旧决策、未生效操作与旧审批失效，按已有成果重新规划。已提交的业务变更保留。单纯询问进度不触发更新。
- `languageIds` 为 null 时，新题默认选择当时有在线节点且支持题目模式的全部目录语言，已有题保持原配置范围，追加要求沿用原目标。空数组表示明确选择全部可用语言，非空数组为用户指定的完整目标。目标确定后以 `targetLanguageIds` 保存，离线不会静默缩小范围。工作区 `languages` 提供逐语言配置、限制、在线和就绪状态及原因。READY 和 PUBLISHED 要求全部目标语言就绪；助手发布前再次核对。人工公开仍按至少一门就绪检查。
- `publishOnly` 是必填布尔值。仅在明确要求保留现状并上线时设为 true，目标为 PUBLISHED。锁定后本工作只能核对和发布，不能新建、修改题面、数据或运行限制，也不能转交其他执行工具。后续补充不能解除锁定。已有授权、审批和公开条件照常检查。
- `work_progress(plan, progress)` 由执行中的工作记录后续计划和进度，不得改变题号、交付目标或核对结果。已执行的业务工具仍在操作详情中查看。
- 私有 CORE 题的 READY 和 PUBLISHED 还要求每门目标语言的驱动验证通过。工作区逐语言 `ready` 仍表示业务就绪，`driverVerification` 提供验证证据，工作区总 `ready` 同时核对两者。ACM、人工公开和已公开题沿用原规则。
- 已明确目标的现有题工作，具备检查和驱动验证授权时，先用 `problem_check` 绑定题号并取得全部目标语言的工作区状态。只读概况和比较其他题目不会绑定目标。普通问答、新建题目和没有相应授权的工作沿用原入口。
- `AgentRun.workspace` 是后台工作的持久快照。计划和补充与业务核对结果分别保存。题号来自已生效的操作，题目状态由服务端核对，未核对时 `checkedAt` 为空。完成以对应目标的实际检查为准。PUBLISHED 必须已公开、测试点非空且通过就绪检查。可作答不表示独立验题或已提交通过。
- 执行上下文保留本工作原始指令与补充、获授权的摘要和本工作中模型自己提交的材料。不得从题库回读私有题正文、驱动、隐藏输入输出或用户源码发送给模型。输出截断只允许在预算内分步重试，不执行残缺参数。重复操作或仍缺交付条件时有限纠正，无法推进时向聊天报告已保存内容及阻塞原因。
- 工作区的可选 `sourceSequences` 保存接单和历次补充实际引用的消息序号。后台按原会话、原序号读取补充原文和所附产物，普通追问不会变成新要求。旧工作没有来源信息时不推测。
- `waiting` 只在条件等待中出现，包含 `reason` 和绝对截止时间 `deadline`。审批和普通作业执行仍按原步骤状态展示。

## 环境感知

每次决策提供本 Bot 的模式、范围、剩余预算、任务与隔离执行能力。可用、需审批、环境未启用、策略限制、当前阶段不可调用和未授权分别说明。
本轮实际可调用的函数取自服务端工具列表。以下各工具逐 Bot 授权，旧 Bot 不自动获得。资源查询还须具备相应领域的有效权限，授权关系也适用于关联、比较和历史。任何查询均不授予写入或执行权限。

| 工具 | 作用 |
| --- | --- |
| `environment_describe` | 空对象入参，重新核对基本能力和预算 |
| `resource_list`、`resource_inspect` | 浏览一类对象或按编号读取安全摘要 |
| `resource_relations`、`resource_compare` | 查看授权关联或比较同类型的两个不同业务对象，仅比较可见字段 |
| `environment_changes` | 读取当前会话操作索引、构建或验证报告历史，或相邻统计窗口 |
| `evidence_read` | 按操作编号读取本工作已结束的可见工具结果 |
| `condition_wait` | 在工作内单独登记一个条件，达成或到期时恢复原工作 |

资源查询使用 [AgentResourceArguments](../../contracts/web-api.openapi.json#/components/schemas/AgentResourceArguments)。`type` 指明对象类型，`id` 定位对象，比较再填 `compareId`，题目附属对象需 `problemId`。不用的字段填 null。
`offset` 从 0 起，每页最多 10 项。返回 `source`、`version`、`observedAt`、`freshness`、`completeness` 和 `items`。翻页时保持查询条件，按 `nextOffset` 续读。页版本根据可见内容计算，不能用于写入并发控制。局部页即使已经到末页，也不代表完整清单。列表可能随业务更新，作出决定前应按编号核对。

| 对象 | 领域权限及限制 |
| --- | --- |
| `PROBLEM` | 列表需 `problem_search`，默认公开，可按题名查询。`query=PRIVATE` 还需 `problem_read`。详情需 `problem_read`，私有题仅提供元信息 |
| `LANGUAGE`、`LIMIT` | 分别需 `language_list`、`problem_limits`，限制按语言编号定位。语言详情另有 `judge_nodes` 时可看正式和自测可调度性 |
| `TEST_DATA`、`BUILD` | 分别需 `testdata_list`、`authoring_result`。用名称定位测试点，以作业编号定位构建 |
| `VERIFICATION_PROGRAM`、`VERIFICATION_REPORT` | 需有效的 `testdata_verify`。按程序类型或报告编号定位。只给版本、范围、状态及统计等摘要，候选来源另核对构建权限 |
| `NODE`、`QUEUE` | 分别需 `judge_nodes`、`task_overview`。节点只含编号、语言、在线与最后心跳。队列仅汇总 |
| `SUBMISSION_STATS` | 全局需 `submission_statistics`，按题或比较两题需 `problem_statistics`。时间窗口为 1h、24h 或 7d，默认 24h |
| `TASK` | 仅本会话，列表需 `task_list`，详情、关联及操作索引需 `task_inspect`。索引不列出索引查询本身，已撤销授权的步骤不提供内容 |
| `ARTIFACT`、`MEMORY` | 仅本会话产物与本人 Bot 当前记忆的元信息，分别需 `artifact_read`、已启用记忆及 `memory_search` |

模型窗口标注历史观测的来源、操作编号、时间、状态及完整性。过期回执、前次修订和未确认结果不能作为当前已完成的证据。按预算省略的记录提供缺失数量。只读查询允许跨轮刷新，同批重复请求与重复写入仍受约束。
[evidence_read](../../contracts/web-api.openapi.json#/components/schemas/AgentEvidenceReadArguments) 仅接受本工作的 `actionId` 和从 0 起的 Unicode 码点 `offset`，每段最多 3000 码点。不能读取请求参数、其他工作的结果、记忆搜索或另一次续读。撤回和被替换的记忆不再从历史搜索结果发给模型。

### 等待与恢复

[AgentConditionWaitArguments](../../contracts/web-api.openapi.json#/components/schemas/AgentConditionWaitArguments) 规定 `timeoutSeconds` 为 1–86400。按条件填写目标，其余字段填 null。

- `LANGUAGE_ONLINE`、`LANGUAGE_AVAILABLE` 只填 `languageId`，需要 `language_list` 或 `judge_nodes`。前者等待在线，后者等待正式判题可调度。观察到可用不预留容量。
- `BUILD_FINISHED`、`VERIFICATION_FINISHED` 填 `problemId` 和 `jobId`，分别需 `authoring_result`、`testdata_verify`。核对在用私有题、归属和作业类型，结束时返回实际终态，失败和取消均不能视为成功。
- 先查当前状态，未满足时登记并释放消费者。节点或作业变化后按索引唤醒，重新核对条件与权限。单次定时器处理已知租约、冷却和截止时间，启动恢复重查未结清的步骤。超时明确说明未确认，停止、修订、撤权后旧等待不能恢复。沿用原 AGENT 事件，不周期扫描。

## 个人模型连接

每位管理员最多保存 32 个命名模型。读取和保存均不访问远端。旧连接原样保留为默认模型，已有 Bot 跟随默认。地址、模型 ID 与密钥限制见 [Web API](../../contracts/web-api.openapi.json)。

- `GET /config` 返回目录 `connections`、默认编号 `defaultConnectionId` 与目录版本 `version`。初始版本为 0，空目录默认编号为 null。顶层的地址、模型名和密钥状态描述默认连接。
  连接的 `available` 表示本机能解密密钥。`tasksEnabled` 表示任务服务启用，`enabled` 还要求默认模型可用。以上都不保证远端凭据有效或网络畅通。
- `POST /connections`、`PUT /connections/{connectionId}` 提交显示名、地址、模型 ID、密钥和目录版本。首次添加自动设为默认。
  新增时可传 `reuseFromId` 和空字符串密钥，只能复制本人同一规范化地址下可解密的 Key，之后独立维护。编辑时仅同地址可留空沿用。响应不含密钥或密文。
- `PUT /connections/{connectionId}/default` 提交 `{ "version": 1 }`。`DELETE /connections/{connectionId}?version=…` 只可删除未绑定的模型。存在其他模型时先切换默认。以上四种写入均返回 200 和更新的完整配置。按目录版本检查并发，冲突 409。删除最后一个模型仍保留版本。
- `PUT /config` 保留为默认模型写入入口，`DELETE /config?version=…` 仅清除最后一个未固定绑定的默认模型，成功 204。
- Bot 的 `connectionId` 为 null 时跟随默认。选择固定模型时核对归属，该连接不可用时停止调用。更换默认模型仅影响跟随者。更换某连接的地址影响固定使用它的 Bot，以及该连接为默认时的跟随者。仅修改 Bot 的选择只影响该 Bot。
  跨地址切换或清除时停止受影响 Bot 的未完成工作、待审批操作、提醒及订阅。已经发出的请求无法撤回，迟到的结果不写回。主动继续对话时，已授权历史上下文会发往新地址。同地址切换保留工作，下一次模型调用使用新值。

## 工作模式和题目范围

Bot 的 `tools`、记忆开关、部署能力及工作模式共同限制模型可见工具。运行前再次检查。已存在及未指定模式的 Bot 使用 `COPILOT`，题目写入范围默认 `PRIVATE`。

| autonomy | 处理方式 |
|---|---|
| `ADVISOR` | 可查询、分析、管理本轮子任务和生成对话产物，不向模型提供需要审批的工具 |
| `COPILOT` | 业务写入、高成本执行及停止其他任务逐次确认，审批绑定操作、参数与基线 |
| `AUTONOMOUS` | 已授权的记忆写入、提醒、订阅、创建私有题、编辑私有题、配置私有题语言、直接编写私有题测试点、手动设置运行限制、单独授权公开私有题、修改与撤销公开题面、沙箱自测、验证评测驱动和构建候选可自动执行。应用程序生成的候选、标定、停止其他任务仍需审批 |

- 公开题面修改要求 `scope=ALL` 且授权 `problem_update_public`。工具输入为题号 `problemId` 与 JSON 字符串 `draft`，只允许在用公开题的标题、难度、描述、输入输出说明、约束、提示、标签和样例。复用原更新检查和版本锁，原题内容及变更快照同事务保存。禁止调整可见性、slug、驱动、语言、测试数据或既有提交。
- 原操作详情的 `edit` 给出变更字段 `fields`、写后 `version` 和 `reverted`。无可撤销记录时为空。手动撤销使用 `POST /conversations/{conversationId}/actions/{actionId}/revert`，提交写后版本，成功 204。仅原管理员、原 Bot 且仍有原编辑授权时可操作。原版本重复撤销幂等，已发生后续修改或状态变化时拒绝覆盖并返回 409。
- 模型发起撤销还须获授 `problem_revert`，提交题号与原操作编号，服务端核对记录和版本。手动和模型撤销均只还原原操作涉及的题面字段，写入新版本并记审计。处理结果和快照不向其他 Bot 共享。

## 私有题语言、运行限制与公开

- `language_list` 返回平台语言编号、显示名、在线状态、CORE 支持、驱动与用户文件名以及能否作为限制基准。只返回目录元数据，禁止回传已保存的题目驱动、初始代码或语言前缀。
- `problem_set_languages` 单独授权，入参见 `AgentSetLanguagesArguments`。仅在用私有题，按编号一次新增或更新 1–32 门，保留未指定配置和原顺序，新语言依请求顺序追加，不允许删除、重复或超限。CORE 要求初始代码和完整驱动，ACM 驱动必须为 null。审批绑定题目版本、语言配置和提交内容，生效时复核。顾问不可写，协作逐批审批，自主可直接执行。原 Bot 不自动获得授权。

### 沙箱验证评测驱动

- `problem_verify_driver` 单独授权，已有 Bot 不自动获得。顾问不可执行，协作逐次批准，自主可自动执行。仅限在用私有 CORE 题和受信隔离沙箱。参数见 `AgentVerifyDriverArguments`，含题号、目标语言、正确解、错解和 1–8 组自编边界用例（`input` 与 `expected` 各最多 16 KiB UTF-8），沿用单次工具参数总上限。
- 用当前驱动、语言前缀和正式限制组装两份用户代码。在边界用例和全部正式数据上分别运行，正确解每点须 AC，错解每点须 WA。缺少明细、指纹不符、编译或运行失败、超时、输出超限、格式不符、节点异常均不能通过。失败可提前停止。只反馈阶段、判定、计数和安全说明，不回传隐藏数据、程序输出、编译日志或库中代码。不创建提交，不修改限制。
- 工作区按语言给出 `PENDING`（待验证或内容已变化）、`PASSED`（通过）、`FAILED`（未通过）、`BLOCKED`（当前无法执行），本次工作修订的尝试次数、符合预期的逐点数、总数和原因。结果绑定本 Bot、题目、语言、初始代码、驱动、前缀、样例、正式数据指纹和生效限制，任一变化均须重新验证，其他语言的修复不使本语言失效。发布时复核。
- 每次工作修订每门语言最多执行三轮，仍受任务总预算限制。验证开始后，只能通过已授权的 `problem_set_languages` 修复本次修订中判为 `FAILED` 且仍有验证机会的语言。节点繁忙、回执不完整等情况记为 `BLOCKED`，可在剩余轮次内重试，不能据此改写驱动。禁止靠修改数据或限制通过。按现状发布的工作只能检查，不能修复。
- 绑定目标后可按需刷新已读状态。进入验证后以工作区实测结果推进，保留获授权的通用诊断和等待，收起普通查询和进度操作。修复、验证仅对当前可操作的未通过语言开放。修复改变了驱动后，先复验变更的语言，再处理其他语言。全部通过后按目标收尾或核对发布，工具范围始终受原授权和审批约束。
- 最后一次模型调用完成验证或发布时，服务端仍核对最新状态。达到交付条件可直接反馈结果，不追加模型调用。验证不足时保留私有草稿并报告原因。验证通过不等于完整验题或正式提交通过。

- 授权了 `testdata_verify` 的 Bot 须先用 ORACLE 对同批自编边界做[独立核对](#独立验证测试数据)。未授权的已有 Bot 保留原驱动验证流程。
- `driverVerification.edge` 和 `formal` 分别记录边界和正式数据的执行项数，每份解在每个测试点上计一项。正确解 AC 和错解 WA 都计入符合预期。
  例如 8 组边界、10 组正式数据，完整验证为 16 项边界和 20 项正式数据，合计 36 项。提前中止不能把计划数当作执行数。
  复用上次通过记录时，当前修订的尝试次数为 0，不再声称本次运行了这些项。旧报告缺少分类计数时，只有完整通过记录可按双解还原。

### 运行限制与发布

`problem_set_limits` 和 `problem_publish` 各自独立授权，已有 Bot 不自动获取。仅接受在用私有题。顾问无写入权限，协作逐次审批，自主模式可自动设置已授权的限制，只有另行勾选公开权限才可按明确公开目标自动发布。修改公开题面权限不包含发布。

- `problem_set_limits` 接收 `AgentSetLimitsArguments`，包括题号、语言、基准或覆盖、CPU 纳秒、内存字节和可空墙钟纳秒。复用手动限制业务规则，版本、测试数据指纹、语言配置和原限制由服务端核对。无需标程或沙箱。
- `problem_publish` 只接收 `AgentPublishArguments` 中的题号。绑定同一组基线与目标语言，提交时再检查版本、数据、限制和全部目标语言的公开条件。未通过时保留私有状态。权限、对象或版本变化后原批准失效。两项操作均记录业务审计。

## 直接维护私有题测试点

管理员为每位 Bot 分别授权 `testdata_list` 和 `testdata_edit`。已有的检查数据、构建和应用候选权限均不包含这两项。
两项工具仅适用于在用私有题，即使题目范围为 `ALL` 也不能操作公开题。无需启用沙箱。
顾问可以查清单和起草文本。协作模式每批编辑审批一次，自主模式获授权后可直接执行整批操作，包括删除和替换。

参数和结果的结构见 [Web 契约](../../contracts/web-api.openapi.json)中的 `AgentTestDataList*` 与 `AgentTestDataEdit*`。
操作详情沿用 `arguments`、`baseline`、`result` 字符串中的 JSON。每次调用的参数字符串仍限 65,536 个 UTF-16 代码单元。

- `testdata_list` 接收题目 UUID `problemId` 和页码 `page`（1–50）。返回页码、总组数 `testcaseCount`、整套指纹
  `testDataDigest` 和按判题顺序排列的 `names`，每页 20 组。超出已有组数时名称列表为空。首次写入前指纹为 `NONE`。
- `testdata_edit` 接收 `problemId`、当前整套指纹 `baseDigest`、`mode` 和 1–64 项 `changes`。每项必须有
  `op`、`name`、`input`、`output`。名称按[测试数据协议](./testdata.md)填写，同批不得重复。文本保留空格和换行，空字符串写入空文件。

| 操作 | 输入与输出 | 效果 |
| --- | --- | --- |
| `ADD` | 两侧都提供文本 | 依次加入新组 |
| `UPDATE` | 至少提供一侧文本，另一侧可为 `null` | 同名原位修改，`null` 对应的原文件逐字节保留 |
| `DELETE` | 两侧均为 `null` | 删除已有的同名组 |

`PATCH` 保持原有相对顺序，新增组追加到末尾。`REPLACE` 仅接受 `ADD`，按本批顺序重建整套数据，未列出的原组一并移除。
最终须有 1–1000 组。编辑基线记录题目版本 `rowVersion`、原组数 `currentCount` 和目标组数 `testcaseCount`。
题目模块在提交锁内复核在用私有状态、版本与原指纹。冲突时整批不写入，须重新核对。
成功返回保存后的组数、指纹、`changed` 和 `verified=false`。指纹变化时须重新确认运行限制。
工具不向模型提供已有输入、输出原文或私有题正文。直接保存不运行标程，不构成独立验题，也不改变程序候选的审批要求。

## 独立验证测试数据

管理员逐个授权 `testdata_verify`，既有 Bot 不自动获得。仅适用于在用私有题和受信隔离沙箱。
顾问不能执行，协作每批审批一次，自主可直接运行。审批绑定程序、所选数据、题目版本和指纹，过期后须重新核对。
沿用[数据验证的程序约定和执行限制](./problem-authoring.md#验证测试数据)，与管理员共用报告。模型提交的一次性源码不会覆盖已保存程序。

模型调用须提供 [AgentTestDataVerifyArguments](../../contracts/web-api.openapi.json#/components/schemas/AgentTestDataVerifyArguments) 全部字段。
例如，用已保存的第 1 版 ORACLE 核对一组自编预期。

```json
{
  "problemId": "9259a141-fc62-4d00-a542-a9daa9048b60",
  "kind": "ORACLE",
  "version": 1,
  "source": null,
  "candidateJobId": null,
  "names": [],
  "cases": [{"input":"2 3\n","expected":"5\n"}]
}
```

- `version` 与 `source` 只填一项，另一项为 null。沿用单次工具参数总上限。一次性程序也必须是完整的 C++ 源码。
- `cases=null` 时，`candidateJobId=null` 表示当前数据，指定编号则选未应用的候选。两者均可按 `names` 选组，空数组表示全部。
- 提供 `cases` 时，`candidateJobId` 必须为 null，`names` 必须为空数组。按顺序验证 1–8 组自编对照，每组输入和期望各最多 16 KiB UTF-8。
- 仅在同一工作修订和题目内复用未过期且完整通过的 ORACLE 自编对照。驱动验证的 `cases` 必须逐项相同，包含顺序、空白和末尾换行。
  独立程序不能直接照搬本次驱动验证用的正确解或错解。自编预期失败时先修正对照并重新核对，不消耗驱动验证轮次，也不允许借此修改正式数据、放宽限制或跳过审批。
- 队列完成通知唤醒工作。模型只收到执行状态、分类计数、安全原因和自编对照中已执行未通过的序号（从 1 起）。
  不传已保存程序、隐藏数据、候选原文、实际输出、差异或编译日志。同一工作可复用自己提交的对照和失败时的一次性程序用于纠正。
- `workspace.dataVerification` 区分当前数据、候选和自编对照，回执包含运行编号、类型、结果、是否过期和计数。
  服务端据回执生成验证结论。没有可靠回执时不能报告通过。同一工作中验证通过的候选经批准应用后，历史通过结果和过期标记可以同时存在，
  只代表当时选择的候选组，不能据此声称已验证整套新数据。验证不会创建正式提交。
- `dataVerification.coverage` 可选。`verdictCounts` 按实际报告分类。自编对照以同一题、同一工作修订内首个已提交批次为基线，`originalTotal` 是首批组数，`originalOrdinals` 按本批顺序对应原组号（从 1 起，无法唯一定位时为 0），`changedOrdinals` 是相对首批改动预期的原组号。`failedOrdinals` 沿用本批组号。
- `fullBatch` 对自编对照要求首批输入逐字、逐项、顺序一致。子集即使全部通过也不计整批通过，须修正预期后按原范围完整复验。只有同种验证、同组序、均完整执行、有效且仍有失败时，通过数未增长才累计 `unchangedRounds`。该数用于提醒检查程序和预期，不增加驱动尝试次数。

## 用程序生成私有题测试数据

`testdata_generate` 由管理员逐 Bot 授权。启用受信隔离沙箱和构建器后，协作模式每批确认一次构建，自主模式可直接生成候选。
顾问不能执行程序。工具不可用时，获授 `artifact_create` 的 Bot 可保存生成器、标程和参数草稿，并说明尚未运行。
本地 Docker 的直接执行环境保持关闭 Agent 程序执行。旧的 `authoring_build` 只接受完整验题或 `ANSWERS_ONLY`。

- 参数为 [AgentTestDataGenerateArguments](../../contracts/web-api.openapi.json#/components/schemas/AgentTestDataGenerateArguments)。
  取[生成示例](./problem-authoring.md#用程序生成测试数据)中的 `input`，以 `problemId` 替换 `mode`，直接传对象。
  模式由服务端固定为 `GENERATE_CASES`。除构建文件限额外，每次工具调用的参数字符串仍受 65,536 个 UTF-16 代码单元上限约束。
- 审批绑定源码、参数、标程语言、限制和原 BUILD 基线。等待期间释放消费者，任务结束通知唤醒 Bot。
  模型从操作摘要得到任务编号、模式、状态与阶段，成功时附点数、候选指纹和应用状态，失败时给出安全的原因分类。
  不回传生成的输入输出、冻结的驱动、私有题面或原始错误日志。
- 生成成功后仍需另行授权 `testdata_apply`，每批均须人工确认。只支持 `APPEND` 和 `REPLACE`，禁止用直接编辑代替候选审批。
  候选可逐组预览。已生成、已应用和已独立验题分别显示。

## 头像文件

以下两个接口使用完整路径，沿用预期账号、管理员权限、写入 CSRF 和 `no-store`。本轮只接收头像，不提供任意文件上传。

- `POST /api/admin/files/avatars` 使用原始 `image/png` 请求体，固定 512×512，最多 2 MiB。服务端验证并重新编码，成功 200，`data.id` 是文件 UUID。超限 413、媒体类型错误 415、图片无效 422。
- `GET /api/admin/files/{fileId}` 仅本人可读，成功 200，返回带长度的 PNG。过期、不存在或归属不符均为 404。
- 创建和更新 Bot 时提交内置头像 `avatar` 以及可空的 `avatarFileId`。文件非空时优先使用文件，清空时回到内置头像。内置值以 Web 契约枚举为准。
  绑定和解除绑定随 Bot 事务生效。一个文件同时只关联一位 Bot，绑定不可用文件返回 404。上传后未绑定或被替换的文件在 24 小时后回收。

## 事件与恢复

`GET /api/admin/agent/events` 返回 UTF-8 SSE。每个页面只订阅本人账号一次，切换联系人不重建连接。

- 空行分隔事件，`data` 中的 `AgentEvent` 只含 `type=CHANGE`、`conversationId` 和 `revision`。只推送已提交的变更提示。回复完整保存后才可读取，模型分片不发给浏览器。
- 连接和重连时重读联系人、各聊天摘要和当前详情。按会话版本合并通知，允许跨过中间版本。刷新不重新执行模型。
- 空闲时约每 15 秒发送注释心跳。服务端核对会话有效性，约五分钟后轮换连接。客户端退避重连，身份失效后停止重连。离开页面关闭流，后台工作继续。

## 模型和工具

单体从[个人连接](../../apps/server/CONFIGURATION.md#ai-助手)读取密钥，以 Bearer 方式向 `{baseUrl}/responses` 发送 HTTPS POST。
Base URL 只允许公网 HTTPS 地址，可含端口和服务路径，不含凭据、查询串或片段。路径段限 ASCII 字母、数字和 `._~-`，不允许空段和点段。
服务端统一域名大小写，去掉默认端口、尾部斜杠和一次末尾的 `/responses`。连接时检查所有解析结果，拒绝非公网地址，不跟随重定向。
采用 [Responses 流式事件](https://developers.openai.com/api/docs/guides/streaming-responses/)和[严格函数调用](https://developers.openai.com/api/docs/guides/function-calling/)。
请求包含模型、指令、上下文、工具定义、输出额度、`stream=true` 和 `store=false`。连接限时 5 秒，整次响应限时 3 分钟，接收上限 4 MiB。
只有规范化地址为官方主机 `api.deepseek.com`（HTTPS 默认端口）且模型为 `deepseek-v4-pro` 或 `deepseek-flash` 时，按 [DeepSeek Responses 规范](https://api-docs.deepseek.com/zh-cn/api/create-response/) 设置 `reasoning.effort`。
前台接单、追问和补充使用 `none`，每项新的后台出题工作从 `low` 开始。后台出题响应超时或达到输出上限后，当前步骤的重试和同一工作的后续模型调用都使用 `none`。
该状态随工作保存，补充要求和进程重启不重置，也不传给同一 Bot 的下一项工作。前台请求失败不改变后台出题策略。
其他类型的失败不触发该切换。普通任务仍只在超时或达到输出上限后的下一次尝试使用 `none`。其他模型及兼容地址不增发该字段。
增量只在服务端拼接。只在收到完整的 `response.completed`、用量和合法输出后处理调用，每次最多 8 项。断流、失败、超时和不完整结果均不得执行残缺参数。

- 模型接收管理员主动输入的内容、Bot 指令、授权记忆、模型生成的产物和受限的工具摘要。不得把已有私有题正文、隐藏测试原文、用户源码、凭据或原始日志从业务数据带入模型。
- 只读和会话内生成由已授权工具执行。写入及执行遵循上述工作模式。候选生成和应用采用两次独立授权。
  运行与构建仍受隔离开关及[出题协议](./problem-authoring.md)约束。不能通过工具删除题目、变更账号权限或控制主机。
- 单次操作的状态和摘要留在原会话。模型输出不改变正式判题结果，也不能替代独立验题。

## 错误与重试

普通 JSON 成功使用 200，发送消息使用 202。停止、审批、撤销与无返回内容的删除成功使用 204。删除指定模型返回 200 和新配置。流建立前的错误使用 Web API 的问题响应。
400 表示结构、标识或请求头错误，401 / 403 表示登录、授权或 CSRF 失败，404 包含无权访问的对象。身份改变须停止旧页面操作。
409 需重读状态，422 需修正内容。请求体最多 256 KiB，超限返回 413。模型或任务服务未启用时需要执行的请求返回 503。
发送后网络中断只可按原消息编号重试。涉及外部副作用且结果无法确认时，应先核对业务记录，不自动重复执行。

## 实测记录

2026-12-30，在 macOS 运行本地模拟 Responses、临时 MySQL 8.4、Redis、RabbitMQ 和模拟判题节点。工作等待语言上线期间，普通追问保留截止时间，补充要求使旧等待失效。独立对照从 8 组缩至 3 组和 2 组时保留首批序号。最后按首批全部输入复验，服务端报告实际执行 8 组，舍弃模拟模型自报的 99 组。Chromium 使用模拟管理接口验证逐项授权、原始要求、等待与恢复、复验范围。未连接外部模型。

2026-12-30，本地模拟 Responses 端点和隔离业务库通过 SSH 回环使用原生 Linux 沙箱运行二叉树中序遍历的独立程序。
首轮两组中一组通过。第二组 `[1,null,2,3,null,null,4]` 的预期误填为 `[1,3,2,4]`，管理员报告给出实际值 `[1,3,4,2]`。
模型只收到失败序号和安全摘要，模拟端点提交修正后的对照，两组均通过。另用模拟判题节点核对双解的 16 项边界与 20 项正式数据、
部分完成、跨工作复用和提前停止。聊天按回执报告结果，未创建正式提交。该验证不评估外部模型自行纠正算法的成功率。

2026-12-26，在 macOS、Chromium、隔离的 MySQL 8.4、Redis 和 RabbitMQ 4.2 中验证管理端登录、创建 Bot、流式追发、返回会话、
产物引用及记忆管理。A+B 经逐次审批创建私有题、生成答案、应用候选，在题目工作台核对两组输入和输出文件。
HTTP 集成测试覆盖账号隔离、审批冲突、队列中断、过期尝试、标定、自测和触发器。
模型使用本地模拟 Responses 端点，构建器和执行器使用受控测试替身。未向外部模型发送请求，未验证原生 Linux 执行性能。

同日使用 Chromium、真实单体及隔离的 MySQL、Redis、RabbitMQ 验证在新建 Bot 时保存个人连接、发消息、刷新、沿用密钥更新模型、
再次发消息和清除连接。回环 Responses 替身收到两次请求，分别使用更新前后的模型名。清除后仍可查看原对话。
集成测试另验证并发写入、密文损坏恢复、换地址停止多 Bot 任务与撤销触发器。
