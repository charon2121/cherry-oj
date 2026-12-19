# Cherry OJ 题目导出格式 v1

**v1 文件格式已于 2026-12-08 确认。** 一份 Cherry OJ 原生 JSON 保存一道题的出题材料和当前测试数据。材料齐全时，目标站可以据此独立生成测试数据，并与导出时的原始文件逐字节核对。字段与结构以[题包 JSON Schema](../../contracts/problem-package.schema.json) 为准。

## 1. 快速使用

以下是一份完整的 `consecutive-sum.cherry-problem.json`。题目要求计算两个整数之和。生成器读入起点 `n`，生成一对相邻整数。标程直接求和，独立核对解累加输入。减法错误解应在 `negative` 点得到 WA。第二个点排在公开样例之后。保存下列 JSON 后，可用 `jq -r '.testData.testcases[].name' consecutive-sum.cherry-problem.json` 查看判题顺序。

```json
{
  "format": "cherry-oj.problem",
  "schemaVersion": 1,
  "problem": {
    "slug": "consecutive-sum",
    "title": "两数之和",
    "difficulty": "EASY",
    "tags": ["入门"],
    "codeMode": "ACM",
    "checkerType": "DEFAULT",
    "statementMarkdown": "计算两个整数的和。",
    "inputDescriptionMarkdown": "一行，两个整数 a 和 b。",
    "outputDescriptionMarkdown": "输出 a + b，并换行。",
    "constraintsMarkdown": "两个整数均在 [-100, 100] 内。",
    "hintMarkdown": null,
    "samples": [
      {"ordinal": 1, "input": "2 3\n", "output": "5\n", "explanationMarkdown": null, "intentionallyEmpty": false}
    ],
    "languages": [
      {
        "id": "cpp",
        "allowed": true,
        "starterCode": "",
        "judgeTemplate": null,
        "referenceSource": "#include <iostream>\nint main() {\n    int a, b;\n    std::cin >> a >> b;\n    std::cout << a + b << '\\n';\n}\n"
      }
    ],
    "limitHints": [
      {"kind": "BASE", "languageId": "cpp", "cpuNs": 1000000000, "memoryBytes": 268435456, "clockNs": null}
    ]
  },
  "authoring": {
    "generatorSource": "#include <iostream>\nint main() {\n    int n;\n    if (!(std::cin >> n) || n < -100 || n >= 100) return 1;\n    std::cout << n << ' ' << n + 1 << '\\n';\n}\n",
    "validatorSource": "#include <iostream>\n#include <string>\nint main() {\n    int a, b;\n    std::string extra;\n    return (std::cin >> a >> b) && a >= -100 && a <= 100 && b >= -100 && b <= 100 && !(std::cin >> extra) ? 0 : 1;\n}\n",
    "oracleSource": "#include <iostream>\nint main() {\n    int value, sum = 0;\n    while (std::cin >> value) sum += value;\n    std::cout << sum << '\\n';\n}\n",
    "answerLanguageId": "cpp",
    "cases": [
      {"name": "sample", "generatorInput": "2\n", "oracle": true, "sampleOrdinal": 1},
      {"name": "negative", "generatorInput": "-3\n", "oracle": true}
    ],
    "languages": [
      {
        "languageId": "cpp",
        "solutionPrefix": null,
        "limits": {"cpuNs": 1000000000, "clockNs": 3000000000, "memoryBytes": 268435456},
        "wrongSolutions": [
          {"witnessCaseName": "negative", "source": "#include <iostream>\nint main() {\n    int a, b;\n    std::cin >> a >> b;\n    std::cout << a - b << '\\n';\n}\n"}
        ]
      }
    ]
  },
  "testData": {
    "digest": "70affe3eac90c681ccc5d31a5b99b5da92666b85bf1c3224888004adb83e2c16",
    "testcases": [
      {"name": "sample", "input": "2 3\n", "output": "5\n"},
      {"name": "negative", "input": "-3 -2\n", "output": "-5\n"}
    ]
  }
}
```

## 2. 信封与编码

管理员发起导出。写入方读取同一道题已保存的内容和私有资产，将其写成一个 UTF-8 JSON 文件，供另一 Cherry OJ 实例或本地工具读取。建议文件名为 `<slug>.cherry-problem.json`，内容类型为 `application/json`。读取方按文件内容识别格式。

