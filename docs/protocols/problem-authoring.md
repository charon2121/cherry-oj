# 自动出题协议

## 快速使用

管理员登录后从私有题目的「自动出题」打开工作台，也可提交一份符合 `ProblemAuthoringJobRequest` 的 JSON。

```sh
curl -fsS "$CHERRY/api/admin/problems/$PROBLEM_ID/authoring/jobs" \
  -b "$COOKIE_JAR" -H "X-CSRF-Token: $CSRF_TOKEN" -H "X-Expected-User-Id: $ADMIN_ID" \
  -H 'Content-Type: application/json' --data-binary @request.json
```

HTTP 202 返回现有或新任务，`Location` 指向详情。详情显示当前尝试和阶段。报告为 UTF-8 纯文本，访问仍需管理员身份。

同一路径的 GET 列出任务。可选的 `capabilities.build` 和 `capabilities.ai` 分别表示部署是否配置执行器和模型，
缺少 `capabilities` 时两项均未知。配置状态不能证明服务在线，也不能替代管理员权限和题目状态检查。
即使当前未配置执行器或模型，仍可查看历史任务，按原规则审核已有产物。

## 只用标程生成答案

在用私有题可以向同一接口发送 `kind=BUILD`、`rowVersion` 与 [AnswerPlan](../../contracts/problem-authoring.schema.json) 格式的 `input`。
`mode=ANSWERS_ONLY` 时提交本题的一门语言、标程、单点限制和 1 至 64 组具名输入。名称遵循测试数据文件主名规则，按提交顺序执行并应用。
每份输入和标程各至多 64 KiB UTF-8，允许空输入，保留空白。请求和冻结输入各自受 8 MiB 上限约束。
题目模块冻结当前语言的驱动和前缀，执行器仅运行标程。逐点运行成功且取到完整输出才导出候选 ZIP，输出截断或程序失败时不能应用。
任务摘要和执行结果回显 `mode`。成功时唯一语言的 `verdict=RAN` 表示标程已运行，`status=NOT_RUN` 表示未执行独立验题。
管理员审核候选与原数据的差异后主动应用，再手动设置运行限制或用标程标定。未传模式的完整验题和题包重建保留全部校验条件。

## 用程序生成测试数据

