# 03　管理员任务走查与证据册

[摘要](00-summary.md) · [架构边界](01-product-architecture.md) · [异常矩阵](#errors) · [截图索引](#gallery)

<a id="coverage"></a>
## 走查方式与覆盖

**现场**指在用户指定的 Cherry OJ 开发站，从管理首页登录后经「AI 助手」进入。已有 Brace 和 Ada 两位联系人。观察既有消息或结果时明确写「历史」。浏览渠道可能推进本人已读位置。仅试填未保存内容、切换联系人、查看历史、主题和视口，已取消编辑并还原主题与视口。未向已配置的外部模型发送消息，未保存真实授权、审批、提醒或业务写入。

**模拟**指隔离本机浏览器访问工作区前端构建（助手模块为 `admin.agent-aU54BGSo.js`），复用 [E2E 数据构造](../../apps/web/e2e/agent.spec.ts#L21-L190)及[模拟接口](../../apps/web/e2e/agent.spec.ts#L215-L511)，临时用内存接口提供测试账号、详情、变更流和故障。前端是真页面，回复、作业、持久化、审批结果由样本提供。test-model 目录简化为题库统计、创建私有题两项，样本日期固定。没有运行线上模型、队列或真实写入。不能据此测模型质量、延迟、权限强度或幂等落库。

- 空联系人分别提供已配置与未配置模型。用「统计题库难度分布」触发预设答复。含「断线」的第一笔发送在受理前断开，重试请求比较客户端编号。追发样本简化为沿用活动任务。停止样本改变任务状态，不能证明真实取消范围。
- 审批样本同时返回待创建私有题、短产物和第二联系人工作中。设置下次批准返回 409。订阅样本只保留有效节点订阅及上次触发时间，已触发一次提醒按查询规则排除。另一路只令事件请求返回 503。均用完即停。
- 现场主要视口为 1366×850、390×844、320×700，隔离主视口为 1280×720，另含 320×700、576×751 窄屏。均为浏览器视口模拟。没有真机、访谈或跨天跟踪。原图含开发站对话、业务标识与模拟请求编号，供项目内部复核。

| # | 检查点 | 主证据 | 观察终点与边界 |
|---|---|---|---|
| 1 | 首次进入 | 现场 [现场01](screenshots/01-overview.jpg) [现场02](screenshots/02-brace.jpg) | 从管理入口到默认聊天。首次使用的空账号另测 |
| 2 | 空状态 | 模拟 [模拟18](screenshots/18-mock-empty.jpg) [模拟35](screenshots/35-mock-no-model.jpg) | 已接入 / 未接入两种首屏 |
| 3 | 创建 Agent | 模拟 [模拟19](screenshots/19-mock-chat.jpg) | 现场 [现场03](screenshots/03-create.jpg) [现场04](screenshots/04-tools.jpg) 到校验、取消，创建成功只在内存 |
| 4 | 选择 Agent | 现场 [现场02](screenshots/02-brace.jpg) [现场14](screenshots/14-mobile-roster.jpg) | 名称、地址与聊天对应 |
| 5 | 开始对话 | 模拟 [模拟19](screenshots/19-mock-chat.jpg) [模拟20](screenshots/20-mock-result.jpg) | 键盘发送，收到整条预设回复 |
| 6 | 普通任务 | 模拟 [模拟20](screenshots/20-mock-result.jpg) | 统计结果显示，真实工具准确性未验证 |
| 7 | 长时间任务 | 未验证 | [模拟22](screenshots/22-mock-working.jpg) 是短时模拟，未跑足 30 分钟 |
| 8 | 工作状态 | 现场 [现场05](screenshots/05-history.jpg) [现场10](screenshots/10-partial.jpg) | 已结束和失败明细，活动态另见 [模拟31](screenshots/31-mock-online.jpg) |
| 9 | 工具调用 | 现场 [现场06](screenshots/06-operation.jpg) [现场11](screenshots/11-failed.jpg) | 打开成功及失败操作 |
| 10 | 历史记录 | 现场 [现场39](screenshots/39-ada-stop.jpg) [现场40](screenshots/40-ada-recovery.jpg) | 回看停止与模型失败，未翻越 100 条边界 |
| 11 | 工作成果 | 现场 [现场02](screenshots/02-brace.jpg) [现场06](screenshots/06-operation.jpg) | 已有表格和建题结果入口。独立产物另见 [模拟26](screenshots/26-mock-artifact.jpg) |
| 12 | 切换 Agent | 现场 [现场08](screenshots/08-before-reload.jpg) | 草稿按会话切换，无串入另一输入框 |
| 13 | 主动中断 | 模拟 [模拟22](screenshots/22-mock-working.jpg) [模拟23](screenshots/23-mock-stop.jpg) | 停止并核对任务。现场只读 [现场39](screenshots/39-ada-stop.jpg) |
| 14 | 恢复任务 | 未验证 | [现场40](screenshots/40-ada-recovery.jpg) 后续另发消息可见，未证明断点恢复 |
| 15 | 权限确认 | 模拟 [模拟25](screenshots/25-mock-review.jpg) [模拟29](screenshots/29-mock-narrow-review.jpg) [模拟42](screenshots/42-mock-conflict.jpg) | 稍后、拒绝入口与冲突保护，未批准真实操作 |
| 16 | 操作失败 | 现场 [现场10](screenshots/10-partial.jpg) [现场11](screenshots/11-failed.jpg) | 回看两条真实失败记录，未主动制造业务失败 |
| 17 | 网络异常 | 模拟 [模拟21](screenshots/21-mock-drop.jpg) [模拟33](screenshots/33-mock-sse.jpg) [模拟34](screenshots/34-mock-sse-detail.jpg) | 发送断开与事件失联分开，未覆盖整机离线 |
| 18 | 页面刷新 | 现场 [现场08](screenshots/08-before-reload.jpg) [现场09](screenshots/09-after-reload.jpg) | 历史保留、未发消失。活动任务只在模拟刷新 |
| 19 | 离开再进入 | 现场 | Ada 输入未发内容 → 总览 → 浏览器后退，原聊天仍在、输入清空。跨日未验证 |
| 20 | 多 Agent 同时执行 | 未验证 | [模拟24](screenshots/24-mock-pending.jpg) [模拟31](screenshots/31-mock-online.jpg) 只有一位工作、一位待批，未执行两条真实并行任务 |
| 21 | 移动与桌面 | 现场 [现场12](screenshots/12-mobile-chat.jpg) [现场13](screenshots/13-mobile-tasks.jpg) [现场14](screenshots/14-mobile-roster.jpg) [现场16](screenshots/16-mobile-settings.jpg) [现场41](screenshots/41-ada-light.jpg) | 返回、切换联系人、任务、设置及窄屏表格，未使用实体手机 |

每项只按主证据计一次。现场 11，模拟 7，未验证 3。历史结果可验证其可读性，不能验证当初的动作。下列建议路径和心理风险均为设计推断。

## 十个场景

**计数约定。** 从每段写明的起点算，一次点击、一次连续输入、一次按键提交或一次页面重载各 1 步。观察、等待与纯滚动不计，查找成本单列。跳页只计跨页面路由，聊天参数切换、弹窗、抽屉和刷新单列。分支单独计，不把跨样本拼成实测闭环。

### A　第一次做题库统计

- **路径。** 现场总览 → AI 助手为 1 步、1 次跳页，宽屏已选 Brace。隔离已配置空态 → 创建 Bot → 填「走查助手」→ 创建并对话 → 输入「统计题库难度分布」→ Enter 共 5 步、0 次跳页，1 次会话选择。见 [模拟18](screenshots/18-mock-empty.jpg) [模拟19](screenshots/19-mock-chat.jpg) [模拟20](screenshots/20-mock-result.jpg)。无模型分支点「添加模型」1 步到 [模拟36](screenshots/36-mock-model.jpg)，凭据配置和真实首答未验证。
- **决策和概念。** 选现有人还是新建、给谁命名、是否改默认权限、第一句能问什么。现场创建空名会聚焦名称，默认值能减负。无模型者须知道服务地址、模型 ID 和凭据。
- **困惑与信任风险。** 「和某某聊聊」没有说明能否查、能否改。协作的审批说明容易被理解为任何写入都能先发起。新建时需要审批的工具默认未勾选。
- **可减与理想路径。** 已配置时保留一项必填名和默认安全摘要，无须先巡查各组。空聊天给一条可编辑、确有对应查询能力的例句，点击仅填入，用户提交后看结果。未接入时说明保存和首次调用的区别。D04、D09。

### B　隔日继续昨天的工作

- **路径。** 现场 Brace 输入草稿 → 选 Ada → 选回 Brace → 刷新共 4 步、0 跳页、2 次切换联系人、1 次刷新。[现场08](screenshots/08-before-reload.jpg) 保留，[现场09](screenshots/09-after-reload.jpg) 清空。另一条 Ada 输入 → 总览 → 后退共 3 步、2 次跳页，输入同样消失。已发内容可回查。真实跨日回忆未验证。
- **决策和概念。** 找对 Bot，分清未读、已发送、未发送、长期记忆与服务器任务。桌面默认最近消息，不保证是昨天在处理的题。
- **困惑与信任风险。** 切换联系人时存在的草稿给人可恢复的预期。已读不等于工作已处理，历史很长时须自己回忆结果。
- **可减与理想路径。** 先提示离开会丢的内容，返回原 Bot 时优先提示待批和有失败记录的相关轮次，展开直达对应步骤。省去滚动和重写背景。D02、D03、D10。

### C　交付一项预计半小时的检查后离开

- **路径。** 从模拟失败气泡点重试 → 补充文字 → Enter → 刷新共 4 步、0 跳页，[模拟22](screenshots/22-mock-working.jpg) 仍展示两条消息和活动提示。另从同类活动页打开对话详情只需 1 步。离开 30 分钟、后台运行、完成回站的链路**未验证**。
- **决策和概念。** 是否已受理、可以离开吗、还要等模型还是外部作业。单次模型默认超时 3 分钟与整条任务时长是两个概念。
- **困惑与信任风险。** 「正在输入」无法说明队列和作业进展。[模拟33](screenshots/33-mock-sse.jpg) 顶栏标记消失容易引起重复委托。
- **可减与理想路径。** 受理后显示最近可核实的动作和变化时间，重连时标出过期程度，回来可直达结果或待批项。减少反复进抽屉，无依据不估剩余时间。D05、D06。

### D　从查全部语言改为只检查 C++

- **路径。** 模拟活动中输入「只检查 C++，其余先不查」→ Enter 为 2 步、0 跳页。[模拟22](screenshots/22-mock-working.jpg) 可读两条输入。服务端可能合并、接替或新开任务，模拟没有覆盖这三种分支，真实方向改变未验证。
- **决策和概念。** 需要补充、纠正还是立即阻止原操作。正文追发与停止目标任务有不同语义。
- **困惑与信任风险。** 两个气泡按时间排列不能证明旧要求作废，原来的写入可能继续。
- **可减与理想路径。** 保留普通输入框，不让每条消息先选类型。关联返回后显示「补充到…」或「已另建任务」，紧急改向可定位原任务停止。去掉追问是否收到的往返。D06。

### E　已有部分工作，但修改失败

- **路径。** 现场 Ada → 对话详情 → 展开 18:54 的工具调用 → 第一项修改 → 关闭 → 第二项修改，从已选 Ada 算 5 步、0 跳页。[现场10](screenshots/10-partial.jpg) [现场11](screenshots/11-failed.jpg)。5 项查询成功、2 项修改未完成。另有 [现场40](screenshots/40-ada-recovery.jpg) 模型中断。**没有进度分母，5/7 绝不能换算为目标完成 70%**，该精确进度及故障注入未验证。
- **决策和概念。** 哪道题被改、只读结果还在吗、是否应重试。要分清查询成功、写入失败、任务结束。
- **困惑与信任风险。** 顶层完成与两条失败并存，同秒同标签使两项难区分。回答已解释阻碍，快速回看仍可能漏读。
- **可减与理想路径。** 一级说明「本轮结束，2 次修改未完成」，点一次展开失败对象、原因和已保留结果。按当前可写范围改请求，禁止默认重放全部操作。D02、D07。

### F　数小时后处理审批

- **路径。** 模拟待批卡 → 核对并审批 → 稍后 → 刷新 → 再开核对共 4 步、0 跳页。[模拟24](screenshots/24-mock-pending.jpg) [模拟25](screenshots/25-mock-review.jpg)。窄屏从聊天 → 对话详情 → 核对并审批 → 拒绝为 3 步，[模拟29](screenshots/29-mock-narrow-review.jpg) 为决定前。另一份样本直接开核对 → 批准执行遇 409 → 稍后共 3 步，[模拟42](screenshots/42-mock-conflict.jpg)。未实际等待数小时或执行写入。
- **决策和概念。** 核对目标、版本与私有可见性，选择延期、拒绝、批准。授权仅对当前提案有效。
- **困惑与信任风险。** 弹窗内可见详细字段，入口却只有动作名。冲突后批准按钮安全禁用，但提示没有明确下一步。
- **可减与理想路径。** 入口补目标，打开直接定位变化和后果。过期时提供重新读取，基线确实变化则要求重新提案。省去反复关闭打开，不删最终确认。D07。

### G　同时看管多位助手

- **路径。** 现场桌面从 Brace 点 Ada 1 步，窄屏返回联系人 → 选另一位 2 步，均 0 跨页。[现场14](screenshots/14-mobile-roster.jpg)。模拟列表中扫描待批与活动无需点击，切到数据检查员 1 步，[模拟24](screenshots/24-mock-pending.jpg) [模拟31](screenshots/31-mock-online.jpg)。真实并行及同一 Bot 多任务混合未验证。
- **决策和概念。** 哪位等我，哪位仍在工作，谁负责同一道题。需区分未读、惊叹号、三点和角色。
- **困惑与信任风险。** 最近说话者排前。联系人一多，助手名不能直接说明任务。不同聊天的状态不代表彼此知情。
- **可减与理想路径。** 维持最近消息排序，在已有行提供待批文字、可用的职责线索和当前选中人的实际任务明细。先验证是否需要筛选，避免给人新增调度台。D04、D05、D13。

### H　复用上周的报告

- **路径。** 现场返回联系人 → 搜「PyPy」2 步、0 跨页，[现场15](screenshots/15-search.jpg) 仅搜人，尽管 [现场41](screenshots/41-ada-light.jpg) 表格中有此词。模拟点产物 → 附加到消息共 2 步，[模拟26](screenshots/26-mock-artifact.jpg) [模拟27](screenshots/27-mock-attached.jpg)。也可从详情 → 产物查看列表。上周真实报告、修改再生成和跨版本核对未验证。
- **决策和概念。** 先找人、再辨认标题，还要分清聊天回复、独立产物、已应用的业务结果。只附加不写指令时发送不可用。
- **困惑与信任风险。** 旧表格未必形成产物，标题被截断，附上不等于模型读取全文。不能直接改原产物。
- **可减与理想路径。** 先在原抽屉按标题、日期和来源找，附加后焦点进输入框，说明长文范围，再指示生成修订稿并保留原件。省去找原消息和手动粘贴。D08、D10、D12。

### I　次日检查后台执行

- **路径。** 模拟对话详情 → 提醒 → 节点注册 → 输入「核对新增节点的语言」→ 订阅事件共 5 步、0 跳页，再经取消订阅 → 确认取消 2 步回空态。[模拟28](screenshots/28-mock-subscription.jpg)。另一个预填样本经详情 → 提醒 2 步查看 [模拟30](screenshots/30-mock-fired.jpg)。没有让刚创建的订阅实际触发。次日执行结果未验证。
- **决策和概念。** 一次时间点还是节点事件，节流是否合适，谁在什么授权下执行，取消能否叫停既有工作。
- **困惑与信任风险。** 最近触发不能保证产生了任务，更不能保证任务成功。一次提醒已触发后从有效清单消失。[现场02](screenshots/02-brace.jpg) 提到的候选就绪订阅不在两种触发器内。
- **可减与理想路径。** 有效清单解释下一次条件和触发含义，已有系统消息定位关联任务。无可靠关联时只提示去原聊天查，不拼造结果。D04、D11。

### J　方向错误，马上停止并补救

- **路径。** 模拟从单活动任务点击停止 → 对话详情 2 步、0 跳页，[模拟23](screenshots/23-mock-stop.jpg)。只断 SSE 后从详情 → 停止亦为 2 步，[模拟33](screenshots/33-mock-sse.jpg) [模拟34](screenshots/34-mock-sse-detail.jpg)。现场 [现场39](screenshots/39-ada-stop.jpg) 核对保留效果的提示，另从 Brace 详情 → 展开操作 → 打开成功记录 3 步，[现场05](screenshots/05-history.jpg) [现场06](screenshots/06-operation.jpg)。不同记录不能串为同一事故。真实停止、外部作业核对和撤销未验证。
- **决策和概念。** 停哪一项、哪些子任务随之取消、哪些业务已生效、是否仍可撤销。撤权和撤销有先后依赖。
- **困惑与信任风险。** 发现偏差时最需要停止，连接降级时顶栏入口却消失。已提交业务不会一起回滚。贸然调整指令还可能取消其他待批和订阅。
- **可减与理想路径。** 以当前目标提供可达停止，立即标明请求状态。结束后列出已提交结果、仍需核实的作业与适用的补救入口。减少跨记录猜测，不承诺全部回滚。D01、D05、D07。

<a id="errors"></a>
## 异常恢复矩阵

每行从用户可获知的五个问题出发。标有「代码」的解释来自实现，页面未必说清。「核对」与「重新提出」是安全处理建议，不代表已有一键恢复。

| 场景与证据 | 发生什么 | 为什么 | 已有工作 | 系统下一步 | 用户能如何处理 |
|---|---|---|---|---|---|
| 模型失败，现场历史 [现场40](screenshots/40-ada-recovery.jpg) | 未得到完整结果，未执行本轮新操作 | 当时具体根因未验证。代码区分中断、超限、上游拒绝等 | 已提交步骤和消息独立保留 | 可重试模型故障受次数与预算限制，最终失败写系统消息 | 核对先前动作后缩小要求再发。历史「请继续」不是重试按钮 |
| 工具失败，现场历史 [现场11](screenshots/11-failed.jpg) | 修改私有题未完成 | 明示只能操作在用的私有题，未核对该题当前状态 | 同轮查询记录在 | 此步失败，流程可继续到总结 | 查题目状态和适用范围，按需先生成修订草稿，勿整轮重放 |
| 权限不足，现场配置 [现场04](screenshots/04-tools.jpg) [现场17](screenshots/17-scope.jpg)，拒绝链路未验证 | 选了工具仍可能不能用 | 模式、范围、环境和权限须同时满足。模型 401/403 又属另一层 | 已提交业务保留。改策略会终止其他未完成工作 | 工具可能不下发或校验拒绝，不会自动放权 | 先查对象与环境，再由管理员决定最小授权。换供应商凭据走模型管理 |
| 网络中断，模拟 [模拟21](screenshots/21-mock-drop.jpg) [模拟33](screenshots/33-mock-sse.jpg) [模拟34](screenshots/34-mock-sse-detail.jpg) | 发送失败或状态失联 | 本次分别为受理前断开与事件流 503。真实丢响应时受理结果未知 | 当前页面保留失败原文。已受理后台工作可继续 | 事件流退避重连并重读。发送可手动重试，观察到前后 clientMessageId 相同 | 优先同步，未确认的同一消息使用原重试。HTTP 可用时仍可进任务停止 |
| API 限流，代码，未验证 | 模型受限提示 | 429 或额度类错误，不能据此精确断言余额为零 | 此前提交保留 | 当前分支结束本轮，未见自动倒计时续跑 | 查额度或稍后重新请求，先看是否有已执行步骤 |
| 超时，代码，未验证 | 模型响应超时或执行租约到期 | 默认模型单次超时 3 分钟。步骤认领租约另计 | 超时不撤销已提交效果，外部结果可能未知 | 普通超时结束该轮。租约到期可按阶段有限重试模型或记失败 | 核对原操作、外部作业后拆小任务，不盲重发写入 |
| 页面刷新，现场 [现场08](screenshots/08-before-reload.jpg) [现场09](screenshots/09-after-reload.jpg)，模拟 [模拟22](screenshots/22-mock-working.jpg) | 已发历史返回，草稿消失 | 本地状态随页面销毁 | 服务端记录仍在，失败请求在页面内，刷新后的失败队列仅代码核对 | 重读和订阅，不自动重跑模型 | 先确认旧消息是否已受理，未发内容目前需重写 |
| 服务重启，代码，未验证 | 短时无更新或断连 | 重启可能打断认领与执行，浏览器不能判断根因 | 持久记录和已登记任务有恢复机制，未送达节点事件不回放 | 恢复取决于队列、租约、权限和预算。前端重新连接 | 恢复后先查原任务与业务记录，避免把重连当执行成功 |
| 主动停止，模拟 [模拟23](screenshots/23-mock-stop.jpg)、现场历史 [现场39](screenshots/39-ada-stop.jpg) | 后续工作中止 | 指定任务及其子任务取消。单凭已停止标签不能断定操作者 | 已提交业务保留，已发出的外部请求可能已开始 | 旧执行失去回写资格，不自动回滚 | 查操作记录。符合原授权和版本条件的公开题面可单独撤销 |
| 部分成功，现场 [现场10](screenshots/10-partial.jpg) | 任务结束、两个修改失败同时存在 | 工具失败后模型仍可总结 | 成功查询可见，两个失败不能算已改 | 不自动将目标判为达成，也无通用只重做失败项 | 逐项核实后只提出未完成部分，避免重复业务效果 |

分支依据为 [ResponsesModel.java L36–47](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/model/ResponsesModel.java#L36-L47)、[ResponsesModel.java L109–145](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/model/ResponsesModel.java#L109-L145)、[ResponsesModel.java L199–221](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/model/ResponsesModel.java#L199-L221)、[ResponsesModel.java L277–283](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/model/ResponsesModel.java#L277-L283)、[AgentRuntime.java L91–100](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L91-L100)、[AgentRuntime.java L158–198](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L158-L198)、[AgentRuntime.java L390–414](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentRuntime.java#L390-L414)、[use-chat.ts L44–118](../../apps/web/src/features/agent/hooks/use-chat.ts#L44-L118)、[events.ts L48–113](../../apps/web/src/features/agent/api/events.ts#L48-L113)。版本冲突另见场景 F。预算耗尽提示中的「开始新对话」与每位 Bot 一条聊天的真实入口不符，见 D07。

<a id="gallery"></a>
## 证据册

点击编号查看原始尺寸。图片为浏览器截图，06 为局部。下方说明指向应检查的位置。相邻编号有时来自不同数据集，不能串作同一业务流水。

| 原图 | 观察点 | 预览 |
|---|---|---|
| [现场01](screenshots/01-overview.jpg) | 管理总览，左侧题目和语言之间是 AI 助手 | ![现场01 管理总览，左侧题目和语言之间是 AI 助手](screenshots/01-overview.jpg) |
| [现场02](screenshots/02-brace.jpg) | 首次进入已有联系人，留意消息尾部的候选就绪提议及左侧摘要 | ![现场02 首次进入已有联系人，留意消息尾部的候选就绪提议及左侧摘要](screenshots/02-brace.jpg) |
| [现场03](screenshots/03-create.jpg) | 创建表单，安全默认值与首屏选项 | ![现场03 创建表单，安全默认值与首屏选项](screenshots/03-create.jpg) |
| [现场04](screenshots/04-tools.jpg) | 展开测试数据授权，环境不可用说明与可选框并存 | ![现场04 展开测试数据授权，环境不可用说明与可选框并存](screenshots/04-tools.jpg) |
| [现场05](screenshots/05-history.jpg) | Brace 任务抽屉，展开 4 次工具调用 | ![现场05 Brace 任务抽屉，展开 4 次工具调用](screenshots/05-history.jpg) |
| [现场06](screenshots/06-operation.jpg) | 成功创建私有题的自动执行标识和工作台入口，仅截弹窗上部 | ![现场06 成功创建私有题的自动执行标识和工作台入口，仅截弹窗上部](screenshots/06-operation.jpg) |
| [现场07](screenshots/07-reminders.jpg) | 提醒空态，两个触发条件 | ![现场07 提醒空态，两个触发条件](screenshots/07-reminders.jpg) |
| [现场08](screenshots/08-before-reload.jpg) | 切换联系人再返回，未发送文字仍在 | ![现场08 切换联系人再返回，未发送文字仍在](screenshots/08-before-reload.jpg) |
| [现场09](screenshots/09-after-reload.jpg) | 同一聊天刷新后，输入已空 | ![现场09 同一聊天刷新后，输入已空](screenshots/09-after-reload.jpg) |
| [现场10](screenshots/10-partial.jpg) | Ada 同轮已完成与两项修改未完成并列 | ![现场10 Ada 同轮已完成与两项修改未完成并列](screenshots/10-partial.jpg) |
| [现场11](screenshots/11-failed.jpg) | 其中一项修改的原因和请求字段 | ![现场11 其中一项修改的原因和请求字段](screenshots/11-failed.jpg) |
| [现场12](screenshots/12-mobile-chat.jpg) | 窄屏查看 Ada 历史回复与顶部模型管理 | ![现场12 窄屏查看 Ada 历史回复与顶部模型管理](screenshots/12-mobile-chat.jpg) |
| [现场13](screenshots/13-mobile-tasks.jpg) | 窄屏打开任务抽屉，检查状态与用量顺序 | ![现场13 窄屏打开任务抽屉，检查状态与用量顺序](screenshots/13-mobile-tasks.jpg) |
| [现场14](screenshots/14-mobile-roster.jpg) | 窄屏返回联系人，预览保留格式符号 | ![现场14 窄屏返回联系人，预览保留格式符号](screenshots/14-mobile-roster.jpg) |
| [现场15](screenshots/15-search.jpg) | 联系人搜索 PyPy 无匹配，搜索对象是人名 | ![现场15 联系人搜索 PyPy 无匹配，搜索对象是人名](screenshots/15-search.jpg) |
| [现场16](screenshots/16-mobile-settings.jpg) | 窄屏编辑 Ada，底部操作常驻 | ![现场16 窄屏编辑 Ada，底部操作常驻](screenshots/16-mobile-settings.jpg) |
| [现场17](screenshots/17-scope.jpg) | 题目授权计数、协作模式、公开编辑开关彼此独立 | ![现场17 题目授权计数、协作模式、公开编辑开关彼此独立](screenshots/17-scope.jpg) |
| [模拟18](screenshots/18-mock-empty.jpg) | 已配置模型的首个 Bot 空态 | ![模拟18 已配置模型的首个 Bot 空态](screenshots/18-mock-empty.jpg) |
| [模拟19](screenshots/19-mock-chat.jpg) | 只填名创建后，空聊天没有任务示例 | ![模拟19 只填名创建后，空聊天没有任务示例](screenshots/19-mock-chat.jpg) |
| [模拟20](screenshots/20-mock-result.jpg) | 输入题库统计，预设整条回复到达 | ![模拟20 输入题库统计，预设整条回复到达](screenshots/20-mock-result.jpg) |
| [模拟21](screenshots/21-mock-drop.jpg) | 受理前断开，原文、重试与移除共存 | ![模拟21 受理前断开，原文、重试与移除共存](screenshots/21-mock-drop.jpg) |
| [模拟22](screenshots/22-mock-working.jpg) | 重发和追发后刷新，顶栏有活动和停止 | ![模拟22 重发和追发后刷新，顶栏有活动和停止](screenshots/22-mock-working.jpg) |
| [模拟23](screenshots/23-mock-stop.jpg) | 点停止后从任务记录读取已停止 | ![模拟23 点停止后从任务记录读取已停止](screenshots/23-mock-stop.jpg) |
| [模拟24](screenshots/24-mock-pending.jpg) | 待审批、运行标记和聊天产物共存 | ![模拟24 待审批、运行标记和聊天产物共存](screenshots/24-mock-pending.jpg) |
| [模拟25](screenshots/25-mock-review.jpg) | 核对整数求和的私有建题提案，可稍后或拒绝 | ![模拟25 核对整数求和的私有建题提案，可稍后或拒绝](screenshots/25-mock-review.jpg) |
| [模拟26](screenshots/26-mock-artifact.jpg) | 短产物正文、复制和附加，样本代码未经验证 | ![模拟26 短产物正文、复制和附加，样本代码未经验证](screenshots/26-mock-artifact.jpg) |
| [模拟27](screenshots/27-mock-attached.jpg) | 320 像素附加后标题缩略，移除可达 | ![模拟27 320 像素附加后标题缩略，移除可达](screenshots/27-mock-attached.jpg) |
| [模拟28](screenshots/28-mock-subscription.jpg) | 节点订阅创建后可取消，提示每小时最多一次 | ![模拟28 节点订阅创建后可取消，提示每小时最多一次](screenshots/28-mock-subscription.jpg) |
| [模拟29](screenshots/29-mock-narrow-review.jpg) | 从窄屏任务抽屉进入同一审批 | ![模拟29 从窄屏任务抽屉进入同一审批](screenshots/29-mock-narrow-review.jpg) |
| [模拟30](screenshots/30-mock-fired.jpg) | 有效节点订阅展示最近触发时间 | ![模拟30 有效节点订阅展示最近触发时间](screenshots/30-mock-fired.jpg) |
| [模拟31](screenshots/31-mock-online.jpg) | 选中工作中联系人，有三点、活动文字与停止 | ![模拟31 选中工作中联系人，有三点、活动文字与停止](screenshots/31-mock-online.jpg) |
| [模拟32](screenshots/32-mock-policy.jpg) | 有待批和订阅时修改指令，保存可见但后果未见 | ![模拟32 有待批和订阅时修改指令，保存可见但后果未见](screenshots/32-mock-policy.jpg) |
| [模拟33](screenshots/33-mock-sse.jpg) | 仅事件通道失败，活动提示与顶栏停止消失 | ![模拟33 仅事件通道失败，活动提示与顶栏停止消失](screenshots/33-mock-sse.jpg) |
| [模拟34](screenshots/34-mock-sse-detail.jpg) | 重连期间详情仍有处理中和停止 | ![模拟34 重连期间详情仍有处理中和停止](screenshots/34-mock-sse-detail.jpg) |
| [模拟35](screenshots/35-mock-no-model.jpg) | 未接入时添加模型是主操作 | ![模拟35 未接入时添加模型是主操作](screenshots/35-mock-no-model.jpg) |
| [模拟36](screenshots/36-mock-model.jpg) | 连接表单预填地址和模型，未填写密钥 | ![模拟36 连接表单预填地址和模型，未填写密钥](screenshots/36-mock-model.jpg) |
| [现场37](screenshots/37-ada-policy.jpg) | 现场改工作指令后，保存按钮在首屏可用 | ![现场37 现场改工作指令后，保存按钮在首屏可用](screenshots/37-ada-policy.jpg) |
| [现场38](screenshots/38-ada-warning.jpg) | 同一弹窗向下滚动才看到停任务和取消提醒的警告 | ![现场38 同一弹窗向下滚动才看到停任务和取消提醒的警告](screenshots/38-ada-warning.jpg) |
| [现场39](screenshots/39-ada-stop.jpg) | 历史停止系统消息说明已提交操作不自动撤销 | ![现场39 历史停止系统消息说明已提交操作不自动撤销](screenshots/39-ada-stop.jpg) |
| [现场40](screenshots/40-ada-recovery.jpg) | 历史模型返回不完整后出现新的请求和回答 | ![现场40 历史模型返回不完整后出现新的请求和回答](screenshots/40-ada-recovery.jpg) |
| [现场41](screenshots/41-ada-light.jpg) | 320 像素浅色表格断字及回到最新浮层 | ![现场41 320 像素浅色表格断字及回到最新浮层](screenshots/41-ada-light.jpg) |
| [模拟42](screenshots/42-mock-conflict.jpg) | 模拟 409 冲突，错误获得焦点且批准禁用 | ![模拟42 模拟 409 冲突，错误获得焦点且批准禁用](screenshots/42-mock-conflict.jpg) |
