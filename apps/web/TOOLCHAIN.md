# Web 工具链说明

这份文档从“开发一个页面”出发解释 `apps/web/package.json` 里的直接依赖。目标不是让每个人背包名，而是让评审者能判断：这个工具解决了什么问题、在哪个阶段生效、它的产物是否需要验收。

## 先分清 dependencies 和 devDependencies

`dependencies` 通常会被应用源码直接导入，或者参与最终样式与浏览器代码的生成。`devDependencies` 只在开发、检查、测试或构建阶段运行。

本项目最终部署的是 `npm run build` 生成的 `dist/` 静态文件，并不会在生产服务器上运行 Vite、ESLint、Vitest 或 Storybook。也就是说，`devDependency` 不是“不重要”，只是它负责保证交付质量，而不是承担线上功能。

当前 `@tailwindcss/vite` 和 `tailwindcss` 记录在 `dependencies` 中，但主要用于构建。这是已知的分类边界，不影响现有构建；调整分类需要单独任务验证锁文件和 CI，本次只如实说明。

## 一个页面从源码到交付

```text
路由文件和 React 组件
        │
        ├─ TypeScript 检查类型
        ├─ ESLint 检查代码和依赖方向
        ├─ Prettier 统一格式
        ├─ Vitest + Testing Library 验证组件
        ├─ Storybook 单独展示组件状态
        └─ Playwright 从浏览器验证关键链路
        │
Vite 整合 Router、React、Tailwind 并生成 dist/
```

产品经理通常需要审核页面结果、状态覆盖和用户链路，不需要审核某个编译插件的内部实现。技术评审则要确认每个工具是否仍有明确职责，避免重复引入解决同一问题的工具。

## 浏览器中真正使用的基础能力

### `react` 与 `react-dom`

`react` 提供组件、Hook 和界面更新模型；`react-dom` 把 React 应用挂载到浏览器 DOM。两者共同构成前端运行时，删除任意一个都会让应用无法启动。

### `@tanstack/react-router`

负责页面地址、嵌套路由、链接、404 和类型安全的 URL 参数。文件路由定义在 `src/routes/`，生成的路由树在 `src/routeTree.gen.ts`。产品侧能感知的是“地址能否分享、前进后退是否正确、页面不存在时怎么处理”。

### `@tanstack/react-query`

负责服务端数据的请求状态、缓存、重新获取、Mutation 和后续的判题结果轮询。它避免每个页面重复手写 loading、错误处理和缓存逻辑。它不负责本地弹窗开关，也不替代 Router 管理 URL。

### `@tanstack/react-form`

负责题目创建和题目工作台长表单的字段状态、提交与重置。题面、样例和标签由表单持有，逐语言的起始代码与
驱动代码由程序编辑器持有。服务端题目数据由 Query 管理。标定时填写的参考代码只保存在工作台组件内存中，
离开或对应语言标定成功即清空。程序区明确保存的逐语言标准程序属于私有出题材料，可按需载入生成答案与标定编辑器。

### `codemirror`、`@codemirror/*` 与 `@lezer/highlight`

为后台的起始代码、参考程序、样例和用户端的自测输入提供可访问的编辑区域。代码编辑支持行号、撤销和语法高亮。
项目直接使用 CodeMirror 6 官方模块，维护 React 受控适配与 HeroUI 主题适配。不 fork
编辑器内核，也不依赖第三方 React wrapper 或运行时 CDN。参考源码不得写入 Query、URL 或 storage。

`@codemirror/state` 管编辑状态与可重配置扩展，`@codemirror/view` 管浏览器视图，`@codemirror/autocomplete`
为代码编辑器提供自动配对和补全，`@codemirror/search` 为样例提供查找与替换命令。`language`、
`lang-markdown`、`lang-cpp`、`lang-python`、`lang-java` 和 `@lezer/highlight` 只提供当前实际使用的语言能力。
Python 与 Java 语法使用官方 CodeMirror 模块，为管理端与触控编辑器提供高亮和四空格缩进，随本地构建分发，不提供运行环境。
手机触控端的题目编码区
也复用 `TextEditor size="fill"`；后台不加载 Monaco。

