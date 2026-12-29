# AGENTS.md

本文件是智能体与人共用的协作入口。仓库内所有 AI 开发、修复、审查和交付任务都从这里开始，委派出去的工作沿用同一规范。
先读本文件、[产品原则](./docs/product-principles.md)与[交互规范](./docs/UX_SPEC.md)，再按任务读取下文对应的资料。

## 一、授权边界

1. **审核落在协议上。** 跨进程、跨语言的约定以 [`docs/protocols/`](./docs/protocols/README.md) 与
   `contracts/` 为准。要改协议或契约时，先把改动本身给用户审核，确认后再实施；不为开发过程另写
   需求、方案、任务或验证文档。工程规范和必要验证始终生效。
2. **按用户实际授权做事。** 不越过已确认目标和范围；关键取舍改变、范围扩大或存在影响决定的未知时，
   先说明并解决对应问题。只要求文档时只交付文档，不延伸到业务实施。
3. **不能代替人接受结果。** 技术完成、测试全绿不能写成用户已接受，也不能伪造授权记录。
4. **尊重已确认设计。** 命名、契约字段和职责边界有讨论依据；改动前查依据，拿不准且影响决定时先澄清。
5. **按资料的职责判断。** `docs/product-principles.md` 用于产品取舍，[PRD](./docs/product.md) 确定业务范围和已批准的具体规则，
   `docs/UX_SPEC.md` 约束交互。协议与契约定义接口语义。代码、测试和审计说明实际表现，审计建议和历史偏好是否适用以其确认范围为准。
   发现材料冲突时，先定位冲突和影响，按现行确认的边界推进可独立完成的部分。需要改变业务规则或契约时，按本节取得确认。

## 二、动手之前必须先读

动手之前先在下表里找到对应行，把它指向的文档读完，再写第一行代码或第一句文档。读之前不要开始改，也不要一边改一边回头查。

| 你要做什么                                 | 先读                                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| 改动跨进程、跨语言的约定（接口、报文、文件格式） | [`docs/protocols/`](./docs/protocols/README.md) 的总览与对应协议；改动先交用户审核                                 |
| 改动涉及用户能力、流程、权限或可见信息     | [`docs/product-principles.md`](./docs/product-principles.md)、[`docs/UX_SPEC.md`](./docs/UX_SPEC.md)、[`docs/product.md`](./docs/product.md) 与关联已确认设计 |
| 需要知道服务职责、数据所有权、消息与接口边界 | [`docs/architecture.md`](./docs/architecture.md)：拓扑图、模块数据所有权、RabbitMQ 与 HTTP 契约                            |
| 写 Go（judge / 执行层）                    | [`coding-standards/languages/go.md`](./docs/coding-standards/languages/go.md)                                                       |
| 写 Java（`apps/server`）                   | [`coding-standards/languages/java.md`](./docs/coding-standards/languages/java.md) + [`coding-standards/frameworks/spring.md`](./docs/coding-standards/frameworks/spring.md) + [`apps/server/TOOLCHAIN.md`](./apps/server/TOOLCHAIN.md) |
| 写 TypeScript                              | [`coding-standards/languages/typescript.md`](./docs/coding-standards/languages/typescript.md) + [`apps/web/TOOLCHAIN.md`](./apps/web/TOOLCHAIN.md) |
| 写 Python（`scripts/`、`deploy/`）         | [`coding-standards/languages/python.md`](./docs/coding-standards/languages/python.md)                                               |
| 动任何 Web UI、组件、样式或主题 | TypeScript 栏所列资料，**外加** [React 规范](./docs/coding-standards/frameworks/react.md)、[Web UI 开发约定](./docs/design-system.md) 和 [视觉约定](./docs/DESIGN.md)。按下方索引查 HeroUI v3 文档，交付前核对自检八问。 |
| 写任何代码前                               | [`coding-standards/general.md`](./docs/coding-standards/general.md)：通用编码指令与优先级规则                              |
| 本项目自己踩出来的跨语言约定               | [`coding-standards/project-conventions.md`](./docs/coding-standards/project-conventions.md)：命名、单位与契约、零值陷阱、错误边界、资源、依赖方向、待办锚点、测试 |
| 提交、hooks、CI 细节                       | [`docs/git-workflow.md`](./docs/git-workflow.md)                                                  |
| 各模块当前成熟度                           | [`docs/status.md`](./docs/status.md)：哪些部分已经能跑、哪些还是骨架                                                      |

顶层每个目录 = 一套构建工具 / 一种技术栈，互不侵入。跨服务与跨语言的共享 DTO 只在 `contracts/`
定义；`docs/` 只接收已确认、长期有效的全局事实与协议；开发过程的记录留在提交说明里。
`tutorial/`、`notes/`、`test/`、`draft/`、`dev-dependency/` 在 `.gitignore` 中，新克隆不保证存在。

