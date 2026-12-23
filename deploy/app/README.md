# 应用发布工具

用于已有测试环境的五个 Java 服务与 Web，不接管原生判题节点或创建基础设施。
文件格式、失败语义与兼容规则以[应用发布协议](../../docs/protocols/app-release.md)为准。
只使用 Python 3.11+ 标准库；本机构建需要 Git、Java 21、Node 24，以及 Java 集成测试使用的 Docker。

## 构建与核验

从仓库根目录执行：

```sh
python3 deploy/app/release.py build --ref HEAD --output /absolute/new-output
python3 deploy/app/release.py inspect --package /absolute/new-output/app.tar.gz --sha256 <package.json中的sha256>
```

输出目录必须不存在。构建器导出指定提交后，执行 Maven `clean verify`、`npm ci`、Web `check` 与 `build`，
再检查原始源码未变化。工作区的未提交源码、配置和遗留产物不进入构建；失败现场和日志保留在输出目录。
成功得到 `app.tar.gz`、`package.json` 与 `release.json`。分发归档时单独核对其期望摘要。

## 测试环境升级与回滚

以下示例使用[当前测试环境](../../docs/status.md#当前测试环境)的 MySQL 容器和库名前缀。客户端配置路径按容器内实际文件填写。
先上传归档与本目录五个运行模块（`artifacts.py`、`host.py`、`state.py`、`manage.py`、`release.py`），
在已安装应用的 Linux 服务器上由 root 执行：

```sh
python3 manage.py upgrade --package /absolute/app.tar.gz --sha256 <期望摘要> \
  --mysql-container cherry-p5-mysql --mysql-defaults-file /run/cherry-client.cnf --database-prefix cherry_test_
```

需要回滚时，先核对回执中有可用的 `previous`，且两版数据库迁移一致。旧环境清理后没有可直接回退的发布。

```sh
python3 manage.py rollback \
  --mysql-container cherry-p5-mysql --mysql-defaults-file /run/cherry-client.cnf --database-prefix cherry_test_
```

MySQL 凭据通过容器内既有客户端配置提供；容器需要 `mysql`、`mysqldump` 和 GNU `timeout`。
工具只对 `/opt/cherry-app` 操作，使用既有账号、服务、环境文件、密钥、Nginx 和数据目录。
升级会停止应用并备份数据库，原生判题服务继续运行。所有应用服务健康后才完成切换。

备份与操作记录位于 `/opt/cherry-app/operations/<operationId>/`，只允许 root 访问。
新发布失败且数据库历史未变时自动恢复旧应用，命令仍返回失败；不能自动恢复时保留操作材料并报告具体位置。
`rollback` 只使用记录中的上一发布，并要求两发布的数据库迁移完全一致；不会导入备份或执行数据库降级。

## 中断恢复

进程中断后，新的升级或回滚会拒绝执行。先运行：

```sh
python3 manage.py recover \
  --mysql-container cherry-p5-mysql --mysql-defaults-file /run/cherry-client.cnf --database-prefix cherry_test_
```

数据库参数须与原操作一致。恢复工具核对实际链接与已保存的发布摘要，而非只信日志中的最后一步。
数据库已变化或旧发布损坏时不会强行启动旧程序；按操作目录里的回执、日志与备份另行处理。
数据库备份只保护业务表。恢复判题还需要与之对应的测试数据文件、应用发布及可用的运行环境。

## 隔离恢复演练

在仓库根目录按上文构建发布包并核对来源。在同一提交下构建开发节点镜像，使用本次生成的归档摘要。
只使用可信开发镜像和发布包，开发节点会运行演练内置的 C++ 程序。

```sh
docker build --target judge -t cherry-oj-judge:restore apps/judge-engine
python3 deploy/app/restore_drill.py --judge-image cherry-oj-judge:restore \
  --package /absolute/new-output/app.tar.gz --sha256 <期望摘要>
```

脚本只处理自己创建的两个一次性 Compose 项目。源栈创建 ACM 和 CORE 示例，实际提交后先记录两套测试文件的路径和摘要，再更换公开题数据。
备份前核对两套原文件仍完整且未改写，并检查新旧三套清单及输入输出配对。
关闭入口并确认任务和待投递事件已排空后，停止写入，用升级工具的备份逻辑导出四个业务库，连同历史和当前测试文件保存到私有临时目录。
源容器和卷移除后，目标栈重新核验发布归档，向空库和新卷恢复，先比对迁移历史、业务记录与文件摘要，再启动服务。
登录后核对生效限制、旧提交及源码，并再次提交，检查两次 AC 各自使用的测试数据指纹。任一步不符均返回失败。

手动运行 GitHub 的 CI 工作流也会执行此演练。演练使用新建的服务密钥、Redis 和 Kafka，结束后清理测试数据。
它不接收外部 SQL、生产卷或已有数据库地址，不演练生产密钥、登录会话、消息积压、宿主机重装或跨版本数据库迁移。
日常 `upgrade`、`rollback`、`recover` 的行为不变。

## 测试

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s deploy/app -p '*_test.py'
```

测试使用临时目录、构建提交和进程替身，不连接测试服务器或真实业务数据库。
覆盖发布篡改、路径与归档边界、来源绑定、升级失败、迁移后拒绝回退、互斥、中断恢复与备份进程期限。
