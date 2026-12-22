# 各模块当前成熟度

本文记录各模块的实现、验证范围与测试环境发布情况。发布记录以当时的应用和判题节点版本为准。
隔离栈、原生节点和浏览器的验证范围见各自的记录。

规范怎么写见 [`coding-standards/README.md`](./coding-standards/README.md)，架构为什么这样分见
[`architecture.md`](./architecture.md)。

**完整 MVP（PRD §3.4 六条基线）2026-10-19 起已交付**，证据见 [`product.md`](./product.md) §3.4；
测试服务器节点 2026-11-02 按 `a80fd173` 重装为每门语言独立工具链的新布局（`cherry-home-v6`，C 与 C++ 两套 rootfs，
启动冒烟两门都通过），随后演练原地升级：升级到 v7、回滚到 v6、再回滚到 v7，每次 judge 停顿约 2.5–8 秒；升级到 rootfs
被改过的发布时启动脚本拒绝启动、自动切回 v7（健康检查改为单元退出即失败后，停顿约 5.5 秒）；`prune` 只删掉了失败的发布。
当时运行 `cherry-home-v7`（上一个发布 v6）：`verify-native` 通过，benchmark 判题 72 项与攻击样本 56 项全过。

2026-11-11，测试服务器补齐五个 Java 服务与 Web，应用发布为 `129d200c`（`/opt/cherry-app/current`），
复用上述原生判题节点；MySQL 8.4、Redis 7.4、Kafka Native 3.8.0 使用独立持久数据，应用服务由
`cherry-app-*.service` 管理并启用自启。Web 只监听 `127.0.0.1:18080`，通过 SSH 转发访问；业务服务与依赖也仅监听回环。
真实接口验证通过 C/C++ 同题 ACM 与 CORE、自测与正式提交、基础/推导/覆盖标定、切换和关闭基础语言入口后继续推导、
历史输入冻结及 C 的编辑器行号换算；真实浏览器 3 项通过，覆盖管理页、普通用户两门语言的草稿/自测/提交、CORE C 和 320px。
五服务健康、依赖无 OOM 与原生隔离冒烟均通过。另确认既有自测的 45 秒总预算保护：超预算返回
`422 RUN_LIMIT_UNSUPPORTED`，正式提交仍可执行；浏览器正向验证使用预算内标定。

