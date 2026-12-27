# 提交流程

> 本文从 [`AGENTS.md`](../AGENTS.md) 拆出，按需阅读；根目录只保留每次都必须遵守的部分。

## 4.0 先启用 git hooks（每个新克隆跑一次）

```bash
sh scripts/setup-hooks.sh
```

它做的事只有一行 `git config core.hooksPath .githooks`。**不能自动生效**——
`.git/hooks/` 不进版本库，而 git 也不会自动信任仓库里的可执行脚本
（否则 clone 一个陌生仓库就等于给了它任意代码执行权限）。

| hook | 检查 | 耗时 |
|---|---|---|
| `pre-commit` | Go 格式/vet、Java 格式（暂存的 `.java`，~2s）、Web 格式/lint、contracts JSON、文档链接 | ~0.5s（有 Java 时 ~2.5s） |
| `commit-msg` | 标题符合 Conventional Commits | 瞬时 |
| `pre-push` | `go test -race -count=1 ./...`（无 Go 改动时自动跳过） | ~6s |

两条设计取舍：

- **pre-commit 只检查、不改写。** 自动 `gofmt -w` 再 `git add` 回去看着省事，
  但 `git add -p` 只暂存一半时，它会把你没打算提交的另一半也带进去。
  「提交的内容 == 你亲手暂存的内容」不该被 hook 破坏，所以只报错并打印该跑的命令。
- **测试放 pre-push 不放 pre-commit。** 6 秒 × 一天十几次提交，人会开始用
  `--no-verify` 绕过，hook 就形同虚设。

临时跳过：`git commit --no-verify` / `git push --no-verify`。
**hook 不是执行边界，CI 才是**——它只是把反馈从 2 分钟提前到 1 秒。

## 4.1 五步

**① 本地自检。** 装了 hooks 的话这步基本自动完成，剩下要手动的只有动过依赖时：

```bash
cd apps/judge-engine && go mod tidy   # 之后确认 git diff 无输出
```

hook 提前运行部分检查；CI 还会验证完整构建和 Java 测试，本地通过不等于 CI 已通过。

**② 分 commit，一个 commit 一件事。** 跨越多个关注点就拆开
（例：一次改动拆成「契约」「配置模块」「sandbox 接线」三个）。

**每个 commit 都要能独立编译。** 拆的时候检查一下：后面 commit 才引入的符号，
前面的 commit 有没有引用到。

**③ 写 commit message**（格式见 §4.2）。

**④ `git push origin main`。**

**⑤ 看 CI 结果。** 红了先修再继续，**别在红的基础上叠新提交**——
第二个人来看时分不清是谁弄红的。

## 4.2 commit message

- Conventional Commits + 中文正文：`feat(scope): 摘要`、`fix(runner): …`、
  `refactor(sandbox): …`、`test(container): …`、`ci: …`、`docs: …`、`chore: …`。
- **正文写「为什么」，不写「改了什么」**——改了什么 diff 里有。
  重点记两件事：**这个问题不改会怎样**，以及**当时在两个方案间是怎么权衡的**。
  三个月后 blame 到这一行时，需要的正是这两样。

## 4.3 CI 会检查什么

日常门禁是 `.github/workflows/ci.yml`，push 到 main 和所有 PR 自动运行，也支持手动触发。
日常运行七个任务，手动触发另加一次联合恢复演练。各任务使用独立环境。

