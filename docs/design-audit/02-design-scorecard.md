# 02　设计评分与状态核对

[摘要](00-summary.md) · [21 项覆盖与原图](03-user-journeys.md) · [问题明细](05-issues.md)

**53 / 100。** 这是管理员委托工作时的界面与交互评估。单次走查不能推算任务成功率、留存率或故障率。分值由审计者按可观察行为给出，属于设计判断。

## 计分方法

0 核心受阻，1 明显问题，2 可用但成本高，3 常规任务可完成，4 主要体验良好，5 边界也覆盖充分。独立管理多位 Bot 已是实际场景，维度 11 适用。跨 Bot 私聊、共享记忆和自动转派不作为必做项。缺少证据的子项记「未验证」，不凭实现意图加分。

- 维度层面有可核查的界面样本和源码的为 12/12，适用权重 100/100。各维度的观测边界列在末栏。此处 100% 指维度有证据可评，**不表示端到端覆盖 100%**。
- 体验层面以委托清单的 21 项为分母。11 项在指定站点观察到目标行为或结果，7 项核心步骤只在隔离界面操作，3 项关键条件未验证。至少有直接目标行为的覆盖为 18/21，约 85.7%。仅按指定站点计为 11/21，约 52.4%，含历史结果查看。详见[逐项边界](03-user-journeys.md#coverage)。
- 总分 = 100 × Σ（权重 × 得分 ÷ 5）÷ Σ（适用且已评分权重）= 100 × (265 ÷ 5) ÷ 100。各行贡献按满分 100 列出。P0 按后果单独排优先级，不能用总分抵消。

| # | 维度 | 权重 | 分 / 5 | 贡献 | 支持证据、扣分原因与边界 |
|---|---|---:|---:|---:|---|
| 01 | 认知负担 | 10 | 3 | 6.0 | [现场03](screenshots/03-create.jpg) [现场04](screenshots/04-tools.jpg) [模拟19](screenshots/19-mock-chat.jpg) 只填名可开始，默认协作，预算可折叠。仍需分辨模型、范围、工具和执行环境，空聊天没有按能力给出的第一步。真实首次接入未验证 |
| 02 | 信息架构 | 8 | 3 | 4.8 | [现场02](screenshots/02-brace.jpg) [现场05](screenshots/05-history.jpg) [现场07](screenshots/07-reminders.jpg) [现场15](screenshots/15-search.jpg) 按人找事、一个抽屉四页签，常规追溯无需换页。找旧结果须先记得联系人，进入抽屉再逐项查。未验证超长历史负载 |
| 03 | 身份设计 | 6 | 3 | 3.6 | [现场02](screenshots/02-brace.jpg) [现场14](screenshots/14-mobile-roster.jpg) [现场17](screenshots/17-scope.jpg) 头像、名称和会话连贯，职责与能否写入得进设置或读上文。模型名比职责显眼。未测大量同名联系人辨认 |
| 04 | 工作状态感知 | 12 | 2 | 4.8 | [现场10](screenshots/10-partial.jpg) [模拟24](screenshots/24-mock-pending.jpg) [模拟31](screenshots/31-mock-online.jpg) [模拟33](screenshots/33-mock-sse.jpg) 有状态来源，但三点混合了排队、处理和等待，任务结论易被当成业务成功。重启后恢复未验证 |
| 05 | 渐进披露 | 8 | 3 | 4.8 | [现场05](screenshots/05-history.jpg) [现场06](screenshots/06-operation.jpg) [现场11](screenshots/11-failed.jpg) [模拟25](screenshots/25-mock-review.jpg) 没有日志淹没聊天，记录可深挖。当前在做什么这一层偏薄，诊断有时直接落入参数。未遍历所有工具 |
| 06 | 用户控制感 | 10 | 3 | 6.0 | [模拟25](screenshots/25-mock-review.jpg) [模拟29](screenshots/29-mock-narrow-review.jpg) [现场39](screenshots/39-ada-stop.jpg) [模拟42](screenshots/42-mock-conflict.jpg) 有拒绝、稍后、停止与冲突保护。[现场37](screenshots/37-ada-policy.jpg) [现场38](screenshots/38-ada-warning.jpg) 后果可能不在视野内。暂停不适用现行状态，真实撤销未验证 |
| 07 | 异常处理与恢复 | 10 | 2 | 4.0 | [现场10](screenshots/10-partial.jpg) [模拟21](screenshots/21-mock-drop.jpg) [模拟33](screenshots/33-mock-sse.jpg) [现场40](screenshots/40-ada-recovery.jpg) 重发和重连有基础，保留了操作记录。用户须自己判定保留内容和能否再做。真实 429、超时、重启未验证 |
| 08 | 工作成果 | 8 | 3 | 4.8 | [现场06](screenshots/06-operation.jpg) [模拟26](screenshots/26-mock-artifact.jpg) [模拟27](screenshots/27-mock-attached.jpg) [现场41](screenshots/41-ada-light.jpg) 表格、审批、独立产物和题目入口有分工，能复制并引用。长文范围、来源及移动阅读有缺口。全文续读未验证 |
| 09 | 工作连续性 | 8 | 3 | 4.8 | [现场05](screenshots/05-history.jpg) [现场08](screenshots/08-before-reload.jpg) [现场09](screenshots/09-after-reload.jpg) [模拟22](screenshots/22-mock-working.jpg) 已发送与草稿有不同寿命，返回能找到历史，缺少上次之后的变化摘要。真实关页长跑和跨日记忆未验证 |
| 10 | 主动性与通知 | 7 | 2 | 2.8 | [现场02](screenshots/02-brace.jpg) [现场07](screenshots/07-reminders.jpg) [模拟28](screenshots/28-mock-subscription.jpg) [模拟30](screenshots/30-mock-fired.jpg) 支持一次、节点注册和取消，触发原因有系统记录。缺结果关联，历史话术越出触发范围。真实触发及通知量未验证 |
| 11 | 多 Agent 协作 | 6 | 2 | 2.4 | [现场14](screenshots/14-mobile-roster.jpg) [模拟24](screenshots/24-mock-pending.jpg) [模拟31](screenshots/31-mock-online.jpg) 多联系人独立委托可辨，跨人检查同一题需自己拼接，待批会遮住其他活动。真实并发、重复写入、重复追问未验证 |
| 12 | 界面简洁性 | 7 | 3 | 4.2 | [现场03](screenshots/03-create.jpg) [现场13](screenshots/13-mobile-tasks.jpg) [现场16](screenshots/16-mobile-settings.jpg) [现场17](screenshots/17-scope.jpg) 聊天主区简洁，模型入口重复，设置和每任务用量挤占首屏。操作频率尚无埋点 |
| | 合计 | **100** | | **53.0** | 4 个维度为 2，8 个维度为 3 |

## 十种状态逐一核对

状态源有三层。联系人摘要只有是否活跃及是否需审批等信息。任务有 6 个枚举，工具操作有 8 个。网络健康度是另一个变量。见 [states.ts L29–32](../../apps/web/src/generated/states.ts#L29-L32)、[agent-page.tsx L133–168](../../apps/web/src/features/agent/components/agent-page.tsx#L133-L168)、[chat.tsx L135–166](../../apps/web/src/features/agent/components/chat.tsx#L135-L166)、[inspector.tsx L14–27](../../apps/web/src/features/agent/components/inspector.tsx#L14-L27)、[tool-history.tsx L9–18](../../apps/web/src/features/agent/components/tool-history.tsx#L9-L18)。以下改进是显示规则建议，不扩充状态机。

| 期望辨认 | 当前事实与证据 | 误判与建议 |
|---|---|---|
| Idle 空闲 | 无独立枚举。[现场02](screenshots/02-brace.jpg) 没有工作标记。连接异常或配置不可用也能让标记消失 | 只有已同步且无活跃项可推断当前无任务。断联保留「上次同步」 |
| Thinking 分析中 | 无专门状态。[模拟31](screenshots/31-mock-online.jpg) 显示「正在输入…」。[AgentStore.java L125–145](../../apps/server/agent-module/src/main/java/com/cherryoj/agent/AgentStore.java#L125-L145) 先设置 RUNNING 再入队 | 没有证据证明正生成文字。改用「处理中」，拒绝虚构思考阶段或内部推理 |
| Working 执行中 | [模拟22](screenshots/22-mock-working.jpg) [模拟31](screenshots/31-mock-online.jpg) 有三点和停止。RUNNING 任务与 RUNNING 工具分别存在，READY 在抽屉叫「等待处理」 | 当前任务若有可辨的执行中工具，优先说「正在检查公开条件」等真实动作。无可靠目标时不补题名 |
| Waiting 等待中 | WAITING 在详情为「等待结果」，可包含等作业、子任务、审批。[模拟34](screenshots/34-mock-sse-detail.jpg) 展示另一种「处理中」。独立外部等待未验证 | 有对应步骤才显示等待对象。无估时依据不倒计时 |
| Blocked 遇阻 | 无统一状态。[现场11](screenshots/11-failed.jpg) 工具失败，[模拟33](screenshots/33-mock-sse.jpg) 网络中断，[模拟35](screenshots/35-mock-no-model.jpg) 缺配置，处理者各不相同 | 把当前需要人处理的原因与结果未知区分开。网络恢复不代表工具已修复 |
| Approval Required 需审批 | 操作 PENDING，摘要 needsApproval，[模拟24](screenshots/24-mock-pending.jpg) 有 ! 和卡片，抽屉置顶，[模拟25](screenshots/25-mock-review.jpg) 有内容，[模拟42](screenshots/42-mock-conflict.jpg) 冲突失效 | 保持最强优先级。同 Bot 尚有其他工作时不能据此说全部停住。多审批同屏未验证 |
| Paused 已暂停 | 没有 PAUSED 或通用恢复接口。「稍后」只关闭审批弹窗，[模拟25](screenshots/25-mock-review.jpg) 后刷新仍见待批 | 不将稍后、停止或补发「继续」称为暂停和恢复 |
| Completed 已完成 | [现场10](screenshots/10-partial.jpg) 同时存在 COMPLETED 一轮和 2 项失败。[现场06](screenshots/06-operation.jpg) 提供某次业务成功的独立记录 | 运行结束、成功写入和目标达成分别表述。曾失败后成功也保留尝试历史 |
| Failed 失败 | 任务或操作 FAILED 映射「未完成」。[现场40](screenshots/40-ada-recovery.jpg) 有系统失败说明，[现场11](screenshots/11-failed.jpg) 有操作失败原因 | 区分发送失败、模型失败和单步失败。说明哪些新操作未发生及核对入口 |
| Cancelled 已取消 | 任务 CANCELLED 显示「已停止」，操作 CANCELLED 显示「已取消」。[模拟23](screenshots/23-mock-stop.jpg) [现场39](screenshots/39-ada-stop.jpg)。REJECTED 是拒绝该步 | 手停、改配置、后续输入接替可能同属终态。没有原因凭据不写「你已停止」 |

**并发与刷新。** 侧栏工作标志还受连接、查询错误、模型是否可用、是否待批限制。[模拟24](screenshots/24-mock-pending.jpg) 证明不同联系人可展示不同状态，不能证明同一联系人混合状态完整。选中后才有任务和操作明细。多个活跃根任务时顶栏停止会转到选择，一项时直接提交。不能把 active 和 needsApproval 两个真值直接解读为两个任务。[模拟22](screenshots/22-mock-working.jpg) 只证明以模拟数据重新加载能复原页面。

## 四层信息披露

| 层次 | 现在 | 建议保留或修正 |
|---|---|---|
| L1 整体 | 联系人头像、未读、待批、标题区活动与重连提示 | 审批优先，工作次之，已读单独处理。未知不画成空闲 |
| L2 动作摘要 | [模拟31](screenshots/31-mock-online.jpg) 通用输入提示，[模拟24](screenshots/24-mock-pending.jpg) 只有「创建私有题」。模型最终回答有解释，但未必对应当前步骤 | 在原位置用工具名称、可核实目标、等待对象概括。短任务不逐帧播报 |
| L3 步骤和结果 | [现场10](screenshots/10-partial.jpg) 抽屉先目标、时间和 Token，再折叠调用，父子有来源 | 把失败、待核对和已提交对象提到资源用量前。默认仍收起成功列表 |
| L4 诊断 | [现场11](screenshots/11-failed.jpg) [模拟42](screenshots/42-mock-conflict.jpg) 单步参数、执行结果、基线或请求编号。审批详情也依赖这些字段 | 首先说明原因和补救，按需看技术细节。审批必核字段保持可见，不把原始 JSON、密钥或思维链移到摘要 |

聊天的 GFM 支持表格、列表和代码，过滤模型提供的 HTML、图片和可点击链接，业务导航由应用生成。独立产物为文本查看、复制、引用，未发现通用图表、可编辑报告、全文版本 Diff。公开题面已有变更字段和版本，不能称逐行 Diff。优先解决能否定位、核对和复用，缺少图表本身不扣分。见 [timeline.tsx L26–99](../../apps/web/src/features/agent/components/timeline.tsx#L26-L99)、[review.tsx L238–339](../../apps/web/src/features/agent/components/review.tsx#L238-L339)、[statement-edit.tsx L42–106](../../apps/web/src/features/agent/components/statement-edit.tsx#L42-L106)。

## 无障碍与可读性

- **观察到的保护。** 创建表单空名提交后焦点指向名称，Esc 关闭后回到创建按钮。操作详情关闭回到操作，抽屉关闭回到详情入口。[模拟42](screenshots/42-mock-conflict.jpg) 冲突后焦点到错误，再选「稍后」回审批按钮。图标按钮有名称，聊天为日志区，状态、错误、待批可从可访问树识别。
- **代码支持。** [bot-mark.css L1–25](../../apps/web/src/features/agent/components/bot-mark.css#L1-L25)、[timeline.css L1](../../apps/web/src/features/agent/components/timeline.css#L1)、[bot-mark.tsx L66–116](../../apps/web/src/features/agent/components/bot-mark.tsx#L66-L116) 使用动效偏好，头像还有静态图形。[contacts.tsx L61–114](../../apps/web/src/features/agent/components/contacts.tsx#L61-L114) 提供辅助文字。[现场10](screenshots/10-partial.jpg) 同名同秒失败行的可访问名称仍一样。[现场41](screenshots/41-ada-light.jpg) 页宽未溢出仍可因断字而难读。
- **未验证。** 未作读屏器实机、系统减少动态效果、强制颜色、对比度数值、200% 缩放或真实触屏全链路测试。不能仅凭组件库或截图声称满足无障碍标准。建议用键盘与读屏核对状态变化、失败对象、冲突焦点和同类动作可区分性。
