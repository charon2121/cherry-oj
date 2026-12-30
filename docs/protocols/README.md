# 协议

这里集中放**跨进程、跨语言的约定**：两端各由不同的代码实现，只靠这份约定对齐。它与 `docs/` 里的设计说明不同：
设计说明解释「为什么这样做」，可以讨论取舍；协议规定「两端必须怎样」，是接口真源，改它等于改接口。

## 每份协议文档必须具备

1. **参与方与传输：** 谁和谁通信，经过什么（HTTP、RabbitMQ、`exec`、文件目录），谁发起；
2. **报文格式：** 每个字段的名字、类型、取值范围与上限；有机读 schema 的指向 schema，没有的写全；
3. **成功与失败：** 退出码或状态码、拒绝的原因与消息、哪些失败可重试、哪些要停止使用资源；
4. **怎么调用：** 一个可以直接照做的最小例子（命令或请求），写在文档开头；
5. **版本与兼容：** 版本号放在哪、未知字段和未知版本怎么处理、改动时哪些消费者受影响；
6. **真源：** 以契约文件还是本文档为准。不列各个实现的位置：实现会移动，文档里的位置会悄悄过期；
7. **实测记录：** 在真实环境验证过的行为，注明日期与环境。

有契约文件的协议以 [`contracts/`](../../contracts/) 为真源，这里只给索引，不重复字段表。

## 改动规则

- 先改真源（契约或本目录文档），再改类型与实现；两端的实现和测试必须在同一次改动里对齐。
- 新增协议时，在下面的总览里加一行，并按上面的结构写文档。
- 修改协议之前先说明为什么变、哪些消费者受影响。

## 生成与检查

运行 `python3 scripts/generate_contracts.py` 更新判定、业务枚举、错误码格式和出题执行容量。
[生成器](../../scripts/generate_contracts.py) 读取现有契约并检查同一字段在各接口中是否一致。
`python3 scripts/generate_contracts.py --check` 只读核对生成结果，CI 会执行这项检查。
Web 的完整 API 类型仍由 `apps/web` 下的 `npm run generate:api` 生成。
错误码遵循协议规定的格式，允许服务返回新增的有效代码。各端保留本地文案与恢复方式。

## 协议总览

项目里不同进程、不同语言之间靠下面这些约定对话。**改任何一条之前先看它的真源**；有机读 schema 的以
[`contracts/`](../../contracts/) 为准，先改契约、再改类型、再改实现。

### 接口协议

浏览器只访问 cherry-server 的 Web 入口。冻结输入、题目快照与执行配置在进程内通过模块接口传递。
判题节点独立部署，注册和心跳使用节点控制令牌。