### HeroUI v3 文档索引

- 在 `apps/web` 安装依赖后，先读 `node_modules/@heroui/react/docs/llms.txt`，再按索引打开同版的
  `components/<组件名>.md` 和相关 `guides/`。未安装时可先查 [React 在线索引](https://heroui.com/react/llms.txt)。
- 直接组合 `@heroui/react` 导出的组件。组件与主题分别使用仓库 `.agents/skills/` 下的
  `heroui-react` 和 `heroui-theming`。从 `apps/web` 运行技能脚本，让它们找到当前项目的依赖。
- 需要在线文档、源码或样式时使用项目 MCP 服务 `heroui-react`。版本差异以项目实际安装的类型、文档和 CSS 为准。
  [开发环境与示例命令](./apps/web/README.md#heroui-代理工具)

### 开发与体验反馈的处理流程

1. **确认任务。** 涉及用户体验时，先沿正常入口梳理流程，说明用户角色、操作对象、起点、期望结果和下一步。
   将明确请求、已确认规则、实测表现和待验证假设分开。发现隐性需求时，说明它来自哪条用户路径和具体风险。
2. **识别同类场景。** 每次处理用户提出的体验意见，都检查其他使用相同对象关系、操作效果或状态规则的入口。
   结合实际流程核对角色、对象与值的来源、切换与返回、取消与失败，以及有草稿或已有数据的情形。
   在当前授权范围内修复已确认问题。涉及其他模块或产品取舍时，列出查到的差异和影响，按授权范围决定后续处理。
3. **判断规范是否需要更新。** 界面偏好按用户指定的页面、组件或状态适用。
   已有规范能解释问题时，按该规则修复和复核同类入口。得到确认且会长期影响其他功能的原则，写入相应的 `docs/product-principles.md` 或 `docs/UX_SPEC.md`。
   涉及具体业务范围或协议的决定同步更新其真源。证据或确认不足的结论保留为待验证项。
4. **从用户路径验证。** 用与改动相称的检查验证正常流程、相邻入口和最可能的回归。
   有浏览器能力时，实际走过受影响的交互，按需覆盖键盘、窄屏以及取消、失败和恢复。
   纯文档任务检查规则一致性、链接和交付范围。交付时说明验收证据、同类入口的检查结果、规范判断和仍待验证的范围。

## 三、跨语言铁律

违反下面几条写出来的不是风格问题，是错误，且它们跨语言生效。
展开的理由、案例和踩坑来源见 [`project-conventions.md`](./docs/coding-standards/project-conventions.md) §1.2、§1.4、
§1.5 与 [`architecture.md`](./docs/architecture.md) §1。

- **`contracts/*.json` 是唯一真源。** 别自己发明字段；改动顺序永远是契约 → 各语言类型 → 实现。
- **时间一律 ns，内存一律 bytes，字段名自带单位**：`cpuNs`、`memoryBytes`、`stdoutMaxBytes`。
- **「没配置」和「限制为 0」必须在入口掰开。** 宁可起不来，也别悄悄跑错。
- **未知情况往严格的方向倒。** `worse()` 查不到的 verdict 当成最严重，否则后果是错题判成 AC。
- **区分「这次对话成不成」和「那个程序跑得怎么样」。** TLE、WA、段错误一律 HTTP 200；只有 JSON
  解不开、缺必填字段才 400。
- **外部字符串拼进路径前先用正则关死。** 已经踩过三次。
- **执行层完全不懂判题。** 编译、比对、verdict 全在判题编排；执行层（judge 进程内）与 sandbox
  执行器只报告执行事实。这条守不住，整个分层就没意义了。
- **每个模块只写自己负责的表。** 跨模块通过业务接口协作，不共享 Mapper。
- **源码不进 RabbitMQ。** 提交模块先冻结不可变 JudgeInput，判题任务通过模块接口按提交编号读取。

## 四、提交

完整流程（hooks 做什么、CI 检查什么、为什么这样取舍）见
[`git-workflow.md`](./docs/git-workflow.md)。每次都要遵守的是：

- 新克隆先跑一次 `sh scripts/setup-hooks.sh`——它**不能**自动生效。
- **一个 commit 一件事**，且每个 commit 都要能独立编译。
- 标题用 Conventional Commits，正文用中文写**为什么**——「改了什么」diff 里有。重点写清楚
  「不改会怎样」和「当时在两个方案间怎么权衡」。
- **只在用户要求时提交或推送。** CI 红了先修，别在红的基础上叠新提交。
