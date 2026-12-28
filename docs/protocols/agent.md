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
- `GET /config` 返回本人的模型连接状态、任务与沙箱开关和工具目录。`POST /bots` 同事务创建一位 Bot 和唯一聊天，返回的 `conversationId` 长期不变。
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
| `AUTONOMOUS` | 已授权的记忆写入、提醒、订阅、创建私有题、编辑私有题、直接编写私有题测试点、修改与撤销公开题面、沙箱自测和构建候选可自动执行。应用程序生成的候选、标定、停止其他任务仍需审批 |

- 公开题面修改要求 `scope=ALL` 且授权 `problem_update_public`。工具输入为题号 `problemId` 与 JSON 字符串 `draft`，只允许在用公开题的标题、难度、描述、输入输出说明、约束、提示、标签和样例。复用原更新检查和版本锁，原题内容及变更快照同事务保存。禁止调整可见性、slug、驱动、语言、测试数据或既有提交。
- 原操作详情的 `edit` 给出变更字段 `fields`、写后 `version` 和 `reverted`。无可撤销记录时为空。手动撤销使用 `POST /conversations/{conversationId}/actions/{actionId}/revert`，提交写后版本，成功 204。仅原管理员、原 Bot 且仍有原编辑授权时可操作。原版本重复撤销幂等，已发生后续修改或状态变化时拒绝覆盖并返回 409。
- 模型发起撤销还须获授 `problem_revert`，提交题号与原操作编号，服务端核对记录和版本。手动和模型撤销均只还原原操作涉及的题面字段，写入新版本并记审计。处理结果和快照不向其他 Bot 共享。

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
增量只在服务端拼接。只在收到完整的 `response.completed`、用量和合法输出后处理调用，每次最多 8 项。断流、失败、超时和不完整结果均不得执行残缺参数。

- 模型接收管理员主动输入的内容、Bot 指令、授权记忆、模型生成的产物和受限的工具摘要。不得把已有私有题正文、隐藏测试原文、用户源码、凭据或原始日志从业务数据带入模型。
- 只读和会话内生成由已授权工具执行。写入及执行遵循上述工作模式。候选生成和应用采用两次独立授权。
  运行与构建仍受隔离开关及[出题协议](./problem-authoring.md)约束。不能通过工具公开或删除题目、变更账号权限或控制主机。
- 单次操作的状态和摘要留在原会话。模型输出不改变正式判题结果，也不能替代独立验题。

## 错误与重试

普通 JSON 成功使用 200，发送消息使用 202。停止、审批、撤销与无返回内容的删除成功使用 204。删除指定模型返回 200 和新配置。流建立前的错误使用 Web API 的问题响应。
400 表示结构、标识或请求头错误，401 / 403 表示登录、授权或 CSRF 失败，404 包含无权访问的对象。身份改变须停止旧页面操作。
409 需重读状态，422 需修正内容。请求体最多 256 KiB，超限返回 413。模型或任务服务未启用时需要执行的请求返回 503。
发送后网络中断只可按原消息编号重试。涉及外部副作用且结果无法确认时，应先核对业务记录，不自动重复执行。

## 实测记录

2026-12-26，在 macOS、Chromium、隔离的 MySQL 8.4、Redis 和 RabbitMQ 4.2 中验证管理端登录、创建 Bot、流式追发、返回会话、
产物引用及记忆管理。A+B 经逐次审批创建私有题、生成答案、应用候选，在题目工作台核对两组输入和输出文件。
HTTP 集成测试覆盖账号隔离、审批冲突、队列中断、过期尝试、标定、自测和触发器。
模型使用本地模拟 Responses 端点，构建器和执行器使用受控测试替身。未向外部模型发送请求，未验证原生 Linux 执行性能。

同日使用 Chromium、真实单体及隔离的 MySQL、Redis、RabbitMQ 验证在新建 Bot 时保存个人连接、发消息、刷新、沿用密钥更新模型、
再次发消息和清除连接。回环 Responses 替身收到两次请求，分别使用更新前后的模型名。清除后仍可查看原对话。
集成测试另验证并发写入、密文损坏恢复、换地址停止多 Bot 任务与撤销触发器。
