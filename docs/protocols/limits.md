# 运行限制推导协议

> 2026-11-02 确认推导模型，2026-11-10 确认同题多语言接口。手动设置、标定和覆盖撤销流程见第 12 节。

管理员给一门**基准语言**设置每个测试点的 CPU 时间和内存，其余语言由 judging-service 按公式推导。
个别语言可单独设置**覆盖限制**。手动保存无需参考程序，想用正式测试数据验证参考解时再做标定。
结果随提交冻结。judge 只接收算好的绝对限制，不计算语言倍率。

## 快速使用

题目 P 选 C++ 作基准，手动设置 `cpuNs = 1000000000`（1s）、`memoryBytes = 268435456`（256MiB），
测试点里输入加输出最大 2MB。Java 的限制参数为
`a = 3.2`、`b = 280ms`、`c = 0`、`k = 1.25`、`m = 40MiB`：

```text
T_ref = (1s − 0 − 0) / 1.0                    = 1s
T_java = 3.2 × 1s + 280ms + 0 × 2MB           = 3.48s
M_ref = (256MiB − 0) / 1.0                    = 256MiB
M_java = 1.25 × 256MiB + 40MiB                = 360MiB
```

以后用 Java 提交 P，冻结的限制就是 `cpuNs = 3480000000`、`memoryBytes = 377487360`，并记下这些值是怎么算出来的。

## 1. 参与方

| 参与方 | 职责 |
|---|---|
| problem-service | 核对题目、语言与数据，从同一份测试数据读取指纹、测试点数和最大单点 I/O。代表管理员设置限制或发起标定，标定时另给地址与参考解 |
| judging-service | 保存基准与覆盖限制，记录设置方式和审计，按语言参数推导，解析就绪状态与执行配置 |
| submission-service | 创建提交时取执行配置，把限制和推导记录一起冻结进 JudgeInput |
| judge（Go） | 只接收 `JudgeLimits` 里的绝对值 |
| `contracts/languages.json` | 每门语言的限制参数，唯一真源，改动走代码审核 |

## 2. 三种来源

| 来源 `limitSource` | 怎么得到 | 数量 |
|---|---|---|
| `BASE` | 管理员选一门 `baseEligible` 的语言 X，设置绝对限制 | 每道题最多一条 VALID |
| `OVERRIDE` | 管理员为语言 L（L ≠ X）单独设置绝对限制 | 每道题、每门语言最多一条 VALID |
| `DERIVED` | 由 BASE 与语言参数推导，不运行任何程序 | 不保存，按需计算 |

某门语言 L 的限制取第一个可用的：**L 的 OVERRIDE → BASE（当 L = X）→ DERIVED**。

管理端的 `method` 表示这条限制记录如何产生，和 `limitSource` 分开读取。

- `MANUAL` 直接保存管理员填写的限制，不提交源码、不占用判题节点、没有 `benchmarkSummary`。
- `BENCHMARK` 以管理员填写的限制在在线节点运行参考解。只有正式测试数据指纹匹配且结果为 AC 才生效，
  `benchmarkSummary` 记录实测结果。失败保留原有效限制。格式错误 `PE` 和输出超限 `OLE` 原样返回，
  与答案错误一样属于参考解失败，节点仍可继续调度。未知结果按 `SE` 处理。历史记录保持原值。
- `DERIVED` 继承基准记录的 `method` 和 `calibrationId`。即使基准来自标定，推导语言自身也没有运行参考解。
  无有效限制时 `method` 为 null。客户端只有在明确返回 `BENCHMARK` 时才能展示标定来源。

## 3. 语言限制参数

真源是 `contracts/languages.json` 中每门语言的 `limitModel`。为了避免浮点误差，倍数用千分比整数表示，字段名都带单位：

| 字段 | 公式符号 | 类型与范围 | 含义 |
|---|---|---|---|
| `cpuFactorPermille` | a × 1000 | 整数，100–100000 | 相对 C++ 的 CPU 时间倍数 |
| `cpuFactorCapPermille` | A_max × 1000 | 整数或 null | 推导时倍数的补偿上限（政策值）；null 表示不设上限 |
| `cpuOverheadNs` | b | 整数，≥ 0 | 每个测试点的固定成本：启动、解释器或虚拟机加载、JIT 预热 |
| `ioPicosPerByte` | c | 整数，≥ 0 | 每字节输入或输出的额外成本，单位皮秒（1ps = 10⁻³ns）；拟合之前一律为 0 |
| `memoryFactorPermille` | k × 1000 | 整数，1000–10000 | 相对 C++ 的内存增量倍数 |
| `memoryOverheadBytes` | m | 整数，≥ 0 | 运行时自身的固定内存 |
| `baseEligible` | — | 布尔 | 能否作为基础语言；拟合残差大的语言为 false |

