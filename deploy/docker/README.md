# Docker 本地版

使用支持 `oci://` 的 Docker Compose 和 Linux 容器（amd64 或 arm64）。[安装命令](../../README.md#docker-一键安装)直接拉取预构建镜像，首次安装也无需下载源码。请留出本机端口 `17050`。

只在自己的电脑上运行可信代码。Web 仅绑定本机，判题使用无沙箱隔离的 devhost。不要通过反向代理、隧道或改端口绑定对外开放。接收其他人的提交前请[部署隔离判题节点](../sandbox-linux/install/README.md)。

## 首次登录与接入 AI

1. 在安装时使用的 Docker 主机上查看 `admin` 的随机初始密码。请勿分享终端输出。

   ```sh
   docker exec cherry-oj-server-1 cat /state/admin-password
   ```

2. 打开[管理中心](http://cherry-oj.localhost:17050/admin/)，登录后修改密码。再次启动不会重置密码。
3. 进入「AI 助手 → 模型管理」，[添加自己的模型连接](../../apps/server/CONFIGURATION.md#ai-助手)，再创建助手并[设置权限](../../docs/protocols/agent.md#工作模式和题目范围)。例如，给助手创建私有题的权限，告诉它「出一道 C++ 加法题，样例覆盖正数和负数」。本地版关闭了助手执行程序的能力。

新站题库为空。需要示例题或从源码调试时，请使用[独立的开发环境](../../docs/local-development.md)。

## 停止与恢复

```sh
docker compose -p cherry-oj -f oci://ghcr.io/charon2121/cherry-oj:latest down
```

重新运行安装命令即可启动。不要加 `-v`，它会删除数据卷。备份时停机并保存整套 `cherry-oj` 卷，尤其是数据库、题目数据和含有模型加密密钥的 `state` 卷。请限制备份访问权限。

## 发布镜像

维护者在 GitHub Actions 手动运行 [Docker 发布](../../.github/workflows/docker.yml)，选择通过 CI 的 `main`。两个架构分别构建和试装，再合并镜像并验证按提交号发布的 Compose 配置。验证通过后更新 `latest`。首次发布还需把 GitHub Packages 中的 `cherry-oj` 容器包设为公开，并检查未登录时能否安装。
