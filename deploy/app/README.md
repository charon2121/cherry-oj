# 应用发布工具

仅管理符合[应用发布协议 v2](../../docs/protocols/app-release.md)的单体安装。
[现有测试机](../../docs/status.md#当前测试环境)来自独立安装，不能直接用本工具升级或回滚。
构建需要 Python 3.11+、Git、Java 21、Go、Node 24 和 Docker。

## 构建与核验

从仓库根目录执行：

```sh
python3 deploy/app/release.py build --ref HEAD --output /absolute/new-output
python3 deploy/app/release.py inspect --package /absolute/new-output/app.tar.gz --sha256 <package.json中的sha256>
```

输出目录必须不存在。构建器导出指定提交后，执行 Maven `clean verify`、`npm ci`、Web `check` 与 `build`，
用 Go 构建 Linux problem-build，再检查原始源码未变化。默认目标为 amd64，arm64 主机请指定 `--arch arm64`。工作区的未提交源码、配置和遗留产物不进入构建；失败现场和日志保留在输出目录。
成功得到 `app.tar.gz`、`package.json` 与 `release.json`。分发归档时单独核对其期望摘要。

## 测试环境升级与回滚

仅在具有完整 v2 回执、受管目录和 systemd 单元的 Linux 主机上执行。运维工具按仓库相对路径读取
`contracts/task-message.schema.json`，请保留 `deploy/app/` 与 `contracts/` 的目录结构。
容器名、MySQL 客户端配置和业务库名须指向同一环境。以下命令在仓库根目录以 root 运行。

```bash
args=(--mysql-container cherry-mysql --mysql-defaults-file /run/cherry-client.cnf --database cherry_server --rabbit-container cherry-rabbit)
python3 deploy/app/manage.py upgrade --package /absolute/app.tar.gz --sha256 <期望摘要> "${args[@]}"
```

预检核对单体单元、回环监听、Web、原生节点和当前发布所需的 quorum 队列的订阅。停机后备份单库再切换，
不重启判题节点。仅在上一个发布完整且迁移文件一致时，单独执行 `python3 deploy/app/manage.py rollback "${args[@]}"`。

## 中断恢复

发现未终结操作后，查看 `/opt/cherry-server/operations/<operationId>/` 中的记录和备份。
在相同环境、同一组参数下执行 `python3 deploy/app/manage.py recover "${args[@]}"`。
若数据库历史已改变或不能证明一致，保持停机并按记录人工恢复。工具不自动导入 SQL 或降级数据库。
日常升级备份不含测试文件，完整恢复需在停写时另行保留对应文件。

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
关闭入口并确认任务和待投递事件已排空后，停止写入，用升级工具的备份逻辑导出单体业务库，连同历史和当前测试文件保存到私有临时目录。
源容器和卷移除后，目标栈重新核验发布归档，向空库和新卷恢复，先比对迁移历史、业务记录与文件摘要，再启动服务。
登录后核对生效限制、旧提交及源码，并再次提交，检查两次 AC 各自使用的测试数据指纹。任一步不符均返回失败。

手动运行 GitHub 的 CI 工作流也会执行此演练。演练使用新建的凭据、Redis 和 RabbitMQ，结束后清理测试数据。
它不接收外部 SQL、生产卷或已有数据库地址，不演练生产密钥、登录会话、消息积压、宿主机重装或跨版本数据库迁移。
日常 `upgrade`、`rollback`、`recover` 的行为不变。

## 测试

```sh
python3 -m unittest discover -s deploy/app -p '*_test.py'
```