| 顶层字段 | 类型与含义 |
| --- | --- |
| `format` | 固定字符串 `"cherry-oj.problem"`。 |
| `schemaVersion` | 固定整数 `1`，只标识文件格式。 |
| `problem` | 必填对象，保存题目内容、语言材料及限额建议，见 §3。 |
| `authoring` | 生成方案对象或 `null`。从未保存方案时写 `null`。已保存的材料即使尚待补齐也应保留，见 §4。 |
| `testData` | 当前测试数据对象或 `null`。只有题目确实尚无测试数据时写 `null`，见 §5。 |

每个文件恰含一个 JSON 对象。文件自身使用无 BOM 的 UTF-8。对象键顺序和排版空白可以变化，数组顺序按各字段定义。拒绝重复键、未知字段、无效 UTF-8、未配对的代理码点、非整数数值和根对象之后的非空白内容。读写双方必须精确处理整数。

除明确写为「可省略」的字段外，字段均须出现。允许 `null` 的位置必须显式写出。`""` 是长度为零的文本。解码后按 Unicode 标量值保留每个字符串，禁止自动去空格、转换行尾格式、增删末尾换行、移除内容开头的 U+FEFF 或做 Unicode 规范化。下文「字符」按 Unicode 码点计，「字节」按解码后的 UTF-8 计。

## 3. 题目内容 `problem`