2026-11-15，本机实现自测预算统一：编译阶段直接读取打包的语言契约，默认 180 秒预算上限可调低，
各层期限与取消清理按 [自定义运行协议](./protocols/custom-run.md) 对齐。隔离五服务全链路已验证 C 的
2 秒 CPU 自测、C/C++ 同题 ACM/CORE、标定切换、历史冻结与崩溃恢复；Java 共 338 项测试通过
（含另行连接原生节点补跑的客户端测试），Go 竞态测试、Web 176 项测试及自测浏览器 5 项通过。
同日已部署应用发布 `budget-20261115-2453f5311226`（对应代码 `1e207811`），保留旧发布 `129d200c` 与数据库快照。
真实接口通过 C/C++ 的 ACM、CORE、2 秒 CPU 自测及正式提交、标定切换与旧历史输入冻结；
真实浏览器的 C 自测持续约 65.2 秒后正常返回，后续运行和 CORE 两门语言提交仍成功，320px 页面通过。
五服务健康、依赖无 OOM、测试题已转为私有；原生节点进程保持不变。
隔离探针已修复只识别首个运行槽位的误报，第二槽位的完整隔离检查及资源回收通过，安装回执同步更新探针摘要。
本轮代码的 [CI](https://github.com/charon2121/cherry-oj/actions/runs/43694260533) 与
[Benchmark](https://github.com/charon2121/cherry-oj/actions/runs/43694260579) 通过；
[Business](https://github.com/charon2121/cherry-oj/actions/runs/43694294933) 共 16 项通过，
包括新增的原生 C/C++ 同题 ACM/CORE、2 秒 CPU 自测、标定切换与历史冻结，资源清理通过。

2026-11-15，测试环境新增 PyPy 8.0.1 / Python 3.11.17；当时应用发布为
`pypy-20261115-b1b5d1691dd0`，原生节点发布为 `cherry-home-pypy-gc-20261115`，安装了 C、C++、PyPy
三棵独立 rootfs。Java 的语言文件名、编译阶段声明与限制参数统一读取打包的 `contracts/languages.json`；
Web 源码下载也读取该契约，ACM 下载驱动文件名，CORE 下载用户文件名。PyPy 的运行命令、固定 GC 环境与错误语义
见[语言运行约定](./protocols/languages.md)；时间模型为 4.5 倍加 150ms、内存为 1.1 倍加 64MiB，
22 个原生样本点、132 次 C++/PyPy 对照运行支持保留这一保守参数，适用范围见[限制协议](./protocols/limits.md#11-实测记录)。
PyPy 原生运行时 9 项、既有判题 72 项、攻击样本 56 项及隔离、资源回收探针通过；节点回滚到上一发布再切回后，
运行时与隔离检查仍通过。真实接口覆盖三门语言的 ACM/CORE、基础/推导/覆盖标定、语法错误与历史冻结；
普通用户的 12 次自测/提交通过，真实浏览器另验证 PyPy 两种题型的自测、AC 提交、下载文件名和 CORE 编辑器行号。
五服务健康，回归题已恢复私有，临时转发已关闭。前一应用发布、节点发布与部署前数据库快照均保留。
本机 Java verify 共 342 项（默认跳过的原生客户端测试已另行连接节点补跑），Go 竞态测试与 vet、
rootfs 52 项、CI 工具 120 项、Web 181 项、浏览器多语言 5 项与缩放回归 1 项通过。

同日，应用发布工具已纳入 `deploy/app`，文件与恢复语义见[应用发布协议](./protocols/app-release.md)。
工具从指定提交导出独立源码，完成 Java verify 与 Web check/build，生成带完整源码身份及文件摘要的发布包；
新工具 30 项隔离测试在 macOS 与目标 Ubuntu 上均通过，脚本 24 项测试通过。
测试服务器当时的应用版本为 `app-31e60df07ee0-209b5d088b57`（源码提交 `31e60df0`），上一发布为 `pypy-20261115-b1b5d1691dd0`。
真实升级、旧格式发布兼容、双向回滚，以及 current 已切换但日志尚未更新时的中断恢复通过；
五服务恢复健康，原生节点仍为 `cherry-home-pypy-gc-20261115`，主进程未变化。
恢复后真实浏览器通过 PyPy 的 ACM/CORE 自测、AC 提交、下载文件名与编辑器报错行号检查；回归题已恢复私有。

2026-11-16，新增 Java 21（Temurin 21.0.13+9 / HotSpot）的 ACM 与 CORE：编译后完整打包内部类和匿名类，
运行只接收 Main.jar；JVM 堆上限跟随阶段实际内存限制，整组资源统一计量。测试服务器原生节点升级到
`cherry-home-java-20261116-r3`，保留上一发布 `cherry-home-pypy-gc-20261115`，安装 C、C++、PyPy、Java
四棵独立 rootfs。Java 原生运行时 12 项、执行器 12 项、PyPy 9 项、既有判题 72 项与攻击样本 56 项通过；
性能对照后的隔离与资源回收复查通过，无任务进程、执行 cgroup 或工作文件残留。
22 个样本点、132 次 C++/Java 对照后，Java 参数为 3.2 倍加 280ms、内存 1.25 倍加 40MiB，
依据和适用范围见[限制协议](./protocols/limits.md#11-实测记录)。
本机最终判题程序与五服务隔离栈通过 `scripts/e2e.py`：Java 两种题型的基础/推导/覆盖限制、自测、
正式提交、用户行号、关闭基础语言入口及历史冻结均通过；真实浏览器另通过两种题型的自测与 AC 提交、
Main.java / Solution.java 下载及 CORE 运行错误行号和 320px 页面。
服务端 verify 共 343 项，342 项通过、1 项需要另行连接原生节点的客户端测试默认跳过；
Go 竞态测试与 vet、Web 183 项测试和构建、多语言浏览器 7 项通过。
本轮只升级原生节点，测试环境应用仍为 `app-31e60df07ee0-209b5d088b57`，尚未发布 Java 的应用迁移与 Web。
应用回执已使用新格式，不再把旧 `judgeRelease` 当作实际判题版本；旧发布清单、备份与操作记录均保留。
数据库迁移后拒绝自动回退由隔离故障测试覆盖。

2026-12-22 只读核对测试服务器。应用实际运行 `app-f808318189bb-309ce9828b71`（源码 `f8083181`），
发布链接、部署回执、101 个文件的摘要与权限均核对通过。五服务健康，Web 首页与清单一致，
应用与 Web 端口仅监听回环地址。原生节点发布为 `cherry-home-sandbox-mem-20261210-r2`，运行中，链接与节点回执一致。
核对时 `main` 为 `1be39f9b`，比部署版本多 226 个提交。四个业务库的 Flyway 基线都已变化，
下一次部署需按[空库基线](./database-design.md#9-flyway-落地方案)隔离旧数据、消息、会话和测试文件。
这次核对未升级服务器，也未向现有数据库写入数据。

| 部分 | 状态 |
|---|---|
| 应用发布与升级 | ✅ [仓库工具](../deploy/app/README.md)支持指定提交构建、包核验、升级、回滚与中断恢复。回滚要求两个发布的数据库迁移一致。[联合恢复演练](../deploy/app/README.md#隔离恢复演练)单独覆盖同版应用、四个业务库与测试文件，整机恢复和跨版本数据迁移不在此范围内。 |
| 同题多语言与限制标定 | ✅ C、C++、PyPy、Java 的 ACM、CORE 同题配置，支持手动设置和标程标定，均可建立基准、推导与单语言覆盖。至少一门就绪即可公开，作答只列就绪语言并按语言恢复草稿。11 月 16 日记录显示前三门已部署应用，Java 已验证原生节点、隔离业务栈和真实浏览器，应用迁移与 Web 当时尚未发布。模型及实测范围见[运行限制协议](./protocols/limits.md#11-实测记录)。 |
| 自动出题与验题 | ✅ `6bf97611` 接通私有题后台验题、报告、测试数据 ZIP 和显式审核应用，随后沿用独立的标定和公开流程。11 月 24 日在隔离环境以原生节点验证四语言 CORE 验题和 ACM 正式提交，OpenAI 提案使用模拟端点验证。后台验题默认关闭，需配置 [problem-build](../apps/judge-engine/cmd/problem-build/README.md#管理工作台)。[实测范围](./protocols/problem-authoring.md#实测记录) |
| 单题迁移 | 已接通 v1 题包预检、私有新题导入、完整导出、出题材料维护和重建比对。MySQL 8.4 集成覆盖事务回滚和并发重试，浏览器以接口夹具验证管理入口。原生 Linux [Benchmark](../.github/workflows/benchmark.yml) 在两个独立题目服务环境间验证题包导入、重建及差异检测。[题包协议](./protocols/problem-package.md) |
| `contracts/` | ✅ Web 与内部 API、判题事件、语言、测试数据和自动出题使用机读契约。各接口版本见[协议索引](./protocols/README.md)。 |
| 执行层（store, runner, pool, backend）与 C 执行器 | ✅ judge 进程内使用。日常 CI 编译执行器，[原生 Benchmark](https://github.com/charon2121/cherry-oj/actions/runs/45126872782) 在真实 Linux 上验证执行器协议、资源回收和 judge、sandbox 两个入口 |
| `internal/config` | ✅ YAML + 环境变量 |
| judge：`contract`、`testcase`、`language`、`checker`、`client`、`flow` | ✅ `testcase` 按请求里的 `testDataLocation` 读[协议](./protocols/testdata.md)目录（本地路径与 HTTP 都实测过） |
| judge：`api`、`cmd/judge` | ✅ `POST /judge`，执行层在进程内；可带 CORE 的用户文件（`solutionSource`），文件名按 `contracts/languages.json` 的 `files`；benchmark 的 `core-add` 在本机 judge 镜像（devhost）上 7 项全过（2026-10-17） |
| Docker 开发环境 | ✅ 根 Compose 可单独启动 judge，[开发命令](../README.md#一键启动本地开发环境)叠加 Web、五个 Java 服务和存储依赖。devhost 仅执行可信的联调代码。实际用户提交由原生 Linux 节点上的 sandbox 隔离。 |
| `apps/server`（五个 Java 服务） | ✅ 已实现认证、题库、异步判题和管理业务。题目无版本，测试数据写成协议目录，CORE 支持核心代码文件组织和用户行号换算。2026-11-16 的 `verify` 共 343 项，342 项通过，1 项需要连接原生节点的客户端测试默认跳过。 |
| 公开题更新测试数据 | ✅ 在线保存与 ZIP 替换都需确认直接限制，数据与新限制同步生效。隔离五服务和 Compose Judge 已验证更换前后排队提交仍按各自指纹执行。[协议实测](./protocols/testdata.md#8-实测记录) |
| 五服务 + judge 全链路 | ✅ `scripts/e2e.py` 在隔离栈（MySQL/Redis/Kafka + 真实 judge 容器）通过：上传→校准→公开→AC/WA/CE/TLE、Kafka 与节点故障恢复、测试数据替换后旧校准过期并重新校准、公开题原地修改与取消公开（2026-10-07）；C++ 核心代码 A+B：公开检查拦住没有驱动代码的题、标定、公开、AC/WA、用户文件编译错误报在编辑器行号 `solution.cpp:4`、签名错误报在 `Main.cpp:6`、自测运行错误的 stderr 同样换算、冻结输入含驱动文件与前缀 + 用户代码、驱动代码不出现在公开接口/Kafka/服务日志、改驱动代码后提示重新标定（2026-10-18，提交 `5c8562c`）；测试服务器上的原生节点已按新发布重装并实测（真实 systemd 单元与 setuid 执行器下按地址判题、篡改得 SE、崩溃恢复，2026-10-07）；**Linux 业务闭环**（一次性 GitHub VM 上正式安装原生节点 + Kafka + 五服务 + 真实页面 `e2e-live`）通过 15 项验证（已退役的 Business 工作流，2026-10-19，run 39196126198，提交 `946ba8f`）；原生节点上的 CORE 由 Benchmark 工作流验证（`core-add` 7 项，2026-10-17） |
| `apps/web` | ✅ 已接通题库、答题、提交、自测与管理工作台。Web 统一使用 [HeroUI v3](./design-system.md)，主题和组件测试纳入 `npm run check`。Playwright 提供模拟后端的主题与业务用例，`judge-node` 可按需连接隔离的真实业务栈。 |
| 提交历史 | 已接通账号菜单的个人记录和题内记录，支持组合筛选、分页、历史源码查看与同语言草稿对比。题目下线后可从个人记录查看自己的提交。服务端查询由 MySQL 集成测试覆盖，浏览器使用模拟接口验证。[PRD §3.3](./product.md#33-mvp-必备能力) |

「✅」表示已有实现与验证记录。更新时引用对应提交、CI 运行或协议实测，并注明验证和部署范围。