### `monaco-editor`

做题页编码区在用户明确要求后引入精确锁定的 0.56.0，为用户端题目工作台提供 C++、Python、Java 高亮、行号、查找、
缩进和撤销。`components/editors/code-editor*` 薄适配使用本地 ESM 子入口、C++/Python/Java grammar 与 Vite worker，
运行时异步加载，不使用 CDN、全语言入口或语言服务器。从 HeroUI 主题和 Tailwind 调色板读取颜色并转换成 sRGB。
业务组件持有代码与草稿身份，适配负责释放 editor/model/观察器。Tab 默认移出，手机改用 CodeMirror。
源码下载文件名在构建时直接读取仓库 `contracts/languages.json`：ACM 使用程序文件名，CORE 使用用户文件名，
前端不再复制文件名表；未知语言仍可编辑和导出纯文本。这是与 API 类型生成一样的契约依赖，不读取设计说明目录。
新增依赖会产生独立 runtime、CSS、字体与 worker 资源，只在做题页异步加载。

### `@tiptap/*`（`react`、`pm`、`core`、`starter-kit`、`markdown`、`extensions`、`extension-table`）

管理端题面、输入输出说明、提示和样例解释的所见即所得编辑器（`components/editors/rich-markdown-editor.tsx`）：
输入 `## `、`- `、` ``` ` 直接成块，无需编辑/预览模式切换。底层是
ProseMirror；`@tiptap/markdown` 负责 Markdown 与文档之间的双向转换，因此**存储格式仍是 GFM Markdown**，
用户端照旧用 `react-markdown` 渲染。往返只规范化写法（表格补齐空格、列表符号统一），不支持的语法按原文
保留为文字；下划线扩展被关闭，因为 Markdown 无法表达它。

全部 3.31.4 精确锁定（发布超过两周的版本）。仅随管理端题目工作台的路由按需加载，用户端不会下载；
正文排版放在独立的 `components/editors/markdown-prose.ts`，用户端共用它而不引入编辑器。

### `react-markdown`、`remark-gfm` 与 `rehype-sanitize`

公开题面和样例解释使用 `react-markdown` 渲染，`remark-gfm` 支持表格等 GFM 语法，
`rehype-sanitize` 删除危险节点与 URL。链路不启用原始 HTML；endpoint schema 还会剥离未知响应字段，
避免测试数据位置或参考源码 canary 进入页面状态。

### `zod`

在浏览器收到不可信 JSON 时校验 ApiSuccess、ApiProblem、request ID 和 endpoint 关键字段。OpenAPI
生成类型只在编译期生效，不能替代这层运行时检查。响应 schema 容忍新增的未知可选字段，以支持兼容演进。

### `@heroui/react`

HeroUI v3 提供表单、按钮、菜单、弹窗等组件，基于 React Aria 实现焦点管理、键盘操作和无障碍语义。项目从 `@heroui/react` 导入 `RouterProvider` 对接 TanStack Router。npm 按 HeroUI 的 peer 依赖安装 `react-aria-components`。升级组件包时同步核对样式包、同版文档和类型，并复测键盘、表单、浮层及路由跳转。

账号表使用 `Table` 的复合组件。题目管理表保留每行多个独立的链接和操作，通过 `Table.ScrollContainer` 和 `tableVariants` 组合原生表格。验收时检查 Tab 逐项访问、方向键浏览、筛选期间的禁用状态和返回定位。

### `lucide-react`

提供 React 图标组件。它用于表达搜索、关闭、状态提示等辅助语义；重要结论不能只靠图标或颜色传达。

## 样式与组件拼装

### `tailwindcss`

读取源码中的工具类并生成实际 CSS。正文通过 `font-sans` 跟随主题画板的字体选择，代码通过 `font-mono` 使用系统等宽字体。

### `@fontsource-variable/*` 与 `@fontsource/*`

为[主题画板](./README.md#主题画板)提供 13 种本地字体。Inter 等 11 种使用可变字体包，IBM Plex Mono 和 Varela Round 使用静态字体包。`src/styles/fonts.css` 声明拉丁字形，中文回退到系统字体。Vite 将 WOFF2 资源随站点分发，浏览器按需请求，运行时无需访问外部字体服务。字体包变更时核对[版权声明和许可](./public/legal/LICENSE.ofl-1.1)。

### `culori` 与 `@types/culori`

`culori` 在浏览器中转换取色器的 HEX 值和 HeroUI 配色所用的 OKLCH 值。`@types/culori` 只提供 TypeScript 类型声明。

### `@tailwindcss/vite`

把 Tailwind 接入 Vite，使开发服务器和生产构建都能处理 Tailwind 语法。配置入口是 `vite.config.ts`。

### `@heroui/styles`

提供 HeroUI 的主题变量、Tailwind 映射、组件样式与动画。在 `src/styles/globals.css` 中紧跟 Tailwind CSS v4 导入。项目的视觉选择见 [DESIGN.md](../../docs/DESIGN.md)。

### `cn`

直接从 `@heroui/react` 导入 `cn` 合并有条件的 Tailwind 类。按钮层级、尺寸等通用选项采用 HeroUI 公布的组件变体。

## 开发服务器与生产构建

### `vite`

开发时按[统一配置](../../docs/protocols/runtime-config.md)中的 `DEV_PORT` 启动，提供快速刷新并将 `/api` 代理到本机的 `CHERRY_SERVER_PORT`。两个端口的缺省值来自 `contracts/runtime-config.schema.json`。`vite.config.ts` 仅在开发服务启动时读取这两个值，关闭向客户端自动注入环境变量。构建、预览和测试无需本机 `.env`，生产构建只把源码、样式和资源打包进 `dist/`。

生产构建先按 `$initial` 归组入口的静态依赖，再拆分编辑器模块。这样首屏使用的预加载代码不会把 Monaco 带入题库。
升级编辑器或调整分包后，运行 `npm run build` 检查分包大小，再运行 `npm run test:e2e -- e2e/problem-workspace.spec.ts`
核对题库、桌面作答、触屏作答的资源请求及加载失败后的草稿恢复。

### `@vitejs/plugin-react`

让 Vite 正确转换 React JSX，并接入 React 的开发期刷新能力。没有它，Vite 不知道该怎样按当前约定处理 React 源码。

### `@tanstack/router-plugin`

扫描 `src/routes/`，生成类型安全的路由树，并在构建时启用自动代码拆分。它生成的 `routeTree.gen.ts` 应提交，但不应手改。

### 首屏主题

`index.html` 默认携带 `dark` 类。`public/theme-init.js` 在首屏绘制前读取明暗模式并兼容旧偏好。`src/lib/theme/` 管理明暗模式和[主题画板](./README.md#主题画板)设置，同步 DOM、React 与同源标签页的状态。存储不可用时仍允许切换。主题偏好只在本机保存。

## TypeScript 与类型声明

### `typescript`

检查类型并把 TypeScript 项目纳入构建。`npm run build` 会先执行 `tsc -b`，因此类型错误会阻止生成交付物。

### `@types/react`、`@types/react-dom` 与 `@types/node`

前两个为 React 和浏览器挂载 API 提供 TypeScript 类型；`@types/node` 为 Vite、Playwright 等 Node 配置文件提供类型。它们只服务开发和构建，不进入浏览器运行逻辑。

### `@hey-api/openapi-ts`

读取 `contracts/web-api.openapi.json`，只生成 `src/generated/api` 的 TypeScript 类型，不生成或接管
项目的 fetch client。版本被精确固定以避免 0.x 生成行为漂移；`openapi-ts.config.mjs` 是配置入口，
`generate:api:check` 在临时目录重建并与已提交生成物逐文件比较。

## 代码正确性与格式

### `eslint`

执行静态规则检查。项目用它检查常见错误、React Hook、可访问性、导入顺序和目录依赖方向，配置入口是 `eslint.config.js`。

### `@eslint/js`

提供 JavaScript 官方推荐规则，作为 ESLint Flat Config 的基础。

### `typescript-eslint`

让 ESLint 理解 TypeScript，并启用需要类型信息的规则，例如禁止无理由的 `any`、统一类型导入。

### `eslint-plugin-react-hooks`

检查 Hook 调用位置和依赖，避免 Hook 顺序变化或闭包读取旧数据等 React 问题。

### `@htmlacademy/eslint-plugin-jsx-a11y`

检查 JSX 中常见的可访问性错误，例如图片缺少替代文本或交互元素缺少键盘操作。原插件 6.10.2 的依赖声明只支持到 ESLint 9。项目锁定 HTML Academy 维护的兼容版 6.11.0，沿用 `jsx-a11y` 规则名和推荐配置。后续升级要复核规则覆盖和现有行内指令。人工键盘和读屏验收仍需单独进行。

### `eslint-plugin-simple-import-sort`

统一 import 和 export 的顺序，减少无意义的评审差异。

### `globals`

告诉 ESLint 哪些浏览器或 Node 全局变量是合法的，避免把 `window`、`process` 等误报成未定义。

### `prettier`

只负责统一缩进、换行等格式，不判断业务正确性。`format` 会改写文件，`format:check` 只检查。

### `eslint-config-prettier`

关闭与 Prettier 冲突的 ESLint 格式规则，让 ESLint 管正确性、Prettier 管排版，两者不重复争夺同一职责。

### `prettier-plugin-tailwindcss`

在 Prettier 格式化时统一 Tailwind class 顺序，降低样式代码的评审噪声。

## 组件测试

### `vitest`

执行快速的单元和组件测试，与 Vite 共用转换配置。`npm run test` 进入监听模式，`npm run test:run` 单次执行，后者属于提交检查。

### `jsdom`

在 Node 中模拟浏览器 DOM，让组件测试不必每次启动真实浏览器。它适合组件行为，不等同于真实浏览器验收。
Vitest 在测试进程中关闭 Node 自带的 Web Storage，让 jsdom 为每个测试环境提供独立的 `localStorage` 和 `sessionStorage`。这样 Node.js 24 和 26 下的测试都能使用浏览器存储 API，无需共享磁盘文件。

### `@testing-library/react`

把 React 组件渲染到测试 DOM，并鼓励从用户可见内容和可访问角色查询元素。

### `@testing-library/dom`

提供跨框架的 DOM 查询和事件基础，是 React Testing Library 的底层能力，也可直接用于 DOM 断言。

### `@testing-library/jest-dom`

增加 `toBeInTheDocument`、`toBeDisabled` 等贴近页面语义的断言，在 `src/test/setup.ts` 中统一加载。

### `@testing-library/user-event`

模拟点击、输入和键盘操作，行为比直接触发底层事件更接近真实用户。

### `msw`

在测试层拦截网络请求并返回可控响应，用同一个组件稳定覆盖成功、空数据、权限不足和服务异常。它不应在正式环境伪造业务数据。

## 浏览器端到端测试

### `axe-core`

设计系统浏览器用例在生产构建中检查登录与语言管理页面。扫描脚本由 Playwright 注入，覆盖 WCAG 2.0、2.1、2.2 的 A 和 AA 规则。依赖仅用于测试，生产站点无需加载检查器。

### `@playwright/test`

启动真实 Chromium，从地址栏、点击和页面结果验证关键用户链路。配置入口是 `playwright.config.ts`，默认测试生产预览地址 4173。它运行较慢，因此主要覆盖高价值流程，不替代组件测试。

## 组件工作台

### `storybook`

把组件脱离完整业务页面单独展示，适合开发和产品审核正常、空、错误、禁用等状态。它也能生成静态的 `storybook-static/`，但这不是产品站点。

### `@storybook/tanstack-react`

提供与当前 React、Vite 和 TanStack 项目相匹配的 Storybook 框架适配。配置入口是 `.storybook/main.ts`。

### `@storybook/addon-docs`

根据 Story 和组件信息生成组件说明页，帮助审核者理解属性和示例。

### `@storybook/addon-a11y`

在 Storybook 中运行自动可访问性扫描，帮助尽早发现对比度、标签和语义问题。扫描通过不代表人工键盘和读屏验收可以省略。

## npm 命令到底调了谁

- `npm run dev` → Vite，同时加载 React、Router 和 Tailwind 插件。
- `npm run build` → TypeScript 项目构建，再由 Vite 生成 `dist/`。
- `npm run generate:api` / `generate:api:check` → 更新 OpenAPI 类型 / 校验生成物无漂移。
- `npm run format:check` / `format` → Prettier 和 Tailwind 格式插件。
- `npm run lint` / `lint:fix` → ESLint 及其 TypeScript、Hook、可访问性、导入插件。
- `npm run typecheck` → TypeScript。
- `npm run test:run` → Vitest、jsdom、Testing Library，测试需要接口时由 MSW 接管。
- `npm run test:e2e` → Playwright。
- `npm run storybook` / `storybook:build` → Storybook 框架和 addons。
- `npm run check` → OpenAPI 漂移、格式、ESLint、TypeScript、
  组件测试的串行总入口。

## 产品经理应该怎样审核工具链变更

依赖变更不应只写“升级某个包”。任务至少要说明：

- 它解决了哪个用户体验、交付质量或开发效率问题。
- 它是线上运行能力，还是开发、测试、构建工具。
- 是否与现有工具职责重复，为什么不能复用现有方案。
- 会新增什么可见产物或验收方式，例如一个 Storybook 状态、一条 E2E 链路或新的构建检查。
- 删除或升级失败时，影响页面功能、构建结果还是仅影响开发体验。

纯版本维护通常由技术负责人审核；如果变更会影响路由行为、页面状态、视觉组件、可访问性或用户链路，产品负责人应审核对应结果，而不是 npm 包名本身。

## 锁定上游依赖的安全修复

`package.json` 的 `overrides` 只作用于表中的父包版本。上游更新时，先检查它能否自行解析到修复版，
再移除对应覆盖并重新生成锁文件。保留 `npm ci` 的安装脚本白名单，不使用强制降级或忽略 peer 依赖的选项。

| 父包                                                             | 受影响的依赖                       | 复核入口                                                             |
| ---------------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------- |
| `monaco-editor@0.56.0`                                           | `dompurify`                        | 构建后运行 `e2e/problem-workspace.spec.ts`，核对编辑器加载和草稿恢复 |
| `@hey-api/json-schema-ref-parser@1.4.4`、`@hey-api/shared@0.5.0` | `js-yaml`、`cross-spawn`、`semver` | `npm run generate:api:check` 逐文件校验生成结果                      |
| `@joshwooding/vite-plugin-react-docgen-typescript@0.7.0`         | `glob` 从 13 升至 14               | `npm run storybook:build` 验证组件文档构建                           |

在 `apps/web` 运行 `npm ci`、`npm ls --all` 和 `npm audit`，核对干净安装、实际解析的版本和完整依赖树。
`npm audit --omit=dev` 可单独查看非开发依赖，不能替代完整审计。

## 新增、升级或删除依赖前

1. 先在本文件中找到现有职责，确认没有重复工具。
2. 明确它应属于 `dependencies` 还是 `devDependencies`。
3. 记录配置入口、使用位置和预期产物。
4. 更新或新增相应测试与审核入口。
5. 运行 `npm run check`、`npm run build`；涉及 Storybook 或用户链路时再运行对应命令。
6. 同步更新本说明，避免半年后只剩一个没人敢删的包名；若变更设计系统本身，同一 WORK/TASK 还要更新
   仓库级设计说明，但不能把两侧重新接成普通命令的硬依赖。
