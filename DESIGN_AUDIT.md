# Cherry OJ 架构与系统设计审计

审计日期：2026 年 12 月 9 日。基线提交：`f4e1ed58`。

本文记录基于静态源码、协议契约与架构文档对照审查发现的 **10 项系统设计问题**，覆盖分布式调度、微服务耦合、异步一致性、领域建模、判题引擎、底层沙箱、跨语言契约、安全边界与前端可靠性。

> **证据说明**：本文各项结论均来自源码与契约静态审查（均附具体文件与行号），尚未在生产或高压隔离环境中逐项做运行时压测复现；后续整改如涉及跨进程协议、业务规则或契约字段变更，须按 [AGENTS.md](./AGENTS.md) 履行审核确认流程。

---

## 总览

| 编号 | 维度 | 问题摘要 | 主要涉及模块 |
| --- | --- | --- | --- |
| 1 | 分布式调度 / 高可用 | 判题节点路由退化为固定单点，横向扩容与故障转移失效 | `judging-service` |
| 2 | 微服务边界 / 弹性 | 同步跨服务扇出耦合、195s 长阻塞 Servlet 线程与反向回调环路 | `submission-service` / `judging-service` / `problem-service` |
| 3 | 异步消息 / 一致性 | Outbox 无法多副本扩展且存在队头阻塞，Worker 租约丢失不中断在途判题 | `submission-service` / `judging-service` |
| 4 | 领域建模 / 一致性 | 题目无版本与非冻结测试数据导致线上不可提交窗口及「旧限制跑新数据」 | `problem-service` / `submission-service` / `judging-service` / `web` |
| 5 | 判题引擎 / 性能与安全 | 测试数据无本地缓存、编译前全量拷贝引发 4 次写放大，且缺乏路径与 SSRF 防护 | `judge-engine` / `sandbox` / `judging-service` |
| 6 | 判题引擎 / 背压与调度 | 执行层扁平并发池无隔离、队满错判为 HTTP 200 + `VerdictSE`，并发上限硬编码冲突 | `judge-engine` |
| 7 | 底层隔离 / 执行器协议 | tmpfs 污染 cgroup 内存、`memory.max` 页对齐陷阱、1 MiB 输出天花板与 Java 内存抖动 | `sandbox` / `judge-engine` |
| 8 | 契约工程 / 可维护性 | 「契约唯一真源」在实现层失守，已出现跨服务大小限额截断与跨端枚举漂移 | `contracts` / `server` / `web` |
| 9 | 安全架构 / 认证限流 | 30s 会话缓存叠加 90s 令牌窗口、单机/代理盲区限流与 `FOR UPDATE` 行锁内慢哈希 | `gateway-service` / `user-service` / `identity-token-support` |
| 10 | 前端工程 / 可靠性 | `localStorage` 死草稿泄漏反向阻断提交、轮询退避失效与瞬态错误卸载编辑器 | `web` |

---

## 详细问题记录

### 1. 判题节点调度退化为固定单点，横向扩容与故障转移失效

