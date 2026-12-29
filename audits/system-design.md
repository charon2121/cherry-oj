# Cherry OJ 架构与系统设计审计

2026-12-23 按 `fffe551d` 复核。原审计基线为 `f4e1ed58`，完整的代码行号、推断与改进建议保存在
[2026-12-09 原报告](https://github.com/charon2121/cherry-oj/blob/40eb7d01d334fbbb6cf03bc60594c896c8db520b/DESIGN_AUDIT.md)，
本地可用 `git show 40eb7d01:DESIGN_AUDIT.md` 查看。原报告中的行号只适用于当时的代码。

**10 组架构问题中，5 组在原问题范围内已解决，5 组仍有余项。** 下方逐项区分可复现行为、已有保护和待测影响。
“已解决”要求原故障机制已消除并有相应用例。约定保留的产品边界、未验证的优化建议和未来扩容设想单独注明。
部署与 Java 编码两个补充专题单列，不与上述 10 组或[代码审计的 29 项](code-quality.md)相加。

| 编号 | 原问题 | 复核结论 | 对使用者或运维的影响 |
|---|---|---|---|
| 1 | 固定首节点与心跳争锁 | 已解决 | 按可用容量选节点，重试避让，心跳按节点锁定 |
| 2 | 自测占用请求线程、重复读取 | 部分解决 | 长等待已隔离，题目快照与执行配置仍分别取数 |
| 3 | 发件箱争抢、失败消息阻塞、任务失租 | 已解决 | 多实例分批认领，失败退避，明确失租时取消执行 |
| 4 | 公开换数据中断作答、排队提交错配 | 已解决 | 数据与限制一起切换，已受理提交按冻结指纹执行 |
| 5 | 测试数据加载、复制与访问边界 | 部分解决 | 缓存和延迟加载已生效，仍有文件复制和地址信任边界 |
| 6 | 队满误判、取消后继续运行、并发上限冲突 | 已解决 | 过载返回 503，按请求准入，执行槽位上限已对齐 |
| 7 | 沙箱内存计量、输出和比对 | 部分解决 | 输入与页对齐已修复，输出仍经多次转存，成本待测 |
| 8 | 跨服务体积限制和判定集合漂移 | 部分解决 | 已知截断和判定差异已修复，部分 Web 解析仍需人工对齐 |
| 9 | 管理权限缓存、登录限流、锁内慢哈希 | 已解决 | 管理入口强制复核，限流支持共享计数，密码计算移至锁外 |
| 10 | 草稿存储、轮询与暂时失去作答资格 | 部分解决 | 编辑会话可保留，存储耗尽会阻止发送，查询退避仍有偏差 |

## 证据范围

- 对照[系统架构](../docs/architecture.md)、[产品规则](../docs/product.md)、[交互规范](../docs/UX_SPEC.md)、[协议](../docs/protocols/README.md)与本次提交的实现、测试。
  同一提交的 [CI](https://github.com/charon2121/cherry-oj/actions/runs/51277703780) 通过，含真实服务、浏览器和隔离故障恢复。
  [Linux Benchmark](https://github.com/charon2121/cherry-oj/actions/runs/51277703834) 通过，包含原生执行器、判题及客户端验证。
- 复查时在 macOS 以 Go `-race -count=1` 定向运行准入、503、取消、缓存、编译失败、文件读取和空白比对共 16 个顶层用例，全部通过。
  第 10 项先用本机依赖和内存存储核对，再在 Chromium 真实页面用模拟接口复测。两项临时复测未计入常规浏览器用例数。
- 这些结果不覆盖多机吞吐、长期压力、整机恢复或公网安全验收。原报告中的故障推断不能当成实际事故记录。
  现有规则的调整仍按 [AGENTS.md](../AGENTS.md) 执行。

## 架构问题逐项复核

### 1. 节点调度

正式判题、自测和标定共用 [JudgeNodeRouter](../apps/server/judging-module/src/main/java/com/cherryoj/judging/application/JudgeNodeRouter.java)。
调度先过滤容量、冷却和语言，按负载选择并轮换同负载节点。正式重试优先避开此前失败的节点。
[派发租约](../apps/server/judging-module/src/main/java/com/cherryoj/judging/persistence/JudgeNodeRepository.java)按节点和启动会话在库内复核名额，自测最多占执行与排队总容量的一半。
[注册](../apps/server/judging-module/src/main/java/com/cherryoj/judging/application/JudgeNodeRegistry.java)仍串行核验身份，心跳只锁目标行。

[路由测试](../apps/server/judging-module/src/test/java/com/cherryoj/judging/application/JudgeNodeRouterTests.java)与[共享容量测试](../apps/server/cherry-server/src/test/java/com/cherryoj/judging/persistence/JudgeNodeRegistryIntegrationTests.java)覆盖轮换、争抢、会话替换和租约过期。
[正式任务测试](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/test/java/com/cherryoj/judgingservice/formal/FormalTaskStoreTests.java)覆盖跨调度实例的重试避让。单节点测试机不能证明跨主机故障切换耗时。

### 2. 同步依赖与自测

单体的[自测入口](../apps/server/cherry-server/src/main/java/com/cherryoj/server/web/CustomRunController.java)调用判题模块并等待结果。判题模块的[受限任务执行器](../apps/server/judging-module/src/main/java/com/cherryoj/judging/trial/BoundedTasks.java)负责并发上限、超时和取消。
[195 秒](../docs/protocols/custom-run.md)是自测链路的总期限，不能据此推算 Servlet 线程被占用的时长。
[自测执行器测试](../apps/server/judging-module/src/test/java/com/cherryoj/judging/trial/BoundedTasksTests.java)覆盖并发拒绝与取消清理，
[题目快照测试](../apps/server/problem-module/src/test/java/com/cherryoj/problem/application/ProblemJudgeSnapshotServiceTests.java)验证只读事务结束后才读取磁盘元数据。

仍有两条读取路径。[题目快照](../apps/server/problem-module/src/main/java/com/cherryoj/problem/application/ProblemJudgeSnapshotService.java)核对语言和数据可读性，
[执行配置](../apps/server/judging-module/src/main/java/com/cherryoj/judging/application/ExecutionProfileService.java)再读取数据指纹和用量。
正式任务回取 JudgeInput 发生在异步消费之后，不能仅按服务依赖图认定同一请求发生循环等待。
需要在慢存储和并发自测下分开测量两次读取、连接占用及正式判题的等待时间。

### 3. 消息投递与失租

[提交端](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/persistence/SubmissionMapper.java)和[判题端](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java)
均按租约和 `FOR UPDATE SKIP LOCKED` 认领。[发送策略](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/messaging-support/src/main/java/com/cherryoj/messaging/OutboxStore.java)采用退避，连续失败 20 次后转入间隔 15 分钟的受控重投，每批至多取一条发送死信。
[Worker](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalWorker.java)在续租明确返回失败时中断在途任务，临时续租异常会记录告警并再次核对。

[发件箱回归](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/submission-service/src/test/java/com/cherryoj/submissionservice/messaging/SubmissionOutboxStoreTests.java)覆盖多实例互斥和过期认领，
[Worker 回归](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/test/java/com/cherryoj/judgingservice/formal/FormalWorkerTests.java)覆盖排队取消、运行中取消与槽位回收。消息仍按至少一次投递设计，终态防回退依赖去重和受租约保护的条件更新。

### 4. 公开维护与冻结的数据

[公开题写入](../apps/server/problem-module/src/main/java/com/cherryoj/problem/application/TestDataService.java)在数据变化时先准备已确认的限制组，再锁内复核并一次切换地址与限制组。
[JudgeInput](../contracts/judge-input.schema.json)必带指纹，[正式执行](../apps/server/judging-module/src/main/java/com/cherryoj/judging/formal/FormalAttemptRunner.java)每次取数和采纳结果时都核对。
[回收](../apps/server/problem-module/src/main/java/com/cherryoj/problem/application/TestDataMaintenance.java)至少保留旧目录 24 小时，确认没有未完成提交引用后才可删除。依据见[测试数据协议](../docs/protocols/testdata.md)。

[故障恢复用例](../scripts/e2e.py)覆盖排队期间换数据，[同版恢复演练](https://github.com/charon2121/cherry-oj/actions/runs/51039165166)核对恢复前后新旧指纹。
[题目无版本](../docs/product.md#41-problem)是已确认规则。保留历史提交证据和保护在途任务不承诺永久保存旧题面与所有文件，也未承诺任意历史重判。

### 5. 测试数据加载与来源

[判题流程](../apps/judge-engine/judge/flow/flow.go)先核对元数据，编译成功后再加载文件。按指纹复用[缓存](../apps/judge-engine/judge/testcase/cache.go)，合并并发加载并保护在用副本。
本地命中仍核对源文件，HTTP 命中可复用已有文件。[来源读取](../apps/judge-engine/judge/testcase/source.go)复用 HTTP 连接池、拒绝重定向并禁止跟随末级文件符号链接。
[缓存测试](../apps/judge-engine/judge/testcase/cache_test.go)和[编译失败回归](../apps/judge-engine/judge/flow/flow_test.go)覆盖这些行为。

仍有两项边界。较大的输入仍经[引用上传](../apps/judge-engine/judge/flow/testcase.go)、[执行目录写入](../apps/judge-engine/execution/backend/request.go)和沙箱工作区准备，冷、热缓存的读写量需分别测量。
[节点注册地址校验](../apps/server/judging-module/src/main/java/com/cherryoj/judging/application/JudgeNodeRegistry.java)与文件来源的格式校验未限定所有可访问的宿主目录与远端目标。
跨主机部署前需核对受信数据来源、节点身份与网络边界。原报告没有提供实际越权读取的证据。

### 6. 过载与执行容量

[Go 判题入口](../apps/judge-engine/judge/judge.go)按整份请求占用名额，自测另设上限。编译与测试点仍共用执行池。
[编排](../apps/judge-engine/judge/flow/flow.go)传递不可用错误，在测试点之间检查取消。[HTTP 入口](../apps/judge-engine/judge/api/judge.go)对过载返回 503。
[引擎](../apps/judge-engine/execution/engine.go)和[原生后端](../apps/judge-engine/execution/backend/executor.go)已支持 1–256 个执行槽位。

[准入测试](../apps/judge-engine/judge/service_test.go)、[HTTP 测试](../apps/judge-engine/judge/api/server_test.go)和[编排测试](../apps/judge-engine/judge/flow/flow_test.go)覆盖自测配额、503 和中断。
该范围说明配置边界，实际可用并发取决于主机资源。正式任务重试耗尽仍可能以平台错误结束。

### 7. 执行器计量与判定

[执行器](../apps/sandbox/src/supervise.c)在进入用户执行组之前准备输入，[内存限额](../apps/sandbox/src/cgroup.c)按系统页大小向上对齐并校验读回。
[原生回归](../apps/sandbox/tests/run_tests.py)包含不对齐限额和低内存大输入。公开数据中标准答案的 1 MiB 上限已在[测试数据协议](../docs/protocols/testdata.md)明确，
[Java 堆限制与整组计量](../docs/protocols/languages.md)也有明确约定。没有实测依据认定临界负载会随机产生 RE 或 MLE。

[空白比对测试](../apps/judge-engine/judge/checker/checker_test.go)验证相同 token 之间换行和空格的差异在宽松模式判 AC、严格模式判 PE，符合[判题协议](../docs/protocols/judge-api.md)。
旧审计引用的逐行去尾空格描述不适用。输出仍需经执行器暂存与 [Go 交付](../apps/judge-engine/execution/backend/delivery.go)，应实测大输出并发下的内存与 I/O 成本。原先的固定复制次数没有运行时测量支持。

### 8. 契约与边界校验

审计时的[传输限额](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/http-support/src/main/java/com/cherryoj/http/ExecutionJsonLimits.java)按不同报文的原文上限和 JSON 转义计算。
当时的[冻结输入测试](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/test/java/com/cherryoj/judgingservice/formal/HttpJudgeInputClientTests.java)覆盖 CORE 两个文件全部需要转义的情形。
单体内直接传递冻结输入。当前[自测和提交入口](../apps/server/cherry-server/src/main/java/com/cherryoj/server/web/ExecutionBodyLimit.java)在解码前限制请求正文，[边界测试](../apps/server/cherry-server/src/test/java/com/cherryoj/server/web/ExecutionBodyLimitTests.java)覆盖未声明长度时的临界值和超限拒绝。
[判定词表](../contracts/verdict.json)驱动各端生成，[契约测试](../scripts/contracts_test.py)核对正式判定和标定包含 PE、OLE，排除仅用于自测的 RAN。

[题包解析](../apps/web/src/features/problems/api/problem-package-api.ts)已绑定生成类型。
[题目 API](../apps/web/src/features/problems/api/problems-api.ts)在手写 Zod 校验后仍用 `as PublishCheck` 断言返回类型，[出题任务](../apps/web/src/features/problems/api/authoring-api.ts)仍组合手写运行时规则。
生成检查能发现已覆盖字段漂移，不能保证所有运行时解析器与契约双向等价。待补的证据是所有关键响应的合法边界、可选字段和错误样本。

### 9. 管理身份与登录

[管理读写入口](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/AdminGatewayAccess.java)强制重新核验会话，管理写入还核对页面所属账号。
[登录限流](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/LoginRateLimiter.java)分别按 IP 及 IP 与账号的组合计数，支持 Redis 与显式受信代理。
[登录与改密](../apps/server/account-module/src/main/java/com/cherryoj/account/application/AuthenticationService.java)在锁外计算密码摘要，锁内重新核对。

[会话](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/gateway-service/src/test/java/com/cherryoj/gatewayservice/auth/GatewayAuthenticationServiceTests.java)、[限流](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/gateway-service/src/test/java/com/cherryoj/gatewayservice/auth/LoginRateLimiterTests.java)和[密码处理](../apps/server/account-module/src/test/java/com/cherryoj/account/application/AuthenticationServiceTests.java)均有针对性用例。
普通会话缓存和[当时的服务令牌时效](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/docs/protocols/service-identity.md)是不同的机制，不能相加为浏览器管理权限保留时长。
公网前仍需核对实际代理配置与 Redis 故障时各实例本地计数的效果。

### 10. 作答与出题的恢复行为

- **编辑状态已保护。** [作答页](../apps/web/src/features/problems/components/problem-detail-page.tsx)在同一账号、题目内保留上次就绪语言，暂停编辑和执行，恢复后继续使用原草稿。
  [浏览器回归](../apps/web/e2e/submission-history.spec.ts)覆盖语言下线、恢复和存储失败。
- **关闭页面后，草稿副本仍会累积。** 先用 [CodeDraftController](../apps/web/src/features/problems/lib/code-draft.ts)和内存存储复现，再在同一浏览器、账号、题目和语言下重复打开作答页、核对上次内容、编辑、等保存成功后关闭。第 1、5、10、20 次关闭后，另开页面查到的副本分别为 1、5、10、20 份，最新副本分别引用 0、4、9、19 个旧版本。最新内容均能正确恢复。
  [提交面板](../apps/web/src/features/submissions/submission-panel.tsx)若写不下恢复记录会提示并停止发送。本次没有耗尽真实配额，也未发现草稿丢失。[跨页恢复](../docs/frontend.md#44-代码草稿)依赖副本，清理时需保护仍在编辑的分支和有冲突的内容。
- **提交查询的连续失败计数未累积。** 本机用项目安装的 TanStack Query，对同一 `QueryObserver` 设置 `retry: false`，连续 5 次独立 `refetch` 均失败，每次完成后的 `failureCount` 均为 1。
  Chromium 在作答页按提交编号查询同一结果，连续 4 次模拟 HTTP 503，第 5 次返回终态并正确展示。未加速浏览器时钟，实测相邻请求间隔依次为 4013、4018、4012、4007 毫秒，未延长到公式预期的 8 秒和 15 秒。终态及 401、403、404 已有停查条件。
- **出题查询仍有两个定时器。** [工作台](../apps/web/src/features/problems/components/admin-problem-workbench.tsx)在出题面板有活动任务时每 1.5 秒查询列表，
  [详情](../apps/web/src/features/problems/components/problem-authoring-dialog.tsx)打开任务视图且所选任务活跃时每秒查询详情。两者查询不同资源。保留旧活动状态时，间隔判断没有单独检查查询错误，持续失败后的请求量仍需实测。

## 补充专题复核

### 节点部署

原报告的 7 项部署观察按当前[安装说明](../deploy/sandbox-linux/install/README.md)和[布局协议](../docs/protocols/install-layout.md)核对。
它们描述安装器能力和运行边界，不能推断每台主机的实际配置。

| 编号 | 当前事实与边界 |
|---|---|
| 1 | [升级工具](../deploy/sandbox-linux/install/manage.py)要求账号与并发数保持一致，切换时停止原服务。未证明有负载时可无中断升级。 |
| 2 | [服务单元](../deploy/sandbox-linux/systemd/cherry-sandbox-judge.service)为 `Restart=no`，首次安装默认不启用自启动。整机重启自恢复仍需单独验证。 |
| 3 | 服务单元限制回环通信。节点控制令牌与业务服务的调用令牌各有用途，跨主机身份和传输边界未验收。 |
| 4 | [启动检查](../deploy/sandbox-linux/install/judge-start.py)和[发布复制](../deploy/sandbox-linux/install/node.py)仍按完整发布操作，启动和升级耗时需要实测。 |
| 5 | 本地读取要求路径一致。已支持 HTTP(S) 和按指纹缓存，受保护的跨机分发仍需验证，见第 5 项。 |
| 6 | [服务资源组](../deploy/sandbox-linux/systemd/cherry-sandbox.slice)没有整机总内存保护值。单任务限额、派发名额不能代替主机容量测量与[监控](../docs/logging.md)。 |
| 7 | 节点切换中断停在 `switching` 时需要人工核查。应用与数据恢复演练没有覆盖这个场景。 |

[开发 Compose](../scripts/compose.judge.yaml) 使用 `devhost`，只适合可信代码。此前的容器化构想没有原生隔离等效性证据，不能作为不可信代码的部署指引。

### Java 编码规范

下表仅复核原报告点名的实现。依据见 [Java 规范](../docs/coding-standards/languages/java.md)、[Spring 规范](../docs/coding-standards/frameworks/spring.md)和[日志约定](../docs/logging.md)。
静态风险和已经发生的运行时错误分别判断。

| 编号 | 复核结果 |
|---|---|
| 1 中断与异常 | [AuthoringExecutor](../apps/server/problem-module/src/main/java/com/cherryoj/problem/application/AuthoringExecutor.java)已记录清理失败。中断转任务失败后未恢复线程标志，[令牌异常](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/identity-token-support/src/main/java/com/cherryoj/identity/token/CallTokenException.java)仍只接收原因码与消息。 |
| 2 SQL | [提交映射](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/persistence/SubmissionMapper.java)的发件箱排序已用事件 ID 兜底，`judge_input` 和 `submission_request` 插入仍省略列名。[任务认领](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java)仍只按创建时间排序。 |
| 3 HTTP | [限长读取](../apps/server/common/src/main/java/com/cherryoj/http/LimitedHttpBody.java)已复用并限制总等待。[判题服务客户端](../apps/server/judging-module/src/main/java/com/cherryoj/judging/config/CoreConfig.java)未显式配置独立连接超时。不能由此推断所有调用均无限等待。 |
| 4 参数校验 | [提交服务](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/api/SubmissionExceptionHandler.java)内部校验仍有 400 映射。[用户管理目标 ID](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/user-service/src/main/java/com/cherryoj/userservice/api/AdminUserController.java)仅校验长度与字符集。公开状态码遵守各接口契约，旧报告推断的数据库错误未实测。 |
| 5 敏感字段 | [会话状态](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/AuthSessionState.java)、[用户记录](../apps/server/account-module/src/main/java/com/cherryoj/account/domain/UserAccount.java)等仍使用默认字符串表示，应避免整体写日志。未发现据此确认实际泄漏的证据。 |
| 6 日志 | 失租和对账已有告警，[会话测试](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/gateway-service/src/test/java/com/cherryoj/gatewayservice/auth/GatewayAuthenticationServiceTests.java)区分信任拒绝与业务错误。[自测服务](../apps/server/judging-module/src/main/java/com/cherryoj/judging/trial/CustomRunService.java)仍动态取 Logger，尚未验证所有服务的结构化日志字段是否齐全。 |
| 7 类型风格 | [CallToken.Verified](https://github.com/charon2121/cherry-oj/blob/fffe551d53ebace2e8b16ef7ff5681c536fc228c/apps/server/identity-token-support/src/main/java/com/cherryoj/identity/token/CallToken.java)保留 `Optional` 字段。部分内联全限定名、局部类型可读性仍需代码评审。 |
| 8 时间与摘要 | [UTF-8 摘要](../apps/server/common/src/main/java/com/cherryoj/text/Utf8.java)已有共享实现。部分路径仍直接读系统时钟。自测绝对期限使用毫秒符合[自测协议](../docs/protocols/custom-run.md)，与运行预算使用纳秒并存有明确依据。 |
| 9 堆内聚合 | 出题任务 ZIP 和[判题结果](../apps/server/judging-module/src/main/java/com/cherryoj/judging/judge/HttpJudgeGateway.java)仍限长聚合，上限分别为 9 MiB、96 MiB。上限不能当作日常实际内存占用。 |
| 10 工具边界 | [请求体读取](../apps/server/cherry-server/src/main/java/com/cherryoj/server/web/LimitedRequestBody.java)已检查非法限额和加一溢出。Redis 降级为本地计数后，仍可能因键数量超过阈值而重复遍历窗口。 |
