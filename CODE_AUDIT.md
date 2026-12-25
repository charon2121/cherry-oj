# Cherry OJ 代码质量审计与修复清单

> 本文记录 `fffe551d` 的审计结果。已退役的实现链接指向当时的提交，当前运行方式见[模块化单体架构](./docs/architecture.md#目标架构)。

**2026-12-23 复核 `fffe551d`。原清单 29/29 项仍有对应实现和回归用例，未发现需要重开的原问题。** 其中 P0 共 16 项，P1 共 13 项。后端手写生产代码从重构开始至今增加 489 行，减少 50% 的目标未达到。

## 当前验证范围

按原编号核对修复提交、当前调用路径及测试断言。以下列出后续重构改变的实现位置、补充的验证和适用边界。各分项保留首次修复时的提交与证据。

| 原编号 | 当前实现和验证 |
| --- | --- |
| 01–04 编辑与账号 | [真实服务双会话](./apps/web/e2e/live-stack.spec.ts)覆盖题面合并、手写数据与过期 ZIP 冲突。临时读取失败、账号切换和语言下线仍由模拟接口覆盖。[契约测试](./scripts/contracts_test.py)遍历全部 24 个管理写操作，[网关测试](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/gateway-service/src/test/java/com/cherryoj/gatewayservice/auth/AdminGatewayAccessTests.java)核对实际请求头与会话。 |
| 05–07 判题结果 | 分数、最坏判定和逐点顺序由 [JudgeGateway](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/judge/JudgeGateway.java) 统一核对。[判题回归](./apps/server/cherry-server/src/test/java/com/cherryoj/judgingservice/formal/FormalResultTests.java)与[提交持久化测试](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/submission-service/src/test/java/com/cherryoj/submissionservice/application/SubmissionPersistenceTests.java)分别验证诊断处理和终态写入。 |
| 08–12 公开与容量 | [批量就绪测试](./apps/server/cherry-server/src/test/java/com/cherryoj/judgingservice/persistence/JudgingReadinessIntegrationTests.java)覆盖 1 门和 32 门语言的查询次数与整题预算。[公开测试](./apps/server/cherry-server/src/test/java/com/cherryoj/problemservice/persistence/ProblemPublicationIntegrationTests.java)核对就绪后文件变化和超限答案。[候选回归](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/problem-service/src/test/java/com/cherryoj/problemservice/application/PackageRebuildIntegrationTests.java)验证只预览一组也会拒绝其他组输入被改写的候选。 |
| 13–16 故障恢复 | 两个服务共用[事件信封](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/messaging-support/src/main/java/com/cherryoj/messaging/JudgeEvents.java)与重投规则。[隔离栈](./scripts/e2e.py)验证 Kafka 恢复、节点下线、租约接管和排队提交按原指纹执行。[并发测试](./apps/server/cherry-server/src/test/java/com/cherryoj/judgingservice/persistence/JudgeNodeRegistryIntegrationTests.java)用共享 MySQL 验证容量、冷却与过期回收，未测生产吞吐量。 |
| 17–20 契约与复用 | 契约生成范围扩展至[限制请求](./scripts/limit_contracts.py)、[题面请求](./scripts/problem_contracts.py)和[执行容量](./scripts/execution_contracts.py)。[生成器测试](./scripts/generate_contracts_test.py)检查投影漂移和重复定义的语言编号、错误码格式，覆盖范围限于指定规则。 |
| 21–26 输入与输出 | [Go 请求测试](./apps/judge-engine/judge/api/server_test.go)区分省略、空值和显式零。[判题输入测试](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/test/java/com/cherryoj/judgingservice/formal/HttpJudgeInputClientTests.java)覆盖 CORE 两份源码逐字节转义后的传输容量。[自测解析测试](./apps/server/cherry-server/src/test/java/com/cherryoj/judgingservice/trial/TrialResultMapperTests.java)核对有效 UTF-8 前缀与原始字节数。圣保罗日期边界见[完整历史用例](./apps/web/e2e/submission-history.spec.ts)，该用例在 `@core` 集合之外。 |
| 27–29 回归检查 | [原生 Linux 工作流](./.github/workflows/benchmark.yml)核查 Java 客户端与跨实例题包测试报告，缺失、未执行或跳过都会失败。常规 Web CI 的 `@core` 已增至 5 个文件、28 个用例。 |

同一提交的[主分支 CI](https://github.com/charon2121/cherry-oj/actions/runs/51277703780) 七项常规任务与[原生 Linux Benchmark](https://github.com/charon2121/cherry-oj/actions/runs/51277703834)通过。仅手动运行的[联合恢复演练](https://github.com/charon2121/cherry-oj/actions/runs/51039165166)也通过，范围为同版应用、四个业务库和测试数据。整机恢复、持续备份和公网安全验收需各自核对。

本地复核中，生成物一致性检查、32 个契约测试和 3 个 Benchmark 判定断言测试通过。Chromium 使用模拟接口通过 28 个核心用例和第 26 项日期边界用例。部署和真实环境的验证范围见[模块状态](./docs/status.md)。

另有一项检查缺口。[文档检查脚本](./scripts/docs_test.py)仅扫描指定入口和 `docs/`，根目录三份审计报告的链接不在常规检查范围内。本次单独核对了本清单的仓库链接。

## 原审计背景

两轮审计基线为 `575a2a81`。2026-12-21 汇总修复时，独立源码目录的 `./mvnw clean verify` 有 634 项通过，未设置 `CHERRY_REAL_JUDGE_URL` 的真实节点测试跳过。浏览器当时使用本地 Chromium 和模拟接口。模拟异常用于检验失败路径，不能据此认定发生过真实数据损失或误判。

已有开发库按[数据库基线约定](./docs/database-design.md#9-flyway-落地方案)处理。[产品原则](./PRODUCT.md)、[交互规范](./UX_SPEC.md)和[协议与契约](./docs/protocols/README.md)仍为依据。涉及新协议、权限或产品取舍的具体改动，按 [AGENTS.md](./AGENTS.md) 先审核。本文记录工程验证范围，不代表用户验收。

## 原审计索引

| 原编号 | 问题 | 状态 | 对应分项 |
| --- | --- | --- | --- |
| 1 | 旧表单配上新版本号，自动保存覆盖他人修改 | 已提交 | 01 |
| 2 | 公开检查通过，正式提交才发现整题预算超限 | 已提交 | 08 |
| 3 | 部分编译错误使提交停在判题中 | 已提交 | 06 |
| 4 | 测试数据文件损坏仍能公开 | 已提交 | 09 |
| 5 | 生成候选与原始任务不一致 | 已提交 | 10 |
| 6 | Kafka 恢复后部分提交仍无法完成 | 已提交 | 13–15 |
| 7 | 上传、调度与执行容量不一致 | 已提交 | 11、12、16 |
| 8 | 缺省、空值与零值混用 | 已提交 | 21、22 |
| 9 | 表单、题包、查询与判题输入校验不同 | 已提交 | 10、22–24 |
| 10 | 非 UTF-8 输出被误报为平台异常 | 已提交 | 25 |
| 11 | 草稿、账号切换与历史筛选状态不一致 | 已提交 | 02–04、26 |
| 12 | 配置乘法溢出仍能通过启动校验 | 已提交 | 12 |

最初的硬编码审计另见 **05–07**（判题及消息）、**17–20**（类型与重复规则）、**24**（字符与字节）、**27–29**（Benchmark 与 CI）。

## 已确认的六项取舍

| 事项 | 实施范围与余项 |
| --- | --- |
| 1. 动态期限 | 已实现整题单次最多 3 分钟，任务共用 5–8 分钟。详见 08。 |
| 2. 执行容量 | 保留现有主要容量，核对实际可执行空间。私有题可暂存，公开前拦截不可执行的数据。详见 11、12、16。 |
| 3. 语言就绪 | 已落实。公开时至少一门语言同时满足全部条件，作答只列就绪语言。公开后临时无可用语言仍可阅读。公开题换数据继续整组核对。见[运行限制协议](./docs/protocols/limits.md)。 |
| 4. 故障恢复 | 已有限次重试、租约接管和超期保护。故障分类、死信重投与状态对账见 13–16。 |
| 5. 契约生成 | Web API 类型、判定、业务状态和出题容量由契约生成，CI 核对生成物。详见 17–20、28。 |
| 6. 破坏性升级 | 已完成获批范围。强制数据指纹 `348ff902`、题包清理 `8f8d75a4`、发布目录清理 `f0150bee`、空库基线 `49b41380`。新系统内的历史、排队任务与指纹保留机制继续有效。 |

## 第一轮 · 保护编辑内容和操作归属（P0）

- [x] **01 自动保存与并发修改**。`09b1a748`。用两个独立 Chromium 会话和模拟接口复现并复测。B 修改标题、正文和样例后，A 从列表重开只改提示。私有题自动保存与公开题手动保存都保留了 B 的修改。题面与语言配置共用编辑快照及其 `rowVersion`。重读遇到本地修改时保留草稿，核对期间版本再次变化时要求重读。已覆盖保存中继续输入、取消对比、离开保护、语言冲突及确认合并。[保存逻辑](./apps/web/src/features/problems/components/use-problem-workbench-save.ts) · [双会话回归](./apps/web/e2e/published-problem.spec.ts) · [版本与合并测试](./apps/web/src/features/problems/components/statement-conflict-dialog.test.tsx) · [语言回归](./apps/web/e2e/multilanguage.spec.ts)
- [x] **02 私有题草稿恢复**。`a75abd00`。私有题保存失败后重读也失败，仍保留限制草稿与参考程序。浏览器复测了重试、权限失效和切换管理员，重读不会重复提交。[运行限制](./apps/web/src/features/problems/components/problem-limits-panel.tsx)
- [x] **03 管理员身份切换**。`8d3a4188`。24 个管理写接口校验页面所属账号，包括删除、题包预览与 ZIP。浏览器验证自动保存刷新 CSRF 后仍用原账号，网关测试覆盖缺失、重复、错误格式与身份不符。[Web 客户端](./apps/web/src/lib/api/api-client.ts) · [公开 API](./contracts/web-api.openapi.json)
- [x] **04 语言临时下线与草稿**。`cc04b9db`。作答语言临时下线时保留当前草稿，手动切换前检查本机保存结果。浏览器覆盖单门下线、全部下线和恢复顺序改变，管理端分别显示已配置和可作答数量。[切换回归](./apps/web/e2e/submission-history.spec.ts) · [作答页](./apps/web/src/features/problems/components/problem-detail-page.tsx) · [限制面板](./apps/web/src/features/problems/components/problem-limits-panel.tsx)

## 第二轮 · 保护判题结果和提交终态（P0）

- [x] **05 整体判定、逐点结果与分数**。`8f05abd3`。核对分数、逐点顺序、最坏判定及通过数量。测试拒绝 AC 与 WA 混用、错误分数、未知值和正式判题中的 RAN，保留合法提前结束。[结果转换](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/formal/FormalResultMapper.java) · [判定契约](./contracts/verdict.json)
- [x] **06 编译错误诊断**。`85ecad2e`。单行、无末尾换行、空白、超长和截断诊断都能以 CE 结束。测试同时核对 CORE 行号及普通表达式的保留。[诊断处理](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/judge/JudgeDiagnostics.java) · [提交生命周期](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionLifecycle.java)
- [x] **07 失败事件必填字段**。`d915cde6`。消费失败事件前验证错误码与摘要。非法事件无法终结提交，后续合法结果可写入。持久化与 Kafka 测试覆盖重复和迟到的消息。[事件契约](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/contracts/judge-events.schema.json) · [消费者](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionLifecycle.java)

## 第三轮 · 公开前检查数据和执行能力（P0）

- [x] **08 正式判题预算与期限**。已提交 `5183ab6f`、`812a7c3b`。手动设置、标定、公开检查、作答语言、正式提交共用整题预算，单次最多 180 秒，含等号。总期限从原始事件起算，取 `2 × 单次预算 + 120 秒`，限定在 300–480 秒。排队、取数、重试和租约转移不重置期限。未取到数据时使用 480 秒兜底。自测独立计单点。
  默认 C++ 每点 CPU 1 秒，13 点需 173 秒，14 点需 184 秒。隔离五服务已验证前者可保存、后者拒绝。另有等值边界、无空槽到期、迟到结果与多语言修复回归。[预算测试](./apps/server/cherry-server/src/test/java/com/cherryoj/judgingservice/formal/ExecutionBudgetTests.java) · [任务测试](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/test/java/com/cherryoj/judgingservice/formal/FormalTaskStoreTests.java) · [端到端](./scripts/e2e.py) · [浏览器](./apps/web/e2e/multilanguage.spec.ts)
- [x] **09 测试数据完整性**。`83d8c9c3`。检查时按清单逐个核对实际文件，最终公开再次验证。回归覆盖清单尚在但文件缺失、内容被替换与读取异常。[公开检查](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/application/ProblemReadinessChecks.java) · [文件存储](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/storage/FileTestDataStore.java)
- [x] **10 生成候选与冻结任务**。`ce63212a`。候选入库、读取和应用均核对冻结任务与归档，验证文件名、顺序、数量、指纹和原始输入。错误类型、结果错配及事后篡改均有回归。[任务执行](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/application/AuthoringExecutor.java) · [审核应用](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/application/AuthoringService.java)
- [x] **11 输入和标准答案容量**。`931cbc4b`。程序等文件合计与标准输入各限 64 MiB，单次合计不超过 128 MiB。超过 1 MiB 的标准答案可私有暂存，公开检查定位具体文件，公开题禁止换入。已补 Go、C 和题目服务边界测试。[上传限制](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/problem-service/src/main/resources/application.yaml) · [执行输入](./apps/judge-engine/execution/runner/sources.go) · [输出默认值](./apps/judge-engine/judge/config/defaults.go)
- [x] **12 配置上限和数值溢出**。`e43bbefa`、`79d819df`。校验 CPU 60 秒、墙钟 120 秒、内存 1 GiB 与输出容量的边界，防止乘法溢出。节点注册检查墙钟倍率，配置、部署、路由均有回归。[平台限制](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/limits/PlatformLimits.java) · [沙箱硬上限](./apps/sandbox/src/sandbox.h) · [配置示例](./apps/judge-engine/judge.example.yaml)

## 第四轮 · 故障分类和恢复（P0）

- [x] **13 发送失败与死信**。`d1966934`。两端发件箱连续失败 20 次后记录告警，保留原事件，每批最多恢复一条，重投间隔 15 分钟。测试核对租约、成功幂等及非法消息隔离。[发送策略](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/messaging-support/src/main/java/com/cherryoj/messaging/OutboxStore.java) · [判题发件箱](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java)
- [x] **14 长期未完成的提交**。`6b863343`。定期对账长期未完成提交，补投原判题请求。已结束任务只重发原结果。两端持久化和跨服务测试覆盖请求或结果丢失、重复与乱序。[提交生命周期](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionLifecycle.java) · [数据保留](./docs/protocols/testdata.md)
- [x] **15 故障类型与节点健康**。`8b1ceb87`、`426fe650`。分别验证请求错误、过载、传输故障、SE、无效结果和取消。节点通过结果校验后才恢复健康，等待容量时保留尝试与期限，派发前复核租约。[正式判题](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/formal/FormalAttemptRunner.java) · [自测](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/trial/CustomRunService.java) · [标定](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/application/CalibrationBenchmark.java)
- [x] **16 节点实际并发**。`79d819df`、`426fe650`。节点上报并行度、队列大小和墙钟倍率。判题库按会话管理容量租约，自测最多占一半。测试覆盖跨实例并发争抢、冷却、会话替换和过期回收。[节点路由](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/application/JudgeNodeRouter.java) · [节点契约](./contracts/judge-node.schema.json)

## 第五轮 · 契约类型和重复规则（P1）

- [x] **17 判题结果**。`3f4fd4d2`。从[判定契约](./contracts/verdict.json)生成四端判定范围与严重度，正式终态、标定、程序结果、逐点结果和自测各自校验。未知值不得成为通过结果。[网关](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/submission/SubmissionController.java) · [提交服务](./apps/server/submission-module/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java) · [前端](./apps/web/src/lib/verdict-labels.ts) · [样本库](./benchmark/tools/corpus.py)
- [x] **18 业务状态和权限**。`96da86cf`。由契约生成 Java、Web 业务枚举和错误码格式。去掉标定中的 `VALIDATING`，按契约接收 `DRAFT` 和 `RUNNING`。验证角色、账号状态、题型、提交与进度、自测、出题和限制字段，生成器拒绝投影漂移。[生成器](./scripts/generate_contracts.py) · [标定契约](./contracts/calibration.schema.json) · [题目类型](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/api/AdminProblemDtos.java)
- [x] **19 语言能力与常量**。`4e0d3fcd`。AI 指令与编辑器语法从语言目录读取能力。出题任务使用独立契约容量，生成构建端、服务端和编辑器所用常量，校验文字约定的文件上限。[容量生成](./scripts/authoring_contracts.py) · [语言目录](./contracts/languages.json) · [AI 提示词](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/application/OpenAiProblemProposal.java)
- [x] **20 重复实现与顺序依赖**。`e0eb2be6`、`1f4e744b`、`5cb34062`。公开检查按代码汇总同一门语言的条件，调换检查顺序结果不变。复用内部 HTTP 请求、跟踪头和 Web 上传校验。核对了事件信封、缓存与数据访问，保留分库映射和各业务的错误处理。规模见下表。[公开逻辑](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/application/ProblemPublicationService.java)

## 第六轮 · 统一边界校验（P1）

- [x] **21 缺省与显式值**。`440ad84c`。Go 测试区分省略墙钟和显式零，区分缺少标准答案、空字符串及显式空值。无预期输出时只运行，空字符串仍执行比较。[解析](./apps/judge-engine/judge/api/judge.go) · [测试点构造](./apps/judge-engine/judge/testcase/testcase.go)
- [x] **22 样例和标签**。`e45dd0c9`。拒绝 `samples: [null]`，保留单侧空值与原始空白。校验表单、题包与查询的标签码点、纯空白和含逗号场景。浏览器复测录入与筛选。[表单类型](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/api/ProblemRequests.java) · [题包校验](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/storage/ProblemPackageValidation.java)
- [x] **23 推导依据完整性**。`5ddb1901`。按推导契约检查冻结前和接收后的原始字段，缺少基准语言、记录或模型参数时拒绝。测试验证缺失字段不会被补成零或 false。[提交校验](./apps/server/submission-module/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java) · [判题校验](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/formal/JudgeInputValidator.java)
- [x] **24 字符与 UTF-8 字节**。`8e6ceecb`。AI 知识点按 160 个码点。ACM 标程、CORE 驱动各限 1 MiB，用户标程 256 KiB，前缀 64 KiB，拼接后 320 KiB。测试覆盖中文、emoji、换行和超限一字节，自动出题独立上限保持不变。[出题输入](./apps/server/problem-module/src/main/java/com/cherryoj/problemservice/application/AuthoringInput.java) · [执行请求](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/api/JudgingDtos.java)
- [x] **25 非 UTF-8 输出**。`9739a6be`、`7cf45bdf`。按原始字节数计算输出长度，展示文本处理无效编码。Go 与 Java 自测回归覆盖替代字符、多字节截断和空前缀。[Go 输出](./apps/judge-engine/judge/flow/result.go) · [自测解析](./apps/server/limits-module/src/main/java/com/cherryoj/judgingservice/trial/TrialResultMapper.java)
- [x] **26 提交历史的日期范围**。`bc8f8eac`。提交筛选的结束边界取下一本地日的起点。Chromium 覆盖圣保罗午夜夏令时切换和独立历史查询。[日期筛选](./apps/web/src/features/submissions/submission-history-api.ts)

## 第七轮 · 回归检查与 CI（P1）

- [x] **27 Benchmark 误通过**。`041dd286`。Benchmark 先核对响应结构和判定，再执行样本断言。空对象、未知值和正式判题中的 RAN 均无法通过。语料再生成与锁文件一致。[Benchmark 断言](./benchmark/tools/judge.py)
- [x] **28 契约与真实消息**。`3f4fd4d2`、`4a00eacb`、`96da86cf`。CI 核对四端生成物。Maven 测试使用真实发件箱、冻结输入、两端消费者和独立数据库，覆盖成功、失败、字段缺失、重复、乱序与恢复。这组测试使用模拟的消息传输和执行节点。[跨服务回归](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/message-contract-tests/src/test/java/com/cherryoj/judgingservice/formal/MessageContractTests.java) · [契约检查](./scripts/contracts_test.py) · [端到端](./scripts/e2e.py)
- [x] **29 核心浏览器回归**。`32d09db9`。在原有两组浏览器检查之外，首次纳入常规 Web CI 的 26 个 `@core` 用例覆盖创建、跨会话修改、数据与限制、公开、多语言作答、历史和账号切换。此后增加私有题 ZIP 冲突和 Unicode 标题编辑回归。[CI](./.github/workflows/ci.yml) · [浏览器用例](./apps/web/e2e)

## 代码规模对比

四个版本均按 Git 树统计源文件物理行，含注释与空行。后端计入 `apps/server` 的 `src/main`、`src/test` 下的 Java、SQL 和 XML，以及 `apps/judge-engine` 的 Go 与 `apps/sandbox` 的 C、头文件和 Python 测试。Web 计入 `src` 与 `e2e` 内的 TS、TSX 和 CSS，其中 `e2e` 与 `.test.` 文件计为测试。生成目录、`.gen.` 文件与带生成标头的代码单列。排除构建产物、样本数据、第三方目录和仓库工具脚本。

| 范围 | 版本 | 手写生产代码 | 生成代码 | 测试代码 |
| --- | --- | ---: | ---: | ---: |
| 后端 | 审计基线 `575a2a81` | 33,662 | 0 | 26,780 |
| 后端 | 本轮开始 `38b4d38b` | 33,850 | 0 | 27,495 |
| 后端 | 修复完成 `96da86cf` | 34,456 | 319 | 29,353 |
| 后端 | 复核 `fffe551d` | 34,339 | 861 | 30,925 |
| Web | 审计基线 `575a2a81` | 35,054 | 3,950 | 21,554 |
| Web | 本轮开始 `38b4d38b` | 35,080 | 3,946 | 21,619 |
| Web | 修复完成 `96da86cf` | 35,464 | 4,208 | 22,060 |
| Web | 复核 `fffe551d` | 35,612 | 4,230 | 22,620 |

从重构开始到首次修复完成，后端手写生产代码增加 606 行，涉及节点容量租约、消息恢复、测试数据完整性检查和账号隔离。此后至 `fffe551d`，手写生产代码减少 117 行，生成代码增加 542 行。相对重构开始，手写生产代码净增约 1.4%，测试增加 3,430 行。行数反映代码规模，无法单独证明维护成本或故障率下降。
