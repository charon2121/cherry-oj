# 后端配置

每个服务的 `src/main/resources/` 使用相同约定：

| 文件 | 用途 | Git / 发布 JAR |
|---|---|---|
| application.yaml | 通用字段、安全默认值、CHERRY 环境变量映射 | 包含 |
| application-local.example.yaml | 本地填写示例，不会自动加载 | Git 包含，JAR 排除 |
| application-local.yaml | 本机配置，Spring 标准 local Profile 加载 | 均排除 |

## 本地开发

首次将每个服务的示例复制为 `application-local.yaml` 并填写真实值。已迁移的本机无需重新复制。
默认 `spring.profiles.default=local`，IDE 直接运行对应主类，或用 Maven spring-boot:run，
无需配置参数、环境变量、指定工作目录来寻找配置，也不需要先运行生成器。
不要在 IDEA 添加 SPRING_PROFILES_ACTIVE 或 spring.config.additional-location。
已有进程不会热加载这次改动，重新编译并启动后生效。

从旧配置迁移时，还需在 IDEA 的 Run → Edit Configurations 中检查实际运行项：
清除指向 `.local/*.properties` 的 `-Dspring.config.additional-location=...` 并保存。
IDEA 打开期间仅修改磁盘上的 `.run` / `workspace.xml`，可能不会更新内存中的运行项。
迁移完成以实际启动命令不再带旧参数、日志默认加载 `local`、readiness 返回 `UP` 为准。

本地值采用 Spring 属性名，例如 `spring.datasource.password`，不使用顶层 CHERRY 键。
自定义运行只在 Gateway 设置 `cherry.custom-run.enabled`。正式提交是否开放及消费消息
沿用 submission 的 accepting/messaging-enabled 和 judging 的 formal.enabled，按实际用途配置。
它们是不同的运行职责，不能混同为自定义运行的多服务开关。

测试数据目录建议填写本机绝对路径，避免 Maven/IDE 工作目录影响数据位置。
problem-service 启动时及之后每小时检查中断上传与退役目录。`cherry.problem.test-data.recovery-enabled`
控制这项清理；退役目录从首次确认无引用起至少保留 24 小时。
配置加载本身通过类路径，不受当前工作目录影响。示例中的空凭据必须填写，不能当有效默认值。

problem-service 的 `CHERRY_PROBLEM_PACKAGE_MAX_SIZE` 限定一个导入或导出的 JSON 题包，默认 128 MiB。预算按完整 UTF-8 JSON 计算，转义和排版均计入。每个测试文件和整组测试文件还分别受 `CHERRY_TEST_DATA_MAX_ENTRY_SIZE`（默认 64 MiB）和 `CHERRY_TEST_DATA_MAX_EXPANDED_SIZE`（默认 1 GiB）约束。迁移大题时，预留用于校验和暂存文件的磁盘空间，并核对反向代理的请求大小和超时配置。

### 服务之间的调用身份

服务之间的每次调用都带**调用令牌**：调用方用自己的私钥现签一个 60 秒有效的 JWT，`aud` 是被调方，代表用户时
带 `user {id, role}`；被调方用公钥目录里调用方的公钥校验。令牌格式、校验规则与失败码以
[服务身份协议](../../docs/protocols/service-identity.md)为准。每个服务能被谁调用，写在该服务
`security/SecurityConfig` 的 `EndpointPolicies` 里，那里是唯一出处。

每个服务需要三项配置（`cherry.service-identity`），默认值都由 `CHERRY_SERVICE_IDENTITY_DIR` 推出：

| 配置 | 环境变量 | 默认 |
|---|---|---|
| `name` | — | `spring.application.name` |
| `private-key-location` | `CHERRY_SERVICE_PRIVATE_KEY_LOCATION` | `<目录>/<服务名>-private.pem` |
| `public-keys-dir` | `CHERRY_SERVICE_PUBLIC_KEYS_DIR` | `<目录>/public`，五个服务的 `<服务名>-public.pem` |

私钥或任一服务的公钥缺失时服务启动失败。

**本地无需任何配置。** `scripts/dev-server.sh` 首次运行时为五个服务生成密钥到被忽略的
`.local/service-identity/`，并用 `CHERRY_SERVICE_IDENTITY_DIR` 指给所有服务。

