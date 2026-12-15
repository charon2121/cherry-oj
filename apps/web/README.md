# Cherry OJ Web

这里是 Cherry OJ 的 React 浏览器端。公开题库和题面可直接浏览。登录后可编写和恢复本机草稿、按当前就绪语言自测与正式提交、查看判题结果。每道题的「提交记录」按判定筛选和分页，可打开自己的提交详情与源码。

管理端提供账号、语言和题目管理。管理员在题目工作台配置测试数据、标定限制、检查并公开题目。私有题可在配置执行器后使用自动验题和产物审核，启用条件见 [`problem-build`](../judge-engine/cmd/problem-build/README.md#管理工作台)。

如果你只想知道“这些 npm 包为什么存在”，直接看 [`TOOLCHAIN.md`](./TOOLCHAIN.md)。本页负责回答另一件事：开发或验收一个页面时，应该怎样把项目跑起来。

## 先把页面跑起来

需要 Node.js 24.x 和 npm 11 或更高版本，具体范围以 `package.json` 的 `engines` 为准。

```bash
cd apps/web
npm ci
npm run dev
```

浏览器打开 `http://cherry.localhost:5174`（`*.localhost` 由浏览器直接解析到本机）。使用默认网关来源配置时，从 `localhost` 或 `127.0.0.1` 打开前端页面也会自动跳转到同端口的 `cherry.localhost`，并保留页面路径和查询参数。登录等有状态请求使用网关信任的来源。浏览器按主机名隔离 Cookie，使用独立主机名可以避免 `localhost` 上其他项目的 Cookie 累积过大，导致网关返回 431。端口和下面的代理目标都读自仓库根目录的 `ports.env`。Vite 会在文件保存后刷新页面。

前端访问 `/api` 时，开发服务器会把请求转发到 `ports.env` 里的网关端口（当前为 9080），也就是 Java Gateway。只查看静态页面不需要启动后端；需要真实接口时，再启动 Gateway 和对应业务服务。

## 组件和主题

[shadcn/ui](https://ui.shadcn.com/docs/installation/vite) 的配置在 `components.json`，采用 Base Nova 和 neutral。组件源码在 `src/components/ui/`。直接导入所需组件，用 `npx shadcn add <组件名>` 增加缺少的组件。更新前先检查与本地修改的差异。参见 [Web UI 开发约定](../../docs/design-system.md)。

`src/styles/globals.css` 引入 Tailwind、shadcn/ui 和 Vercel 的 `geist` 包。Geist Sans 和 Geist Mono 由 Vite 本地打包。默认深色，`public/theme-init.js` 在 React 启动前读取 `cherry-oj.theme` 并兼容旧偏好。切换与跨标签页同步由 `src/lib/theme/` 负责。

## 开发一个页面时会经过什么

以新增题目列表页为例，日常工作通常按下面的顺序推进：

1. 在 `src/routes/` 新建路由文件，定义页面地址、URL 参数和页面入口。
2. 把该页面独有的查询、交互和展示放进 `src/features/`；可跨业务复用的基础组件放进 `src/components/`，通用函数放进 `src/lib/`。
3. 用 TanStack Query 请求 `/api`，明确 loading、empty、error、unauthorized 和 success 状态。
4. 直接使用 shadcn/ui 组件和 Tailwind 工具类组织页面。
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

- `dev`：启动开发服务器，端口来自 `ports.env`（当前为 5174）。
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

- Storybook 默认运行在 `http://127.0.0.1:6006`，适合脱离完整页面审核按钮、表单及其各种状态。
- 日常 Web CI 执行 `npm run check`、`npm run build` 和 `npm run test:e2e -- e2e/design-system.spec.ts --workers=2`。登录页与语言管理页使用固定视口及模拟数据，在双主题下运行 axe-core 并比对截图。主动调整布局时先检查差异图，确认变化符合设计后再用 `npm run test:e2e -- e2e/design-system.spec.ts --grep "login and language list" --update-snapshots` 更新基线。
- 完整 Playwright 回归会启动或复用生产预览服务器。多数场景使用模拟接口，`judge-node.spec.ts` 需要用 `E2E_DIRECTORY` 指向 `scripts/e2e.py --keep` 保留的隔离栈目录。整栈验收范围见 [Git 工作流](../../docs/git-workflow.md#43-ci-会检查什么)。

## 目录怎么分工

- `src/app/`：应用级装配，例如 Router 和 Query Client。
- `src/routes/`：页面入口、布局和 URL 状态。
- `src/features/`：按业务能力组织的查询、交互和组件。
- `src/components/`：不依赖具体业务的共享组件。
- `src/components/ui/` 存放 shadcn/ui 组件源码。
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

先运行 `node --version` 和 `npm --version`，确认 Node 为 24.x、npm 不低于 11。不要用 `--force` 绕过版本约束，否则本地结果可能与 CI 不一致。

### 页面能打开，但 `/api` 请求失败

确认 Gateway 已在 `ports.env` 的网关端口启动。Vite 只负责转发请求，不会替你启动后端，也不会伪造真实业务数据。

### 新路由没有出现

确认文件位于 `src/routes/` 且符合 TanStack Router 的文件路由约定，然后重启 `npm run dev`。仍有问题时检查终端里的路由生成错误，不要直接改 `routeTree.gen.ts`。

### `test:e2e` 找不到浏览器

首次使用 Playwright 的机器可能需要安装 Chromium：

```bash
npx playwright install chromium
```

这一步只准备测试浏览器，不会改变应用的生产依赖。