| # | 协议 | 两端 | 传输与形态 | 真源 |
|---|---|---|---|---|
| 1 | Web API | 浏览器 ↔ cherry-server | REST 和 SSE，JSON 成功用 `ApiSuccess` 信封，失败用 RFC 9457 | [`web-api.openapi.json`](../../contracts/web-api.openapi.json) |
| 2 | 冻结判题输入 | 提交模块 → 判题模块 | 按提交编号读取不可变记录 | [JudgeInput](../../contracts/judge-input.schema.json) |
| 3 | 题目快照 | 提交模块 ← 题目模块 | 进程内模型 | [`problem-judge-snapshot.schema.json`](../../contracts/problem-judge-snapshot.schema.json) |
| 4 | 执行配置 | 提交模块 ← 判题模块 | 进程内模型 | [`execution-profile.schema.json`](../../contracts/execution-profile.schema.json) |
| 5 | 自定义运行 | 提交模块 → 判题模块 | 进程内模型 | 字段：[`custom-run-internal.schema.json`](../../contracts/custom-run-internal.schema.json)；预算与期限：[`custom-run.md`](./custom-run.md) |
| 6 | 测试数据读取 | 判题模块 ← 题目模块 | 进程内模型；按当前或指定指纹返回地址、指纹、用量及限制组 | [`problem-test-data.schema.json`](../../contracts/problem-test-data.schema.json) |
| 7 | 判题请求 | cherry-server → judge（Go） | `POST /judge`，同步返回；HTTP 状态不表示判题结论 | 字段：[`judge.schema.json`](../../contracts/judge.schema.json)；调用语义：[`judge-api.md`](./judge-api.md) |
| 8 | 节点控制 | judge → cherry-server（注册、心跳） | HTTP，共享控制令牌 | [`judge-node.schema.json`](../../contracts/judge-node.schema.json) |
| 9 | 模块化单体任务通知 v1（按配置开启） | 任务发布方 → RabbitMQ → 判题、出题或助手消费者 | 持久化直连交换机、独立 quorum 队列、订阅推送 | [字段与路由](../../contracts/task-message.schema.json) · [确认与恢复](./task-messages.md) |
| 10 | 测试数据协议 | 题目模块写、judge 读 | 目录 + `testdata.json`，本地路径或 HTTP(S) | [`testdata.md`](./testdata.md) |
| 11 | 执行器协议 | judge 进程 → sandbox 执行器 | `exec` + box 目录 + NUL 分隔的请求 + 一行 JSON 事实 | [`sandbox-executor.md`](./sandbox-executor.md) |
| 12 | 身份与登录会话 | 浏览器 ↔ cherry-server | Session Cookie、CSRF 与预期账号 | [Web API](../../contracts/web-api.openapi.json) |
| 13 | 部署配置格式 | 安装器 ↔ 执行器与 judge | `executor.conf`、`judge-start.json`、`deployment.json`（部署清单）、`plan.json` | [`deploy/sandbox-linux/install/README.md`](../../deploy/sandbox-linux/install/README.md) |
| 14 | 安装布局 | 安装器、运维 ↔ 执行器与 judge | `/opt/cherry-oj` 的目录结构、属主、权限，以及家目录之外的系统位置 | [`install-layout.md`](./install-layout.md) |
| 15 | benchmark | 语料 / 运行者 ↔ 被测 judge 与 sandbox | 两个入口（`POST /judge`、直接调用执行器）；语料目录、`expect.json`、运行说明、报告 JSON、退出码 | [`benchmark.md`](./benchmark.md) |
| 16 | 运行限制推导 | 判题模块推导；题目模块、提交模块消费 | 基准限制（手动设置或标程标定） + `contracts/languages.json` 的 `limitModel` 推导各语言绝对限制，随 JudgeInput 冻结；同题多语言配置、标定管理与就绪语言查询 | [`limits.md`](./limits.md) |
| 17 | 语言运行约定 | 题目、提交与判题模块、judge 与工具链 | 语言 id、文件组织、运行命令、错误与预算语义 | 字段：[`languages.json`](../../contracts/languages.json)；运行：[`languages.md`](./languages.md) |
| 18 | 应用发布与升级 | 构建器、运维工具 ↔ systemd 与 Nginx | 应用归档、release.json、deployment.json、升级回滚与中断恢复 | [`app-release.md`](./app-release.md) |
| 19 | 自动出题与数据验证 | 管理端 ↔ cherry-server ↔ problem-build 或 Go judge | 管理任务经 HTTP 提交与查询。构建器写报告和 ZIP，独立验证直接使用隔离试运行 | [`problem-authoring.md`](./problem-authoring.md) |
| 20 | 题目导出格式 v1 | Cherry OJ 导出方 ↔ 导入方或校验工具 | 单题 UTF-8 JSON，包括出题材料与当前测试数据 | [字段契约](../../contracts/problem-package.schema.json) · [文件与复现规则](./problem-package.md) |
| 21 | AI 助手 | 管理端 ↔ cherry-server ↔ 兼容 OpenAI Responses 的模型服务 | 个人模型连接、联系人、头像文件、HTTP、SSE、工具调用与确认 | [Web API](../../contracts/web-api.openapi.json) · [对话与安全边界](./agent.md) · [环境感知](./agent.md#环境感知) |
| 22 | 环境配置 v2 | Compose、开发启动器、应用环境与原生节点渲染器 | 非敏感 `.env`、按服务投递参数 | [字段契约](../../contracts/runtime-config.schema.json) · [配置映射与校验](./runtime-config.md) |

`contracts/` 中的**数据模型与词表**也用于跨模块校验：
[`submission.json`](../../contracts/submission.json)（用户可见的提交读模型）、
[`judge-input.schema.json`](../../contracts/judge-input.schema.json)（提交时冻结的判题输入）、
[`verdict.json`](../../contracts/verdict.json)（verdict 集合）。

### 横切约定

| 约定 | 内容 | 真源 |
|---|---|---|
| 追踪 | HTTP 只传 W3C `traceparent` / `tracestate`，不传 baggage，追踪字段不进入请求体；`X-Request-Id` 只关联同一次同步调用 | [`logging.md`](../logging.md)、[`architecture.md`](../architecture.md) |
| 错误格式 | RFC 9457 `application/problem+json`，带稳定的 `code` 与 `meta.requestId` | [`architecture.md`](../architecture.md)、[`backend.md`](../backend.md) |
| 幂等与账号前置 | 创建提交要 `Idempotency-Key`；`X-Expected-User-Id` 防止编辑器账号与登录账号错位。所有管理写请求也必须携带打开页面时的单个账号 UUID，刷新 CSRF 和重试时保持原值。Web 入口核实管理员后，缺失、重复或格式错误返回 400，账号变化返回 409 `SESSION_CHANGED`，均不执行业务写入 | [`data-model.md`](../data-model.md)、[`frontend.md`](../frontend.md) |
| 日志字段 | Java 与 Go 统一的字段、Trace 传播与文件滚动 | [`logging.md`](../logging.md) |
| 命名 | 同一个东西只有一个名字（写法可随层变）：testdata 是一堆 testcase，digest 叫「指纹」 | [`testdata.md`](./testdata.md) 的「术语」 |

### 哪些没有机读 schema

Web、节点与任务报文见表中契约。表中的进程内模型用于校验和代码生成，不对应独立 HTTP 端点。
测试目录、执行器、安装与发布布局等文字约定由各实现方共同验证。新增或修改约定时同步真源和所有实现方测试。