在用私有题可以提交 `kind=BUILD` 和 [GeneratePlan](../../contracts/problem-authoring.schema.json#/$defs/GeneratePlan)。
以下示例用于已配置 C++ 的 ACM 加法题，`rowVersion` 取编辑时看到的题目版本。

```json
{
  "kind": "BUILD",
  "rowVersion": 0,
  "input": {
    "mode": "GENERATE_CASES",
    "generatorSource": "#include <iostream>\nint main(){long long n; if(!(std::cin>>n))return 1; std::cout<<n<<' '<<2*n<<'\\n';}",
    "languageId": "cpp",
    "referenceSource": "#include <iostream>\nint main(){long long a,b; if(!(std::cin>>a>>b))return 1; std::cout<<a+b<<'\\n';}",
    "limits": {"cpuNs": 1000000000, "clockNs": 3000000000, "memoryBytes": 268435456},
    "cases": [{"name": "positive", "generatorInput": "2\n"}, {"name": "zero", "generatorInput": "0\n"}]
  }
}
```

题目模块冻结为 `RunnerGenerateInput`。1–64 个名称唯一的测试点按请求顺序执行和导出，命名与 `ANSWERS_ONLY` 相同。
每点将 `generatorInput` 原样作为独立 C++ 生成器的 stdin，种子与规模由参数或源码固定，禁止依赖时钟和外部状态。
生成器按契约中的固定出题工具限制运行。生成器 stdout 是该组输入，随后交给 `languageId` 对应的标程，标程 stdout 是预期输出。
`limits` 仅约束标程。CORE 模式只给标程拼接冻结的前缀和驱动。

两份源码、每份参数、每个输入和输出分别最多 64 KiB UTF-8。允许空参数、空输入和空输出，保留原始空白。
任一点编译、执行或输出完整性检查失败，整批不提供可应用的候选。阶段依次为 `GENERATOR`、`ANSWERS` 和 `EXPORT`。
任务摘要与执行结果回显 `GENERATE_CASES`。成功时标程语言为 `RAN` 和 `NOT_RUN`，未进行独立验题。
管理员可分别查看每组文件，确认后追加或整套替换。仅更新输出仍专用于 `ANSWERS_ONLY`。

## 候选预览

对成功的 BUILD 任务，管理员在应用前可以按判题顺序逐组核对候选文件。

```sh
curl -fsS -b "$COOKIE_JAR" \
  "$CHERRY/api/admin/problems/$PROBLEM_ID/authoring/jobs/$JOB_ID/candidate?testDataDigest=$DIGEST&ordinal=1"
```

`testDataDigest` 取任务结果中的候选指纹。`ordinal` 从 1 起，省略时读取第一组。响应见
[ProblemAuthoringCandidate](../../contracts/web-api.openapi.json#/components/schemas/ProblemAuthoringCandidate)，
`names` 是全部文件主名，`input` 和 `output` 是本组 UTF-8 原文，各自至多 64 KiB，保留空白和换行。
Web 入口返回 `Cache-Control: no-store`。

仅在用私有题可读取，沿用比对的材料、运行环境、原数据和候选校验。指纹格式或序号无效返回 400。
基线过期、指纹不匹配或候选已不可读取时返回 409，需重新核对或构建。预览不发布数据，也不改变应用确认流程。
这项读取兼容完整验题、题包重建、仅生成答案和用程序生成测试数据，原有任务详情和报告格式保持不变。

## 参与方

- 浏览器使用 [Web API](../../contracts/web-api.openapi.json)，单体入口核验管理员会话、角色及写入前置条件。
- 题目模块拥有任务、输入快照、产物和应用审计。任务与[通知](./task-messages.md)同事务保存，消费者按任务编号读取。
- 题目模块在私有目录启动 `problem-build`。进程参数、大小限制、进度和结果的真源为 [RunnerInput、RunnerProgress 和 RunnerResult](../../contracts/problem-authoring.schema.json)。代码通过现有原生节点的 [试运行协议](./judge-api.md) 执行。
- 可选的 OpenAI Responses 只接收管理员提交的知识点、难度、目标和明确选中的既有 AI 提案及修订指令。AI 结果存为候选，管理员确认后可填入私有题目编辑器，再运行确定性验题。

## 并发与失败

普通自动出题对相同构建快照和输入复用任务。题包重建按管理员提供的幂等键重放同一次请求，更换幂等键会重新执行。后台一次执行一个任务，最多等候 16 个。取消会终止正在执行的尝试，迟到的结果不能覆盖当前尝试。失败或取消后可重试同一冻结输入，最多 5 次。执行器失联的任务在租约到期后标记中断。

成功构建绑定产物指纹。候选 ZIP 按[测试数据协议](./testdata.md)与管理端上传共用文件校验规则，保留审核过的测试点顺序。应用需要管理员操作，提交审核时的 `rowVersion` 和该指纹。服务持题目行锁检查私有状态、行版本、原有数据地址、样例与语言配置。发布时核对指纹，应用、当前地址与审计在同一事务生效。重复应用返回原收据。设置运行限制和公开继续走各自的接口。

向 `POST /api/admin/problems/{problemId}/authoring/jobs/{jobId}/apply` 提交 [ProblemAuthoringApplyRequest](../../contracts/web-api.openapi.json#/components/schemas/ProblemAuthoringApplyRequest)。可选的 `mode` 决定应用方式。

- 省略或传 `REPLACE` 时使用整套候选，兼容原有调用。
- `APPEND` 保留当前全部测试点，按候选顺序在末尾追加。没有原数据时直接使用候选。
- `UPDATE_OUTPUTS` 仅适用于 `ANSWERS_ONLY` 产物。每个候选必须唯一匹配同名的原测试点且输入逐字节相同。仅更新匹配点的输出，保留所有输入、其余输出和原有顺序。
- 追加重名、更新时名称或输入不匹配、测试点数量超限或非法模式返回 422，合并后超出字节限制返回 413。基线或候选已变化时返回 409，须重新核对并构建。失败不会只发布一部分。

请求中的 `testDataDigest` 始终是审核过的候选指纹。服务端按最终顺序计算整套指纹，HTTP 200 返回实际生效的完整 `TestData`。
对同一任务再次应用只返回首次收据，即使改了模式也不会再次写入。已应用任务的详情以 `appliedTestDataDigest` 返回该收据中的整套指纹，未应用时省略。
追加和更新输出后，整套指纹可能与候选指纹不同。判断是否仍为当前数据时对比整套指纹。

执行器按冻结输入中的 `cases` 顺序执行、生成产物和计算指纹。完整验题按名字冻结，两种生成模式保留请求顺序，题包重建保留作者保存的判题顺序。题包的原测试数据由题目模块在成功后独立比对，执行器只收到展开后的构建输入。

执行器使用 `schemaVersion: 1`。任务输入出现未知字段或未知版本时拒绝。进程退出成功且结果完整才可应用产物。语言验证记录参考解、CORE 起始代码和实际资源使用，当前在线节点和运行限制由公开检查提供。

CLI 的运行配置和本地示例见 [problem-build](../../apps/judge-engine/cmd/problem-build/README.md)。

## 实测记录

2026-12-28，通过 SSH 回环把本地 `problem-build` 接到原生 Linux 沙箱。固定 A+B 生成器和标程完成 5 组数据，
候选 ZIP 中 10 个文件的顺序和内容逐字节核对通过。结果为 `GENERATE_CASES`、`SUCCEEDED`、`RAN` 和 `NOT_RUN`。
该验收仅覆盖生成流程，未连接外部模型或写入已有题库。

2026-11-24，隔离的 Gateway、problem-service、MySQL 与原生 Linux 判题节点完成后台构建、去重、取消、重试和失败报告验证。
并发上传后旧构建无法应用，同一产物再次应用只返回原收据。CORE 单任务通过 C、C++、PyPy、Java 的参考解、错误解和起始代码检查。
ACM 产物经标定和显式公开后，普通用户正式提交得到 AC（6/6）。OpenAI 适配器使用本地模拟端点核对发送字段和候选校验。
