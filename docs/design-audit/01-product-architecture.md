# 01　管理员把工作交给谁，结果落在哪里

[审计摘要](00-summary.md) · [状态与评分](02-design-scorecard.md) · [旅程和现场截图](03-user-journeys.md)

## 审计对象与依据

2026-12-27，从[指定开发站管理首页](http://cherry-dev-8fa531923b.localhost:5174/admin/)进入「AI 助手」。角色是有权运营题库、维护题面和检查执行结果的管理员。用户要把一部分工作委托给特定助手，离开后回来核对结果，再去题目工作台继续。学生作答、通用聊天、远程计算机均不在本次审计范围。

- **产品规则**见 [PRODUCT](../../PRODUCT.md#L21)、[PRD §9.1](../product.md#L391-L406)、[UX_SPEC](../../UX_SPEC.md#L43-L71)。公开状态、测试数据应用及确定性验证各有独立约束。不能用自然语言承诺替代业务检查。
- **实现边界**见[架构](../architecture.md)、[数据模型](../data-model.md)、[助手协议](../protocols/agent.md)、[任务消息](../protocols/task-messages.md)、[Web 契约的路径](../../contracts/web-api.openapi.json#L4115)和[数据类型](../../contracts/web-api.openapi.json#L10087)。前端采用 [React 与 TanStack 的页面组织](../frontend.md#L204)、[HeroUI v3 设计系统](../design-system.md)和[项目视觉规范](../../DESIGN.md)。
- **版本**按工作区当时的源码核对，HEAD 为 `c30dbefe`，已有未提交变更。开发站看到了多模型、模式和公开题面授权，不能据此断言该站部署的每一行与工作区一致。截图反映当时界面，历史回复不能证明生成时的配置或模型版本。[既有测试说明](../status.md#L12-L22)及 [AgentHttpTests](../../apps/server/cherry-server/src/test/java/com/cherryoj/server/AgentHttpTests.java#L522)仅作设计和实现旁证，本次未重跑集成套件。
- **材料差异**。[早期 MVP 排除 Agent](../product.md#L357)是阶段范围，后续 §9.1 已明确此能力。[审核时的根 README](https://github.com/charon2121/cherry-oj/blob/c30dbefe5aca09773856ce8db88637be604e69c9/README.md#L83-L86)描述所有 Bot 共用模型并在升级后重配，与[现行多连接规则](../product.md#L396-L398)不一致。[现场37](screenshots/37-ada-policy.jpg) 可见「跟随默认」选择。以现行协议和页面为准。状态文档中的「流式」也不能理解成逐字输出。

## 从入口到执行

| 用户看到的对象 | 真实关系与入口 | 不能推出的结论 |
|---|---|---|
| 联系人 | 管理员 → 多个 Bot，每个创建时同时建一个长期会话。名字、头像可改，身份和会话编号稳定。宽屏默认最近聊天并替换地址，窄屏先选人。[现场01](screenshots/01-overview.jpg) [现场02](screenshots/02-brace.jpg) [现场14](screenshots/14-mobile-roster.jpg) | 回到最近消息不等于回到最紧急的任务。没有每题新建会话的必要 |
| 消息 | 一条带客户端编号的正文可带一个本会话产物。乐观显示和草稿在页面内，服务端按会话和编号去重。最近 100 条消息，早期按序号翻页 | 显示气泡不代表已受理，202 也不代表已执行。重复输入「继续」会发新消息 |
| 任务 | 一个会话允许多个根任务及子任务。最多 24 个未完成任务，每个任务族最多 16 项，共享调用次数和用量预算。一个聊天的模型步骤受调度约束，异步作业可仍在等待 | 多个活跃项不等于多个模型同时生成。任务结束不证明每项工具都成功 |
| 操作 | 任务按编号关联工具操作，展示参数、基线、授权决定、结果、题目或作业引用。模型步骤与工具操作分开。[现场05](screenshots/05-history.jpg) [现场06](screenshots/06-operation.jpg) [现场10](screenshots/10-partial.jpg) [现场11](screenshots/11-failed.jpg) | 失败前可能已有已提交效果。参数里的题号不保证就是当前可写目标 |
| 产物与业务对象 | 产物归本聊天和来源任务，有独立正文，可复制或引用。已建私有题另有工作台入口。候选数据、验证、应用、公开分步确认 | 产物标题和模型答案都不是已入库或已验题的凭证 |
| 长期记忆和触发器 | 记忆按 Bot，提醒及订阅按会话。模型请求只获得当前可用的有限材料。通知和执行分别记录 | 开启记忆不保证完整回忆。触发时间不代表成功，关闭页面前未送达的输入不会在服务端自动补交 |

入口定位见 [admin-navigation-model.ts L38–42](../../apps/web/src/features/admin-navigation/admin-navigation-model.ts#L38-L42)、[admin.agent.tsx L6–21](../../apps/web/src/routes/admin.agent.tsx#L6-L21)、[agent-page.tsx L65–168](../../apps/web/src/features/agent/components/agent-page.tsx#L65-L168)、[contacts.tsx L61–114](../../apps/web/src/features/agent/components/contacts.tsx#L61-L114)。对象与受理逻辑见 [AgentDtos.java L136–230](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentDtos.java#L136-L230)、[AgentService.java L58–100](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentService.java#L58-L100)、[AgentService.java L150–198](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentService.java#L150-L198)、[AgentStore.java L109–161](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentStore.java#L109-L161)、[use-chat.ts L30–118](../../apps/web/src/features/agent/hooks/use-chat.ts#L30-L118)。

### 一条消息的三次交接

1. **页面交给单体。** 查询按登录管理员隔离。写操作校验预期账号与 CSRF，模型密钥不回显。相同消息编号及内容可重放，改内容复用旧编号会冲突。首轮尚未产生步骤、符合策略且任务处于可合并状态时，补充消息可以并入。其他情形会另立任务。首轮返回或重试期间若已有新输入，旧工作也可能被后续消息接替。详见 [agent-api.ts L75–115](../../apps/web/src/features/agent/api/agent-api.ts#L75-L115)、[AgentController.java L169–270](../../apps/server/cherry-server/src/main/java/com/cherryoj/server/web/AgentController.java#L169-L270)、[AgentService.java L165–189](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentService.java#L165-L189)、[AgentRuntime.java L113–142](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L113-L142)、[AgentRuntime.java L237–280](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L237-L280)。
2. **单体交给执行流程。** 任务和通知入库，后台调度、认领、执行、核对后再写回。模型可提出零到多个操作。工具先检验权限与参数，再决定是否待批，执行前再核对。异步出题作业结束后按引用唤醒原步骤。模型步骤失败可结束本轮并写系统消息，单个工具失败可以继续推进，最终回答可将运行标成完成。见 [AgentStore.java L125–159](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentStore.java#L125-L159)、[AgentRuntime.java L158–198](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L158-L198)、[AgentRuntime.java L299–317](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L299-L317)、[AgentRuntime.java L370–414](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L370-L414)。
3. **单体把可核实的变化交回页面。** REST 取详情，SSE 每页按账号订一次，只含 CHANGE、会话编号和版本。浏览器合并短时间内的通知，再读取联系人、聊天摘要和当前详情。它不接收思维链、推理分片或完成百分比。已读还要求页面可见并靠近底部。重新连接时刷新数据不会重新执行任务，也不能假定模型目录同时刷新。见 [AgentStream.java L13–80](../../apps/server/cherry-server/src/main/java/com/cherryoj/server/agent/AgentStream.java#L13-L80)、[events.ts L48–113](../../apps/web/src/features/agent/api/events.ts#L48-L113)、[use-contacts.ts L13–134](../../apps/web/src/features/agent/hooks/use-contacts.ts#L13-L134)。

**连接状态独立于任务。** 服务端约 15 秒心跳、5 分钟轮换。客户端有约 45 秒空闲检测、退避重试和延迟提示。身份或访问类错误进入阻断页。[模拟31](screenshots/31-mock-online.jpg) 与 [模拟33](screenshots/33-mock-sse.jpg) 的差异来自只让事件流返回 503，HTTP 仍可用。若全网断开，无法承诺停止已经送达。具体恢复矩阵见[异常走查](03-user-journeys.md#errors)。

## 管理员控制的是授权上限

| 条件 | 能做什么 | 保留的边界 |
|---|---|---|
| 顾问 | 查询、分析、生成对话内产物及组织任务 | 不提供需审批的工具。切回其他模式要重新看有效范围 |
| 协作，创建默认 | 获准的查询可直接执行。业务写入、运行等逐项核对 | 默认私有范围，未选中的工具不会因模式而出现 |
| 自主 | 预授权的白名单操作可直接执行，包含特定私有题操作，以及另行授权的公开题面编辑 | 应用测试数据、标定、停止其他任务仍需审批。无模型发布、删题、改账号权限或控制主机的工具 |
| 环境与对象 | 选中工具还要通过环境、记忆开关、模式、题目范围、业务状态和版本检查 | 目录可保留环境不可用的选项。[现场04](screenshots/04-tools.jpg) 的选择数不能用作可用数。[现场17](screenshots/17-scope.jpg) 的题目 7/7 不包含独立的公开题面授权 |
| 模型连接 | 每人最多 32 个，跟随默认或固定。不可用的固定连接不能偷偷切别家。保存不请求外部模型 | 已保存不保证远端可用。跨地址影响跟随或绑定的 Bot，后续相关历史可能发往新地址，已发出的请求无法撤回 |
| 策略变化 | 只改名或头像保留工作。同地址换模型与改工作指令的影响不同 | 指令、模式、范围、工具、记忆开关、预算等变化会停止未完成工作及待批操作，移除提醒和订阅，保留历史和已提交结果 |

依据为 [bot-policy.tsx L7–79](../../apps/web/src/features/agent/components/bot-policy.tsx#L7-L79)、[tool-permissions.tsx L23–90](../../apps/web/src/features/agent/components/tool-permissions.tsx#L23-L90)、[Tools.java L153–212](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/Tools.java#L153-L212)、[AgentConnections.java L155–205](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentConnections.java#L155-L205)、[AgentStore.java L162–200](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentStore.java#L162-L200)、[协议的模型连接和模式](../protocols/agent.md)。人工从提醒面板添加与模型自行提出订阅属于不同入口，不能用前者推断后者已授权。

**审批和纠错。** 批准绑定操作摘要、参数和基线，批准使步骤可以继续调度，执行前还有校验。自动操作和人工批准在记录中分开。公开题面的原管理员、原 Bot、仍有编辑授权且版本未变时，允许还原被改字段并形成新版本。不是全局撤销。撤权后按钮可隐藏，不能引导管理员为补救而盲目恢复自主写入。依据为 [AgentService.java L205–266](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentService.java#L205-L266)、[review.tsx L75–179](../../apps/web/src/features/agent/components/review.tsx#L75-L179)、[statement-edit.tsx L42–106](../../apps/web/src/features/agent/components/statement-edit.tsx#L42-L106)、[ProblemAgentEdits.java L109–186](../../apps/server/problem-module/src/main/java/com/cherryoj/problem/application/ProblemAgentEdits.java#L109-L186)。

## 三种连续性必须分开验收

| 类型 | 实现证据 | 已知边界与未验证项 |
|---|---|---|
| 记忆持久化 | 记忆按 Bot 持久化，最多 64 条，编辑删除检查版本。开关控制注入和相关工具。上下文预算内优先带至多 12 条，结合近期消息和较早摘录 | [现场17](screenshots/17-scope.jpg) 看到已开启，Brace 有关闭说明。真实跨日回忆、删改后模型行为未验证。关闭与删除不同 |
| 工作流持久化 | 任务、步骤、策略版本、租约、待批决定及作业引用由服务端持有。模型可重试错误在预算内限次，部分超期有回收路径 | [模拟22](screenshots/22-mock-working.jpg) [模拟24](screenshots/24-mock-pending.jpg) 是模拟刷新。真实关页半小时、进程重启、外部副作用对账未验证。没有通用暂停、断点续跑接口 |
| 任务与成果持久化 | [现场05](screenshots/05-history.jpg) [现场06](screenshots/06-operation.jpg) [现场10](screenshots/10-partial.jpg) 可回查历史。产物详情单独读取。产物最大 48,000 码点，直接随消息送入上下文的正文上限为含省略号的 12,000 码点。授权读取工具每段最多 3,000 码点 | 历史保留不保证全文进模型。[模拟26](screenshots/26-mock-artifact.jpg) [模拟27](screenshots/27-mock-attached.jpg) 只验证短产物。草稿与发送失败队列是页面内状态。[现场08](screenshots/08-before-reload.jpg) [现场09](screenshots/09-after-reload.jpg) 验证刷新边界 |

实现见 [AgentContext.java L34–129](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentContext.java#L34-L129)、[AgentStore.java L59–62](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentStore.java#L59-L62)、[ConversationTools.java L70–116](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/ConversationTools.java#L70-L116)、[ConversationTools.java L170–185](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/ConversationTools.java#L170-L185)、[AgentRuntime.java L74–100](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L74-L100)、[AgentStore.java L202–235](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentStore.java#L202-L235)、[Web 端说明](../../apps/web/README.md#L7)。用户查看的历史、模型本次输入、后台事实分别有自己的范围。

## 已落地、演进中和未发现实现

| 成熟度 | 本次能支持的结论 |
|---|---|
| 指定站点可见 | 两位长期联系人，任务和工具详情、私有题入口、系统中断和模型失败记录、模型选择、权限、记忆与提醒面板、响应式布局。历史记录证明界面能回看，不能倒推本次执行成功 |
| 工作区已实现，交付状态待确认 | 多模型、公开题面版本化撤销、工作模式在本地有代码及 [V10](../../apps/server/cherry-server/src/main/resources/db/migration/V10__agent_model_profiles.sql)、[V11](../../apps/server/cherry-server/src/main/resources/db/migration/V11__problem_agent_edit.sql)、[V12](../../apps/server/cherry-server/src/main/resources/db/migration/V12__agent_autonomy.sql)。部分入口已在线可见。未提交只说明快照在变，不能断言尚未上线或已验收 |
| 仅在隔离界面走通或代码支持 | 初始接入、创建后发消息、待批稍后和冲突、产物引用、停止、订阅取消、SSE 断开。真实数据库、外部模型与队列的联动未验证 |
| 愿景与边界 | [PRD 第九节](../product.md#L370-L406)描述题目工厂整体闭环，不能推导每个部署都能运行验题、标定。未找到要求本助手实现任意周期、候选就绪事件、跨 Bot 转派、全局暂停或新开同 Bot 会话的已确认约定。不能把参考文章或本报告的设想登记成在建功能 |

### 多 Bot 和主动任务

同 Bot 可建立子任务并追溯父任务。跨 Bot 共用的题库仍受业务权限约束，不能传递另一聊天的附件编号、私有记忆或批准。此设计支持一人管理多位独立助手，未见跨 Bot 分派、共享项目记忆或群聊。协作维度只给「管理员如何同时委托、找负责人、核对冲突」打分。见 [ConversationTools.java L24–34](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/ConversationTools.java#L24-L34)、[AgentService.java L165–189](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentService.java#L165-L189)、[inspector.tsx L55–118](../../apps/web/src/features/agent/components/inspector.tsx#L55-L118)。

当前每会话最多 16 项有效提醒或订阅。一次提醒在未来 365 天内，节点注册订阅一小时至多触发一次，未送达信号不回放。已触发的一次提醒不进有效清单。触发时间在授权、连接和容量检查前写入，可能只产生未执行的系统说明。触发器和任务的返回结构缺少稳定的直接关联，不能按文本和时间猜成功。见 [AgentRuntime.java L416–454](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L416-L454)、[AgentMapper.java L136–162](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/persistence/AgentMapper.java#L136-L162)、[AgentDtos.java L192–230](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentDtos.java#L192-L230)、[preferences.tsx L175–302](../../apps/web/src/features/agent/components/preferences.tsx#L175-L302)。
