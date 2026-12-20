# Cherry OJ 代码质量审计与修复清单

**下一项 · 02 私有题草稿恢复**。先复现运行限制保存失败、随后重读也失败的情况，再核对重试、权限失效和切换账号。

2026-12-21 更新。两轮审计以 `575a2a81` 为基线，进度包含已提交的判题预算调整和本地通过回归的并发编辑修复。
原全面审计共 12 组，目前 **2 组完成、4 组部分完成、6 组未解决**。下方同时收录早先的硬编码审计和复核中发现的关联问题，分项数量与原分组不同。

- 复现方式沿用原审计记录。模拟异常响应说明校验存在缺口，静态风险仍需复测。目前没有证据表明已发生真实数据损失或误判。
- 每次处理一项。通过对应回归检查后勾选，补上验证范围和测试或提交链接，并同步更新索引。部分修复保留未勾选状态。
- [产品原则](./PRODUCT.md)、[交互规范](./UX_SPEC.md)和[协议与契约](./docs/protocols/README.md)仍为依据。涉及新协议、权限或产品取舍的具体改动，按 [AGENTS.md](./AGENTS.md) 先审核。本文记录问题及核对方法，不代表用户验收。

## 原审计索引

| 原编号 | 问题 | 状态 | 对应分项 |
| --- | --- | --- | --- |
| 1 | 旧表单配上新版本号，自动保存覆盖他人修改 | 本地完成 | 01 |
| 2 | 公开检查通过，正式提交才发现整题预算超限 | 已提交 | 08 |
| 3 | 部分编译错误使提交停在判题中 | 未解决 | 06 |
| 4 | 测试数据文件损坏仍能公开 | 未解决 | 09 |
| 5 | 生成候选与原始任务不一致 | 未解决 | 10 |
| 6 | Kafka 恢复后部分提交仍无法完成 | 部分完成 | 13–15 |
| 7 | 上传、调度与执行容量不一致 | 部分完成 | 11、12、16 |
| 8 | 缺省、空值与零值混用 | 部分完成 | 21、22 |
| 9 | 表单、题包、查询与判题输入校验不同 | 部分完成 | 10、22–24 |
| 10 | 非 UTF-8 输出被误报为平台异常 | 未解决 | 25 |
| 11 | 草稿、账号切换与历史筛选状态不一致 | 未解决 | 02–04、26 |
| 12 | 配置乘法溢出仍能通过启动校验 | 未解决 | 12 |

最初的硬编码审计另见 **05–07**（判题及消息）、**17–20**（类型与重复规则）、**24**（字符与字节）、**27–29**（Benchmark 与 CI）。

## 已确认的六项取舍

| 事项 | 实施范围与余项 |
| --- | --- |
| 1. 动态期限 | 已实现整题单次最多 3 分钟，任务共用 5–8 分钟。详见 08。 |
| 2. 执行容量 | 保留现有主要容量，核对实际可执行空间。私有题可暂存，公开前拦截不可执行的数据。详见 11、12、16。 |
| 3. 语言就绪 | 已落实。公开时至少一门语言同时满足全部条件，作答只列就绪语言。公开后临时无可用语言仍可阅读。公开题换数据继续整组核对。见[运行限制协议](./docs/protocols/limits.md)。 |
| 4. 故障恢复 | 已有限次重试、租约接管和超期保护。故障分类、死信重投与状态对账见 13–16。 |
| 5. 契约生成 | 方向已确认。Web 已有 API 类型生成，跨语言枚举、常量和稳定数据类型仍需落实。详见 17–20、28。 |
| 6. 破坏性升级 | 已完成获批范围。强制数据指纹 `348ff902`、题包清理 `8f8d75a4`、发布目录清理 `f0150bee`、空库基线 `49b41380`。新系统内的历史、排队任务与指纹保留机制继续有效。 |

## 第一轮 · 保护编辑内容和操作归属（P0）

