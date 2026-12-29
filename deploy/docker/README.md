# Docker 本地版

使用 Linux 容器（amd64 或 arm64），请留出本机端口 `17050`。[安装命令](../../README.md#docker-一键安装)直接拉取预构建镜像，无需下载源码。

本目录的 [Compose 模板](./compose.yaml) 与源码版共用[环境变量名称](../../.env.example)。使用包含环境配置 v2 的发行版时，在独立目录的 `.env` 里只写需要覆盖的项。默认端口为 `17050`，复制整个源码示例会把它改为 `5174`。请保留现有的项目名和数据卷。
重新启动后用下面的命令查看实际登录地址，使用 SSH 转发时同步调整本地和远端端口。

```sh
docker compose -p cherry-oj -f oci://ghcr.io/charon2121/cherry-oj:latest exec -T server printenv CHERRY_WEB_ORIGIN
```

本地版仅供个人运行可信代码。Web 仅绑定 `127.0.0.1`，判题使用无沙箱隔离的 devhost。不要通过反向代理、公共隧道或改端口绑定对外开放。接收其他人的提交前请[部署隔离判题节点](../sandbox-linux/install/README.md)。

## 安装前检查

先运行 `docker info`。如果报 `/var/run/docker.sock: permission denied`，而 `sudo docker info` 正常，后文的 `docker` 命令均需使用 `sudo docker`，包括安装、读取初始密码和停止服务。无需放宽套接字权限。

用同一身份执行 `docker compose version`。如果只支持带连字符的 `docker-compose`，或遇到 `unknown shorthand flag: 'p' in -p` 且 `docker --help` 中没有 `compose`，说明当前 Docker CLI 没有加载 Compose 插件。

**Ubuntu 20.04（focal）** 请直接[手动安装插件](#手动安装插件)。focal-updates 中的 Compose 2.27.1 会把 `oci://` 当成本地路径，报错 `stat /oci:/ghcr.io/…: no such file or directory`。

Ubuntu 22.04 和 24.04 上可用 `dpkg-query -S "$(command -v docker)"` 查看客户端来源。根据已配置的软件源选一条命令。

| Docker 客户端来源 | 安装命令 |
| --- | --- |
| Ubuntu 的 `docker.io` | `sudo apt-get update && sudo apt-get install docker-compose-v2` |
| Docker 官方 APT 源的 `docker-ce-cli` | `sudo apt-get update && sudo apt-get install docker-compose-plugin` |

如果 APT 提示 `Unable to locate package`，也可手动安装。已装好插件的用户可以直接[验证安装配置](#验证安装配置)。

### 手动安装插件

以下命令按 CPU 架构下载 [Compose v2.40.3](https://github.com/docker/compose/releases/tag/v2.40.3) 并校验。默认安装到当前用户目录。如果只有 `sudo docker info` 能访问 Docker，请先把下方的 `scope=user` 改成 `scope=system`，让插件对所有用户可用。手动安装的插件需[自行更新](https://docs.docker.com/compose/install/linux/)。

```sh
(
  set -e
  scope=user
  file="docker-compose-linux-$(uname -m)"
  tmp=$(mktemp -d)
  trap 'rm -f "$tmp/$file" "$tmp/$file.sha256" && rmdir "$tmp"' EXIT
  cd "$tmp"
  url="https://github.com/docker/compose/releases/download/v2.40.3/$file"
  curl -fSL --retry 2 -o "$file" "$url"
  curl -fsSL --retry 2 -o "$file.sha256" "$url.sha256"
  sha256sum -c "$file.sha256"
  if [ "$scope" = system ]; then
    sudo install -D -m 755 "$file" /usr/local/lib/docker/cli-plugins/docker-compose
    sudo docker compose version
  else
    install -D -m 755 "$file" "${DOCKER_CONFIG:-$HOME/.docker}/cli-plugins/docker-compose"
    docker compose version
  fi
)
```

### 验证安装配置

使用同一账号检查能否[从 OCI 仓库读取配置](https://docs.docker.com/compose/how-tos/oci-artifact/)。以下命令不会启动容器。能列出 Web、Server 和 Judge 镜像后，即可重新运行[一键安装命令](../../README.md#docker-一键安装)。

```sh
docker compose -p cherry-oj -f oci://ghcr.io/charon2121/cherry-oj:latest config --images
```

如果能读到配置，但安装时连接 `registry-1.docker.io` 超时，请检查 Docker Hub 连通性。Cherry OJ 的三个应用镜像来自 GHCR，MySQL、Redis 和 RabbitMQ 来自 Docker Hub。腾讯云轻量应用服务器可使用[腾讯云内网镜像源](https://cloud.tencent.com/document/product/1207/45596)。

## 在远程服务器上试用

安装完成后，在**自己的电脑**上执行以下命令，将 `user@server` 换成 SSH 登录账号和服务器地址。保持终端打开，再访问 [Cherry OJ](http://cherry-oj.localhost:17050/)。无需在服务器防火墙开放 `17050` 端口。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:17050:127.0.0.1:17050 user@server
```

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
