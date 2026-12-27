# Cherry OJ · AI Native Online Judge

在聊天里让 AI 帮你运营题库、出题、补样例，确认后存为私有题。

<picture>
  <source media="(max-width: 540px) and (prefers-color-scheme: dark)" srcset="./.github/readme/chat-mobile-dark.png">
  <source media="(max-width: 540px)" srcset="./.github/readme/chat-mobile-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/chat-dark.png">
  <img src="./.github/readme/chat-light.png" width="100%" alt="在 AI 助手对话中委托一道 C++ 加法题，核对三组样例后保存为私有题，点击「打开题目」进入工作台。">
</picture>

## Docker 一键安装

```sh
docker compose -p cherry-oj -f oci://ghcr.io/charon2121/cherry-oj:latest up -d --wait
```

[打开 Cherry OJ](http://cherry-oj.localhost:17050/) · [首次登录与接入 AI](./deploy/docker/README.md) · 本地版仅限运行可信代码。