- [x] **01 自动保存与并发修改**。用两个独立 Chromium 会话和模拟接口复现并复测。B 修改标题、正文和样例后，A 从列表重开只改提示。私有题自动保存与公开题手动保存都保留了 B 的修改。题面与语言配置共用编辑快照及其 `rowVersion`。重读遇到本地修改时保留草稿，核对期间版本再次变化时要求重读。已覆盖保存中继续输入、取消对比、离开保护、语言冲突及确认合并。[保存逻辑](./apps/web/src/features/problems/components/use-problem-workbench-save.ts) · [双会话回归](./apps/web/e2e/published-problem.spec.ts) · [版本与合并测试](./apps/web/src/features/problems/components/statement-conflict-dialog.test.tsx) · [语言回归](./apps/web/e2e/multilanguage.spec.ts)
- [ ] **02 私有题草稿恢复**。公开题已有临时读错保护。私有题保存限制失败、随后的重读也失败时，检查草稿和参考程序仍在，恢复时只重读，不重复提交。权限失效和切换账号时不得向新用户展示原草稿。[运行限制](./apps/web/src/features/problems/components/problem-limits-panel.tsx)
- [ ] **03 管理员身份切换**。静态风险。两个标签页分别以 A、B 登录后，A 留下的保存、公开、删除、上传以及令牌刷新后的重试均不能由 B 执行。审计时 24 个管理写操作尚未统一绑定预期账号。给这些操作增加 `X-Expected-User-Id` 的具体契约仍待审核。[Web 客户端](./apps/web/src/lib/api/api-client.ts) · [公开 API](./contracts/web-api.openapi.json)
- [ ] **04 语言临时下线与草稿**。复核发现自动回退可能重挂编辑器。作答时让当前语言下线，分别验证还有其他语言和全部下线两种情况。保留原语言草稿，避免误用其他语言执行。后台区分已配置语言数和当前可作答数。[作答页](./apps/web/src/features/problems/components/problem-detail-page.tsx) · [限制面板](./apps/web/src/features/problems/components/problem-limits-panel.tsx)

## 第二轮 · 保护判题结果和提交终态（P0）

- [ ] **05 整体判定、逐点结果与分数**。模拟响应曾接受整体 AC 但唯一测试点 WA、AC 得 0 分、WA 得 100 分。回归时拒绝这些矛盾组合、未知值及正式判题中的 `RAN`，同时允许合法的提前结束。异常响应不能记为通过。[结果转换](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalResultMapper.java) · [判定契约](./contracts/verdict.json)
- [ ] **06 编译错误诊断**。隔离复现过 CORE 单行报错无末尾换行或被截断时，清洗后空消息被消费方拒收。验证正常、多行、无换行、超长和空诊断都能正确结束为 CE。只清洗必要信息，保留 `a/b`、`2/3` 和正确的用户源码行号。[诊断处理](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/judge/JudgeDiagnostics.java) · [提交生命周期](./apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionLifecycle.java)
- [ ] **07 失败事件必填字段**。模拟缺少 `errorCode` 或 `message` 的 `JudgeFailed` 仍可进入终态写入路径。按事件类型验证必填字段、类型及取值。非法事件不得终结提交，后续合法结果仍能落库，重复或迟到事件不能改写终态。[事件契约](./contracts/judge-events.schema.json) · [消费者](./apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionLifecycle.java)

## 第三轮 · 公开前检查数据和执行能力（P0）

- [x] **08 正式判题预算与期限**。已提交 `5183ab6f`、`812a7c3b`。手动设置、标定、公开检查、作答语言、正式提交共用整题预算，单次最多 180 秒，含等号。总期限从原始事件起算，取 `2 × 单次预算 + 120 秒`，限定在 300–480 秒。排队、取数、重试和租约转移不重置期限。未取到数据时使用 480 秒兜底。自测独立计单点。
  默认 C++ 每点 CPU 1 秒，13 点需 173 秒，14 点需 184 秒。隔离五服务已验证前者可保存、后者拒绝。另有等值边界、无空槽到期、迟到结果与多语言修复回归。[预算测试](./apps/server/judging-service/src/test/java/com/cherryoj/judgingservice/formal/ExecutionBudgetTests.java) · [任务测试](./apps/server/judging-service/src/test/java/com/cherryoj/judgingservice/formal/FormalTaskStoreTests.java) · [端到端](./scripts/e2e.py) · [浏览器](./apps/web/e2e/multilanguage.spec.ts)