- **代码证据**
  - [`JudgeNodeRepository.java#L43-L50`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/persistence/JudgeNodeRepository.java#L43-L50)（固定 `ORDER BY n.node_id`）
  - [`FormalAttemptRunner.java#L73-L77`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalAttemptRunner.java#L73-L77)（`online.getFirst().endpoint()`）
  - [`CustomRunService.java#L51-L137`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/trial/CustomRunService.java#L51-L137)（JVM 进程内 `Semaphore(1)` + `online.getFirst()`）
  - [`CalibrationService.java#L259-L263`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/CalibrationService.java#L259-L263)（`online.getFirst()`）
  - [`JudgeNodeRegistry.java#L39-L54`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/JudgeNodeRegistry.java#L39-L54) 与 [`JudgeNodeRepository.java#L17-L19`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/persistence/JudgeNodeRepository.java#L17-L19)（每次心跳抢占全局单行排他锁 `judge_node_registry_lock`）
- **机制分析**
  1. `JudgeNodeRepository.online()` 固定按 `node_id` 字典序返回在线节点，正式判题、自测与标定三处调用方均直接取 `online.getFirst()`，导致多节点横向扩容完全失效。
  2. 若字典序最小的节点心跳进程正常（租约未过期）但判题链路异常（例如磁盘满、沙箱异常、持续返回 500 或 `SE`），`FormalAttemptRunner` 的最多 3 次重试每次仍命中同一故障节点，最终耗尽重试变为 `DONE + SE`。
  3. `CustomRunService` 仅在 JVM 进程内使用 `Semaphore(1)` 限流（单实例 1 并发瓶颈，多实例下失效），且将自测流量同样打向 `online.getFirst()`，与正式判题争抢同一判题机资源。
- **风险与文档对照**
  - 与 [`docs/architecture.md#L155-L156`](docs/architecture.md#L155-L156) 承诺的「任选一个在线节点」及第 463 行「自定义测试需要独立限流和更短超时，不能挤占正式判题 Worker」存在偏差。
  - 单节点软故障即可引发全平台判题大面积 `SE`，增加节点无法提升系统吞吐。
- **改进方向**
  - 引入轮询/随机/最少在途任务数的节点选择器，重试时记录并避开本任务已失败的 `nodeId`（或引入节点级健康熔断）。
  - 为自测与正式判题提供节点分组或独立配额隔离，并将心跳锁粒度收窄至单节点行锁。

---

### 2. 同步跨服务扇出耦合与 195s 长阻塞，叠加反向回调环路风险

- **代码证据**
  - 正式提交与自测前置调用：[`SubmissionService.java#L61-L65`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java#L61-L65)、[`HttpSubmissionPrerequisites.java#L45-L90`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/integration/HttpSubmissionPrerequisites.java#L45-L90)
  - 二次调用 `problem-service`：[`ExecutionProfileService.java#L37-L73`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/ExecutionProfileService.java#L37-L73)
  - 事务内磁盘 I/O：[`ProblemJudgeSnapshotService.java#L26-L44`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/ProblemJudgeSnapshotService.java#L26-L44)、[`TestDataService.java#L276-L285`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/TestDataService.java#L276-L285)
  - 195s 同步阻塞 Servlet 线程：[`CustomRunController.java#L25-L151`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/trial/CustomRunController.java#L25-L151)、[`CustomRunService.java#L80-L124`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/trial/CustomRunService.java#L80-L124)
- **机制分析**
  1. 每次正式提交或自测，请求同步走 `gateway → submission → problem` 与 `submission → judging → problem`，导致 `problem-service` 被同步调用两次且两次均执行磁盘读取 `testdata.json`；其中 `ProblemJudgeSnapshotService.resolve()` 在 `@Transactional(readOnly = true, isolation = REPEATABLE_READ)` 事务内做文件 I/O，慢磁盘会直接拉长数据库连接持有时间。
  2. `/api/custom-runs` 与 `/api/submissions`、`/internal/judging/judge-inputs/{id}` 共用默认 Tomcat 线程池，自测请求直接在 Servlet 线程内阻塞 `future.get()` 最长 **195 秒**，且无舱壁隔离或熔断器。
  3. 存在运行时同步回调环路：`submission-service` 同步依赖 `judging-service`（`execution-profile` / `trials`），而 `judging-service` 正式判题 Worker 反向同步回调 `submission-service`（`GetJudgeInput`）。
- **风险与影响**
  - 高峰期自测并发或 `problem-service` 抖动极易占满 `submission-service` Tomcat 线程池，进而阻断正式判题拉取 `JudgeInput`，演变为级联雪崩。
- **改进方向**
  - 将自测接口改为异步 Servlet / 独立受控执行池，与正式提交及内部 `GetJudgeInput` 接口做线程池舱壁隔离。
  - 将 `testdata.json` 磁盘读取移出数据库事务，并消除一次请求中对 `problem-service` 的重复读取。

---

### 3. Outbox 无法安全多副本扩展且存在队头阻塞，Worker 租约丢失不中断在途判题

- **代码证据**
  - Outbox 无锁查询与固定退避：[`SubmissionMapper.java#L84-L93`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/persistence/SubmissionMapper.java#L84-L93)、[`SubmissionMessaging.java#L40-L56`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionMessaging.java#L40-L56)
  - `judging-service` Outbox：[`FormalTaskStore.java#L197-L213`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java#L197-L213)、[`FormalMessaging.java#L86-L103`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalMessaging.java#L86-L103)
  - 租约续期未处理失败：[`FormalWorker.java#L31-L55`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalWorker.java#L31-L55)
- **机制分析**
  1. `submission-service` 与 `judging-service` 的 Outbox 中继轮询均为普通 `SELECT ... WHERE published=FALSE AND next_attempt_at<=UTC_TIMESTAMP(6) ORDER BY created_at LIMIT 50`，既无 `FOR UPDATE SKIP LOCKED` 也无实例认领字段。水平扩展为 N 副本时，所有实例每秒重复拉取同一批事件并发向 Kafka 投递 N 次。
  2. 投递失败仅固定延迟 5 秒（`plusSeconds(5)`），没有指数退避、重试上限或死信转移机制。一旦出现 50 条永久不可发事件（如超 broker 单消息限制），会按 `created_at` 排序永久霸占 `LIMIT 50`，彻底饿死后续所有新事件。
  3. `FormalWorker.poll()` 调用 `store.renew(task, ...)` 时丢弃了 `boolean` 返回值，未记录也未取消对应的在途 `Future`。一旦租约因 GC 或网络抖动过期被另一 Worker 接管，原 Worker 仍会等待 Go judge 跑完整个提交（可能耗时数分钟）才在落库时丢弃结果。
- **风险与影响**
  - Outbox 生产端无法安全多副本水平扩展；单批坏消息可锁死整条异步判题链路；租约切换期间造成判题机算力双重空耗。
- **改进方向**
  - Outbox 认领改用 `FOR UPDATE SKIP LOCKED`（或租约认领列），增加指数退避与最大重试死信状态。
  - `FormalWorker` 持有在途任务 `Future`，当 `renew()` 返回 `false` 时立即 `cancel(true)` 并中止下游 HTTP 调用。

---

### 4. 题目无版本与非冻结测试数据的领域撕裂：线上改数据制造不可提交窗口，在途提交用旧限制跑新数据

- **代码证据**
  - 产品规则与前端行为：[`docs/product.md#L128-L129`](docs/product.md#L128-L129)、[`docs/product.md#L222-L224`](docs/product.md#L222-L224)、[`problem-detail-page.tsx#L119-L122`](apps/web/src/features/problems/components/problem-detail-page.tsx#L119-L122)、[`problem-detail-page.tsx#L442-L456`](apps/web/src/features/problems/components/problem-detail-page.tsx#L442-L456)
  - 非冻结测试数据与缺少指纹校验：[`contracts/judge-input.schema.json#L5`](contracts/judge-input.schema.json#L5)、[`SubmissionService.java#L87-L101`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java#L87-L101)、[`FormalAttemptRunner.java#L54-L95`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalAttemptRunner.java#L54-L95)（对照 [`CalibrationService.java#L108-L112`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/CalibrationService.java#L108-L112)）
- **机制分析**
  1. **线上维护制造不可提交真空期**：题目只有一份当前测试数据，缺乏 Staging 预标定与原子切换能力。管理员对已公开题做任何测试数据在线编辑或 ZIP 替换，`testData.digest` 立即变化并使该题**所有语言的 `BASE` 与 `OVERRIDE` 标定瞬间失效**；10 秒内前端 `readyLanguagesQuery` 轮询变空，直接卸载在答学生的编辑工作台。
  2. **在途提交「旧限制跑新数据」且缺失结果指纹断言**：`JudgeInput` 冻结了基于旧数据 `D1` 标定的绝对限制 `L1`，却不冻结测试数据地址。若提交排队或重试期间数据替换为 `D2`，`FormalAttemptRunner` 会把新数据 `D2` 与过期限制 `L1` 组合送判，且落库时未像 `CalibrationService` 那样校验 `result.testDataDigest().equals(data.digest())`。
  3. **长期审计与重判断层**：无版本化叠加非冻结数据，使历史提交只留存无法还原文件内容的 `testDataDigest` 哈希，难以追溯历史题意或按版本复现/重判。
- **风险与影响**
  - 已公开题的日常勘误变成破坏性中断操作；数据替换窗口内的排队/重试提交可能出现不公平的 TLE/MLE 或不可复现结果。
- **改进方向**
  - 为公开题测试数据维护引入「暂存新数据 → 预标定通过 → 原子切换数据与标定」发布流。
  - 在 `JudgeInput` 中记录 `testDataDigest`（或在旧数据 24 小时保留窗口内按原地址判题），并在 `FormalAttemptRunner` 落库前强校验返回指纹一致性。

---

### 5. Go Judge 测试数据无本地缓存、编译前全量拷贝引发 4 次写放大，且缺乏路径与 SSRF 防护

- **代码证据**
  - 无缓存与编译前全量加载：[`load.go#L55-L189`](apps/judge-engine/judge/testcase/load.go#L55-L189)、[`flow.go#L80-L106`](apps/judge-engine/judge/flow/flow.go#L80-L106)
  - 4 次全量写放大链路：[`testcase.go#L79-L108`](apps/judge-engine/judge/flow/testcase.go#L79-L108)、[`request.go#L62-L68`](apps/judge-engine/execution/backend/request.go#L62-L68)、[`child.c#L204-L217`](apps/sandbox/src/child.c#L204-L217)
  - 无白名单/无 SSRF 防护：[`source.go#L24-L95`](apps/judge-engine/judge/testcase/source.go#L24-L95)、[`JudgeNodeRegistry.java#L82-L95`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/JudgeNodeRegistry.java#L82-L95)、[`JudgeNodeSecurityConfig.java#L34-L41`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/config/JudgeNodeSecurityConfig.java#L34-L41)
- **机制分析**
  1. 尽管 [`docs/protocols/testdata.md#L114-L115`](docs/protocols/testdata.md#L114-L115) 明确允许按 `digest` 复用本地副本，实际 `testcase.Load()` 每次判题都新建 `WorkRoot/run-*`，单线程串行全量拷贝/下载所有 `.in`/`.out` 并重算 SHA-256，结束后 `os.RemoveAll` 全删；且 `flow.go:99` 在**编译之前**就加载测试数据（即使 CE 也会触发全量拉取）。
  2. 大于 256 KiB 的 `.in` 文件会经历 4 次完整拷贝：源地址 → `WorkRoot/run-*` → `exec.Upload`（store）→ `spool`（`box/N/stdin`）→ sandbox `init` 写入 `/work/.stdin` tmpfs。
  3. `localSource` 无允许根目录白名单与 `O_NOFOLLOW`；`httpSource` 无主机/网段白名单、未禁 HTTP 30x 重定向且每次新建 `&http.Client` 无法复用连接池。控制面 `JudgeNodeRegistry.validateEndpoint` 同样仅校验 `http/https` + 非空 host，叠加全集群共用单一静态 `CHERRY_JUDGE_CONTROL_TOKEN`。
- **风险与影响**
  - 高并发提交大测试集题目（默认上限 1 GiB / 1000 点）会迅速打满磁盘 I/O 与网卡带宽。
  - 上游参数或共享节点令牌一旦泄露，可触发内网 SSRF（含 302 跳转与云元数据探测）或本地文件探测。
- **改进方向**
  - 按 `digest` 建立本地只读内容寻址 LRU 缓存，并将数据加载推迟到编译成功之后；复用全局 `http.Client`。
  - 对 `localSource` 强制配置根目录白名单 + `O_NOFOLLOW`；对 `httpSource` 与节点 `endpoint` 实施允许列表、禁用重定向与私网/环回 IP 拦截。

---

### 6. 执行层扁平并发池无隔离、队满错判为 HTTP 200 + `VerdictSE`，且并发上限硬编码冲突

- **代码证据**
  - 无入口限流与单一扁平池：[`judge.go#L17-L33`](apps/judge-engine/judge/api/judge.go#L17-L33)、[`pool.go#L41-L136`](apps/judge-engine/execution/pool/pool.go#L41-L136)
  - `ErrBusy` 被吞并转为 `VerdictSE`：[`compile.go#L18-L28`](apps/judge-engine/judge/flow/compile.go#L18-L28)、[`testcase.go#L28-L51`](apps/judge-engine/judge/flow/testcase.go#L28-L51)
  - 取消不中断与硬编码上限 4：[`flow.go#L68-L77`](apps/judge-engine/judge/flow/flow.go#L68-L77)、[`engine.go#L101-L104`](apps/judge-engine/execution/engine.go#L101-L104)、[`executor.go#L58-L61`](apps/judge-engine/execution/backend/executor.go#L58-L61)
- **机制分析**
  1. `POST /judge` 无入口并发限流，编译、正式判题单点、自测（`mode=trial`）全部竞争同一个 `pool.Pool`（默认 `Parallelism=1, QueueSize=8`）。队满时 `pool.admit()` 返回 `ErrBusy`（实现了 `Unavailable() bool`），但 `flow/compile.go` 与 `flow/testcase.go` 未识别该过载错误，直接转为 `VerdictSE`，由 `api/judge.go` 返回 **HTTP 200**。
  2. 正式提交的每个测试点均重新入队，已运行到中途的提交若遇突发流量或自测洪峰占满队列，会突然因 `ErrBusy` 整题变 `SE`。
  3. `flow.go` 的测试点循环未检查 `ctx.Err()`，上游超时断开后仍会遍历剩余全部测试点。此外，Linux 后端硬编码 `Parallelism <= 4`，与 [`docs/protocols/sandbox-executor.md#L64`](docs/protocols/sandbox-executor.md#L64) 及 [`sandbox.h#L68`](apps/sandbox/src/sandbox.h#L68) 设计的 `1–256` 槽位上限直接矛盾。
- **风险与影响**
  - 流量高峰下正常提交被误判为永久性 `SE`，无法触发上游 HTTP 503 背压与重试；多核高配判题机被硬锁在最多 4 并发，算力严重闲置。
- **改进方向**
  - 显式识别 `Unavailable()` / `ErrBusy` 并返回 HTTP 503（而非 HTTP 200 + `SE`）；按任务类型（正式判题 / 编译 / 自测）拆分配额或队列。
  - 在测试点循环入口检查 `ctx.Err()` 并及时中止；解除 Linux 后端并发上限为 4 的硬编码限制。

---

### 7. Sandbox 内存计量与输出边界的底层缺陷：tmpfs 污染 cgroup 内存、`memory.max` 页对齐陷阱与 1 MiB 输出天花板

- **代码证据**
  - tmpfs 写入计入执行 cgroup：[`supervise.c#L275-L283`](apps/sandbox/src/supervise.c#L275-L283)、[`child.c#L181-L218`](apps/sandbox/src/child.c#L181-L218)
  - `memory.max` 未页对齐导致的严格比对失败：[`cgroup.c#L129-L148`](apps/sandbox/src/cgroup.c#L129-L148)、[`request.go#L35-L65`](apps/judge-engine/execution/runner/request.go#L35-L65)
  - `stdout` 1 MiB 上限与 4 次全量拷贝：[`sandbox.h#L40`](apps/sandbox/src/sandbox.h#L40)、[`supervise.c#L213-L260`](apps/sandbox/src/supervise.c#L213-L260)、[`delivery.go#L13-L37`](apps/judge-engine/execution/backend/delivery.go#L13-L37)、[`result.go#L35-L39`](apps/judge-engine/judge/flow/result.go#L35-L39)
  - Java `-Xmx` 与 Checker 语义偏差：[`languages.go#L31-L42`](apps/judge-engine/judge/language/languages.go#L31-L42)、[`defaults.go#L35`](apps/judge-engine/judge/config/defaults.go#L35)、[`checker.go#L32-L75`](apps/judge-engine/judge/checker/checker.go#L32-L75)（对照 [`docs/engine.md#L379`](docs/engine.md#L379)）
- **机制分析**
  1. **tmpfs 污染用户内存配额**：`supervise.c` 通过 `CLONE_INTO_CGROUP` 将 `init` 直接放进已配置 `memory.max` 的 `jobs/box-N` cgroup，随后 `init` 将编译产物（最大 64 MiB）与 `.stdin` 写入 `/work` tmpfs。cgroup v2 将 tmpfs 页直接计入 `memory.current` 和 `memory.peak`，导致内存上报值恒定叠加输入大小，低内存大输入题甚至在 `execve` 前就触发 cgroup OOM（虚假 MLE/SE）。
  2. **`memory.max` 页对齐陷阱**：`cgroup.c` 写入 `memory.max` 后立即读回并执行严格 `strcmp`，但 Go 侧未将 `memoryBytes` 对齐到 Linux `PAGE_SIZE`（4096）。非 4096 倍数经内核自动对齐后必然读回不等，返回 `EINVAL` 拒绝执行。
  3. **1 MiB 输出天花板与 4 次全量拷贝**：`MAX_STREAM_BYTES` 硬限 1 MiB，大输出竞赛题必然触发 OLE；且用户输出经 C 堆 `malloc` → 磁盘文件 → Go `os.ReadFile` → `string` 经历 4 次全量拷贝，抵消了流式 Checker 的设计。
  4. **Java 内存抖动与 Checker 语义偏差**：Java `-Xmx` 被设为 100% cgroup 内存（未扣减 Metaspace/CodeCache/tmpfs），边界处会在 RE 与 MLE 间随机抖动；此外默认 `StrictWhitespace: false` 执行的是跨行 token 比对（将 `"1 2"` 与 `"1\n2"` 判为 AC），与 [`docs/engine.md#L379`](docs/engine.md#L379) 声明的「逐行去掉行尾空格」不符，且 Checker 写死不支持 SPJ / 浮点误差。
- **改进方向**
  - 在迁入用户 cgroup 前完成输入准备（或只读 bind-mount 输入文件），避免输入占用户内存配额。
  - 在写入 `memory.max` 前按 4096 字节对齐（或按页对齐值校验读回）；改为文件描述符/流式文件移交输出给 Checker 并放宽输出上限；为 JVM `-Xmx` 预留非堆余量；对齐默认空白比对策略并为 Checker 预留扩展点。

---

### 8. 「契约是唯一真源」在实现层失守：已出现跨服务大小限额截断与跨端枚举漂移

- **代码证据**
  - 上下游响应上限漂移：[`HttpSubmissionPrerequisites.java#L104`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/integration/HttpSubmissionPrerequisites.java#L104)（4 MiB）vs [`HttpJudgeInputClient.java#L39-L44`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/HttpJudgeInputClient.java#L39-L44)（2 MiB）
  - 契约枚举漂移：[`contracts/verdict.json#L7`](contracts/verdict.json#L7)（10 种，含 `PE`/`OLE`）vs [`contracts/web-api.openapi.json#L4725-L4734`](contracts/web-api.openapi.json#L4725-L4734)（`JudgeVerdict` 仅 7 种，漏 `PE`/`OLE`）
  - 后端多处硬编码枚举：[`SubmissionController.java#L54`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/controller/SubmissionController.java#L54)、[`SubmissionService.java#L162`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java#L162)、[`FormalResultMapper.java#L16`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalResultMapper.java#L16)
  - 前端手写 Zod 绕过契约绑定：[`openapi-ts.config.mjs#L1-L8`](apps/web/openapi-ts.config.mjs#L1-L8)、[`authoring-api.ts#L23-L149`](apps/web/src/features/problems/api/authoring-api.ts#L23-L149)、[`problems-api.ts#L154-L187`](apps/web/src/features/problems/api/problems-api.ts#L154-L187)、[`problem-package-api.ts#L19-L34`](apps/web/src/features/problems/api/problem-package-api.ts#L19-L34)
- **机制分析**
  1. **上下游限额真实漂移**：`submission-service` 允许 `ProblemJudgeSnapshot` 达 4 MiB 并将其与用户源码冻结进体积更大的 `JudgeInput`，但 `judging-service` 拉取 `JudgeInput` 时硬编码响应上限为 2 MiB，导致大体积 CORE 驱动代码提交可成功入库却在判题拉取阶段必然失败（3 次重试后永久 `DONE + SE`）。
  2. **契约与前端运行时校验脱节**：`openapi-ts` 仅生成编译期 TypeScript 类型，前端运行时依赖大量手写 Zod schema，多处关键接口未用 `satisfies z.ZodType<...>` 绑定生成类型或直接使用 `as` 强转；同时 `verdict.json` 与 `web-api.openapi.json` 的枚举集合已经不一致，若标定参考代码触发 `OLE`/`PE` 会直接导致前端运行时抛出契约错误。
- **风险与影响**
  - `generate:api:check` 与单元测试均可全绿通过，但线上特定载荷（大 CORE 驱动代码、特定 verdict、契约字段演进）会触发隐蔽的运行时截断或解析崩溃。
- **改进方向**
  - 统一跨服务请求/响应大小上限与共享枚举的机读真源，并纳入集成契约测试。
  - 前端改为从 OpenAPI 自动生成 Zod schema，或通过静态检查强制所有手写 schema 绑定生成的契约类型。

---

### 9. 认证与安全边界的组合隐患：权限吊销叠加窗口、单机/代理盲区限流与 `FOR UPDATE` 行锁内慢哈希

- **代码证据**
  - 权限吊销叠加窗口：[`GatewayAuthenticationService.java#L19-L70`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/GatewayAuthenticationService.java#L19-L70)（`VALIDATE_AFTER = 30s`）、[`CallToken.java#L25-L113`](apps/server/identity-token-support/src/main/java/com/cherryoj/identity/token/CallToken.java#L25-L113)（60s 有效期 + 30s 时钟偏移，`jti` 无防重放）
  - 单机内存与代理盲区限流：[`LoginRateLimiter.java#L22-L64`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/LoginRateLimiter.java#L22-L64)
  - 行锁内执行慢密码哈希：[`AuthenticationService.java#L85-L100`](apps/server/user-service/src/main/java/com/cherryoj/userservice/application/AuthenticationService.java#L85-L100)
- **机制分析**
  1. 管理员被禁用、降权或改密后，Gateway 在最长 30 秒内仍将其视为有效 `ADMIN`，并可继续为高危管理接口签发有效窗口达 90 秒的调用令牌。
  2. `LoginRateLimiter` 基于单机内存 `ConcurrentHashMap` 并直接取 `exchange.getRequest().getRemoteAddress()` 计数，既未利用已部署的 Redis，也未处理反向代理透传真实客户端 IP。多副本部署下限流阈值被成倍放大；若部署在 Nginx/LB 后且未配置可信代理头，所有用户共享代理 IP，单次 10 回失败即可封禁**全站登录**。
  3. `AuthenticationService` 在事务中先执行 `findByNormalizedUsernameForUpdate()` 持有 InnoDB 行排他锁，再运行 CPU 密集型自适应密码哈希 `passwords.matches(...)`。
- **风险与影响**
  - 高危权限吊销存在 30s–90s 滞留窗口；登录防护在生产反向代理拓扑下易误杀全站；针对热门账号的并发撞库请求会长时间占用行锁与数据库连接，易引发连接池耗尽型 DoS。
- **改进方向**
  - 高危管理写操作强制实时核对会话（或通过 Redis 广播会话/权限吊销事件）。
  - 将登录限流迁至 Redis，并明确可信反向代理 IP 解析策略；将密码哈希校验移出 `FOR UPDATE` 数据库事务。

---

### 10. 前端状态持久化与轮询的可靠性缺陷：死草稿泄漏反向阻断提交、退避失效与瞬态错误卸载编辑器

- **代码证据**
  - `localStorage` 只增不删并阻断提交：[`code-draft.ts#L49-L277`](apps/web/src/features/problems/lib/code-draft.ts#L49-L277)、[`submission-panel.tsx#L183-L189`](apps/web/src/features/submissions/submission-panel.tsx#L183-L189)
  - 退避失效与无熔断轮询：[`submission-panel.tsx#L117-L139`](apps/web/src/features/submissions/submission-panel.tsx#L117-L139)（对照 [`docs/frontend.md#L223-L224`](docs/frontend.md#L223-L224)）、[`problem-authoring-dialog.tsx#L138-L155`](apps/web/src/features/problems/components/problem-authoring-dialog.tsx#L138-L155)
  - 瞬态错误卸载编辑器：[`problem-detail-page.tsx#L119-L122`](apps/web/src/features/problems/components/problem-detail-page.tsx#L119-L122)、[`problem-detail-page.tsx#L442-L456`](apps/web/src/features/problems/components/problem-detail-page.tsx#L442-L456)
- **机制分析**
  1. **死草稿耗尽配额反杀正式提交**：`CodeDraftController` 每次实例化（刷新、切换语言再切回）都会生成新的随机 `writerId` 写入独立 `localStorage` 键，但从未回收已被 `supersedes` 因果覆盖的旧记录，且每次 500ms 防抖保存都会两次全量扫描 `localStorage`。一旦耗尽 ~5 MiB 配额，`SubmissionPanel` 在发送正式提交前强制同步写入 `localStorage` 恢复记录失败，直接中止发送且无清理入口，导致用户无法提交代码。
  2. **轮询退避失效与无熔断轰炸**：`submission-panel.tsx` 配置了 `retry: false`，而 TanStack Query v5 每次 `refetchInterval` 触发新请求都会将 `fetchFailureCount` 重置为 `0`，导致退避公式永远卡在 4 秒（无法按文档退避至 8s/15s）；自动出题弹窗对同一任务并发以 1.0s 和 1.5s 双路轮询，且在 `401/403/404/503` 时保留旧 `RUNNING` 数据无限重试。
  3. **瞬态网络错误卸载整个做题工作台**：10 秒轮询的 `readyLanguagesQuery` 只要发生一次瞬态错误，`readyLanguages` 就被置为 `undefined`，直接命中 `ProblemCode` 早退分支并卸载 `<DraftEditor>`、`<CustomRunWorkbench>` 与 `<SubmissionPanel>`，中止在途自测并清空自定义输入。
- **风险与影响**
  - 长期刷题用户会莫名陷入「无法提交代码」的死锁态；服务端重启或弱网抖动时易引发前端重试风暴，并导致学生正在调试的输入与运行状态丢失。
- **改进方向**
  - 写入草稿时按因果链与 LRU 回收旧 `writerId` 记录，并将提交恢复记录改为非阻断降级（写失败仅提示不拦截提交）。
  - 使用独立连续失败计数器实现真正的指数退避（或迁移至 SSE），在 `401/403/404` 时停止轮询；`readyLanguagesQuery` 瞬态出错时保留上一次有效语言列表并仅做非破坏性提示。

---

## 补充专题：判题节点部署架构评估与 Docker 容器化可行性

基于对 [`deploy/sandbox-linux/install/README.md`](deploy/sandbox-linux/install/README.md)、[`docs/protocols/install-layout.md`](docs/protocols/install-layout.md)、[`cherry-sandbox-judge.service`](deploy/sandbox-linux/systemd/cherry-sandbox-judge.service)、[`judge-start.py`](deploy/sandbox-linux/install/judge-start.py)、[`manage.py`](deploy/sandbox-linux/install/manage.py) 与 [`node_release.py`](deploy/sandbox-linux/install/node_release.py) 的审查，补充记录当前判题节点部署逻辑的改进空间及容器化可行性评估。

### 一、当前原生 Linux 部署的 7 项改进空间

1. **升级缺少优雅排空（Drain），调整并发数需卸载重装**
   - [`cherry-sandbox-judge.service#L15`](deploy/sandbox-linux/systemd/cherry-sandbox-judge.service#L15) 设 `TimeoutStopSec=15s`，升级直接停机可能强杀最长 180s 的在途判题；[`manage.py`](deploy/sandbox-linux/install/manage.py) 限制升级期间账号数（并发数）与 unit 不得变更。
   - **方向**：增加 `drain`（停止续租或上报 `draining` 等在途归零再切换）实现多节点零中断滚动升级，并允许 `upgrade` 安全增量追加 `cherry-payload-N` / `cherry-init-N` 账号。
2. **进程崩溃与宿主机重启后不会自恢复**
   - [`cherry-sandbox-judge.service#L16`](deploy/sandbox-linux/systemd/cherry-sandbox-judge.service#L16) 为 `Restart=no` 且安装默认不 `enable`。
   - **方向**：改为 `Restart=on-failure`（配合 `RestartSec` 与 `StartLimitBurst`），提供显式 `enable/disable` 与重启恢复验证。
3. **跨机通信依赖手工 SSH 隧道、裸 HTTP 与全局静态 Token**
   - [`cherry-sandbox-judge.service#L28-L29`](deploy/sandbox-linux/systemd/cherry-sandbox-judge.service#L28-L29) 固定 `IPAddressAllow=localhost` 且 `/judge` 无应用层鉴权，全集群共用静态 `CHERRY_JUDGE_CONTROL_TOKEN`。
   - **方向**：演进至私网/WireGuard + **mTLS（每节点独立证书）**，为 `/judge` 增加调用方身份验证。
4. **启动串行全量校验与升级全量拷贝所有语言 `rootfs`**
   - [`judge-start.py#L83-L100`](deploy/sandbox-linux/install/judge-start.py#L83-L100) 每次启动单线程重算全部语言 `rootfs` 逐文件 SHA-256；[`node_release.py#L76-L90`](deploy/sandbox-linux/install/node_release.py#L76-L90) 每次升级整份 `copytree` 所有工具链。
   - **方向**：按内容寻址共享只读工具链目录（`/opt/cherry-oj/toolchains/<lang>-<manifestSha>/`）避免重复拷贝；校验改为并行或演进为只读 SquashFS + dm-verity/fs-verity。
5. **跨机多节点受限于测试数据同路径挂载**
   - 本地路径模式要求各节点将 `CHERRY_TEST_DATA_ROOT` 挂载到完全一致的绝对路径。
   - **方向**：补齐受保护 HTTP 测试数据拉取 + 节点本地按 `digest` 只读 LRU 缓存，实现无共享存储依赖的即插即用扩容。
6. **缺少节点级总量安全护栏与运行指标**
   - [`docs/protocols/install-layout.md#L81`](docs/protocols/install-layout.md#L81) 不对 `cherry-sandbox.slice` 设总量上限，极端负载下有宿主机 OOM 风险；节点也不暴露槽位/队列/磁盘等运行指标。
   - **方向**：为 slice 增加可配置的宿主机保底上限（`MemoryHigh`/`MemoryMax`），并暴露轻量健康与 Prometheus 指标。
7. **切换中断恢复未与 `deploy/app` 对齐**
   - `manage.py upgrade` 中断后回执停在 `switching` 并拒绝后续命令，尚未复用 [`docs/protocols/app-release.md`](docs/protocols/app-release.md) 已实现的幂等中断恢复机制。

### 二、真实 Linux 环境使用 Docker 部署判题节点的可行性

- **结论**：**可行，但不能使用现有的 [`compose.yaml`](compose.yaml)（其 `devhost` 后端零隔离）**；需要为容器模式封装独立的入口与配置，并明确安全边界。
- **运行原生 `apps/sandbox` 所需的容器前提**：
  1. **精确权限与 seccomp**：不必开启 `--privileged`，但需授予与原生 unit 一致的 **8 项 Capability**（`SYS_ADMIN`、`SETUID`、`SETGID`、`SETPCAP`、`CHOWN`、`DAC_OVERRIDE`、`MKNOD`、`KILL`），放行 `mount`/`pivot_root`/`clone3`（`seccomp=unconfined` + `apparmor=unconfined` 或定制 profile），且**不能**设 `no-new-privileges:true`（否则 `libexec/sandbox` 的 setuid-root 失效）。
  2. **cgroup v2 私有命名空间**：宿主机启用 cgroup v2，容器使用 `--cgroupns=private` 并挂载可写 `/sys/fs/cgroup`；入口脚本将 `judge` 移入 `/sys/fs/cgroup/supervisor`、启用 `+cpu +memory +pids` 并创建 `/sys/fs/cgroup/jobs`。
  3. **解除 3 处 systemd 硬编码**：适配 [`judge-start.py#L102-L111`](deploy/sandbox-linux/install/judge-start.py#L102-L111) 与 `executor.conf` 中的 cgroup 路径、在容器模式下跳过 `deployment.json` 对宿主机 systemd unit 文件的摘要校验，并将 `cherry-judge` / `cherry-payload-*` / `cherry-init-*` 账号直接构建进容器镜像。
- **原生 systemd vs Docker 容器化取舍**：

| 维度 | 原生 systemd（现状） | Docker 容器化原生 `apps/sandbox` |
| --- | --- | --- |
| 安全边界 | 无 Docker daemon 额外攻击面，边界清晰 | 容器需 `CAP_SYS_ADMIN` + 可写 cgroupfs，隔离边界完全由 `apps/sandbox` 自身兜底而非 Docker |
| 交付与运维 | 绑定 Ubuntu 24.04 + systemd>=255，扩并发需重装，升级全量拷贝 rootfs | 镜像层天然不可变且自动去重，跨发行版部署、升级回滚与并发调整大幅简化 |
| 适用场景 | 少量专用 Ubuntu 24.04 节点、强调极简安全基线 | 多节点跨发行版快速扩容、追求标准化交付流水线 |

---

## 补充专题：后端编码规范审计（`apps/server`）

对照项目编码规范（[`docs/coding-standards/general.md`](docs/coding-standards/general.md)、[`project-conventions.md`](docs/coding-standards/project-conventions.md)、[`languages/java.md`](docs/coding-standards/languages/java.md)、[`frameworks/spring.md`](docs/coding-standards/frameworks/spring.md) 与 [`docs/logging.md`](docs/logging.md)）及 Java 21 / Spring 最佳实践，对五个 Java 服务与四个共享库做静态代码审查，记录以下 **10 条编码规范问题**：

### 1. 异常与中断处理失范：核心链路普遍吞掉 `cause` 与堆栈，`InterruptedException` 未恢复中断标志
- **违背规范**：`general.md` §5、`java.md` §2、Java 并发规范。
- **代码证据**：
  - [`AuthoringWorker.java#L57-L64`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AuthoringWorker.java#L57-L64)（捕获 `InterruptedException` 未恢复 `Thread.currentThread().interrupt()`；`cleanup` 吞 `IOException`）
  - [`FormalAttemptRunner.java#L108-L115`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalAttemptRunner.java#L108-L115)、[`FormalMessaging.java#L77-L101`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalMessaging.java#L77-L101)、[`SubmissionMessaging.java#L52-L80`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionMessaging.java#L52-L80)
  - [`ApiProblemException.java#L16-L39`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/api/ApiProblemException.java#L16-L39)、[`JudgingServiceClient.java#L32-L50`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/judging/JudgingServiceClient.java#L32-L50)、[`CallTokenException.java#L7-L10`](apps/server/identity-token-support/src/main/java/com/cherryoj/identity/token/CallTokenException.java#L7-L10)
- **改进方向**：在 `AuthoringWorker` 恢复中断标志；为 `CallTokenException` 及跨服务边界异常保留 `cause`，并在脱敏前提下记录异常类型与上下文（`taskId`/`submissionId`/`request_id`）。

### 2. SQL 违背规范：多处 `INSERT ... VALUES(...)` 省略列名，批处理查询缺少主键兜底排序
- **违背规范**：`spring.md` §3（写操作必须显式列出列名；批处理稳定排序须追加主键兜底；SQL 大写换行）。
- **代码证据**：
  - 省略列名：[`SubmissionMapper.java#L64-L67`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/persistence/SubmissionMapper.java#L64-L67)、[`SubmissionMapper.java#L95`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/persistence/SubmissionMapper.java#L95)、[`FormalTaskStore.java#L42`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java#L42)
  - 缺少主键兜底排序：[`SubmissionMapper.java#L85`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/persistence/SubmissionMapper.java#L85)、[`FormalTaskStore.java#L61`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java#L61)、[`FormalTaskStore.java#L215`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java#L215)
- **改进方向**：补全显式列名清单、为 `ORDER BY created_at` 追加主键兜底，并对长 SQL 使用文本块换行排版。

### 3. 网络客户端超时配置缺失且重复造轮子：`WebClient` / `HttpClient` 缺连接与读取超时，重复实现 3 份 `LimitedBody`
- **违背规范**：`spring.md` §4（所有网络客户端必须配置连接、读取和总调用超时）、`general.md` §3。
- **代码证据**：
  - Gateway 5 个 `WebClient` 均未配置 Netty 底层 connect/read 超时，[`UserServiceClient.java#L20-L25`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/UserServiceClient.java#L20-L25) 未调 `.clone()`，超时/限额硬编码散落在 [`SubmissionServiceClient.java#L25-L62`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/submission/SubmissionServiceClient.java#L25-L62) 与 [`CustomRunController.java#L24-L61`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/trial/CustomRunController.java#L24-L61)。
  - [`CoreConfig.java#L27-L32`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/config/CoreConfig.java#L27-L32) 共享 `HttpClient` 缺 `.connectTimeout(...)`；[`HttpJudgingClient.java#L37-L39`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/integration/judging/HttpJudgingClient.java#L37-L39) 缺 `Redirect.NEVER` 与读体总超时。
  - 3 份重复限长订阅器：[`LimitedHttpBody.java#L10-L51`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/http/LimitedHttpBody.java#L10-L51)、[`LimitedBody.java#L10-L55`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/trial/LimitedBody.java#L10-L55)、[`HttpSubmissionPrerequisites.java#L106-L141`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/integration/HttpSubmissionPrerequisites.java#L106-L141)。
- **改进方向**：集中配置 `WebClientCustomizer` 与共享 `HttpClient` 的连接/读取/总超时，并将 `LimitedHttpBody` 收口至 `http-support`。

### 4. 参数校验与异常处理违背 HTTP 约定：`400/422` 分叉、漏接 `ConstraintViolationException`、宽松 UUID 正则穿透至 MySQL
- **违背规范**：`spring.md` §2（Bean Validation 失败为 **422**，解析失败为 **400**）、`general.md` §5 & §6。
- **代码证据**：
  - [`SubmissionExceptionHandler.java#L14-L22`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/api/SubmissionExceptionHandler.java#L14-L22)（将 `MethodArgumentNotValidException` 归入 `400`）
  - [`IdentityExceptionHandler.java#L15-L49`](apps/server/user-service/src/main/java/com/cherryoj/userservice/api/IdentityExceptionHandler.java#L15-L49)（未捕获 `@Validated` 抛出的 `ConstraintViolationException` / `HandlerMethodValidationException`）
  - [`AdminUserController.java#L52-L59`](apps/server/user-service/src/main/java/com/cherryoj/userservice/api/AdminUserController.java#L52-L59) 与网关侧 [`AdminUserController.java#L86-L102`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/AdminUserController.java#L86-L102)（宽松正则 `^[0-9a-fA-F-]{36}$` 可穿透至 MySQL `UUID_TO_BIN` 报 500）
- **改进方向**：将 Bean Validation 失败统一映射为 `422`，补齐方法级校验异常处理器，并将 `userId` 改为 `UUID` 类型或标准分段 UUID 正则。

### 5. 认证与用户管理链路的敏感 `record` 普遍缺失 `toString()` 脱敏
- **违背规范**：`general.md` §6、`spring.md` §4（不得记录密码、密码摘要、会话或敏感请求体）。
- **代码证据**：
  - [`AuthController.java#L112-L120`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/AuthController.java#L112-L120)、[`AuthSessionState.java#L7-L8`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/AuthSessionState.java#L7-L8)、[`AdminUserController.java#L119-L121`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/AdminUserController.java#L119-L121)、[`UserServiceClient.java#L116-L156`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/UserServiceClient.java#L116-L156)
  - [`UserAccount.java#L5-L19`](apps/server/user-service/src/main/java/com/cherryoj/userservice/domain/UserAccount.java#L5-L19)（含 `passwordHash`）、[`IssuedTemporaryPassword.java#L3`](apps/server/user-service/src/main/java/com/cherryoj/userservice/application/IssuedTemporaryPassword.java#L3)
- **改进方向**：参照 `SubmissionController.Create` 的做法，为所有含密码、密码摘要、临时密码与 `sessionId` 的 `record` 覆写 `toString()` 脱敏。

### 6. 日志规范大面积失守：判题主链路零日志、热路径动态查 Logger、正常 4xx 误报为安全信任告警
- **违背规范**：`spring.md` §4（判题链路日志须带 `traceId`、`submissionId`、`taskId`、`attemptNo`）、`docs/logging.md`。
- **代码证据**：
  - 零日志核心类：[`FormalAttemptRunner.java`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalAttemptRunner.java)、[`FormalWorker.java`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalWorker.java)、[`FormalMessaging.java`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalMessaging.java)、[`SubmissionMessaging.java`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionMessaging.java)、[`SubmissionLifecycle.java`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/messaging/SubmissionLifecycle.java)。
  - 热路径动态调用 `LoggerFactory.getLogger(getClass())`：[`CustomRunService.java#L116-L171`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/trial/CustomRunService.java#L116-L171)、[`CustomRunController.java#L156-L160`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/trial/CustomRunController.java#L156-L160)、[`JudgeNodeRegistry.java#L47-L61`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/JudgeNodeRegistry.java#L47-L61)。
  - 告警误报：[`GatewayAuthenticationService.java#L172-L179`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/GatewayAuthenticationService.java#L172-L179) 漏检 `DownstreamCallRejection.isTrustFailure(...)`，将正常 404/409 误记为 `identity_trust_violation`；[`DownstreamCallRejection.java#L24-L31`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/api/DownstreamCallRejection.java#L24-L31) 未输出入参 `status`。
- **改进方向**：统一使用 `private static final Logger` 与结构化 Fluent 日志，在判题关键状态流转节点补齐日志并修复 `isTrustFailure` 守卫。

### 7. 违反 Java 21 项目风格规范：`record` 含 `Optional` 字段、大量内联全限定类名与不透明 `var`
- **违背规范**：`java.md` §1（禁止 `Optional` 作为字段或参数；`var` 右侧必须一眼看出类型）。
- **代码证据**：
  - [`CallToken.java#L34`](apps/server/identity-token-support/src/main/java/com/cherryoj/identity/token/CallToken.java#L34)（`record Verified(String caller, Optional<CallUser> user, String jti)`）
  - 内联全限定类名：[`HttpJudgeGateway.java#L33-L61`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/judge/HttpJudgeGateway.java#L33-L61)、[`SubmissionService.java#L154-L265`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java#L154-L265)、[`AdminProblemService.java#L235-L251`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AdminProblemService.java#L235-L251)、[`ProblemServiceClient.java#L369-L370`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/problem/ProblemServiceClient.java#L369-L370) 等数十处。
  - 不透明 `var`：[`JudgingReadinessService.java#L182`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/JudgingReadinessService.java#L182)、[`AuthoringService.java#L132-L222`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AuthoringService.java#L132-L222)、[`SubmissionService.java#L58-L174`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java#L58-L174)。
- **改进方向**：将 `CallToken.Verified.user` 改为可空 `CallUser` 字段，清理内联 FQN 为标准 `import`，替换读不出类型的 `var`。

### 8. 时间源与精度/单位编码混乱：`System.currentTimeMillis()` 与 `Clock` 混用、`Ms`/`Ns` 混算、10 处 `now()` 截断不一致
- **违背规范**：`project-conventions.md` §1.2、`spring.md` §4、`general.md` §7。
- **代码证据**：
  - 直接调系统时钟与单位混算：[`CustomRunService.java#L77-L198`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/trial/CustomRunService.java#L77-L198)、[`CustomRunController.java#L129`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/trial/CustomRunController.java#L129)、[`SubmissionService.java#L66-L250`](apps/server/submission-service/src/main/java/com/cherryoj/submissionservice/application/SubmissionService.java#L66-L250)。
  - `now()` 截断不一致：[`AdminProblemService.java#L458`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AdminProblemService.java#L458) 与 [`CalibrationService.java#L326`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/CalibrationService.java#L326) 截断到微秒，而 [`FormalTaskStore.java#L231`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/formal/FormalTaskStore.java#L231) 与 [`JudgeNodeRegistry.java#L78`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/application/JudgeNodeRegistry.java#L78) 未截断纳秒；`sha256` 亦在 6 处重复实现。
- **改进方向**：统一注入 `Clock`，用 `Duration` 表达剩余预算，并收敛统一的 UTC 微秒截断时间与 `sha256` 工具方法。

### 9. 大体积产物与响应全量加载进堆内存，违背「流式处理」约束
- **违背规范**：`java.md` §3 & `project-conventions.md` §1.6（能流式就别攒全量）。
- **代码证据**：
  - [`AuthoringWorker.java#L32-L188`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AuthoringWorker.java#L32-L188) 与 [`AuthoringService.java#L218-L223`](apps/server/problem-service/src/main/java/com/cherryoj/problemservice/application/AuthoringService.java#L218-L223)（最高 `9 MiB` 的 `testdata.zip` 整份读入 `byte[]` 进出数据库）
  - [`HttpJudgeGateway.java#L16-L52`](apps/server/judging-service/src/main/java/com/cherryoj/judgingservice/judge/HttpJudgeGateway.java#L16-L52)（最高 `96 MiB` 判题响应整份聚合进 `byte[]` 后再反序列化）
- **改进方向**：超大 JSON 响应改用流式 `InputStream` + `JsonParser`，测试包产物优先落盘临时文件流式读写。

### 10. 底层防护工具存在入口边界缺陷：`LimitedRequestBody` 整数溢出风险与 `LoginRateLimiter` 满容量 O(N) 退化
- **违背规范**：`general.md` §5、`project-conventions.md` §1.4（入口边界与零值校验）。
- **代码证据**：
  - [`LimitedRequestBody.java#L14-L19`](apps/server/http-support/src/main/java/com/cherryoj/http/LimitedRequestBody.java#L14-L19)（未校验 `maxBytes <= 0` 或 `Integer.MAX_VALUE` 导致 `maxBytes + 1` 溢出）
  - [`LoginRateLimiter.java#L47-L51`](apps/server/gateway-service/src/main/java/com/cherryoj/gatewayservice/auth/LoginRateLimiter.java#L47-L51)（超过 10,000 键后每次请求做 O(N) 全表 `removeIf`，高基数 IP 洪泛下既无法驱逐活跃条目又放大 CPU 消耗）
- **改进方向**：在 `LimitedRequestBody.read` 入口校验 `1 <= maxBytes < Integer.MAX_VALUE`，为限流器改用有界 LRU/固定容量策略或迁至 Redis。
