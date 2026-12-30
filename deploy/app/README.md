# 应用发布工具

仅管理符合[应用发布协议 v2](../../docs/protocols/app-release.md)的单体安装。
[现有测试机](../../docs/status.md#当前测试环境)来自独立安装，不能直接用本工具升级或回滚。
构建需要 Python 3.11+、Git、Java 21、Go、Node 26 和 Docker。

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
日常升级备份只包含业务库。完整恢复还需要同一停写点的测试数据、私有文件和单独保管的助手主密钥。

## 隔离恢复演练

在仓库根目录按上文构建发布包并核对来源。在同一提交下构建开发节点镜像，使用本次生成的归档摘要。
只使用可信开发镜像和发布包，开发节点会运行演练内置的 C++ 程序。

```sh
docker build --target judge -t cherry-oj-judge:restore apps/judge-engine
python3 deploy/app/restore_drill.py --judge-image cherry-oj-judge:restore \
  --package /absolute/new-output/app.tar.gz --sha256 <期望摘要>
```

脚本只处理自己创建的两个一次性 Compose 项目。两边使用同一发布包，单独在临时容器内编译并加载
[离线模型](../../apps/server/cherry-server/src/test/java/com/cherryoj/server/RestoreModel.java)，不请求外部模型。演练执行以下检查。

1. 创建 ACM 和 CORE 示例并正式提交。管理员保存验证程序，更换公开题数据前在源库准备一份未执行的历史报告样本。
   开发节点没有受信沙箱，报告样本只验证保存、读取和过期判断，不代表程序运行成功。
2. 用临时模型连接、随机凭据和上传的 PNG 头像创建 Bot。通过管理接口发送消息、批准记忆写入。
   在写入已生效且下一次模型调用仍在进行时，关闭入口，核对只有该步骤待接管，强制中断临时服务并复核。
3. 备份单体库、历史及当前测试数据，分别保存助手主密钥卷和私有文件卷。销毁源容器和卷。
   在空库和新卷中恢复，启动前核对迁移历史、业务记录、三套测试数据清单及文件摘要、私有卷内容和权限。
4. 重新登录后核对限制、旧提交、源码和新提交的判题指纹，确保旧报告仍可查且已过期。
   读回头像，由离线模型核对解密后的临时凭据摘要。等待原模型步骤的四分钟租约自然到期，
   核对第二次尝试未提前接管、原任务完成、审批记录保留、
   记忆只写入一次且所有事件均已结清。任一步不符均返回失败。

手动运行 GitHub 的 CI 工作流也会执行此演练。演练使用新建的凭据、Redis 和 RabbitMQ，结束后清理测试数据。
它不接收外部 SQL、生产卷或已有数据库地址，不演练生产密钥、登录会话、任意消息积压、宿主机重装或跨版本数据库迁移。
日常 `upgrade`、`rollback`、`recover` 的行为不变。

## 测试

```sh
python3 -m unittest discover -s deploy/app -p '*_test.py'
```
