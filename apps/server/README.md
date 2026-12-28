# Java 后端

后端只有一个可执行入口 `cherry-server`。日常开发从仓库根目录运行
[开发命令](../../docs/local-development.md#从本地源码启动)。业务模块、共享库和依赖用途见[工具链](./TOOLCHAIN.md)。

## 先完成一次全量构建

需要 JDK 21、Docker 和可用的 Maven 依赖源。在 `apps/server` 中执行以下命令。

```sh
./mvnw -B -ntp -DfailIfNoTests=true clean verify dependency:build-classpath \
  -DincludeScope=runtime -Dmdep.outputFile=target/runtime-classpath.txt
python3 scripts/modules_test.py
python3 scripts/check-config-artifacts.py
```

这组命令与 CI 的 Java 任务一致，额外检查[模块运行依赖和打包内容](./TOOLCHAIN.md#测试归属与独立验证)。
交付物为 `cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar`。
[应用发布工具](../../deploy/app/README.md)从指定提交另外构建配套 Web 和 Linux 出题程序。

## 单独运行模块化单体

`cherry-server` 在单个进程内提供认证、账号管理、题库、语言和出题接口。只需 MySQL、Redis
和独立的测试数据目录，就能创建私有题、编辑题面和语言、维护测试数据、导入导出题包、手动设置限制和检查公开条件。
手动设置限制无需标程或在线节点。公开仍要求至少一门语言同时具备完整配置、有效限制和在线节点。

需要标定或公开时，按[隔离配置](./CONFIGURATION.md#模块化单体入口)开启节点注册并连接独立的 Go 判题节点。
自测同步调用节点，不写入正式提交。管理端可以查看节点状态。

正式提交、自动构建、模型提案和 [AI 助手](../../docs/protocols/agent.md)的执行步骤使用 [RabbitMQ 任务通知](../../docs/protocols/task-messages.md)。
默认关闭投递，仍可查看已有记录。按[异步任务配置](./CONFIGURATION.md#独立单体的异步任务)接入 RabbitMQ 后再开启
`CHERRY_SERVER_TASKS_ENABLED`。任务模块复用业务库的 JDBC 连接。构建和模型能力还分别需要配置执行器和模型凭据。
同一业务库只能配套同一组队列和测试数据目录，不能与其他环境混用。
助手默认没有模型连接。已有单体库通过 V7 增加个人连接表，管理员在[后台设置模型](./CONFIGURATION.md#ai-助手)即可使用。
升级前请确认[数据库迁移](../../docs/database-design.md#模块化单体的目标库)范围。V9 会清除旧 Bot 及其关联数据，保留管理员的模型连接。V8 起上传文件需要独立的持久目录。

在 `apps/server` 下执行以下命令。测试自动使用临时 MySQL、Redis、RabbitMQ 和本地判题、构建替身。

```sh
./mvnw -pl cherry-server -am clean verify
```

手动运行时，先按[隔离配置](./CONFIGURATION.md#模块化单体入口)指定独立的 MySQL 空库、Redis 和测试数据目录。
首次启动先离线创建管理员，按提示输入密码。初始化命令会退出，重复执行会拒绝覆盖管理员。

```sh
java -jar cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar --cherry.auth.mode=bootstrap --cherry.auth.bootstrap-username=owner
```

之后直接启动 Web 入口。默认绑定 `127.0.0.1` 的随机端口，从启动日志读取端口，访问
`GET /actuator/health/readiness` 检查数据库和 Redis。

```sh
java -jar cherry-server/target/cherry-server-0.0.1-SNAPSHOT.jar
```

## 隔离端到端验证

构建 Java 与 Web 后在仓库根目录执行。请使用可信判题镜像，内置程序运行于无沙箱隔离的开发节点。

```sh
docker build --target judge -t cherry-oj-judge:local apps/judge-engine
python3 scripts/e2e.py --judge-image cherry-oj-judge:local
# 可选，已安装 Playwright Chromium 时单独验证出题工作台的节点离线与恢复
python3 scripts/e2e.py --judge-node-ui --judge-image cherry-oj-judge:local
```

脚本创建随机命名的临时项目，测试登录、权限、上传、标定、公开、自测、判题和出题，
模拟消息队列中断、节点失联及判题进程退出。结束后移除该项目与测试卷。
发布包、单库与测试文件的联合恢复见[隔离恢复演练](../../deploy/app/README.md#隔离恢复演练)。

## 原生 Linux 判题验证

[Benchmark 工作流](../../.github/workflows/benchmark.yml) 在一次性 Linux 主机上安装原生节点，
用仓库中的 A+B 输入输出重新打包测试数据，再用生产 Java HTTP 客户端核对 AC、WA、CE 与原始清单。
本地已有可访问的原生测试节点时，在 `apps/server` 设置 `CHERRY_REAL_JUDGE_URL` 和
`CHERRY_REAL_JUDGE_TEST_DATA_LOCATION`（节点可读的 A+B 数据目录）。
将 `CHERRY_REAL_JUDGE_MANIFEST` 设为本机对应 `testdata.json` 的绝对路径，可同时核对数据指纹和测试点数。

```bash
./mvnw -B -ntp -pl cherry-server -am -Dtest=RealLinuxJudgeIntegrationTests \
  -Dsurefire.failIfNoSpecifiedTests=false test
```

未配置节点地址时 JUnit 会跳过该用例。核对 `cherry-server/target/surefire-reports` 中的报告，确认实际执行且没有跳过。