C++ 固定为 `1000 / null / 0 / 0 / 1000 / 0 / true`，它是"C++ 当量"的定义。一门语言没有 `limitModel`，就只能靠 OVERRIDE 开放。

## 4. 推导公式

记 `IO = maxTestcaseIoBytes`，即题目当前测试数据里各测试点 `input.sizeBytes + output.sizeBytes` 的最大值，由
problem-service 从 `testdata.json` 读出，跟着测试数据指纹走。

**第 1 步，从基准限制反推 C++ 当量**（X 为基准语言，用 X 的原始倍数，不套用上限）

```text
T_ref = max( (T_X − b_X − c_X × IO) / a_X , T_REF_MIN )
M_ref = max( (M_X − m_X) / k_X , M_REF_MIN )
```

**第 2 步，推导到语言 L：**

```text
T_L = ceil10ms( min(a_L, A_max_L) × T_ref + b_L + c_L × IO )
M_L = ceilMiB( k_L × M_ref + m_L )
```

- `T_REF_MIN = 10ms`，`M_REF_MIN = 16MiB`，防止基础语言的参考限制很小时反推出负数或过小的值。
- 计算用整数和有理数完成，最后一步向上取整：时间取到 10ms，内存取到 1MiB。实现必须和本文的黄金用例（见第 8 节）逐位一致。
- 墙钟上限：推导值不带 `clockNs`，由 judge 现有的运行策略按 `cpuNs` 推算；BASE 和 OVERRIDE 仍然可以显式给出。
- **推导值超出单点平台上限就截断。** 推导的 `cpuNs` 或 `memoryBytes` 超过平台上限时取上限，保留 `cpuCapped`、`memoryCapped`，管理端标出被截断的语言。截断本身不阻止作答，仍需用截断后的值核对整题预算。需要更多资源的程序会得到 TLE 或 MLE。
- **平台上限的配置：** `cherry.judging.limits.max-cpu-ns` 与 `cherry.judging.limits.max-memory-bytes`，**必填、没有默认值**，缺失或不大于 0 时 judging-service 拒绝启动。CPU 不得超过 60 s，内存不得超过 1 GiB，CPU 乘墙钟倍率不得超过 120 s。超过任一[执行器硬界](./sandbox-executor.md#5-请求-spec)均拒绝启动。编译和运行均受上述硬界约束。判题节点 stdout 配置必须满足 1 MiB 的公开题答案容量，且每路输出不得超过 1 MiB。本文示例按 20s / 1GiB 计，不是默认值；按 judging-service 现在的 `wall-ratio` 10，`max-cpu-ns` 最多只能到 12s。

### 4.1 正式判题预算与任务期限

judging-service 以整数 ns 计算一次完整 `/judge` 调用的预算 `B`，溢出即拒绝。
正式提交和[自测](./custom-run.md#1-执行预算)使用同一公式，分别准入。

换算为秒时，公式为

```text
B = K × C + N × (W + H)
正式任务总时长 = min(480 s, max(300 s, 2 × B + 120 s))
正式任务截止时刻 = JudgeRequested.occurredAt + 正式任务总时长
```

- `K` 取自 [语言目录](../../contracts/languages.json)。`requiresCompilation` 为 true 时取 1，否则取 0。
  未知语言不能按免编译处理。节点的实际编译阶段须与目录一致。
- `C` 为编译调用预算，默认 30 s，须覆盖节点编译墙钟及调度、传输余量。节点自行限制编译资源。
- `W` 为每个测试点的显式 `clockNs`，缺省时用 `cpuNs × wallRatio`，默认倍率 10。
- `H` 为每个测试点的调用开销，默认 1 s。
- 正式判题的 `N` 是整份测试数据的 `testcaseCount`，取 1–1000。自测固定取 1。

正式判题要求 `0 < B ≤ 180 s`，不截短预算，也不修改单点资源限制。
例如，默认配置下 C++ 每点 CPU 2 s、未指定墙钟，7 个测试点需要 `30 + 7 × (20 + 1) = 177 s`，
任务总时长为 474 s。增加到 8 个测试点需要 198 s，超出正式预算。同样限制下单次自测只需 51 s。

1. 创建提交前，按当前指纹对应的测试点数计算 `B`。正式执行预算超限时返回
   `503 JUDGING_NOT_READY`，不创建提交。已受理的提交每次按冻结限制和指纹对应的测试点数重新计算。
2. 期限从原始事件时间算起。排队、取数、退避和重试共用这段时间，领取任务、续租或换节点均不重置。
   尚未取得输入与对应测试数据时以 480 s 为硬期限。算出 `B` 后按上式核对动态期限。首次解析后保留预算，重试取数失败、换节点或重新领取任务均不能恢复到兜底期限。
3. 派发前剩余时间须至少为 `B`。一次 `/judge` 调用最多等待 `B`，含响应正文。
   可重试故障仍受尝试次数限制，预算已知且退避后不足一次完整调用时直接结束任务。
4. 接受结果时须持有当前有效租约，且尚未到截止时刻。过期结果不能生效。到期任务按批次处理，无须等判题槽空闲。
   任务期限耗尽或无法满足预算时发布 `JudgeFailed`，提交以 `SE` 结束。只有程序执行超限才可能得到 `TLE`。

## 5. 失效规则

| 事件 | 影响 |
|---|---|
| 测试数据指纹变化 | 旧指纹的直接记录对新数据失效。私有题重新设置或标定，公开题按第 13 节同步切换到新组 |
| 新的 BASE 变为 VALID | 旧 BASE 和新基准语言原有的 OVERRIDE 变为 SUPERSEDED。其他语言的 OVERRIDE 不受影响 |
| 新的 OVERRIDE 变为 VALID | 替换该语言之前的覆盖，其他语言不受影响 |
| 撤销某门语言的 OVERRIDE | 保留历史并把当前覆盖标记为 SUPERSEDED。重新按第 2 节取值，可以推导时退回 DERIVED，否则该语言暂不可作答 |
| `contracts/languages.json` 的参数改动 | 只影响此后解析出的执行配置；已冻结的提交不变 |
| 驱动代码或前缀改动（CORE） | 限制不自动失效。公开检查提示重新检查，已有实测仅适用于当时运行的代码 |

## 6. 契约

| 契约 | 关键字段 |
|---|---|
| `contracts/languages.json` | 每门语言一项，`limitModel` 定义限制参数，`files` 定义驱动与用户文件名 |
| `calibration.schema.json` | 手动设置、标定、单语言和两种批量就绪查询、公开换数据预备均要求 `testcaseCount`。手动设置和标定的 `kind` 为 `BASE` 或 `OVERRIDE` |
| `problem-test-data.schema.json` | 同一份数据的 `digest`、`testcaseCount` 和 `maxTestcaseIoBytes`（整数，≥ 0） |
| `execution-profile.schema.json` | 正式与自测都要求 `executionBudgetNs`（正整数，最大 180000000000）和 `testDataDigest`。`limitSource` 与 `limitDerivation` 描述限制的来源和计算过程。`languageCalibrationId` 指向依据的记录，DERIVED 时为 BASE 的编号 |
| `judge-input.schema.json` | `limitSource` 与 `limitDerivation` 随 `effectiveLimits` 一起冻结。`contractVersion` 保持 `"2"` |
| `judge.schema.json` | `JudgeLimits` 只传绝对限制 |

`GET /internal/admin/limits?problemId=&testDataDigest=&maxTestcaseIoBytes=&languageIds=...`
接收 problem-service 给出的题目开放语言（1–32 个不重复的 `languageIds`），无需在线节点。
响应按请求顺序返回每门语言的 `LanguageLimits`，含 `languageId`、`limitSource`、`method`、
`cpuNs`、`memoryBytes`、`clockNs`、`calibrationId`、`cpuCapped`、`memoryCapped`、`unavailableReason`。
内部与管理端列表可额外返回 `previous {kind, method, cpuNs, memoryBytes, clockNs}`。
仅当这门语言尚未被替换或撤销的直接记录与当前测试数据指纹不同才返回，其他情况省略。
例如重设基准后，同一行可以同时有当前推导值和旧数据上的单独设置。旧值仅供管理员核对，
不参与就绪、判题或题包导出。确认沿用时仍按当前生效编号和数据指纹发起手动设置，
旧记录的标定结论不沿用。限制列表只说明数值和来源，作答资格以第 12.2 节的就绪查询为准。
手动设置与撤销接口见第 12 节。

`limitDerivation`：`limitSource` 为 DERIVED 时必填，否则为 null。

```json
{
  "baseLanguageId": "cpp",
  "baseCalibrationId": "0198cafe-0000-7000-8000-000000000006",
  "baseCpuNs": 1000000000,
  "baseMemoryBytes": 268435456,
  "maxTestcaseIoBytes": 2000000,
  "refCpuNs": 1000000000,
  "refMemoryBytes": 268435456,
  "platformMaxCpuNs": 20000000000,
  "platformMaxMemoryBytes": 1073741824,
  "cpuCapped": false,
  "memoryCapped": false,
  "baseLimitModel": { "cpuFactorPermille": 1000, "cpuFactorCapPermille": null, "cpuOverheadNs": 0,
                      "ioPicosPerByte": 0, "memoryFactorPermille": 1000, "memoryOverheadBytes": 0 },
  "languageLimitModel": { "cpuFactorPermille": 3200, "cpuFactorCapPermille": null, "cpuOverheadNs": 280000000,
                          "ioPicosPerByte": 0, "memoryFactorPermille": 1250, "memoryOverheadBytes": 41943040 }
}
```

冻结参数原值与当时的平台上限，而不是参数的版本号：哪怕 `languages.json` 或平台配置以后改了，历史提交也能独立复算。

## 7. 成功与失败

- 手动设置和标定都要求基准语言满足 `baseEligible`，否则内部接口返回 400。不能覆盖当前基准语言，冲突返回 409。
  管理员给出的 `cpuNs`、`memoryBytes` 和显式 `clockNs` 必须为正。所选语言超过单点平台上限（墙钟 120 s）
  或整题预算上限时，判题服务在保存和运行参考解前返回 `400 LIMIT_ABOVE_PLATFORM`。
  题目服务向管理端返回 `422 JUDGING_VALIDATION_FAILED`，保留原限制。
- 单语言和批量就绪响应对每门语言各返回以下五项，且每项只出现一次。全部通过才有 `ready=true`。
  - `ONLINE_JUDGE_NODE` 和 `LANGUAGE` 分别检查在线节点和目标语言支持。
  - `CALIBRATION` 检查当前指纹下有效的覆盖或基准记录，手动设置和标定均可通过。
  - 直接使用覆盖或基准值时 `LIMIT_MODEL` 通过，推导时基准和目标语言都需要 `limitModel`。
  - `EXECUTION_BUDGET` 按第 4.1 节核对该语言的整题预算。缺少有效限制、计算溢出或预算超限均不通过。
- 解析限制失败时不生成默认值。管理端按语言报告 `NO_CALIBRATION`、`NO_LIMIT_MODEL` 或
  `BASE_LIMIT_MODEL_REMOVED`。推导值超过平台上限按第 4 节截断。

## 8. 初始参数与黄金用例

初始值来自 IBM Project CodeNet 约 742 万份 AC 提交的逐题拟合，加约 15% 余量。**新语言上线前要在我们自己的节点上用 benchmark 语料重新拟合**，再替换下表；`c` 在 IO 样本补齐之前一律为 0。

| 语言 | a | A_max | b | k | m | 可作基础 |
|---|---|---|---|---|---|---|
| C++ | 1.0 | — | 0 | 1.0 | 0 | 是 |
| C | 1.0 | — | 0 | 1.0 | 0 | 是 |
| Rust | 1.2 | — | 0 | 1.0 | 4MiB | 是 |
| Go | 1.9 | — | 15ms | 1.0 | 4MiB | 是 |
| C# | 3.1 | — | 60ms | 1.0 | 20MiB | 是 |
| Java | 3.2 | — | 280ms | 1.25 | 40MiB | 是 |
| Kotlin | 4.8 | — | 380ms | 1.25 | 40MiB | 否 |
| JavaScript | 4.3 | — | 50ms | 1.0 | 24MiB | 是 |
| PyPy | 4.5 | — | 150ms | 1.1 | 64MiB | 是 |
| CPython | 6.8 | 5.0 | 130ms | 1.0 | 8MiB | 否 |
| Ruby | 7.6 | 5.0 | 10ms | 1.0 | 10MiB | 否 |

CPython 与 Ruby 的补偿上限 5.0（2026-11-02 定）：按 CodeNet 估算，题目限制取 C++ 参考解 2 倍时，上限 5 倍覆盖约 70%（CPython）与 77%（Ruby）的题，不设上限也只到 78% 与 82%，再放宽主要是让节点承担更长的判题时间。Python 优先提供 PyPy（不设上限即覆盖约 93%）。

黄金用例（实现与测试各钉一份）：

| 基础 | IO | 目标 | 期望 |
|---|---|---|---|
| C++ 1s / 256MiB | 0 | Java | 3.48s / 360MiB |
| Java 3.48s / 360MiB | 0 | C++ | 1s / 256MiB |
| C++ 5ms / 16MiB | 0 | Java | 0.32s（T_ref 取下限 10ms）/ 60MiB |
| C++ 8s / 1GiB | 0 | Java | 20s（截断，`cpuCapped`）/ 1GiB（截断，`memoryCapped`）；按平台上限 20s / 1GiB 计 |

## 9. 版本与兼容

- `contracts/languages.json` 带 `x-contract-version`。参数取值的变化不算协议变化；字段的增删和语义改变才算。
- 手动设置复用 `language_calibration.source_type`。历史标定保留 `BENCHMARK`，已有提交和冻结输入保持不变。
- 消费者包括 judging-service（推导、就绪检查）、problem-service（语言配置、数据指纹与 IO 规模）、submission-service（冻结）、Gateway（浏览器接口与权限）、Web（运行限制与作答语言选择）。

## 10. 真源

行为以本文为准；字段以 `contracts/` 为准。

## 11. 实测记录

2026-11-16，测试服务器 Ubuntu 24.04 / Linux 6.8 / amd64 上的 Temurin 21.0.13+9 / HotSpot 与 C++ 对照，采用
[语言运行约定](./languages.md#7-java-的身份编译与运行)中的固定 JVM 选项与每测试点全新进程，
覆盖启动、整数、浮点、排序、字典、堆、动态规划、数组分配、字符串、BFS 与 IO，
22 个样本点、每门语言每点 3 次，共 132 次，输出逐组一致。
保留 CodeNet 的 CPU 倍数 3.2、内存倍数 1.25 与固定内存 40MiB；原 170ms CPU 固定开销
漏掉了排序和字典的重复样本峰值。按 C++ 每点 CPU 中位数及参考下限计算，
取全部 Java 重复样本 `1.15 × cpuNs − 3.2 × T_ref` 的最大值 277177300ns，
向上取到 10ms 后把固定开销设为 280ms。它包含类加载与 JIT 成本，不是纯启动时间。
用第 4 节公式计算，新参数覆盖全部重复样本的 CPU 与内存；最大 CPU 占推导限制约 84.7%，
最大内存占推导限制约 71.9%。据此启用目录中的 BASE / DERIVED / OVERRIDE，`ioPicosPerByte` 仍为 0。
这批样本仅验证当前节点和所测规模，不代表所有题目的精确比例；对象布局、算法实现与 IO 写法的差异
仍可能需要题目级覆盖标定，不据此下调其他语言参数。

2026-11-15，测试服务器 Ubuntu 24.04 / Linux 6.8 / amd64，正式执行器与独立工具链：
PyPy 8.0.1（Python 3.11.17、固定 4MiB GC nursery）与 C++ 对照启动、整数、浮点、排序、字典、堆、
动态规划、数组分配、字符串、BFS 和 IO，共 22 组，各语言每组运行 3 次，共 132 次；程序输出逐组一致。
按本协议的 10ms / 16MiB 参考下限与向上取整计算，PyPy 的现有候选值
`4500 / null / 150000000 / 0 / 1100 / 67108864 / true` 覆盖全部 PyPy 重复样本的 CPU 与内存。
保留 CodeNet 的全局候选值，不凭这批较小的节点样本下调倍率；这组样本证明当前节点的可用性与余量，
不承诺所有题目的精确比例，个别语言仍可用覆盖标定。`ioPicosPerByte` 保持 0。

2026-11-10，本机 macOS + Docker Desktop 隔离栈（MySQL、Redis、Kafka、五个 Java 服务与当前 Go judge，
可信开发后端 devhost）：`scripts/e2e.py` 验证 C/C++ 同题 ACM 与 CORE、推导限制、C 的覆盖标定、
切换基础语言到 C、关闭基础语言入口后继续推导，以及已冻结输入不随标定变化而改变；真实编译运行得到 AC。
CORE 的 C 编译错误仍按用户编辑器行号显示。Java 集成测试另覆盖不能跨语言拼接公开条件与版本冲突。
语言参数仍是第 8 节的初始值，本次功能回归不代替自有原生节点上的参数重拟合。


## 12. 同题多语言与管理端接入

本节规定同题多语言配置、运行限制与作答选择。字段真源为
`contracts/web-api.openapi.json` 与 `contracts/calibration.schema.json`。

### 12.1 管理员配置与运行限制

- 建题仍选一门初始语言。新增 `PUT /api/admin/problems/{problemId}/languages`，请求
  `{rowVersion, allowedLanguages: [{id, starterCode, judgeTemplate}]}`，按顺序原子替换 1–32 门语言；
  不重复，且必须已在平台登记。CORE 未准备好的驱动可为 null，ACM 必须为 null；不接受客户端传入前缀。
- `rowVersion` 沿用题目乐观锁，过期返回 `409 ROW_VERSION_CONFLICT`；归档题只读。
  公开题修改仍立即生效，不自动取消公开。移除语言只关闭新的作答入口，不删除运行限制或历史输入。
  原有基准限制仍可用于推导其余语言的限制。
- 旧 `PATCH /api/admin/problems/{problemId}` 保持兼容：`starterCode` 与 `judgeTemplate`
  继续只修改配置顺序第一门语言，不增删或重排语言。新工作台通过专用接口修改语言配置。
- 读取 `GET /api/admin/problems/{problemId}/limits` 时，problem-service 取当前数据指纹与 IO 规模，
  将题目配置的 languageIds 传给内部 limits 接口，按配置顺序返回来源、设置方式、绝对限制、截断与不可用原因。
  没有测试数据返回 `404 TEST_DATA_NOT_FOUND`。节点离线仍可读取、手动设置和撤销。
- 手动设置时取题目详情的 `testData.digest`，以及**所选语言**在限制列表中的 `calibrationId`。
  例如，首次给 C++ 设置基准限制可通过 Gateway 发送以下请求。

  ```http
  PUT /api/admin/problems/0198cafe-0000-7000-8000-000000000012/limits HTTP/1.1
  Cookie: <管理员会话>
  X-CSRF-Token: <当前令牌>
  Content-Type: application/json

  {
    "languageId": "cpp",
    "kind": "BASE",
    "cpuNs": 1000000000,
    "memoryBytes": 268435456,
    "clockNs": null,
    "testDataDigest": "6c67e6d15542f93808352ac2b692f3772e1243d09bd34b2366b9b212345a07e4",
    "expectedCalibrationId": null
  }
  ```

  [请求体](../../contracts/web-api.openapi.json#/components/schemas/SetProblemLimitsRequest)的七个字段均必填。
  `clockNs` 为 null 时沿用默认墙钟策略。`expectedCalibrationId` 在没有有效限制时显式填 null，
  在推导时填基准记录编号，已有覆盖时填覆盖编号。即使本次要切换基准语言，也按所选语言当前生效的记录填写。

  Gateway 转交给 `PUT /internal/admin/problems/{problemId}/limits`。problem-service 校验题目在用、
  语言已配置、当前数据指纹一致，补入 `problemId`、`testcaseCount` 和 `maxTestcaseIoBytes`，以原管理员身份调用
  [PUT /internal/admin/limits](../../contracts/calibration.schema.json#/definitions/SetProblemLimitsRequest)。
  judging-service 复核生效编号，跨指纹替换前回查当前数据，在本地事务中重新核对基准和目标记录、
  替换有效限制并记审计。problem-service 返回前再次核对题目、语言和指纹。跨服务调用期间不持有数据库行锁。

  成功返回 204，客户端重读限制列表。题目不存在返回 404。归档、语言移除、缺少数据、指纹或生效记录变化返回 409。
  判题服务已写入后才发现题目变化时，题目服务在审计中记录复核冲突码并在错误详情中说明。409 不能作为跨服务回滚的凭据。超时或冲突后先刷新题目与限制，核对当前值再操作。
- 标定作为可选的验证路径。浏览器请求中的 `kind` 可取 `BASE | OVERRIDE`，省略按 BASE 处理，拒绝 null 或未知值。
  请求语言必须已配置。按 UTF-8 字节计，ACM 标程和 CORE 驱动分别最多 1 MiB。CORE 标程原文最多 256 KiB，前缀最多 64 KiB，直接拼接后最多 320 KiB。自动出题执行器仍使用独立的 64 KiB 源码上限。题目服务向
  [POST /internal/admin/calibrations](../../contracts/calibration.schema.json#/definitions/CalibrationRequest)
  传递同一份数据的 `testDataLocation`、`testDataDigest` 和 `testcaseCount`。标定按正式预算准入，
  参考解使用独立的同步调用超时。有效性、替换与资源上限见第 2–7 节。
  若标定期间基准或目标记录已变，迟到的标定结果不能替换新的限制。
- 管理员可撤销在用题目的有效覆盖。取题目详情的 `testData.digest` 和上述限制中
  `limitSource=OVERRIDE` 那一行的 `calibrationId`，确认后通过 Gateway 发出请求，例如

  ```http
  DELETE /api/admin/problems/0198cafe-0000-7000-8000-000000000012/calibration/overrides/c?calibrationId=0198cafe-0000-7000-8000-000000000006&testDataDigest=6c67e6d15542f93808352ac2b692f3772e1243d09bd34b2366b9b212345a07e4 HTTP/1.1
  Cookie: <管理员会话>
  X-CSRF-Token: <当前令牌>
  ```

  Gateway 转交同路径参数与查询参数给 `/internal/admin/problems/{problemId}/calibration/overrides/{languageId}`。
  problem-service 核对题目在用、语言仍在配置中、当前测试数据指纹一致，以原管理员身份调用
  `DELETE /internal/admin/calibrations/overrides/{languageId}?problemId=…&calibrationId=…&testDataDigest=…`。
  参数见 [OverrideRemoval](../../contracts/calibration.schema.json#/definitions/OverrideRemoval)，全程无请求体。
  judging-service 在同一事务核对并撤销指定的有效覆盖、写入审计。无需在线节点，不执行代码。
  成功返回 204。题目不存在返回 404。题目已归档、语言已移除、指纹不匹配、覆盖已变更或重复撤销均返回 409。
  请求超时或冲突后先重读题目与运行限制，重新确认目标。基准限制、其他覆盖及已冻结的提交不变。

### 12.2 公开检查与作答语言

- 公开检查返回每门语言的配置、在线节点、有效限制检查。题目服务将内部的 `CALIBRATION`、
  `LIMIT_MODEL` 和 `EXECUTION_BUDGET` 合并为管理端的 `CALIBRATION`，失败时说明阻塞原因。
  题面、样例、测试数据须通过，且至少一门语言同时满足三项，禁止跨语言拼接条件。
  管理端保留六项总览，语言相关项取第一门已就绪语言，没有就绪语言时取配置顺序第一门。
  `languages` 数组供管理端逐门解释。
- 单语言管理查询 `GET /internal/admin/readiness` 必须传 `problemId`、`languageId`、
  `testDataDigest`、`testcaseCount` 和 `maxTestcaseIoBytes`。两种批量查询使用同一
  [ProblemReadinessRequest](../../contracts/calibration.schema.json#/definitions/ProblemReadinessRequest)，
  以 1–32 个不同编号的 `languageIds` 代替 `languageId`。各请求的指纹、测试点数和最大单点 I/O 均从同一份数据读取。
  结果按请求顺序返回。参数无效返回 400，未就绪仍返回 200，响应使用 `no-store`。
  返回语言缺失、重复或错序，检查项缺失、重复或与 `ready` 矛盾时，拒绝使用该响应。
- 后台公开检查由 problem-service 代表 ADMIN 一次调用 `POST /internal/admin/readiness/batch`，
  成功返回 `{languages: [{languageId, readiness}]}`，每项 `readiness` 沿用单语言结构。
  仅就绪时 `executionProfile` 非空，包含 `calibratedAt`。
- 公开作答查询由 problem-service 以服务身份调用 `POST /internal/problems/readiness`，
  返回每门语言的 `languageId`、`ready` 与 `checks`，不含执行配置。不需要用户，不能伪造管理员。
  管理接口仍要求 ADMIN。就绪查询不执行程序、不产生标定。
- 匿名只读 `GET /api/problems/{slug}/languages`，响应 `{data: {items: [...]}, meta}`；
  items 仅包含就绪语言的 id、displayName、starterCode，按题目配置排序，响应 no-store。
  题库和详情原有 allowedLanguages 仍表示配置的语言，作答选择器改用本接口，避免静态列表承诺在线状态。
- 私有、归档或不存在的题目统一为 `404 PROBLEM_NOT_FOUND`。当前没有可判题数据或没有就绪语言时
  返回 200 和空列表，页面仍可阅读题面并提示暂不可提交；判题服务故障返回 503，不能伪装为空列表。
  自测和正式提交仍在后端重新解析快照与执行配置，分别核对单点和整题预算。

### 12.3 兼容与冻结

内部请求的 `testcaseCount`、第五项就绪检查和执行配置中的 `executionBudgetNs` 均须随服务一起升级。
浏览器无需提交测试点数，Web API、judge、sandbox、Kafka 和 JudgeInput 格式不变。
客户端切换语言时按 userId、problemId、languageId 分别保存草稿，
自测和提交必须使用当前所选语言。已经冻结的提交不随后续语言配置、运行限制或参数变化而改变。

## 13. 更换测试数据

- 管理员通过 `PATCH /api/admin/problems/{problemId}/test-data` 在线保存，或用同路径的 `PUT` 上传 ZIP。
  网关向题目服务同名内部接口传递已校验的请求头，字段见 [Web API](../../contracts/web-api.openapi.json)。
  请求头不得重复，格式错误返回 400。
- 私有题 ZIP 必须单独提供 `X-Test-Data-Base`。未有数据时传 `NONE`，否则传管理员核对时的
  64 位小写十六进制指纹。缺失返回 400。保存时在题目行锁内复核可见性和基线，变化返回 409
  `TEST_DATA_CHANGED`，保留当前数据。私有题在线编辑仍只用正文的 `baseDigest`。
- 公开题内容变化时必须成对确认，同内容可同时省略两个头。
  `X-Test-Data-Base` 为管理员核对时的 64 位小写十六进制指纹。
  `X-Reuse-Limits` 为核对过的 BASE 和 OVERRIDE 记录编号，1–32 个不重复的小写 UUID，以英文逗号连接，不含空格。
  推导语言不另传编号。在线编辑仍须核对正文的 `baseDigest`。
  漏确认、可见性或题目数据已变化返回 409 `TEST_DATA_CHANGED`。直接记录变化、集合不完整或组冲突返回 409 `JUDGING_STATE_CONFLICT`。
  不允许静默采用请求后更新的数值。成功仍返回 TestData，超时后重读题目与限制再做判断。
  公开题指纹未变时保留原限制及标定证据。原目录完整时保留现有地址，原文件缺失或损坏但清单有效时可用同指纹 ZIP 修复目录。
- 公开题换数据时，题目服务先写完整候选目录，再以原管理员身份请求
  [POST /internal/admin/limits/prepare](../../contracts/calibration.schema.json#/definitions/PrepareLimitsRequest)。
  `problemId`、新组 `limitSetId`、旧组 `previousLimitSetId`（初始组省略）、新旧指纹、
  新数据的 `testcaseCount` 和 `maxTestcaseIoBytes`、已配置语言和已确认的直接记录编号共同确定此次准备。
  判题服务校验旧组、旧指纹和实际生效记录。对每门具有有效限制的已配置语言，用新数据核对单点上限和整题预算，
  包括重新推导的语言。任一超限返回 `409 JUDGING_STATE_CONFLICT`，不切换数据。检查通过后在独立事务内为新组写入
  MANUAL 限制及审计，成功返回 204。只沿用时间和内存数值，不复制实测结论。推导使用新数据的 I/O 规模。
  基准语言已关闭而无法核对基准、没有可沿用记录时，先在运行限制中建立可核对的设置。
- 题目服务按题互斥管理限制写入与切换，远程调用不占用题目行锁。准备完成后复核写入权、题目、语言和旧数据，
  在一个本地事务里切换数据地址及限制组，并记录旧数据引用与审计。准备或复核失败时，线上仍使用旧组。
  没有被题目引用的预备组不参与解析，恢复相同指纹也不会使它生效。旧组有尚在运行的标定时拒绝准备，超过标定调用期限的记录先记失败，迟到的结果不能写入有效限制。
- 管理端限制读写、标定、撤销、就绪检查和公开作答语言检查，在题目服务到判题服务的请求中使用可选查询参数
  `limitSetId`（UUID），省略只访问初始组。执行配置从题目服务同一响应取得组号与指纹。
  正式提交和自测的 ExecutionProfile 都必须包含 `testDataDigest`。自测只用该数据确定限制，执行时使用用户提供的输入。
  正式提交将指纹和解析出的限制一起冻结到 JudgeInput，判题、重试和回收按[测试数据协议](./testdata.md)处理。