- [ ] **09 测试数据完整性**。隔离复现过删除一个 `.out`、保留清单后仍通过检查。覆盖缺失、篡改、不可读及检查后被替换，验证公开检查和最终公开都不会放行坏数据。强制指纹和目录归属检查已完成，实际文件仍需核验。[公开检查](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/ProblemReadinessChecks.java) · [文件存储](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/storage/FileTestDataStore.java)
- [ ] **10 生成候选与冻结任务**。模拟执行器曾返回错误名称、数量或同名不同输入。核对归档内容、顺序、名称、数量及指纹，生成答案时逐份保留原输入。拒绝小数版本 `1.5`、字符串数量 `"1"` 等错误类型，异常产物不能进入成功、预览或应用路径。[任务执行](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AuthoringWorker.java) · [审核应用](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AuthoringService.java)
- [ ] **11 输入和标准答案容量**。单文件上限 64 MiB，执行层却对程序文件与标准输入合计限制 64 MiB。默认标准输出上限 1 MiB。验证临界输入加程序产物、超大标准答案、在线编辑、ZIP、生成及题包导入。私有题保留可修正数据，公开前指出具体文件和原因。[上传限制](./apps/server/problem-service/src/main/resources/application.yaml) · [执行输入](./apps/judge-engine/execution/runner/sources.go) · [输出默认值](./apps/judge-engine/judge/config/defaults.go)
- [ ] **12 配置上限和数值溢出**。隔离复现过极大 CPU 值乘墙钟倍率绕过 `Math.multiplyHigh` 校验。验证有符号溢出、Java 与 Go 墙钟倍率不一致、CPU 超过 Linux 的 60 秒、内存超过 1 GiB、部署示例输出超出沙箱能力。非法组合应在启动或部署检查时暴露。[平台限制](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/limits/PlatformLimits.java) · [沙箱硬上限](./apps/sandbox/src/sandbox.h) · [配置示例](./apps/judge-engine/judge.example.yaml)

## 第四轮 · 故障分类和恢复（P0）

- [ ] **13 发送失败与死信**。短时 Kafka 断连已验证可恢复。发送失败累计 20 次后记录会退出正常投递。分别模拟判题请求和完成事件达到上限，再恢复 Kafka。验证可定位、告警、受控重投及幂等处理，格式错误的消息应隔离。[发送策略](./apps/server/messaging-support/src/main/java/com/cherryoj/messaging/OutboxStore.java) · [判题发件箱](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java)
- [ ] **14 长期未完成的提交**。针对 `PENDING` 和 `JUDGING` 逐个核对请求、任务、结果和消息状态。优先补投已产生的原始结果，避免重复判题、覆盖终态或提前回收仍在使用的数据。跨服务查询与重投接口需先审核。[提交生命周期](./apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionLifecycle.java) · [数据保留](./docs/protocols/testdata.md)
- [ ] **15 故障类型与节点健康**。已修复标定 PE、OLE 误伤节点，已验证失联重试及工作进程崩溃接管。继续覆盖 400、413、过载 503、传输故障、HTTP 200 携带 SE、无效结果与取消。分别断言是否重试、是否冷却节点、最终状态。结果校验完成前不能提前标记节点健康。[正式判题](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalAttemptRunner.java) · [自测](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/trial/CustomRunService.java) · [标定](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/CalibrationBenchmark.java)
- [ ] **16 节点实际并发**。部署已有槽位配置，Java 路由仍按本进程负载判断。用多个调度实例验证节点满载、队列满、全部冷却与恢复时的行为。涉及节点上报容量或调度协议的改动待审核。[节点路由](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/JudgeNodeRouter.java) · [节点契约](./contracts/judge-node.schema.json)

## 第五轮 · 契约类型和重复规则（P1）