| 字段 | 类型、范围与顺序 |
| --- | --- |
| `slug`、`title` | `slug` 为 1–128 个 ASCII 字符，匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`，供目标站建议题目地址。`title` 为 1–512 字符且含非空白字符。 |
| `difficulty`、`tags` | 难度为 `UNRATED`、`EASY`、`MEDIUM`、`HARD` 之一。标签为有序字符串数组，0–20 项，每项 1–32 字符、非空白、无首尾空格且唯一。 |
| `codeMode`、`checkerType` | 模式为 `ACM` 或 `CORE`。v1 的比对器只支持 `DEFAULT`。遇到其他值须报告不兼容。 |
| 五段 Markdown | `statementMarkdown`、`inputDescriptionMarkdown`、`outputDescriptionMarkdown` 为字符串，草稿允许空串。`constraintsMarkdown`、`hintMarkdown` 为字符串或 `null`。每段最多 16,777,215 字节。保留 Markdown 源文与链接地址。外链或相对地址指向的资源须另行迁移。 |
| `samples` | 0–100 个有序样例。每项有整数 `ordinal`，从 1 连续且等于数组位置。`input`、`output` 为字符串，`explanationMarkdown` 为字符串或 `null`，三者各至多 1,048,576 字符。`intentionallyEmpty` 仅用于兼容 v1。新导出固定写 `false`。旧包仅当两侧都是 `""` 时允许为 `true`，导入时忽略此标记，保留样例原文。双空样例可以保存在私有题目中，公开前必须填写至少一侧或删除该组。 |
| `languages` | 题目持有的语言材料数组，`id` 唯一。按数组顺序取 `allowed: true` 的项目即配置的作答语言，须有 1–32 门。`allowed: false` 用于题目仍持有材料、但未向学生开放的语言。 |
| `limitHints` | 显式标定限额的建议数组，没有已保存的建议时写 `[]`。定义见下。 |

每个语言对象有五个字段。

| 字段 | 规则 |
| --- | --- |
| `id`、`allowed` | 语言 ID 匹配 `^[a-z][a-z0-9-]{0,31}$`，具体语言由 Cherry OJ 语言目录定义。`allowed` 为布尔值。实时就绪资格由目标站计算。 |
| `starterCode` | 给学生的起始代码，字符串，最多 1,048,576 字符，允许 `""`。 |
| `judgeTemplate` | ACM 写 `null`。CORE 写该语言的完整驱动源码，尚未填写时写 `null`。源码须含非空白字符，最多 1,048,576 字符。 |
| `referenceSource` | 管理员保存的原始标程，非空白字符串，最多 1,048,576 字符，未保存为 `null`。ACM 为完整程序，CORE 为加平台前缀之前的核心代码。生成方案按语言 ID 引用此处的唯一原文。 |

每条限额建议恰含 `kind`（`BASE` 或 `OVERRIDE`）、`languageId`、`cpuNs`、`memoryBytes` 和 `clockNs`。CPU 和内存为正整数，墙钟为正整数或 `null`。整数的上限为 9,223,372,036,854,775,807。基础建议至多一条，每门语言至多一条建议。优先导出管理员已保存的限额建议。没有单独保存建议时，可取原站针对当前测试数据明确设置的基础或覆盖限额。推导值和运行峰值不进入该数组。

两类建议的 `languageId` 均采用上述语言 ID 语法，可以引用已从题目移除的语言。例如 C++ 入口关闭后，其基础标定仍可能是其他语言的推导依据。若 `problem.languages` 中已无该项，目标站只保存这一条限额建议。后续标定须按目标站的语言配置、标程与权限另行验证。[运行限制协议](./limits.md)

## 4. 可编辑的生成方案 `authoring`

生成方案保存作者提供的原文与引用。现有构建任务会展开样例绑定并拼接 CORE 源码。只有作者明确保存的原文可作为题目资产，旧任务记录、学生提交、AI 提案和源码指纹均不能自动补入。生成器、输入校验器和独立核对解沿用自动出题的 C++ ACM 程序约定。生成器读取一个点的参数并输出题目输入。输入校验器读取该输入，以退出码 0 表示合法。标程与独立核对解分别读取同一份输入并给出答案。[自动出题协议](./problem-authoring.md) · [现行构建输入契约](../../contracts/problem-authoring.schema.json)

| 字段 | 类型与语义 |
| --- | --- |
| `generatorSource`、`validatorSource`、`oracleSource` | 各为非空白源码字符串，最多 65,536 字节，尚未填写为 `null`。 |
| `answerLanguageId` | 生成期望输出所用标程的语言 ID，尚未选择为 `null`。 |
| `cases` | 0–1,000 项有序数组，名字唯一，数组顺序就是本方案要生成的判题顺序。 |
| `languages` | 0–32 项验题配置，按 `languageId` 唯一。参加验题的语言可少于题目配置的作答语言。 |
| `toolchainDigests` | **可省略**的对象。键为本方案使用的语言 ID（含出题工具的 `cpp`），值为源站已知的工具链清单原始字节 SHA-256，64 位小写十六进制。只记录有依据的条目，供诊断运行环境差异。 |

每个生成点含 `name`、`generatorInput` 和布尔值 `oracle`。`name` 采用 §5 的测试点名规则。`generatorInput` 为传给生成器的完整 stdin，最多 65,536 字节，空串有效。随机种子及影响生成的参数必须固化在该输入或源码中。重建不得依赖当前时间、外部网络、原站路径或包内成品数据。以下两个字段均可省略。

- `expectedOutput` 为作者独立给出的期望输出，按单个测试文件的大小预算处理。出现时包括空串在内都要按原字节核对。生成的输出始终取自标程。
- `sampleOrdinal` 为 1–100 的整数，指向题面样例。构建时须同时核对生成输入、生成输出与该样例。如果还写了 `expectedOutput`，两项期望必须逐字节一致。

每项验题配置含以下字段。

| 字段 | 规则 |
| --- | --- |
| `languageId` | 引用 `problem.languages[].id`，通过它取得起始代码、驱动和标程。 |
| `solutionPrefix` | ACM 写 `null`。CORE 保存本方案使用的源站前缀原文，1–65,536 字符，以 LF 结尾，且不含 CR 或 NUL。原文缺失写 `null`。重建时在隔离环境内用此前缀拼接核心代码。目标站公开作答使用目标站前缀。两个前缀都可得时比较原文并提示差异，原文缺失时标为无法核对。 |
| `limits` | 尚未填写为 `null`。已填写时是含 `cpuNs`、`clockNs`、`memoryBytes` 的对象，均为正整数，上限依次为 10,000,000,000、120,000,000,000、1,073,741,824。这是验题程序的单点预算，作用域独立于 §3 的正式标定建议。 |
| `wrongSolutions` | 0–16 项。每项有 `source`（非空白原始源码，最多 65,536 字节）和 `witnessCaseName`（§5 的名字），表示该错误解应在哪个生成点得到 WA。CORE 填原始核心代码。 |

**能够执行的完整方案**需要三份出题工具、至少一个点和一门验题语言。答案语言必须在验题语言中。每门验题语言须有标程、运行预算，且每份错误解须指定方案内的见证点，至少保留一份。CORE 还须具备驱动、前缀和可运行的起始代码。每个生成点须有独立核对依据（`oracle: true`、独立期望输出或样例），且至少一项使用独立解。至少需要一组公开样例，每组恰好绑定一个生成点。独立核对解应与标程独立编写。缺项、样例引用过期或当前构建器能力不足时，应列出阻止重建的原因，仍可恢复有效的题目材料和现有测试文件。

构建时，生成的样例输入、标程生成的样例输出、显式期望与独立核对解的输出，按各自对应的 UTF-8 原字节比对。随后使用 `DEFAULT` checker 检查各语言标程在每点得到 AC、每份错误解在其见证点得到 WA 且其余点为 AC 或 WA。CORE 起始代码只须在公开样例上正常运行，允许返回占位值。[自动验题约定](./problem-authoring.md)

## 5. 当前测试数据 `testData`

有数据时对象恰含 `digest`（64 位小写十六进制）和 `testcases`（1–1,000 个有序测试点）。每项恰含三个字符串字段。

| 字段 | 规则 |
| --- | --- |
| `name` | 匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,123}$`。同一数组内按 ASCII 区分大小写且唯一。 |
| `input`、`output` | 分别为 `<name>.in`、`<name>.out` 的完整 UTF-8 文本。两者均可为零字节。字段缺失表示文件损坏。 |