**部署时**用 `scripts/service-identity-keys.sh <目录>` 生成密钥，每个服务只挂载自己的私钥和整个 `public/`。
换某个服务的密钥：替换它的私钥与 `public/` 里对应的公钥，再重启全部服务（各服务启动时读取公钥目录）。

judging 节点 control-token 与现有 Go 引擎配置匹配。数据库仍使用各服务专有账号，不共用 root。

## 容器环境

[后端 Compose](../../deploy/backend/compose.yaml) 只编排五个后端服务，复用已准备好的 MySQL、Redis、
Kafka 和 Go 判题节点；不创建数据库或修改账号。配置独立数据库、密钥目录及引擎网络后执行：

```bash
# 仓库根执行；编译需要 JDK 21
cd apps/server
./mvnw clean verify
cd ../../deploy/backend
cp .env.example .env
# 编辑 .env：填写隔离数据库、真实凭据、服务身份密钥目录等；BACKEND_PROFILE 不能为 local
# 服务身份密钥：SERVICE_IDENTITY_OWNER=10001:10001 ../../scripts/service-identity-keys.sh /绝对路径
# 首先检查配置（不要将含秘密的完整 config 输出粘贴到日志或聊天）
docker compose config --quiet
docker compose build
docker compose up -d
```

Compose 明确通过 `SPRING_PROFILES_ACTIVE` 选择 dev/test/prod，使用 environment 传入需要的键。
`.env` 只用于 Compose 插值，未被 environment 引用的键不会自动传入容器。
同一镜像可以适配不同环境；修改 .env 后 `docker compose up -d` 重建受影响容器。
不能只 `docker compose restart` 就期待更新容器环境变量。

所有容器默认仅 Gateway 暴露端口。数据库地址必须是容器可达地址，容器内 localhost 指向自身。
服务身份私钥与公钥目录只读挂载，运行 UID 10001 必须有读取权限（Linux 上生成服务身份密钥时设
`SERVICE_IDENTITY_OWNER=10001:10001`）。日志和业务数据使用独立卷；
本地 Docker 若连接现有依赖，应同时保证依赖允许容器网络访问，不为连通性扩大数据库用户权限。
prod/production 保留既有严格秘密检查与 Secure Cookie 行为；通过 HTTPS 代理接入。
开发 fixture 已移入测试资源，真实部署的 dev Profile 不会自动预置虚构判题环境。
本配置不意味着当前沙箱已能安全承载公网不可信程序。

## 测试、打包和迁移

正式判题的整题预算上限固定为 180 秒。judging-service 根据 `cherry.formal.compile-budget`、
`wall-ratio` 和 `testcase-overhead` 计算单次预算，默认分别为 30 秒、10 和 1 秒。
[任务期限](../../docs/protocols/limits.md#41-正式判题预算与任务期限)从原始提交事件起按预算计算，最短 5 分钟、最长 8 分钟。
`cherry.formal.deadline` 已移除。同步标定仍使用独立的 `CHERRY_JUDGE_TIMEOUT`。

自测预算上限由 judging-service 的 `CHERRY_CUSTOM_RUN_MAX_EXECUTION_BUDGET` 配置，默认 `180s`，
可调低但必须大于 0、且不能超过 `180s`；非法值阻止启动。它只控制单次自测准入，不改变题目的运行限制或正式提交。
编译阶段取自构建时打包的 `contracts/languages.json`。各层期限见
[自定义运行协议](../../docs/protocols/custom-run.md)，反向代理读取超时须至少 `210s`，发布时先更新外层等待窗口。

Spring 集成测试显式选择非 local Profile，测试资源也将默认 Profile 设为 test；
测试库由 Testcontainers 或测试注入提供，服务身份密钥来自 identity-token-support 的测试密钥，不加载 application-local.yaml。
Maven jar 插件在打包前排除所有 application-local.*，Boot repackage 复用该无私有配置的 JAR。
Docker context 也排除源码私有文件；镜像只复制已验证 JAR，不复制开发 resources/target 目录。
发布 JAR 由部署环境提供秘密，不依靠本地 YAML。检查最终 JAR，不能只检查 Git 忽略规则。

原配置备份位于 `apps/server/.local/backups/`，目录不入 Git。
原 .properties 私有值已迁移并保留备份；数据库密码与账号权限没有改变。
回退应先停止相应服务，恢复原 YAML、私有文件、POM 及启动项；不删除数据卷或重置密码。