| job | 检查 | 要守住什么 |
|---|---|---|
| `checks` | 契约生成物、结构与引用、工具测试、文档链接 | 共享契约有效，文档可查 |
| `go` | gofmt、依赖同步、vet、build、`test -race -count=1 -p=1 ./...` | 判题机能编译，基础行为与并发安全不退化 |
| `web` | `npm ci`、`npm run check`、`npm run build`，以及开发入口、设计系统和 `@core` 浏览器回归 | 检查生成物、格式、类型、组件和生产构建，用 Chromium 检查开发入口、依赖更新后的首屏、主题、键盘、窄屏、代表页截图与无障碍。核心流程覆盖创建、并发编辑、数据与限制、公开、多语言作答、历史与账号切换 |
| `java` | JDK 21、Maven Wrapper 和[模块打包检查](../apps/server/README.md#先完成一次全量构建) | 每个模块都有测试，运行时依赖符合职责，单体交付包与构建结果一致 |
| `live` | [开发环境](./local-development.md#启停与示例题)与 Chromium | 两位管理员合并题面、过期 ZIP 冲突与写入归属，真实登录、创建账号、ZIP 导入、设置限制、公开、首次改密、运行样例、正式提交 7/7 AC 和刷新历史，另核对示例创建和重复执行 |
| `restore` | [联合恢复演练](../deploy/app/README.md#隔离恢复演练)，仅手动触发 | 使用同一提交的发布包与全新数据卷，核对单体业务库、历史与当前测试数据、新旧提交的实际指纹 |
| `recovery` | 单体、MySQL、Redis、RabbitMQ 与 devhost 节点 | 强制中断 RabbitMQ、停止节点、杀掉持有租约的判题进程，核对投递重试、故障原因及任务接管。公开题连续换数据后核对排队提交实际使用的指纹 |
| `sandbox` | 安装 libseccomp 编译依赖、`make -C apps/sandbox` | C 执行器能在目标 Linux 平台编译，保留 `-Werror` |

从 `apps/web` 构建后运行 `npm run test:e2e -- --grep @core --workers=2 --timeout=60000` 可单独复测核心流程。用例名保留 `@core` 标记，断言失败或未匹配到用例会使 Web 检查失败。

Java 任务在 MySQL 8.4 上执行集成测试，核对各模块的运行类路径和最终打包的模块内容。
业务模块只能依赖公共库和各自需要的外部库。Web 入口与 [Flyway 迁移](./database-design.md#模块化单体的目标库)
归应用模块，RabbitMQ 与 binlog 客户端归任务模块。CI 还检查重复打包、迁移内容、私有配置和已移除的依赖。

Go 的依赖检查并入 `go`，契约与文档检查合并为 `checks`。Go 任务仍打印 g++、Python、Java
版本，方便核对依赖工具链的测试是否跳过。Java 中的 MySQL、Redis、RabbitMQ 测试通过
Testcontainers 使用 runner 的 Docker。常规 `java` 任务没有配置外部节点，原生判题测试由 Benchmark 单独运行。

`recovery` 运行[隔离端到端验证](../apps/server/README.md#隔离端到端验证)，从当前提交构建 judge 镜像，
只执行脚本内的可信代码。脚本退出时停止临时服务，清理项目卷、临时凭据和制品副本。清理失败也会使任务失败。

独立的 `.github/workflows/benchmark.yml` 按判题相关路径触发，也支持手动运行。它在一次性托管虚拟机上用正式安装器
安装原生节点，覆盖 `benchmark/run.py` 的 judge 与 sandbox 入口，并验证 C++ ACM 自动验题可重复构建。
它还通过生产 Java HTTP 客户端判 A+B，核对 AC、WA、CE、逐点结果和数据指纹。两个独立单体实例使用各自的
MySQL 和文件目录，先导出题包再停源、跨库导入并重建，核对六组原文、指纹以及手改一个答案后的差异。
如果 Surefire 报告缺失、没有执行用例或存在跳过，验证失败。
触发范围包含判题机、沙箱、单体入口、判题模块、题目模块、公共库、服务端父 POM、原生部署、基准语料、测试数据打包脚本、
判题与结果契约以及工作流本身，完整路径见[工作流](../.github/workflows/benchmark.yml)。
它**目前不是必过检查**，稳定运行一段时间没有误报后再决定；报告作为构建产物保存 14 天。

## 4.4 文档与开发记录

`docs/` 保存已经确认的全局事实与协议。开发过程不另建文档：跨进程约定的改动先以协议的形式交用户审核，
其余原因与取舍写进提交说明。

用户行为或技术路线变化时，先核对已确认规则、说明范围和关键代价，解决会影响决定的未知。
完成后报告实际验证与遗留问题，不把测试成功当作人工接受。技术债写清原因和退出条件。

只有已经确认且会约束多个未来工作的结论才整理进 `docs/`，保留来源。

**契约先行**：改 `contracts/*.json` → 再改各语言类型 → 再改实现。反过来做必然漂移。

---