按数组顺序将每个字符串还原为 UTF-8 字节，依照既有测试数据协议计算整组 SHA-256。写入方必须与源数据清单核对，读取方必须与包中 `digest` 核对。交换两个测试点会改变指纹。缩进或 JSON 转义形式可以变化，将内容相同的换行写成 `\n` 或 `\u000a` 得到同一指纹。指纹只覆盖测试点名字、顺序和文件字节。[测试数据指纹算法](./testdata.md#指纹-digest)

测试文件、整组数据和整个 JSON 的接收预算由部署声明。读取方须分别限制原文件字节数、所有测试文件字节之和与实际 JSON 字节数。超限应报告实际值与允许值。现有测试数据存储默认单文件 64 MiB、整组 1 GiB。文件编辑器、普通 JSON API、试运行输出摘录各有独立上限。大包可流式读写，输出成功要求每个文件完整。

## 6. 写入、读取与复现

1. **写入已保存的材料。** 只允许管理员导出完整题包。固定同一道题的题面、样例、语言和方案，以及测试数据地址与指纹，再读取内容。并发编辑时可以完成原快照，或放弃后重试。测试数据单独保存，单看题目的行版本不能证明快照一致。导出不保存页面草稿。已配置资产读取失败时中止整包，禁止用 `null` 替代。历史上从未保存过的标程可明确导出为 `null`。
2. **读取与恢复。** 先校验格式、版本、字段和实际数据指纹，预检目标语言与存储预算。有效的题包可恢复为新 ID 的私有在用题，同名 `slug` 由管理员另选。新题的权限、标定、公开和审计由目标站建立，历史提交归原实例。接收动作不运行任何源码，不拉取外链。预检失败或恢复中断时不得留下部分可见的题目。隐藏输入、答案、标程与 CORE 驱动只走管理员授权渠道，不进入普通用户响应或日志。
3. **从头构建。** 管理员显式发起后，构建器只读取 `problem` 中的出题材料及 `authoring`，按 §4 在沙箱内执行。构建器无权读取 `testData`。在新目录按 `cases` 顺序写出输入和答案，检查样例、独立期望、各语言参考解与错误解。工具链或资源不满足时返回执行原因。构建需要完整输出，截断时中止。
4. **独立比对。** 构建完成后才由比对方读取 `testData` 并核对名字、顺序、两端字节与总指纹。完全相同才可称「已在本站复现」。该结论绑定当次构建材料、环境与被比对的数据，任一项变化后须重新验证。新增、缺失、顺序变化或单侧文件不同，应分别指出。若 `testData: null`，本次只能报告「已生成，尚无原数据可比对」。管理员手改 `.out`、生成方案独立更新或两份清单顺序不同，都允许作为真实现状导出。
5. **应用候选。** 只有通过 §4 全部验题检查的产物才可供应用。如果该产物与当前数据不同，管理员可以单独审核这些差异。应用前复核题目、当前数据和候选指纹仍与审核时一致。构建或验题失败时只保留诊断与原数据。后续设置运行限制和公开分别执行。同一次操作的重试可复用结果。用户要求再次验证时必须实际执行新的构建。

## 7. 版本、失败与验证边界

新增字段、改变字段含义、改变数组的顺序语义、字节编码或指纹规则须升级文件版本。v1 读取方在预检时拒绝未知版本或字段，并指出需要的支持版本或字段路径。

读取方在解析时检查文件编码和重复键，再用 JSON Schema 校验字段、类型与取值。带 `x-max-utf8-bytes` 的文本须按解码后的 UTF-8 字节数检查。按 ID 或名字判重、连续样例序号、跨字段引用和数据指纹由读取方按本文核对。结构校验通过后，生成方案是否齐备、目标站能否执行及生成结果是否一致，仍依 §4–6 分别判定。

| 情形 | 读取方的结论与恢复动作 |
| --- | --- |
| 格式不匹配、重复键、非法名字、测试点重名、指纹错误 | 拒绝整个文件，定位字段或测试点，修正或重新导出后再读。 |
| 目标站缺少语言配置、存储超限，无法原样持久化 | 报告目标站限制，调整接收条件后重试。读取方必须完整保留语言、测试点和原文。 |
| `authoring: null`、标程缺失、节点离线、执行器只支持部分生成点 | 恢复有效的当前数据，分别报告缺材料、环境不可用或能力不足。 |
| 格式、数据均有效，重新构建后仅一个输出不同 | 报告具体的 `<name>.out` 差异，保留两份结果待审核。 |

现行 `problem-build` 按冻结方案中的数组顺序运行和生成候选。它至多支持 64 个点，名字须以小写字母开头，限定小写字母、数字和连字符；每次 1–4 门验题语言，标准输出须非空并满足试运行摘录上限。包中合法的数字名字、空输出和大文件可以原样迁移；重建预检报告已知的能力限制。[构建器使用说明](../../apps/judge-engine/cmd/problem-build/README.md)

**示例实测。** 2026-12-08 在 macOS arm64 上用 Apple Clang 17（C++17），从 §1 的生成方案及源码在两个空目录各构建一次。两轮都按 `sample`、`negative` 顺序得到相同的四份文件，共 15 字节，指纹与示例的 `testData.digest` 一致。独立核对解与标程输出一致，减法错误解在 `negative` 输出 `-1\n`，期望为 `-5\n`。另将成品 `negative.out` 改为 `-6\n` 后，仅该文件报告不同。该次验证覆盖示例源码、顺序、文件字节和指纹。题包实现另有 MySQL 8.4 导入导出往返测试及浏览器交互回归。两套部署间的迁移和原生 Linux 沙箱内的完整复现仍待验收。

## 8. 管理后台接口

以下路径相对于 `/api/admin/problems`。Gateway 核对管理员身份，写请求携带 `X-CSRF-Token`，响应使用 `Cache-Control: no-store`。除下载外，成功响应沿用 `ApiSuccess` 信封。字段与响应定义见 [Web OpenAPI](../../contracts/web-api.openapi.json)。

| 请求 | 输入与结果 |
| --- | --- |
| `GET /{problemId}/package` | 下载已保存快照，文件名为 `<slug>.cherry-problem.json`。成功响应为原始题包 JSON。 |
| `POST /import/preview` | 正文为原始题包 JSON。返回建议标识、标题、可作答语言、样例和测试点数量及材料提示。预检不创建题目。 |
| `POST /import?slug=…` | 原始题包 JSON，必填 UUID 请求头 `Idempotency-Key`。成功返回 201 和新题的 `id`、`slug`。同一管理员可用同一键、相同标识与相同文件字节重试。 |
| `GET /{problemId}/package/materials` | 读取题目行版本、按语言保存的标程、生成方案及限额建议。 |
| `PUT /{problemId}/package/materials` | 携带读取时的 `rowVersion`，整体替换上述三类私有材料。标程清单须覆盖题目持有的每门语言，清除标程时将该项的源码显式置为 `null`。限额建议保留 64 位整数精度。 |
| `POST /{problemId}/package/rebuild` | 正文为 `{"rowVersion":…}`，携带 UUID 请求头 `Idempotency-Key`。返回 202 和出题任务详情，新验证使用新键。通过原任务入口查询进度、取消、读取报告。 |
| `GET /{problemId}/authoring/jobs/{jobId}/comparison` | 成功构建后可读取比对状态、原数据指纹、候选指纹及逐点变化。两侧的序号从 1 开始，缺少的一侧为 `null`。管理员核对后可用既有任务的 `apply` 操作应用候选。 |

标识冲突、重试键复用于不同请求、保存版本过期或候选应用基线改变时返回 409。接收预算超限返回 413。无可用执行器时仍可完成材料迁移。[后端配置](../../apps/server/CONFIGURATION.md)
