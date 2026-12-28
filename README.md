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

## Docker 一键安装

需要支持 `oci://` 的 [Docker Compose 插件](./deploy/docker/README.md#安装前检查)。

```sh
docker compose -p cherry-oj -f oci://ghcr.io/charon2121/cherry-oj:latest up -d --wait
```

<p align="center">
  <a href="http://cherry-oj.localhost:17050/">打开 Cherry OJ</a> &nbsp;·&nbsp;
  <a href="./deploy/docker/README.md">首次登录与接入 AI</a><br>
  <sub>本地版仅限运行可信代码</sub>
</p>
