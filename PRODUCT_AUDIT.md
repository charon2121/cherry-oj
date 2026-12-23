# Cherry OJ 产品体验审计

## 2026 年 12 月 23 日复核

以 `fffe551d` 为基线。**12 月 7 日复现的 14 项故障均已修复，对应的 Chromium 回归通过。** 另有 9 项当时的假设和产品机会，其中 6 项已有路径验证，3 项涉及功能范围取舍。后者不能直接计入缺陷数。

本次按[产品基线](docs/product.md)、[交互规范](UX_SPEC.md)逐项核对实现与断言。下表的行号对应该提交。浏览器使用本地 Chromium 和模拟接口，覆盖正常、冲突、失败恢复、键盘和窄屏路径。[节点离线与恢复](apps/web/e2e/judge-node.spec.ts)另在本机隔离的五服务和 Compose 判题节点上实测，未停测试机。真实服务覆盖的范围另见[模块状态](docs/status.md)。结论仅针对原故障及所列路径，不代表用户已接受，也未覆盖真实使用频率、读屏兼容性或所有设备。

### 原故障的复核结果

| 编号 | 当前行为与验证边界 | 实现与浏览器回归 |
| --- | --- | --- |
| V01 | 切换条件保留待提交文本，搜索有可见入口。从题目返回恢复已应用筛选、排序、分页游标和原行焦点。未提交文本只在列表内保留。 | [题库](apps/web/src/features/problems/components/problem-list-page.tsx) · [返回列表](apps/web/e2e/problems.spec.ts#L174) · [键盘与待应用标签](apps/web/e2e/problems.spec.ts#L560) |
| V02 | 顶部登录保留安全站内路径。首次改密前说明会退出会话，重新登录后返回原任务。另核对了从题面进入登录时选中的语言。 | [账号入口](apps/web/src/app/shells/account-menu.tsx#L278) · [改密后返回](apps/web/e2e/smoke.spec.ts#L597) · [题面登录](apps/web/e2e/problem-workspace.spec.ts#L171) |
| V03 | 当前密码校验失败后留在表单，清空并聚焦当前密码，保留新密码输入。会话失效时才转到重新登录。 | [改密处理](apps/web/src/routes/_site.account.password.tsx#L38) · [输错后重试](apps/web/e2e/smoke.spec.ts#L643) |
| V04 | 点选用例后运行该用例，空自定义输入也能单独发送。按钮和快捷键共用运行范围。选择全部时，非空自定义输入会和样例一起运行。 | [运行范围](apps/web/src/features/custom-runs/run-plan.ts) · [请求内容与快捷键](apps/web/e2e/custom-run.spec.ts#L461) |
| V05 | 跨语言载入需先切换到就绪语言，再确认替换草稿。窄屏确认后聚焦编辑器，切回原语言仍保留原稿。语言不可用时可复制源码。 | [载入确认](apps/web/src/features/problems/components/problem-source-editor.tsx#L354) · [切换、取消与载入](apps/web/e2e/submission-history.spec.ts#L346) |
| V06 | 账号菜单可打开个人提交记录。题目下线后，含提交编号的旧链接仍可转到本人的结果和源码，不能借此打开已下线的题目作答。 | [旧链接入口](apps/web/src/features/problems/components/problem-detail-page.tsx#L68) · [撤回后的记录](apps/web/e2e/submission-history.spec.ts#L885) |
| V07 | 总览可继续准备私有题。公开检查可按语言查节点、查看最后在线时间、刷新并返回原题检查。读取失败时撤下旧在线状态。 | [管理总览](apps/web/src/app/pages/admin-dashboard-page.tsx) · [继续准备](apps/web/e2e/published-problem.spec.ts#L246) · [节点排查](apps/web/e2e/published-problem.spec.ts#L1646) |
| V08 | 标定失败后在当前页面保留对应语言的参考程序，可修改重试。浏览器覆盖 WA、PE、OLE 和成功后清空。节点故障与数据变化另有提示。 | [失败处理](apps/web/src/features/problems/hooks/use-problem-calibration.ts#L48) · [参考程序重试](apps/web/e2e/multilanguage.spec.ts#L1510) |
| V09 | 限制草稿按题目、语言和基准或覆盖分开。界面标明当前值、推导来源和已失效的上次设置，更换基准前说明对其他语言的影响。 | [草稿与基线](apps/web/src/features/problems/hooks/use-problem-calibration.ts#L107) · [切换草稿](apps/web/e2e/multilanguage.spec.ts#L1510) · [失效限制](apps/web/e2e/multilanguage.spec.ts#L2195) |
| V10 | 公开题在线保存和 ZIP 导入共用影响确认。数据变化时只沿用已确认的数值，原标定转为手动限制，其他语言重新推导。冲突须重新核对。逐文件差异预览仍是待选方案。 | [共用确认](apps/web/src/features/problems/components/test-data-confirmation.tsx) · [两种入口及冲突](apps/web/e2e/published-problem.spec.ts#L1475) |
| V11 | 连续换测试点时保留输入或输出侧。回归从首组输出切到下一组，再缩窄窗口，核对仍选中下一组输出。新建测试点从输入开始。 | [文件选择](apps/web/src/features/problems/components/test-data-panel.tsx) · [跨组切换](apps/web/e2e/published-problem.spec.ts#L1923) |
| V12 | 用户名重复时在新建弹窗内提示并聚焦原输入。修订后错误消失，可以继续创建。 | [用户名字段](apps/web/src/features/admin-users/components/admin-users-page.tsx#L97) · [重名重试](apps/web/e2e/smoke.spec.ts#L676) |
| V13 | 管理员行不再提供停用和重置密码。普通账号仍可按状态恢复、停用或重置密码。 | [角色判断](apps/web/src/features/admin-users/components/admin-users-page.tsx#L611) · [账号操作](apps/web/e2e/smoke.spec.ts#L676) |
| V14 | 从题面和公开检查均可预览，区分当前编辑与最近保存。与作答页共用题面渲染，预览不发布，也不触发写请求。 | [题面预览](apps/web/src/features/problems/components/problem-statement-preview.tsx) · [320px 预览与焦点返回](apps/web/e2e/published-problem.spec.ts#L3081) |

### 假设与产品机会的复核结果

| 编号 | 状态 | 已有证据与剩余边界 |
| --- | --- | --- |
| H01 | 已验证 | 公开题题面已生效、语言写入失败时提示部分成功，并保留语言草稿。重试仅发送语言写入。[保存逻辑](apps/web/src/features/problems/components/use-problem-workbench-save.ts) · [503 后重试与写入次数](apps/web/e2e/multilanguage.spec.ts#L1373) |
| H02 | 已验证 | 选中语言下线时保留草稿并暂停作答，主动切换前检查本机保存。切语言时同题自定义输入与运行范围保留，各语言不混用运行结果。[下线与恢复](apps/web/e2e/submission-history.spec.ts#L967) · [自定义输入](apps/web/e2e/custom-run.spec.ts#L310) |
| H03 | 已验证 | 提交结果显示编号、语言、时间，终态同步到记录列表。仅当本机保存的请求与该次提交匹配时才判断同语言代码是否已改。打开其他旧链接可查看本人源码再对比。[匹配条件](apps/web/src/features/submissions/submission-panel.tsx#L226) · [改稿与刷新](apps/web/e2e/problem-workspace.spec.ts#L1025) · [终态同步](apps/web/e2e/submission-history.spec.ts#L916) |
| H04 | 已验证 | [前缀刷新与冲突](apps/web/e2e/admin-languages.spec.ts#L109)会保留本地改动并阻止过期保存。[服务端测试](apps/server/problem-service/src/test/java/com/cherryoj/problemservice/persistence/ProblemPublicationIntegrationTests.java#L1399)覆盖前缀更新提示。补测两门已就绪的 CORE 语言，模拟第二门 C 收到前缀变更建议，刷新后[公开检查](apps/web/src/features/problems/components/problem-workbench-dialogs.tsx#L609)仅在 C 下提示，C++ 不受影响，公开按钮仍可用。 |
| H05 | 已验证 | [未提交的构建计划](apps/web/e2e/published-problem.spec.ts#L468)切换工具后保留，离开有确认，显式保存材料后可重载。[AI 目标与修订输入](apps/web/src/features/problems/components/problem-authoring-dialog.tsx#L168)已纳入[离开保护](apps/web/src/features/problems/components/admin-problem-workbench.tsx#L1513)，此项按代码核对。补测先后编辑 `01.out` 和 `02.out`，切回第一份撤销，第二份仍保留改动。[文件切换](apps/web/src/features/problems/components/test-data-file-pane.test.tsx#L85)仅保留[最近 8 份编辑快照](apps/web/src/components/editors/editor-sessions.ts)，不保证更早文件可撤销。 |
| H06 | 已验证 | 可从准备数据返回运行限制，从修复语言返回公开检查并恢复原行焦点，管理员返回列表可保留筛选。工具来源保存在工作台内存中，不保证刷新后仍保留整条路径。[工具来源](apps/web/src/features/problems/components/admin-problem-workbench.tsx#L321) · [数据与限制](apps/web/e2e/problems.spec.ts#L2119) · [检查与语言](apps/web/e2e/multilanguage.spec.ts#L384) |
| H07 | 范围待定 | 提交历史已支持语言、判定和日期组合筛选，个人记录可搜题名。[题库](apps/web/src/features/problems/components/problem-list-page.tsx#L73)明确显示本批语言和标签，语言目录可补齐已选名称。是否应列出当前批次没有的语言，需结合跨页找题验证。[标签组合](apps/web/e2e/problems.spec.ts#L560) · [个人记录](apps/web/e2e/submission-history.spec.ts#L784) |
| H08 | 范围待定 | [账号页](apps/web/src/features/admin-users/components/admin-users-page.tsx)支持本页用户名和状态筛选，临时密码弹窗标明目标账号及仅显示一次。跨页精确查找仍无入口，是否扩展到全库需结合账号规模决定。[冲突后保留筛选](apps/web/e2e/smoke.spec.ts#L825) · [一次性密码](apps/web/e2e/smoke.spec.ts#L676) |
| H09 | 范围待定 | [题库进度](apps/web/e2e/problems.spec.ts#L93)及返回原行已覆盖。[编译诊断](apps/web/src/features/submissions/submission-result.tsx#L123)可复制，[编辑器](apps/web/src/features/problems/components/problem-source-editor.tsx#L285)可下载代码。诊断跳行、本地源码导入、跨会话接续上次列表仍需验证使用需求。 |

H04 和 H05 的两项补测复用[本地模拟接口](apps/web/e2e/published-problem.spec.ts#L52)，在隔离构建目录用临时 Playwright 用例执行，均通过。两项均未计入仓库常规用例数，未修改线上前缀，未发起真实 AI 任务。

### 四个关键界面

以下截图来自本次 Chromium 复核。第 2 步使用本机隔离服务，其余使用模拟接口。各步是独立场景，题目和账号不连续。

#### 1. 核对失效的运行限制

公开题仍可阅读，但两门语言都不可作答。基准表单保留上次值，明确标出已失效。取消确认没有写入，保存基准后单独覆盖仍须另行确认。窄屏复测还核对了当前生效值和待保存值同时可见。

![公开题的上次基准和单独设置都已失效](audit-evidence/2026-12-23/01-expired-limits.png)

#### 2. 节点离线时尝试标定

工作台说明当前没有支持该语言的在线节点，禁用运行按钮，保留手动设置入口。节点恢复后按钮重新可用。窄屏下原因位于编辑器之后，首屏未必能看到，需继续关注用户能否在填写标程前发现阻塞原因。

![判题节点离线时的标定提示与禁用按钮](audit-evidence/2026-12-23/02-node-offline.png)

#### 3. 运行样例后修改代码或输入

320 像素宽的测试面板同时显示上次结果和未运行的改动。状态用文字表达，底栏可直接发起下一次运行。上方的「样例全部通过」属于上次运行，下方的「仅自定义」是下一次的范围，两处相距较远。

![窄屏运行结果与未运行改动提示](audit-evidence/2026-12-23/03-modified-run.png)

#### 4. 查看历史提交

结果显示提交编号、语言、时间和文字判定，历史代码为只读。比较与载入是两个动作。另行验证了切换语言、取消覆盖和载入后焦点恢复，截图本身不能证明读屏软件的播报顺序。

![历史 WA 结果、只读源码与对比入口](audit-evidence/2026-12-23/04-history.png)

---

## 2026 年 12 月 7 日原始审计

以下保留提交 `27ee8a17` 的观察、截图、风险排序和当时建议，供对照复现。当前状态以上方复核表为准。

### 当时的结论

Cherry OJ 已经跑通从出题、准备测试数据、标定到作答和判题的核心闭环。体验上的主要风险出现在**跨步骤接续**。用户筛好题再返回，列表丢掉条件。历史代码和当前语言不同时，载入按钮没有反馈。管理员在同一道题上切换标定语言，输入框却带着上一门语言的值。不同入口产生相同后果时，确认规则也不统一，公开题从 ZIP 替换测试数据就是一例。

最优先处理三类问题：

1. **让影响公开题的变更可预见。** 统一 ZIP 和在线编辑的生效确认。标定前说明实际修改对象和继承范围，失败后保留参考程序和失败原因。
2. **让学生无须重走已经完成的步骤。** 保留首次登录前的作答目的地，支持跨语言重新载入历史代码，并保证取消公开后仍能从界面回看本人的提交。
3. **让阻塞信息能直接带用户去处理。** 给空白管理总览一个可用的判题诊断入口，把账号错误留在当前表单，明确「运行」究竟运行哪些测试用例。

本轮归纳 **14 项浏览器已验证问题**和 **9 项待验证问题或产品机会**。未发现可确认的 P0。风险排序依据是已有工作能否恢复、是否影响在线作答、误操作能否撤回，以及问题是否出现在主路径。

## 审计范围与证据规则

- 阅读了产品定位、功能状态、系统架构、领域与数据库模型、API 契约和关键交互实现。覆盖题库、作答、自测、提交历史、账号、题目工作台、测试数据、语言前缀、标定、节点、公开和自动出题。发布部署与系统恢复只读对照文档。[产品范围](docs/product.md) · [成熟度](docs/status.md) · [架构](docs/architecture.md) · [数据模型](docs/data-model.md) · [数据库设计](docs/database-design.md) · [协议索引](docs/protocols/README.md)
- 使用仓库 `scripts/e2e.py --keep` 起隔离栈，以真实前端、五个 Java 服务、临时 MySQL、Redis、Kafka 和 Compose 判题节点验证。隔离栈主链路通过，实际产生 AC、WA、CE、TLE 等结果。浏览器用同一隔离栈的 Chromium，主要观察 1440 × 900 桌面和 390 × 844 窄屏，使用合成题目、测试输入和临时账号。[验收入口](scripts/e2e.py)
- **已验证**指本轮浏览器中实际观察到的用户行为。部分条目同时用响应状态、源码或契约解释边界。**待验证**指源码候选、条件场景或产品假设，均附需要补做的验证。报告中的截图和观测记录均来自本轮。[浏览器观测记录](audit-evidence/2026-12-07/browser-observations.json)
- 待验证范围包括生产部署、真实用户样本、原生 Linux 隔离性能、真实 AI 服务、弱网与长时间运行、大题库与大账号量、读屏和完整无障碍兼容。此处的交互优先级适用于目前的单工作空间、普通用户与管理员模型。

| 优先级 | 判断标准 |
| --- | --- |
| P0 | 主要业务普遍不可用，或已证实有不可恢复的重大数据损失 |
| P1 | 主路径阻断、可能丢掉已完成的工作，或使公开题的作答能力发生未预期变更 |
| P2 | 有绕路方式，但会反复增加认知负担、误导操作或降低可访问性 |
| P3 | 局部优化，对完成核心任务的影响有限 |

## 用户看到的对象如何相连

| 对象和关系 | 已确认的产品语义 | 界面需要回答的问题 |
| --- | --- | --- |
| 题目 → 可见性、状态、样例、语言配置 | 私有与公开是可见性。归档是独立状态。题面和样例属于当前题目，公开题编辑会对学生生效。 | 我现在编辑的是私有题还是已经生效的公开题？这次操作会影响谁？ |
| 平台语言 → 题目语言 → 学生编辑器 | CORE 的前缀属于平台语言，驱动和起始代码属于题目与语言。前端只提供就绪语言作答，题库可以展示已配置的语言。 | 我在改平台默认值还是本题内容？某语言暂时不能作答时，草稿在哪里？ |
| 测试数据 → 指纹 → 标定 → 可提交语言 | 测试点由成对文件组成。数据指纹变化后，旧标定失效。基础标定可以推导其他语言的限制，单门语言也可有覆盖标定。 | 哪条标定在生效？切换语言后，表单里的值来自哪里？保存会让哪些语言暂停？ |
| 学生草稿 → 自测 → 正式提交 → 历史 | 草稿按账号、题目和语言恢复。自测不创建提交。正式提交保存源码及限制快照，结果关联实际读取的数据指纹。 | 右侧的结果对应我正在改的代码、另一个语言，还是历史版本？旧题撤回后去哪找自己的提交？ |
| 账号 → 会话 → 首次改密 | 管理员开通账号，临时密码要求首次变更。成功改密会使现有会话失效。 | 我改完密码后能否继续最初打开的任务？输错当前密码时如何纠正？ |
| 自动出题任务 → 审核产物 → 应用测试数据 | 管理员审阅后显式应用。标定和公开是独立步骤。 | 当前看到的是待审核产物还是生效数据？离开后能否继续我的构建计划？ |

[产品语义](docs/product.md) · [测试数据](docs/protocols/testdata.md) · [运行限制](docs/protocols/limits.md) · [语言运行](docs/protocols/languages.md) · [自定义运行](docs/protocols/custom-run.md) · [自动出题](docs/protocols/problem-authoring.md)

## 本轮实际走过的路径

| 步骤 | 路径 | 观察 |
| --- | --- | --- |
| 1 | 匿名题库 → 输入关键词 → 应用筛选 → 进入题目 → 面包屑返回 | 可以筛题和打开题面。筛选和返回会丢失输入或列表上下文。[筛选前](audit-evidence/2026-12-07/01-catalog-before-filter.png) · [筛选后](audit-evidence/2026-12-07/02-catalog-after-filter.png) · [返回题库](audit-evidence/2026-12-07/03-catalog-return.png) |
| 2 | 登录 → 临时密码 → 强制改密 → 重新登录 | 登录和改密路径完整，首次改密会中断原任务。输错当前密码也退出表单。[首次改密](audit-evidence/2026-12-07/35-first-password-empty-form.png) · [重新登录](audit-evidence/2026-12-07/36-first-password-login-return.png) |
| 3 | 普通用户 → 编辑 C++ → 选自定义 → 运行 → 正式提交 | 实际自测通过，正式评测返回 AC。自定义输入为空时，结果来自公共样例。[运行前](audit-evidence/2026-12-07/05-empty-custom-before-run.png) · [运行结果](audit-evidence/2026-12-07/06-empty-custom-result.png) · [正式提交](audit-evidence/2026-12-07/07-formal-result.png) |
| 4 | 提交历史 → 切换语言 → 载入源码 → 移动端 → 取消公开后的旧链接 | 本人历史和源码可读。跨语言载入无反馈，窄屏确认后仍停留在历史，题目撤回后旧链接失去历史入口。[历史详情](audit-evidence/2026-12-07/08-submission-history.png) · [窄屏](audit-evidence/2026-12-07/09-mobile-history-loaded.png) · [撤回后的旧链接](audit-evidence/2026-12-07/34-held-history-link-after-unpublish.png) |
| 5 | 管理首页 → 账号列表 → 重名新建 → 角色操作 → 语言配置 | 后台导航可达。总览空白，账号错误位置与角色动作有问题。语言列表与前缀页可打开。[总览](audit-evidence/2026-12-07/10-admin-overview.png) · [账号错误](audit-evidence/2026-12-07/11-duplicate-account-modal.png) · [语言前缀](audit-evidence/2026-12-07/15-language-prefix.png) |
| 6 | 新建私有题 → 公开前检查 → 进入自动出题 | 工作台可创建，检查可定位缺项，自动出题入口可达。未找到学生视角预览入口。本轮停在自动出题入口，未发起外部模型任务。[私有草稿](audit-evidence/2026-12-07/28-created-private-workbench.png) · [公开检查](audit-evidence/2026-12-07/29-private-publish-check.png) · [自动出题](audit-evidence/2026-12-07/30-private-authoring.png) |
| 7 | 已有测试数据 → 切文件 → 标定切语言 → 提交错误参考程序 | 文件可读，选中上下文和标定限额继承不一致，失败之后编辑内容丢失。[输出文件](audit-evidence/2026-12-07/17-test-data-output.png) · [切换后](audit-evidence/2026-12-07/18-test-data-selection-reset.png) · [标定失败](audit-evidence/2026-12-07/21-calibration-failure.png) |
| 8 | 公开题 → 在线编辑尝试保存 → ZIP 替换 → 重新查看学生作答状态 | 在线保存有确认。ZIP 选文件后直接生效，公开题的可作答语言变为空。[在线保存确认](audit-evidence/2026-12-07/31-public-online-save-confirmation.png) · [ZIP 替换后读回](audit-evidence/2026-12-07/33-public-zip-applied.png) |

### 已有保护值得保留

- 匿名可以直接读题面。桌面把题目、自测、正式提交结果分开，窄屏能切换工作区。自测结果已标出执行语言和时间，并区分实际输出、预期输出和错误输出。
- 登录用户的草稿分账号、题目和语言恢复，历史代码覆盖草稿前有确认。测试数据文件分别呈现完整文件名、大小、编码和换行格式。新版文件选择适合逐点快速检查。
- 公开前检查有需要补齐的项目与入口。在线改公开测试数据会解释旧标定过期的后果。正式判题保留输入快照和所有权约束。改进回看入口时应沿用这些约束。[题目工作台](apps/web/src/features/problems/components/admin-problem-workbench.tsx) · [草稿恢复](apps/web/src/features/problems/lib/code-draft.ts) · [数据模型](docs/data-model.md)

## 已验证问题

### V01 · P2 · 搜索、筛选与返回遵循不同的状态规则

- **实际表现** 输入关键词后选「简单」，文本被清空，URL 只留下难度。按 Enter 提交关键词、从结果进入题目，再点题面「题库」，返回默认列表。文本搜索的提交按钮只对辅助技术可见。
- **预期与改进** 筛选变更保留正在输入的文本，让用户知道何时应用。统一为可见的「搜索／应用」或统一即时应用。从题面返回原筛选、分页和列表位置。
- **影响范围** 第一次找题、批量选题、连续做题。这里有两种独立的状态丢失，验收要分别覆盖。
- **验证证据** 匿名 Chromium 输入后切难度、按 Enter 搜题后从面包屑返回，均已复现。[筛选前](audit-evidence/2026-12-07/01-catalog-before-filter.png) · [筛选后](audit-evidence/2026-12-07/02-catalog-after-filter.png) · [返回后](audit-evidence/2026-12-07/03-catalog-return.png) · [筛选实现](apps/web/src/features/problems/components/problem-list-page.tsx) · [返回入口](apps/web/src/features/problems/components/problem-detail-page.tsx)

### V02 · P1 · 顶部登录和首次改密中断原任务

- **实际表现** 在题目页点击全局「登录」，实际跳转地址带 `returnTo=/`，登录后落到首页。对临时账号显式传入 `/problems/e2e-core?tab=submissions`，首次登录跳到无原目的地的改密页，成功后再次登录仍到首页。
- **预期与改进** 首次改密后的重新登录保留经校验的站内目标路径，以及题目标签等必要状态。成功改密后用清楚的提示说明为何需要再登录。
- **影响范围** 教师分享题目、首次开通账号、匿名读题之后开始作答、从历史深链接登录。
- **验证证据** 普通账号和本轮新建的临时账号均走通真实登录。记录初始目的地、两个中间 URL 和最终页面。[首次改密](audit-evidence/2026-12-07/35-first-password-empty-form.png) · [改密后登录页](audit-evidence/2026-12-07/36-first-password-login-return.png) · [全局入口](apps/web/src/app/shells/account-menu.tsx) · [登录路由](apps/web/src/routes/_site.login.tsx) · [改密路由](apps/web/src/routes/_site.account.password.tsx)

### V03 · P2 · 输错当前密码会退出改密表单

- **实际表现** 在已登录状态输错当前密码，接口返回 `401 AUTHENTICATION_FAILED`，界面跳回登录页，表单无法继续修改。
- **预期与改进** 在「当前密码」旁解释错误并定位焦点，清理需重填的敏感字段。凭证校验失败和会话过期走不同的恢复路径。
- **影响范围** 正常改密、首次改密时复制遗漏或键盘输入失误。
- **验证证据** 在隔离普通账号中输入错误旧密码和合规的新密码，仅观察失败。记录 HTTP 状态、业务码和跳转页面。[返回登录页](audit-evidence/2026-12-07/27-wrong-password-return-to-login.png) · [改密路由](apps/web/src/routes/_site.account.password.tsx)

### V04 · P1 · 运行范围和选中的测试用例不一致

- **实际表现** 选「自定义」并保留空输入，点「运行」，执行了题面的样例 `1 2`，页面显示「样例全部通过」。从实现看，有非空自定义输入时会在全部样例之后另跑一次。
- **预期与改进** 「运行当前用例」与「运行所有样例」有清楚入口或范围提示。显式选中的空 stdin 可运行。结果回到实际执行的用例，保留输入、语言和运行范围标记。
- **影响范围** 无输入题、边界调试、只想重跑一个用例的学生，以及多样例下的额外等待。
- **验证证据** 隔离浏览器选择空自定义后执行真实自测，返回样例输入和输出。非空批处理顺序见实现。[运行前](audit-evidence/2026-12-07/05-empty-custom-before-run.png) · [运行结果](audit-evidence/2026-12-07/06-empty-custom-result.png) · [测试用例执行](apps/web/src/features/custom-runs/custom-run-workbench.tsx)

### V05 · P1 · 载入历史代码时缺少跨语言处理和移动端交接

- **实际表现** 打开 C++ 的历史提交，当前编辑器切到 C，「载入编辑器」仍可点击。点击后无确认、无提示，C 编辑器不变。窄屏在同语言下确认载入后，仍停在「题目 → 提交记录」。
- **预期与改进** 按钮告知将载入的语言。语言可用时，确认切到该语言并替换对应草稿，成功后打开编辑器并定位焦点。语言不可用时，提供读取、复制或下载旧稿的路径。
- **影响范围** 多语言解题、回看以前的通过代码、窄屏重试旧方案。无需牺牲已有的覆盖确认。
- **验证证据** 在真实 C/C++ 题上实测。跨语言点击确认弹窗数为 0。390 px 同语言确认后历史仍可见，代码编辑器不可见。[点击前](audit-evidence/2026-12-07/23-history-before-cross-language-load.png) · [点击后](audit-evidence/2026-12-07/24-history-after-cross-language-load.png) · [窄屏确认后](audit-evidence/2026-12-07/09-mobile-history-loaded.png) · [载入条件](apps/web/src/features/problems/components/problem-source-editor.tsx)

### V06 · P1 · 题目下线之后，学生回看自己历史的路径断开

- **实际表现** 管理员对测试题取消公开后，学生保存的历史详情 URL 冷启动显示「题目不存在或尚未公开」，没有历史标签。同一学生访问本人提交详情接口仍返回 200。
- **预期与改进** 提供独立的个人提交历史和可访问的本人详情链接。题目不可见时用提交时的题名和语言，继续显示本人源码及结果。历史入口、作答权限和题面可见性各自遵守已有规则。
- **影响范围** 取消公开或归档过的题目、旧收藏链接、教学复盘和结果申诉。
- **验证证据** 同一隔离账号在取消公开前查看 AC 结果，取消公开后重新打开保存的详情 URL，并检查该账号自己的提交接口。[取消公开前](audit-evidence/2026-12-07/08-submission-history.png) · [取消公开后](audit-evidence/2026-12-07/34-held-history-link-after-unpublish.png) · [页面入口](apps/web/src/features/problems/components/problem-detail-page.tsx) · [提交所有权与快照](docs/data-model.md)

### V07 · P1 · 管理总览空白，节点故障缺少可用排查终点

- **实际表现** 登录后进入「总览」，导航选中而主内容为空。公开检查的「查看判题节点」按路由跳到这个总览。
- **预期与改进** 先把总览做成可处理任务的入口。节点排查至少回答哪些语言有在线节点、最近状态和该题受影响的语言，提供刷新及回到当前题目的操作。
- **影响范围** 管理员登录后的首屏、无节点时的公开准备、作答突然不可用时的排障。
- **验证证据** 暂停隔离判题节点后，打开公开检查并点「查看判题节点」，确认跳到 `/admin` 且主内容为空。验证后恢复节点。[离线检查入口](audit-evidence/2026-12-07/38-node-diagnosis-entry.png) · [点击后的空白总览](audit-evidence/2026-12-07/39-node-diagnosis-dead-end.png) · [检查跳转](apps/web/src/features/problems/components/admin-problem-workbench.tsx) · [总览页面](apps/web/src/app/pages/admin-dashboard-page.tsx) · [节点接口](contracts/web-api.openapi.json)

![隔离管理员登录后的空白总览](audit-evidence/2026-12-07/10-admin-overview.png)

### V08 · P1 · 标定失败清空参考程序，界面没有注明原因

- **实际表现** 提交只返回 0、没有输出的参考程序，接口正常返回 HTTP 200 和 `FAILED`。界面只显示「标定状态：FAILED。参考源码已从页面内存清除。」，编辑器清空，当场无法修订和重跑。
- **预期与改进** 将参考程序判定失败、节点异常、数据变化和请求失败分别反馈。可修订的失败保留当前窗口中的源码，显示稳定判定与可执行的下一步。已有标定仍生效时明确说明。参考程序仍可遵守不落盘的约束。
- **影响范围** 手工标定、公开前重试、修复已有题目。程序越长，重新录入成本越高。
- **验证证据** 真实题目、真实参考程序执行。响应状态、空编辑器与禁用重跑按钮同时核对。[失败结果](audit-evidence/2026-12-07/21-calibration-failure.png) · [标定状态处理](apps/web/src/features/problems/hooks/use-problem-calibration.ts)

![标定失败后参考程序被清空](audit-evidence/2026-12-07/21-calibration-failure.png)

### V09 · P1 · 标定草稿在语言之间继承不透明

- **实际表现** 初次打开时输入框显示 1 秒、256 MiB。把 C++ 的限额改为 0.73 秒、192 MiB，切到 C 并选择「覆盖标定」，输入值仍沿用 C++。参考代码则按语言分开。界面没有注明是从旧标定读取、当前推导值还是遗留输入。
- **预期与改进** 同屏展示当前生效值及来源、拟保存值、影响到的语言。按语言与标定方式管理草稿，继承时清楚标明来源。更换基础标定前展示对派生语言的影响。
- **影响范围** 多语言题、基础与覆盖互相切换、复用旧题。表单中的错误值会影响判题通过率和资源配置。
- **验证证据** 真实同题两语言，修改限额后切换语言与方式，不提交这些数字。[C++ 输入](audit-evidence/2026-12-07/25-calibration-source-language.png) · [C 覆盖标定](audit-evidence/2026-12-07/26-calibration-target-language.png) · [限额语义](docs/protocols/limits.md) · [状态实现](apps/web/src/features/problems/hooks/use-problem-calibration.ts)

### V10 · P1 · ZIP 与在线编辑对公开题采用不同的生效确认

- **实际表现** 公开题在线改文件后点「保存修改」会弹出影响确认。在另一道公开测试题的 ZIP 入口，选中合法 ZIP 后页面直接发出 PUT。响应为 200，重新打开文件读到新内容，就绪作答语言从原来的可用状态变为空。
- **预期与改进** 两个入口都先展示拟变更及其影响，确认后统一生效。批量替换可以先校验 ZIP、列出测试点变化，再说明哪些语言会暂停及如何重新标定。成功后基于指纹真实变化反馈。
- **影响范围** 所有公开题的测试数据维护。这是一次选文件就可能触发的在线可用性变化。
- **验证证据** 仅在隔离公开题执行，ZIP 包及内容为合成数据。分别对照在线编辑确认、ZIP PUT、重开文件和公开就绪语言接口。[在线确认](audit-evidence/2026-12-07/31-public-online-save-confirmation.png) · [ZIP 入口](audit-evidence/2026-12-07/32-public-zip-before-select.png) · [新文件读回](audit-evidence/2026-12-07/33-public-zip-applied.png) · [ZIP 导入面板](apps/web/src/features/problems/components/test-data-archive-panel.tsx) · [指纹与标定](docs/protocols/limits.md)

### V11 · P2 · 从一个输出文件切到下一测试点时，视图跳回输入

- **实际表现** 正在看 `1.out`，点下一组测试点后选中的是 `2.in`。要逐组核对输出就要每次重选 `.out`。两个文件标签的完整文件名和当前高亮可辨认。
- **预期与改进** 跨测试点连续浏览时，沿用正在查看的文件类型。新建测试点可以默认回到输入。保留每组文档的选择及编辑位置，撤销能力单独验证。
- **影响范围** 批量核查输入或输出、编辑十几组以上测试点、键盘连续操作。
- **验证证据** 在有多组数据的隔离题复现，记录切换前与切换后的实际选中标签。[已选输出](audit-evidence/2026-12-07/17-test-data-output.png) · [下一组选中输入](audit-evidence/2026-12-07/18-test-data-selection-reset.png) · [当时的选中状态实现](https://github.com/charon2121/cherry-oj/blob/27ee8a17806b3996ab7ede9817eb44db4a1fa1fe/apps/web/src/features/problems/components/test-data-dialog.tsx)

### V12 · P2 · 账号重名错误显示在弹窗后面

- **实际表现** 用已有用户名新建账号，接口返回 `409 USERNAME_ALREADY_EXISTS`。弹窗保留，当前字段旁没有提示，遮罩后的页面显示「操作未完成，请稍后重试」。
- **预期与改进** 在用户名旁提示「用户名已存在」，保留输入并移动焦点。将可修正校验与可重试故障分别说明。
- **影响范围** 管理员重复开通、批量录入前核对、键盘和读屏操作。当前模态对话框内缺少可感知的失败反馈。
- **验证证据** 保存时记录 409、业务错误码、弹窗内外告警数量。弹窗关闭后可以看到同一个泛化错误。[弹窗内](audit-evidence/2026-12-07/11-duplicate-account-modal.png) · [关闭后](audit-evidence/2026-12-07/12-duplicate-account-page.png) · [账号交互](apps/web/src/features/admin-users/components/admin-users-page.tsx)

![重名错误出现在模态对话框的遮罩之后](audit-evidence/2026-12-07/11-duplicate-account-modal.png)

### V13 · P2 · 管理员账号行提供服务端禁止的操作

- **实际表现** 打开当前管理员所在的账号行，菜单显示可执行的「重置密码」和「停用」。服务端对管理员目标有固定角色限制，普通管理员操作只接受 USER 对象。
- **预期与改进** 账号行按真实可执行能力渲染。本人账号给出修改密码入口，对受保护的账号说明限制。明确区分永久权限规则与临时故障。
- **影响范围** 账号管理、值班交接和误操作防护。
- **验证证据** 真实浏览器观察到管理员行的两个动作。未提交变更，用服务端角色限制核对其拒绝语义。[管理员行菜单](audit-evidence/2026-12-07/13-admin-account-actions.png) · [账号角色限制](apps/server/user-service/src/main/java/com/cherryoj/userservice/application/UserAdministrationService.java)

### V14 · P2 · 私有草稿有公开检查，缺少学生视角预览

- **实际表现** 新建私有题后打开工作台和「检查与公开」，能看到待补项，没有学生视角预览入口。现有后端有管理端预览模型。
- **预期与改进** 公开前可用学生端布局检查题面 Markdown、样例和首屏。预览标明读取的是当前已保存内容还是暂未保存的草稿，清楚区别「预览」和「发布」。
- **影响范围** 新题上线前、复杂 Markdown、CORE 与多语言题、发布前的人工复核。
- **验证证据** 本轮从界面新建合成私有题，走到公开检查并检查可操作控件。[新建后的工作台](audit-evidence/2026-12-07/28-created-private-workbench.png) · [检查与公开](audit-evidence/2026-12-07/29-private-publish-check.png) · [后端预览](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AdminProblemService.java) · [公开流程](docs/product.md)

## 待验证问题与产品机会

下表保留了能解释实际风险的源码线索和复现条件。优先级为复核建议。需要专门的并发、数据规模或真实任务样本来确定最终影响。

| 编号 | 问题、已知行为与影响 | 预期和改进 | 验证证据与下一步 |
| --- | --- | --- | --- |
| H01 · P1 | 保存公开题的题面和语言涉及两次写入。语言保存失败时，题面可能已经生效，页面顶部可能没有部分成功提示。涉及正文和驱动一起修改的管理员。 | 说明已生效内容和待保存内容。保留后者的草稿，并提供只重试失败部分的入口。 | 源码见顺序写入。对合成公开题复现题面 PATCH 成功、语言写入失败，比对学生视图和管理员提示。[工作台保存](apps/web/src/features/problems/components/use-problem-workbench-save.ts) |
| H02 · P1 | 就绪语言会定期刷新，原选择消失时存在自动回退到第一项的路径。编辑中可能换语言，自测面板的局部输入与结果也可能随组件切换消失。 | 暂时保留所选语言与草稿身份，说明不可运行的原因，让用户自主切换。自定义输入按题目恢复，结果标注原语言。 | 普通语言切换的载入问题已在 V05 验证。本项需在 C/C++ 两种草稿均存在时，改变其中一门的就绪状态再观察。[作答工作台](apps/web/src/features/problems/components/problem-detail-page.tsx) · [就绪轮询](apps/web/src/features/problems/api/problems-api.ts) |
| H03 · P1 | 旧正式结果可随 URL 继续展示，结果区缺少明显的提交语言、时间和「当前代码已修改」信息。左侧历史和右侧结果的刷新时机不同。用户可能把旧 AC 当成当前草稿的结果。 | 固定显示提交尝试的语言、时间与编号，当前稿有改动时提示。发现终态后同步更新历史列表对应行，保留旧结果链接。 | 实测结果界面见 [正式结果](audit-evidence/2026-12-07/07-formal-result.png)。用延迟判题模拟 Pending 到 AC，并在此期间改稿或换语言，验证两面板与尝试身份。[提交结果](apps/web/src/features/submissions/submission-panel.tsx) · [历史列表](apps/web/src/features/submissions/submission-history-panel.tsx) |
| H04 · P1 | 平台语言前缀编辑器依赖服务端更新时间挂载，窗口回焦时可能重取数据。另一个会话改同一语言可能影响本地未保存草稿。前缀变更也可能使非首门就绪语言的标定建议不显眼。 | 保留本地草稿并显式提示新版本，允许比较或复制。为各门受影响语言分别显示就绪状态与重新标定建议。 | 用两个管理员标签页复现更新和回焦，用两门就绪 CORE 语言只改第二门前缀验证提示。[语言编辑](apps/web/src/features/admin-languages/components/admin-language-edit-page.tsx) · [查询默认值](apps/web/src/app/query-client.ts) · [公开检查](apps/web/src/features/problems/components/problem-workbench-dialogs.tsx) |
| H05 · P2 | 自动出题构建计划、目标与修订内容存在页面内存，工作台离开保护在其他草稿上更明确。长计划可能在退出后重填。测试数据文件切换也有编辑器重建路径，撤销栈能否恢复仍待确认。 | 将计划纳入适合敏感内容的离开保护。测试数据按文件保存编辑会话，明确撤销是否跨切换。 | 编辑长合成计划后跨页面返回，编辑输出后切入再切回并撤销。真实 AI 任务未发起。[自动出题界面](apps/web/src/features/problems/components/problem-authoring-dialog.tsx) · [离开保护](apps/web/src/features/problems/components/use-problem-workbench-save.ts) · [文件编辑区](apps/web/src/features/problems/components/test-data-file-pane.tsx) |
| H06 · P2 | 内容工具之间的下一步接续弱。公开检查或标定跳到测试数据后，URL 只记录当前面板，关闭后没有回到触发来源的显式方式。题目管理的列表与详情也可能有同类状态断点。 | 由检查问题进入准备工具后，给出「返回公开检查」或「继续标定」，并刷新对应结果。保留管理列表的页码和匹配条件。 | V01 已确认公开题库返回会重置。管理列表及跨弹窗需各走一遍成功、取消和浏览器返回。[管理工作台路由](apps/web/src/routes/admin.problems.$problemId.tsx) · [工作台](apps/web/src/features/problems/components/admin-problem-workbench.tsx) |
| H07 · P2 | 题库语言候选来自当前页，标签快捷点选和文本多标签的组合方式不同。历史现在主要按本题和判定查，产品基线还要求题目、语言、判定和时间维度。 | 筛选候选区分全局与当前结果。建立一致的多选语义。个人历史可以按语言、时间检索，列表清楚显示日期边界。 | 两题隔离数据能证明交互结构，无法验证大题库的实际频率。准备跨页语言和日期跨度数据，测找题与恢复旧记录所需步骤。[题库筛选](apps/web/src/features/problems/components/problem-list-page.tsx) · [个人历史](apps/web/src/features/submissions/submission-history-panel.tsx) · [产品基线](docs/product.md) |
| H08 · P2 | 账号只分页，没有按用户名或状态定位的入口。一次性凭据弹窗共有标题，缺少明确交付对象，关闭后无法找回可能被用户误解。 | 增加用户名定位及状态筛选。一次性凭据在弹窗内标明目标账号和交付结果，说明误关闭的恢复路径。 | 用至少两页合成账号验证查找和失效页恢复。使用可丢弃账号验证关闭和重置，截图始终排除凭据。[账号列表](apps/web/src/features/admin-users/components/admin-users-page.tsx) |
| H09 · P3 | 希望从错误结果快速回到相关代码行、导入本机源码、继续上次的做题列表。当前结果和编辑器之间主要靠人工查找。这些做法的收益取决于真实用户是否频繁在浏览器和本地 IDE 之间切换。 | 优先验证编译诊断跳到当前稿或历史稿正确的行，并提示代码是否已经改过。本地源码导入和做题进度留到用户任务验证之后。 | 出一项可预测的 CE，比较当前稿与历史稿的定位耗时，观察有本地编辑习惯的用户如何恢复旧稿。[诊断展示](apps/web/src/features/submissions/submission-panel.tsx) · [自测结果](apps/web/src/features/custom-runs/custom-run-workbench.tsx) |

## 与同类产品对照

| 对照能力 | 对 Cherry OJ 的启示 |
| --- | --- |
| LeetCode 的测试区预填样例，用户可修改或添加用例，再执行该区的测试。正式提交单独执行系统用例。 | Cherry OJ 适合保留标准输入形式，在同一个测试区解决选择与执行范围的问题。空输入也应该是明确可运行的一个状态。 [LeetCode 的测试用例指南](https://support.leetcode.com/hc/en-us/articles/32442719377939-How-to-create-test-cases-on-LeetCode) |
| LeetCode 提供历史源码载入、题目选择器与筛选列表内的接续能力。 | 优先做到明确切换语言、可返回上一个结果集和丢失入口可恢复。用户的题目、草稿和旧结果是三个需要清楚关联的对象。 [LeetCode 的作答工作台指南](https://support.leetcode.com/hc/en-us/articles/360012016874-Start-your-Coding-Practice) · [练习列表指南](https://support.leetcode.com/hc/en-us/articles/360013577094-How-to-use-My-List) |
| Kattis 允许通过题内编辑器使用本地源码文件。 | 可用轻量单文件导入补全本地写代码、网页自测的路径。先验证这条路径在 Cherry OJ 用户中的使用频率。 [Kattis 的提交指南](https://open.kattis.com/info/submit) |
| DOMjudge 将判题、题目和节点作为裁判可定位的对象，并提供先核查影响再应用的工作方式。 | 从把节点状态呈现出来、让公开测试数据变更可确认开始。竞赛重判机制另受产品边界约束。 [DOMjudge 判题文档](https://www.domjudge.org/docs/manual/8.3/judging.html) · [DOMjudge 系统概览](https://www.domjudge.org/docs/manual/main/overview.html) |

## 原审计建议的处理顺序与验收

1. **先保护公开题和现有工作。** 处理 V08、V09、V10，复核 H01。验收以「一位管理员用同一题依次编辑文件、导入 ZIP、调整基础与覆盖标定」为任务。任何改变指纹和影响就绪语言的操作都有明确影响与确认。失败后能原地修订或继续。
2. **补齐学生连续性。** 处理 V02、V04、V05、V06，复核 H02、H03。用首次账号深链接进入题目，跑一次空输入，提交后切语言和在窄屏载入，再做一次题目撤回后的历史回看。每一步都能识别当前题目、语言、草稿和提交尝试的关系。
3. **完善操作反馈与入口。** 处理 V01、V03、V07、V11、V12、V13、V14。让出题者能预览、从缺项去处理再回来，让管理员在当前表单知道失败原因。保留原筛选和当前位置。
4. **验证使用频率后补齐拓展能力。** 复核 H04–H09 的适用条件。关注找回旧稿用时、首次登录回到目标题的成功率、公开数据变更后恢复可提交的时间、节点故障定位步骤、修改后是否能沿原路径继续。

可访问性复核应纳入弹窗错误的焦点与播报、表单输入清空后的定位、窄屏载入后的焦点转移，以及可操作状态的文字说明。当前截图与浏览器检查能说明这些具体场景，覆盖面不等同于完整的无障碍验收。