- [ ] **17 判题结果**。Gateway、提交服务、Web 和 Benchmark 仍分别维护判定集合。由[判定契约](./contracts/verdict.json)生成稳定类型，分别表达正式终态、程序结果、自测和标定的合法范围。覆盖严重度、未知值、`SE` 与 `RAN` 的边界。[网关](./apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/submission/SubmissionController.java) · [提交服务](./apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java) · [前端](./apps/web/src/lib/verdict-labels.ts) · [样本库](./benchmark/tools/corpus.py)
- [ ] **18 业务状态和权限**。标定契约有 `DRAFT / RUNNING`，题目服务却有 `VALIDATING`。逐类核对提交、作答进度、自测、出题任务、角色、用户状态、题型、难度、可见性、限制种类与来源、错误码。对同一业务含义只维护一份跨语言定义。[标定契约](./contracts/calibration.schema.json) · [题目类型](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/api/AdminProblemDtos.java)
- [ ] **19 语言能力与常量**。检查 AI 提示词写死的四门语言、编辑器语法、构建工具语言数量和源码、文件、测试点上限。区分契约固定值、部署配置与局部算法参数。新增语言时核对所有消费方。[语言目录](./contracts/languages.json) · [AI 提示词](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/OpenAiProblemProposal.java)
- [ ] **20 重复实现与顺序依赖**。核对 Kafka 信封、DTO 转换、HTTP 客户端、错误映射、数据库访问和 Web 请求与缓存。公开检查已按同一门语言判断，仍需验证调整检查项顺序不会取错结果。精简前后分别统计手写生产代码、生成代码和测试代码。减少 50% 是挑战目标，保留行为和回归覆盖。[公开逻辑](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/ProblemPublicationService.java)

## 第六轮 · 统一边界校验（P1）

- [ ] **21 缺省与显式值**。预算相关请求已收紧整数校验。Go 入口仍需区分省略 `clockNs` 与显式零、缺少 `expected` 与空字符串。分别验证自动推导、拒绝非法值、只运行、与空输出比较。[解析](./apps/judge-engine/judge/api/judge.go) · [测试点构造](./apps/judge-engine/judge/testcase/testcase.go)
- [ ] **22 样例和标签**。`samples: [null]` 应返回参数错误，避免 500。复测 17 个 emoji、纯空白和含逗号标签，确保表单、题包导入导出、单选与多选查询一致。保留单侧空样例及原始空白语义。[表单类型](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/api/AdminProblemDtos.java) · [题包校验](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/storage/ProblemPackageValidation.java)
- [ ] **23 推导依据完整性**。`DERIVED` 只检查对象存在仍可能接受不完整记录。逐项移除基准语言、基准记录及两个限制模型，验证提交冻结与判题接收都拒绝缺项。[提交校验](./apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java) · [判题校验](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/JudgeInputValidator.java)
- [ ] **24 字符与 UTF-8 字节**。AI 知识点标称 160 字符，54 个“图”曾被拒绝。CORE 标程入口与拼接后上限分别出现 1,048,576 和 327,680，驱动代码也混用字符与字节。覆盖中英文、emoji、前缀拼接前后和边界加一。涉及更改上限或单位时先审核。[出题输入](./apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AuthoringInput.java) · [执行请求](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/api/JudgingDtos.java)
- [ ] **25 非 UTF-8 输出**。隔离复现过 1 个无效字节经过 JSON 替换后变为 3 字节，自测误报服务不可用。核对原始字节数、展示文本与截断标记，正常程序输出不应触发平台故障。[Go 输出](./apps/judge-engine/judge/flow/result.go) · [自测解析](./apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/trial/TrialResultMapper.java)
- [ ] **26 提交历史的日期范围**。在午夜发生夏令时切换的时区核对起止日。结束边界应为下一本地日期的起点且不包含该时刻，避免多查一小时。[日期筛选](./apps/web/src/features/submissions/submission-history-api.ts)

## 第七轮 · 回归检查与 CI（P1）

- [ ] **27 Benchmark 误通过**。原审计发现 29 个相关样本中有 10 个使用否定断言。模拟 HTTP 200 返回 `{}`、未知 `FUTURE` 和正式判题禁用的 `RAN`，均应失败。合法响应仍需验证样本预期。[Benchmark 断言](./benchmark/tools/judge.py)
- [ ] **28 契约与真实消息**。在 CI 检查生成结果是否与契约一致，覆盖 Java、Go、TypeScript 和 Python 消费方。让实际生产者输出经过实际消费者验证，加入 05–07 的矛盾响应、缺字段、重复及乱序消息。[契约检查](./scripts/contracts_test.py) · [端到端](./scripts/e2e.py)
- [ ] **29 核心浏览器回归**。复核时 14 个 Playwright 测试文件中，常规 CI 只显式运行开发来源和设计系统两份。补齐创建、并发编辑、测试数据、限制与公开、多语言作答、代码工作台、提交历史和账号切换。确认关键路径失败能让对应的 CI 检查失败。[CI](./.github/workflows/ci.yml) · [浏览器用例](./apps/web/e2e)
