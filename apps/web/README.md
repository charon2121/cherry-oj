# Cherry OJ Web

这里是 Cherry OJ 的 React 浏览器端。公开题库和题面可直接浏览。登录后可编写和恢复本机草稿、按当前就绪语言自测与正式提交、查看判题结果。账号菜单的「提交记录」可按题名、语言、判定和日期找回本人的提交及源码。题目工作台还支持将本题的历史代码与当前草稿对比。

管理端提供账号、语言和题目管理。管理员在题目工作台配置测试数据、设置运行限制、检查并公开题目。私有题可在配置执行器后使用自动验题和产物审核，启用条件见 [`problem-build`](../judge-engine/cmd/problem-build/README.md#管理工作台)。

后台「AI 助手」（`/admin/agent`）提供个人 Bot、持续对话、任务、审批、产物、记忆和提醒。切换对话保留当前页面的草稿，刷新后可继续查看已发送的消息和后台任务。

首次使用点「添加模型」。可预填 OpenAI，也可选择「自定义服务」，填写支持 OpenAI Responses API 的公网 HTTPS 地址、模型 ID 和 API Key。每位管理员可保存 32 个模型。联系人底部的「模型管理」支持新增、搜索、复用同地址接口和设为默认。Bot 默认跟随本人默认模型，也可从 Bot 设置或桌面聊天标题栏指定模型。
密钥只在提交时交给单体，不回显。换地址须重新输入 Key，并会停止受影响 Bot 的未完成工作和订阅。保存不会调用模型，发送消息还需服务端[启用任务队列](../server/CONFIGURATION.md#ai-助手)。

Bot 设置提供顾问、协作和自主三种模式，已有 Bot 保留协作模式和私有范围。需要维护公开题时，另行开启「允许编辑和撤销公开题面」。从「对话详情 → 任务 → 工具调用」查看具体变更并按版本撤销。

出题与作答有几处容易混淆的状态，验收时可以对照检查。

- 题库中的标签和配置语言可通过各自的 `+N` 按钮展开，按 Esc 返回原按钮。题面展示配置语言，作答时只能选择就绪语言。后台「程序配置」区分配置与就绪状态，检查失败或缺少逐语言结果时不推断就绪数。
- 出题主流程为题面、测试数据和运行限制。普通 ACM 题可以直接手动设置基准限制并添加语言，无需标程和在线节点。公开仍需同一门语言配置完整、限制有效且有在线节点。从顶栏进入公开检查，按具体问题返回编辑。运行限制显示各语言生效值与来源，撤销覆盖需确认当前数据和覆盖记录，随后重读生效值。
- 测试数据从文件列表开始。手写、成对导入和 ZIP 导入沿用各自的确认流程。在用私有题可把单独的 `.in` 文件交给标程生成答案，也可选中已保存的测试点更新输出。这两条路径只生成候选，应用前须比对并确认，公开前仍要完成检查。临时标程留在当前页面内存，程序配置中可另行保存私有标准程序。
- 登录后，题库按批次查询本人的正式提交进度。自测不计入进度。查询失败时仍可读题、选题和单独重试。
- 自测初始范围为全部样例。从题面或测试区选中用例后，按钮和快捷键都只运行该用例，允许单独运行空的自定义输入。切回全部范围时会一并运行非空的自定义输入。运行中继续编辑不影响当次结果，结果区可查看当时的代码。
- 焦点在作答区时可用 Ctrl 或 ⌘ 加 Enter 运行，同时按 Shift 正式提交。在题面阅读或使用对话框时，这两组快捷键不执行代码。提交前保存本机恢复记录失败时，操作栏会提示请求尚未发送，恢复存储后可重试。

如果你只想知道“这些 npm 包为什么存在”，直接看 [`TOOLCHAIN.md`](./TOOLCHAIN.md)。本页负责回答另一件事：开发或验收一个页面时，应该怎样把项目跑起来。

## 先把页面跑起来

CI、Docker 和发布构建统一使用 Node.js 26。本地 Web 开发和测试也支持 Node.js 24.15.0 及以上的 24.x 版本。两者均需 npm 11 或更高版本。
项目的 `.npmrc` 和锁文件使用 npm 官方源，避免镜像缺包或 npm 12 拒绝跨源下载。无需修改本机全局配置。

```bash
cd apps/web
npm ci
npm run dev
```

默认打开 `http://cherry.localhost:5174`。从 `localhost` 或 `127.0.0.1` 打开页面会自动跳到同端口的 `cherry.localhost`，保留路径和查询参数。独立主机名使登录请求的来源与后端一致，也避免其他项目的 Cookie 累积导致 431。

直接运行 `npm run dev` 或从仓库根目录运行 `scripts/dev-web.sh`，都使用[统一环境配置](../../docs/protocols/runtime-config.md)。仓库根目录的 `.env` 可省略。分开开发时 Vite 只取两个端口，`DEV_PORT` 决定网页端口，`CHERRY_SERVER_PORT` 决定 `/api` 代理目标，默认是 `127.0.0.1:9080`。整栈的 `DEV_ORIGIN` 不影响分开开发。

直接启动时，同名终端变量优先于根目录 `.env`。若用 `CHERRY_CONFIG` 指定其他文件，建议使用绝对路径，此时只读取指定文件，缺省项使用[契约默认值](../../contracts/runtime-config.schema.json)。脚本启动时由脚本注入已校验的端口。修改端口后重启开发服务，端口被占用时 Vite 会报错，避免切换到后端不信任的来源。

运行 `npm run dev` 期间，`apps/web/package-lock.json` 变化会触发 Vite 自动重启并重新预打包依赖。如果重装依赖后浏览器仍报告 `504 Outdated Optimize Dep`，可在依赖安装完成后停止当前开发服务，运行 `npm run dev -- --force` 重建缓存。

## 组件和主题

直接从 [HeroUI React v3](https://heroui.com/en/docs/react/getting-started/quick-start) 导入组件和子部件。视觉约定见 [DESIGN.md](../../docs/DESIGN.md)，实现和验收见 [Web UI 开发约定](../../docs/design-system.md)。

`src/styles/globals.css` 依次引入 Tailwind CSS v4 和 `@heroui/styles`。首次访问使用深色模式和 Default 预设。明暗模式与画板设置分别保存在当前浏览器，由 `src/lib/theme/` 负责切换与跨标签页同步。

### 主题画板

1. 在明暗切换按钮旁打开「主题画板」。画板从页面底部展开。窄屏下先打开导航抽屉。
2. 打开「主题预设」，可选 Default、Sky、Lavender、Mint、Netflix、Uber、Spotify、Coinbase、Airbnb、Discord 和 Rabbit。点击「随机主题」或在画板内按 `T` 可随机预览一套。
3. 拖动色相条或打开取色器选色、输入 HEX 值，再用滑块调整底色。通用圆角和表单圆角可以分别选择档位。预设均使用 Inter，可切换到其他本地字体或系统字体。代码编辑器保留等宽字体。单独调整字体或圆角后，画板可显示「自定义」，原预设的配色保持不变。
4. 「主题预设」里的「鲜艳配色」默认关闭。开启后部分文字的饱和度更高，对比度可能降低。
5. 调整时页面实时预览。点击「保存」保留设置，点击「取消」或在画板上按 Esc 放弃改动。要回到 Default 预设，点击「恢复默认」后保存。

站内画板的[预设参数](https://github.com/heroui-inc/heroui/blob/v3.2.9/apps/docs/src/app/%5Blang%5D/themes/theme-values.ts)和[配色公式](https://github.com/heroui-inc/heroui/blob/v3.2.9/apps/docs/src/app/%5Blang%5D/themes/utils/generate-theme-colors.ts)取自 HeroUI v3.2.9 开源实现。开发时可与 [HeroUI Theme Builder](https://heroui.com/en/themes) 对照。配色在浏览器内计算，字体随站点分发。深色实底配白字，亮色实底配黑字。为保证文字清晰，显示用强调色可能比画板中的颜色略深，已保存的取色值保持不变。

### HeroUI 代理工具

这些工具供开发时查文档，应用构建和运行均不依赖它们。

- **同版文档** 随 `npm ci` 安装。按 [AGENTS.md](../../AGENTS.md#heroui-v3-文档索引) 先读 `node_modules/@heroui/react/docs/llms.txt`，再查组件和指南。需要对照最新发布时可查官方 [索引](https://heroui.com/react/llms.txt)、[完整文档](https://heroui.com/react/llms-full.txt)、[组件](https://heroui.com/react/llms-components.txt) 和 [常用模式](https://heroui.com/react/llms-patterns.txt)。
- **[MCP Server](https://heroui.com/en/docs/react/getting-started/mcp-server)** 由仓库根目录的 `.codex/config.toml` 和 `.mcp.json` 分别为 Codex 和 Claude Code 配置。打开受信任的项目，重启客户端后用 `/mcp` 检查 `heroui-react`。首次启动通过 `npx` 下载指定版本，在线工具可用 `list_components` 验证。查询官方接口时只传组件名或文档路径。
- **[组件技能](https://heroui.com/en/docs/react/getting-started/agent-skills) 和 [主题技能](https://heroui.com/en/docs/react/getting-started/theming-for-agents)** 随项目保存在 `.agents/skills/`，保留各自的许可证。更新时按官方项目级安装方式检查差异。使用本地脚本时从 `apps/web` 运行，确保能解析此目录下的包。

```bash
node ../../.agents/skills/heroui-react/scripts/get_component_docs.mjs Button Modal
node ../../.agents/skills/heroui-react/scripts/get_docs.mjs /docs/react/getting-started/theming
node ../../.agents/skills/heroui-theming/scripts/list_tokens.mjs
node ../../.agents/skills/heroui-theming/scripts/list_component_classes.mjs button
```

## 开发一个页面时会经过什么

以新增题目列表页为例，日常工作通常按下面的顺序推进：

1. 在 `src/routes/` 新建路由文件，定义页面地址、URL 参数和页面入口。
2. 把该页面独有的查询、交互和展示放进 `src/features/`；可跨业务复用的基础组件放进 `src/components/`，通用函数放进 `src/lib/`。
3. 用 TanStack Query 请求 `/api`，明确 loading、empty、error、unauthorized 和 success 状态。
4. 直接使用 HeroUI 组件和 Tailwind 工具类组织页面。按[排版与布局](../../docs/DESIGN.md#排版与布局)选择 Typography 层级与组件尺寸。
5. 为组件或交互补 Vitest + Testing Library 测试，需要隔离接口时用 MSW。
6. 需要让产品经理单独审核组件状态时补 Storybook；关键用户链路补 Playwright。
7. 提交前运行 `npm run check` 和 `npm run build`。

运行 `dev` 或 `build` 时，TanStack Router 插件会根据 `src/routes/` 自动更新 `src/routeTree.gen.ts`。这个文件是生成物，不要手工编辑。

## 常用命令

### 本地开发与预览

```bash
npm run dev
npm run build
npm run preview
```

- `dev`：启动开发服务器，默认端口 5174。
- `build`：先做 TypeScript 构建检查，再生成可部署的 `dist/`。
- `preview`：在本地预览 `dist/`，用于确认生产构建结果，不替代正式部署。

### 提交前质量检查

```bash
npm run check
```

它依次检查 OpenAPI 生成物、格式、
ESLint、TypeScript 和组件测试；所有步骤都只检查，不改写文件。需要主动修复格式或 lint 时分别使用：

```bash
npm run format
npm run lint:fix
```

单独运行 `npm run generate:api:check` 可检查 Web 类型和仓库 `contracts/web-api.openapi.json` 的一致性。

### 组件审核与端到端验收

```bash
npm run storybook
npm run storybook:build
npm run build
npm run test:e2e
```

- Storybook 默认运行在 `http://127.0.0.1:6006`，适合脱离完整页面审核按钮、表单及其各种状态。打开「HeroUI / 题目表单 / 排版与按钮尺寸」可在两种主题下对照字号和按钮大小。
- 日常 Web CI 执行 `npm run check`、`npm run build` 和 `npm run test:e2e -- e2e/development-origin.spec.ts e2e/design-system.spec.ts --workers=2`。开发入口测试使用独立的 Vite 缓存，验证地址跳转和依赖变化前后的首页渲染。登录页与语言管理页使用固定视口及模拟数据，在双主题下运行 axe-core 并比对截图。主动调整布局时先检查差异图，确认变化符合设计后再用 `npm run test:e2e -- e2e/design-system.spec.ts --grep "login and language list" --update-snapshots` 更新基线。
- 日常 Web CI 还会运行 `npm run test:e2e -- --grep '@core' --workers=2 --timeout=60000`，覆盖出题、作答、草稿归属与提交历史。
- 普通 Playwright 回归使用生产预览服务器和模拟接口。真实节点离线与恢复回归单独运行。构建 Java、Web 和[开发判题镜像](../server/README.md#隔离端到端验证)后，在仓库根目录执行 `python3 scripts/e2e.py --judge-node-ui`。测试在临时单体中登录、创建私有题并上传 ZIP，仅启停该环境的判题节点，结束后清理临时项目。
- 真实出题与提交使用独立配置 `e2e/live.config.ts`，默认浏览器套件不会执行写入。按[本地开发说明](../../docs/local-development.md#启停与示例题)启动后，在根目录运行 `python3 scripts/dev.py check`。日常门禁见 [Git 工作流](../../docs/git-workflow.md#43-ci-会检查什么)。

## 目录怎么分工

- `src/app/`：应用级装配，例如 Router 和 Query Client。
- `src/routes/`：页面入口、布局和 URL 状态。
- `src/features/`：按业务能力组织的查询、交互和组件。
- `src/components/`：不依赖具体业务的共享组件。
- `src/components/editors/` 存放编辑器适配和正文排版。
- `src/lib/` 存放通用工具，`src/lib/theme/` 负责主题偏好。
- `src/styles/` 包含全局样式和按路由加载的业务布局。
- `public/theme-init.js` 在首屏绘制前应用主题。
- `scripts/` 检查 OpenAPI 生成物。
- `src/test/`：组件测试的统一环境和接口 Mock。
- `e2e/`：从用户视角执行的浏览器验收用例。
- `.storybook/`：组件工作台配置。

依赖方向固定为 `app/routes → features → components/lib`。ESLint 会阻止底层目录反向引用页面或业务功能。

## 产品审核时看什么

产品审核不需要逐个理解构建插件。一个页面是否交付，优先看这些结果：

- `npm run dev`：联调中的完整页面和真实接口行为。
- `npm run storybook`：组件在正常、空、错误、禁用等状态下的表现。
- `npm run test:e2e`：关键用户链路是否被自动化验收覆盖。
- `npm run build`：最终是否能生成可部署的静态站点。

工具存在的理由、运行阶段以及删除后的影响见 [`TOOLCHAIN.md`](./TOOLCHAIN.md)。全仓编码与架构边界以 [`AGENTS.md`](../../AGENTS.md) 为准。

## 常见问题

### `npm ci` 提示 Node 版本不兼容

运行 `node --version` 和 `npm --version`，核对 [Web 工具版本](./package.json)和报错中的依赖要求。当前锁定的 jsdom 在 Node.js 24 上需要 24.15.0 或更高的 24.x 版本。使用 Node.js 26 时可以直接运行 `npm run check`，无需设置 `NODE_OPTIONS` 或指定存储文件。

### 页面能打开，但 `/api` 请求失败

确认 cherry-server 和 Vite 的 `CHERRY_SERVER_PORT` 一致，默认是 9080。若指定了 `CHERRY_CONFIG`，两个进程应选用同一份本地开发配置。含 `NATIVE_NODE_` 的原生节点配置不能用于本地 Web 开发。

### 新路由没有出现

确认文件位于 `src/routes/` 且符合 TanStack Router 的文件路由约定，然后重启 `npm run dev`。仍有问题时检查终端里的路由生成错误，不要直接改 `routeTree.gen.ts`。

### `test:e2e` 找不到浏览器

首次使用 Playwright 的机器可能需要安装 Chromium：

```bash
npx playwright install chromium
```

这一步只准备测试浏览器，不会改变应用的生产依赖。
