<h1 align="center">
  <img src="./apps/web/public/brand-mark.svg" width="32" height="32" align="absmiddle" alt="">
  Cherry OJ
</h1>

<p align="center">
  <strong>AI Native Online Judge</strong><br>
  在对话里让 AI 出题、补样例、运营题库。
</p>

<picture>
  <source media="(max-width: 540px) and (prefers-color-scheme: dark)" srcset="./.github/readme/chat-mobile-dark.png">
  <source media="(max-width: 540px)" srcset="./.github/readme/chat-mobile-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/chat-dark.png">
  <img src="./.github/readme/chat-light.png" width="100%" alt="在 AI 助手对话中委托一道 C++ 加法题，核对三组样例后保存为私有题，点击「打开题目」进入工作台。">
</picture>

## 从本地源码启动

在仓库根目录运行，Docker 会从当前工作区构建前端、后端和判题程序。首次构建需要联网，宿主机只需 Docker 和 Compose。

```sh
docker compose up -d --wait
```

新工作区默认访问 [Cherry OJ](http://cherry-local.localhost:5174/)。[查看登录地址、初始密码和启停方法](./docs/local-development.md#从本地源码启动)。本地判题仅限可信代码。
无需预先创建 `.env`。Web、Java、Go 和 Docker 共用根目录的 [环境变量示例](./.env.example)，可按需[调整端口、登录、上传、并发和资源](./docs/local-development.md#调整根-compose-配置)。
原生 Linux 部署使用[独立环境文件](./config/linux.env.example)，由同一份配置生成 Go 节点和 C 沙箱的安装参数。

## Docker 一键安装

不下载源码时可使用独立的预构建发行版，需要支持 `oci://` 的 [Docker Compose 插件](./deploy/docker/README.md#安装前检查)。

```sh
docker compose -p cherry-oj -f oci://ghcr.io/charon2121/cherry-oj:latest up -d --wait
```

<p align="center">
  <a href="http://cherry-oj.localhost:17050/">打开 Cherry OJ</a> &nbsp;·&nbsp;
  <a href="./deploy/docker/README.md">首次登录与接入 AI</a><br>
  <sub>本地版仅限运行可信代码</sub>
</p>

[项目文档](./docs/README.md) · [审计与复查](./docs/README.md#审计与复查)
