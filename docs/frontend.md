# Web 前端技术栈与工程方案

> `apps/web` 是独立部署的浏览器应用，只访问 `apps/server` 暴露的 Web API，
> 不直接访问 judge 或 sandbox。选型采用 **TanStack-first、按需引入**：优先使用
> TanStack 中与业务边界匹配且已经稳定的工具，不为了“全家桶”引入重复抽象。
>
> **文档状态**：已确定，作为 `apps/web` 技术栈与工程边界的唯一真源；视觉和组件合同以
> [`design-system.md`](./design-system.md) 为唯一入口。未在本文列出的库不因为出现在聊天、示例或
> 脚手架推荐中就自动进入项目。初始化依赖时使用当时最新稳定版，锁定 `package-lock.json`；不在
> 设计文档里维护容易过期的 patch 版本号。主题样式与本机偏好见下文 §2.4。

## 1. 目标与边界

- 用户可以浏览公开题目，登录后编写代码、自测、正式提交并查看判题结果。
- 前端只负责交互和展示；用户、题目、提交、鉴权的真源都在 `apps/server`。
- `apps/server` 与前端之间使用 REST/JSON，助手对话另用 SSE 订阅变更；前端不理解 judge / sandbox 的内部协议。
- 默认采用客户端渲染的 SPA。当前没有 SEO、SSR、React Server Components 或前端
  Server Functions 需求。
- 所有工具都按业务需要引入；文档中标为“按需”的包不进入初始脚手架。

## 2. 已确定的技术栈

一页清单：

- **语言与运行时**：React 19、TypeScript strict、浏览器原生 Web API。
- **构建与包管理**：Vite、npm、`package-lock.json`。
- **TanStack 核心**包括 Router、Query 和 Form。Virtual 仅在性能数据证明需要时引入。
- **数据契约**：Web OpenAPI 生成 TypeScript 类型，Zod 校验不可信运行时输入。
- **网络边界**：原生 `fetch` 薄封装、RFC 9457 Problem Details、`AbortSignal`、Request ID、
  Cookie/CSRF；不使用 Axios。
- **本地持久化**：`localStorage` 保存按用户、题目、语言隔离的代码草稿和提交恢复记录。
  明暗模式和画板设置仅保存在当前浏览器，长期鉴权令牌不进入任何 Web Storage。
- **UI 与样式**采用 Tailwind CSS v4、HeroUI React v3、Lucide React、Culori 和 Fontsource。
- **编辑与内容**：Monaco Editor、CodeMirror、Tiptap、react-markdown、remark-gfm、rehype-sanitize。
- **组件工作台**：Storybook 与 `@storybook/addon-a11y`。页面构图见 [设计系统规范](./design-system.md)。
- **测试**：Vitest、React Testing Library、user-event、MSW、Playwright。
- **代码质量**：EditorConfig、ESLint Flat Config、typescript-eslint、React Hooks、jsx-a11y、
  simple-import-sort、Prettier、prettier-plugin-tailwindcss。
- **明确不进入首期**：TanStack Start、TanStack DB、TanStack Store、Next.js、Axios、
  Zustand、Redux Toolkit、Create React App、alpha/beta/RC 主链路依赖。

### 2.1 基础运行与构建

- **React 19**：组件与界面运行时。
- **TypeScript（strict）**：业务代码、组件、路由、接口模型全部使用 TypeScript。
- **npm**：包管理器；`apps/web/package-lock.json` 是依赖锁文件。
- **Vite**：开发服务器、构建和静态资源处理。

不使用 Create React App。`apps/web` 独立构建，生产产物是静态文件，由 Nginx 等静态 Web 服务器或 CDN 托管。

### 2.2 TanStack 核心

- **TanStack Router**：应用路由、嵌套路由、路由级代码分割、加载状态和类型安全的
  path/search 参数。
- **TanStack Query**：服务端状态的请求、缓存、失效、重试、Mutation 和乐观更新。
- **TanStack Form** 管理出题长表单的字段值、校验与提交。登录、改密和账号创建使用 HeroUI Form 与浏览器原生校验，
  字段错误用中文显示。**Zod** 在数据边界校验运行时输入。
- **TanStack Virtual（按需）**：只有真实数据量证明普通渲染不够时，才用于超长列表或
  表格虚拟化。

TanStack 工具采用 headless 模式，只提供行为、状态和类型，不负责视觉样式。

### 2.3 UI 与样式

- **Tailwind CSS**：布局、设计 token 和组件样式。
- **HeroUI React v3** 提供组件、交互和无障碍行为。`@heroui/styles` 提供语义变量与组件样式。
- 账号列表使用 HeroUI Table。题目管理表通过 `tableVariants` 在原生表格上应用同一套样式，保留逐项 Tab 和题目间方向键导航。
  服务端筛选和分页参数由路由管理，页面内的临时选择由所属组件管理。
- **Culori** 负责主题画板的颜色空间转换。**Fontsource** 提供随站点分发的界面字体，默认使用 Inter。代码区保留系统等宽字体栈。
- **React Aria Components** 是 HeroUI 的交互基础。使用 `@heroui/react` 导出的 `RouterProvider` 对接 TanStack Router，维持站内导航行为。
- **Lucide React**：统一图标集。
- 使用 `@heroui/react` 导出的 `cn()` 合并条件 class 和处理 Tailwind 冲突。
- **Monaco Editor**：代码编辑器，负责语言模式、行号、快捷键和编辑体验。
- **react-markdown + remark-gfm + rehype-sanitize**：安全渲染题面 Markdown 和 GFM。
  Markdown 中的原始 HTML 默认不执行。

### 2.4 设计系统

- 用户端、认证流程和后台共用 HeroUI 主题、排版和控件。视觉规范与页面构图见 [`design-system.md`](./design-system.md)。
- 题库将个人进度与公开列表分开查询。登录后按当前批次的题目 ID 一次请求本人进度，查询失败仍可选题和独立重试。
- 宽屏作答区左侧切换题面与提交记录，右侧上下排列编辑器和测试区。手动调整的分栏比例保存在本机，双击分隔线恢复自动布局。
  测试区放不下正文时收为标签栏。选标签、从题面查看样例、运行或提交时临时展开，空间仍不足时用右栏展示测试区。可用「返回代码」或在该面板按 Esc 回到编辑器。临时展开和放大不会覆盖分栏偏好。
  窄屏通过题目、代码、测试、提交记录切换面板，保留编辑会话和自定义输入。无可用语言时仍可读题。
- `src/styles/globals.css` 依次引入 Tailwind、`@heroui/styles`、本地字体和画板样式。`public/theme-init.js` 在 React 启动前应用主题，默认深色，独立于操作系统偏好。
- `src/lib/theme/` 分别管理明暗模式（`cherry-oj.theme`）与[主题画板](../apps/web/README.md#主题画板)设置（`cherry-oj.palette`），兼容旧偏好，处理跨标签页同步和存储失败。预览只改变当前页面，保存后由同源页面共用。
- 直接组合 `@heroui/react` 导出的组件，`src/components/editors/` 隔离编辑器适配。`src/app/shells/` 提供站点导航、后台侧栏与移动导航。后台按路由加载 `workspace.css`、`authoring.css`。
- 管理总览按节点声明的语言汇总在线情况。题目列表按需检查单题进度，与工作台共用该题同一更新时间的检查结果。进入工作台时重新检查，列表加载时不逐题请求。
- 管理端语言目录按名称或标识过滤，返回列表时保留搜索条件并定位原语言。账号搜索和状态筛选仅作用于当前页，账号操作收在对应行的菜单中。
- 创建题目时填写标题，确认初始语言与代码模式。题目标识自动生成，可在创建前修改。进入工作台后按题面、测试数据和运行限制组织主流程，程序配置单独进入。分区写入路由查询参数，切换时保留当前题目的编辑会话。
  - 题面按阅读顺序连续编辑，聚焦字段时显示对应工具。样例入口优先定位未填项。宽屏可分屏预览，预览跟随字段焦点，继续输入时保留手动滚动的位置。
  - 题面与语言配置共用保存操作。程序配置可查找和配置语言，逐语言编辑起始代码、驱动与标准程序。标准程序单独保存到私有出题材料，可载入生成答案或标定的临时编辑器，已有不同内容时先确认。
  - 测试数据先显示文件列表，手写和成对文件追加共用显式保存。超过 64 组时本地分页，搜索覆盖全部文件，跨页保留勾选，筛选不改变保存范围。未筛选时可在文件列表和编辑器中调整判题顺序。跨页勾选后可按原相对顺序移到指定的起始序号，输入和输出成对移动，保存后生效。宽屏同时编辑一组输入和输出，窄屏切换时保留当前文件。返回列表时定位原文件。
  - 手写新组自动编号并聚焦输入。在测试数据区用 Ctrl/Cmd + Shift + Enter 连续添加，F2 重命名，文件列表中用上下键浏览同一列。进入运行限制或公开检查时，可以原地保存整份测试数据或返回核对。公开题在线保存和 ZIP 导入使用同一确认流程。列出沿用的直接限制，说明标定转手动、推导重新计算，确认后随数据发出一次请求。冲突时保留草稿并重读，禁止静默沿用新记录。
  - 在用私有题可以为单独的输入生成答案，或选择已保存的输入更新输出。两类草稿独立。当前语言没有编辑内容时可预填已保存的标程，读取中不能提交生成。候选按指纹和序号逐组读取原文，应用前须比对并确认。执行器和模型未配置时保留手写、导入和历史任务入口。
  - 运行限制、公开和应用生成结果前须先处理未保存的测试数据。可直接按毫秒和 MiB 手动设置基准或单独覆盖，墙钟留空时由判题策略决定。普通 ACM 题可在此添加作答语言。标程标定单独进入，实测与手动来源分开显示。
  - 保存限制和撤销覆盖时核对当前记录与数据指纹，完成后重新读取各语言生效值、来源及上限截断。冲突保留输入，旧草稿不可直接覆盖新值。数据变化后按语言与设置类型回填服务端返回的上次限制。当前推导结果与旧的单独设置分开展示，确认保存后再按新数据生效。
  - 顶栏进入公开检查。待处理项可以直接定位到对应字段、语言、运行限制或判题节点，修复后返回检查。就绪后可核对题面和各语言限制，公开后保留结果。已公开题进入公开设置，取消公开需要确认。
- 通过 Storybook 查看不同交互状态，使用浏览器检查明暗模式、键盘、窄屏和可访问性。

### 2.5 测试与工程质量

- **ESLint Flat Config + typescript-eslint**：静态检查和类型感知规则。
- **Prettier + prettier-plugin-tailwindcss**：统一格式和 Tailwind class 顺序；不与 ESLint
  重复承担格式规则。
- **Vitest**：工具函数、hooks 和组件单元测试。
- **React Testing Library + user-event**：从用户行为出发测试组件。
- **MSW**：在组件测试和开发场景中模拟 `apps/server` 的 HTTP API。
- **Playwright** 覆盖登录、选题、提交和轮询等浏览器路径。日常 Web CI 在检查与构建后运行 Chromium 开发入口、设计系统及 `@core` 业务用例。
  另有独立 CI 任务连接真实服务验证出题与作答。其余用例按需运行，见 [Web 开发说明](../apps/web/README.md#组件审核与端到端验收)。
- **Storybook**：隔离开发共享组件和业务展示组件；story 与组件就近放置，避免另建一套
  与真实组件脱节的演示代码。

## 3. 状态归属

每类状态只设一个主要所有者，避免把所有数据都塞进「全局状态库」。**具体归属表**（Router /
Query / Form / localStorage / useState 各管什么）见
[`coding-standards/frameworks/react.md`](./coding-standards/frameworks/react.md) §1。

初期**不引入 Zustand、Redux Toolkit 或 TanStack Store 作为全局状态库**。路由、服务端数据、表单与组件本地状态各有归属。
只有出现上述边界无法自然承载的跨页面纯客户端状态，并且有具体用例和测试时，才重新评估。


## 4. 数据、鉴权与异步流程

### 4.1 Web 入口与 HTTP 边界

- 浏览器只访问 cherry-server 暴露的 `/api`。单体在进程内调用业务模块，浏览器不直接调用 judge 或 sandbox。
- 生产环境优先让静态站与 `/api` 同源；开发环境由 Vite proxy 转发。跨源开发请求统一使用
  `credentials: 'include'`，不在业务调用点重复配置。
- 使用原生 `fetch` 的项目级薄封装，不引入 Axios。薄封装只处理 base URL、JSON、Cookie、
  CSRF、`AbortSignal`、Request ID、RFC 9457 Problem Details 与统一应用错误；缓存、重试、
  去重和失效归 TanStack Query。
- 请求 body 不套通用 envelope。普通 JSON 成功响应统一解析为 `{ data, meta }`，失败只接受
  `application/problem+json`；`X-Request-Id` 与 body 的 `meta.requestId` 不一致属于契约错误。
- `ApiError` 区分 `http | network | timeout | aborted | contract`；HTTP error 保留 status、稳定 code、
  request ID、Problem 和按 ns 表示的 `Retry-After`。公共 client 不自动导航、toast 或重试。
- Web OpenAPI 由 `@hey-api/openapi-ts` 仅生成 `src/generated/api` 的 TypeScript 类型，配置入口为
  `openapi-ts.config.mjs`。`npm run generate:api` 更新生成物，`generate:api:check` 重建并逐文件检查
  漂移；生成物不得手改，且生成器固定精确版本。该命令继续读取
  `contracts/web-api.openapi.json`：这是保留的 monorepo API 契约依赖，不属于设计文档依赖，也不承诺
  单独复制 `apps/web` 即可完成全部检查。
- OpenAPI 类型描述编译期契约；URL search params、表单、本地存储、关键服务端边界等不可信
  运行时数据仍由 Zod 校验。公开响应 decoder 校验必需字段但容忍新增的未知可选字段；请求 schema
  默认拒绝未知字段。避免给每个可信内部对象重复套一层 schema。
- HTTP 状态描述请求是否成功；`AC`、`WA`、`TLE`、`MLE`、`OLE`、`CE`、`RE`、
  `PE`、`RAN`、`SE` 等 verdict 是业务数据，不能用 HTTP 错误代替。

### 4.2 Query 约定

Query key factory、失效范围、重试策略和 loader 预取规则见
[`coding-standards/frameworks/react.md`](./coding-standards/frameworks/react.md) §3。


### 4.3 登录态与权限

- Web 入口 接收用户名和密码，调用账号模块验证后建立浏览器会话。浏览器使用 `HttpOnly`、
  `SameSite=Lax` 的会话 Cookie，HTTPS 部署可启用 `Secure`。判题节点控制令牌留在后端。参见
  [登录会话契约](../contracts/web-api.openapi.json)。
- 前端通过 `GET /api/auth/session` 恢复登录态，由 TanStack Query 缓存。TanStack Router
  `beforeLoad` 使用该 Query 改善导航体验，真正鉴权和授权仍由 Web 入口 / 后端执行。
- 有状态写请求携带 CSRF token。`401` 表示会话失效，应清理 session Query 并引导重新登录；
  `403` 表示已经登录但无权限，两者不能共用同一个错误页。
- 公开题库与题面允许匿名访问；用户工作台和个人提交需要登录；管理路由按角色懒加载，但前端
  隐藏入口不构成安全边界。

### 4.4 代码草稿

- 做题页编辑器使用 localStorage 同步保存小型单文件草稿，键包含版本化命名空间（当前 v2）及
  `userId + problemId + languageId`（题目没有版本，管理员改题不影响本机草稿）。每页面 writer 使用独立恢复副本，
  revision、父 revision 和合并记录用于发现分支；不把“读后写”当成原子 CAS。
- 约 500ms 防抖保存，空字符串是有效草稿；pagehide/unmount flush 到旧身份键。UTF-8 256 KiB
  以上不截断，保留内存并提示复制/下载备份。存储拒绝、损坏、冲突有独立状态与恢复动作。
- 跨标签页更新不替换当前编辑文本，用户显式选择恢复副本。关闭页面后副本仍保留，反复打开并修改同一份代码会累积副本。
  浏览器配额用尽时会提示，不自动清理其他页面的源码。关闭页面不能保证恢复未落盘内容，因此失败时提供离开保护。
- 登出隐藏并释放旧账号编辑器，保留账号隔离的存储；同页未落盘缓冲区仅在原账号重新认证后恢复。
  草稿属于当前浏览器，不代表提交或跨设备同步，也不抵御同设备开发者工具访问。
- 用户端题目页复用 `GET /api/auth/session` 的现有 Query；15 秒及窗口恢复时重新确认会话，
  网络失败保留已有文本并暂停编辑；确认失效后隐藏旧账号内容。普通用户和管理员均可编写代码。
- Monaco 本地异步加载，各语言 ACM / CORE 起始代码来自题目语言配置，手机触控回退 CodeMirror。后台仍使用 `TextEditor`。
- 作答语言只列出当前题的就绪语言。达到 8 门时可按名称或语言 ID 搜索。切换语言时保留本次作答的自定义输入、选中用例和运行范围，代码草稿按语言切换，旧语言的自测结果不会带入新语言。切换账号或题目时释放测试输入。
- 公开题没有就绪语言时，题面使用完整阅读区，已登录用户可继续查看本人记录。自动复查通过后恢复作答和原草稿。读取失败时提供重试，题目下线时按原权限边界处理。
- 宽屏的运行与提交固定在工作台顶栏，窄屏在代码与测试面板共用底栏。作答区内用 Ctrl/Cmd + Enter 运行，额外按 Shift 正式提交。
- 初始运行全部样例。从题面选样例或在测试区选择用例后，运行范围切换为该用例，允许单独运行空的自定义输入。
  测试输入和运行结果的用例栏均可横向滚动，放不下时可从「全部用例」菜单定位。查看某次运行的其他结果不会改变下一次运行范围。
  选回全部时，非空的自定义输入排在样例之后。选择本身不发起运行。自测仅比较公开样例，输出截断时不推断差异。

### 4.5 提交与判题轮询

- 新提交使用客户端生成的随机 UUID 作为 `Idempotency-Key`。发送前在本机保存请求体和幂等键，
  同一次请求的恢复和重发复用这两个值。保存失败时提示请求尚未发送，恢复存储后可重试。
- 创建成功后，题目工作台将 Submission ID 写入 URL 查询参数。页面刷新后按 ID 查询结果，
  请求结果未知时可凭原幂等键查询。
- TanStack Query 每 2 秒查询一次工作台中的未完成提交。进入 `DONE` 或查询返回 `401`、`403`、`404` 时停止自动轮询。
  退避公式的上限为 15 秒，但每轮请求会重置失败计数，连续返回 `503` 时实测仍约每 4 秒查询一次。见[作答恢复复核](../audits/system-design.md#10-作答与出题的恢复行为)。
- `DONE` 后再展示 verdict。生命周期与判题结论是两套状态机，不能把 `JUDGING` 填进 verdict，
  也不能把 `CE` / `SE` 当成 HTTP 失败。
- 账号菜单的「提交记录」进入 `/submissions`，按 `scope=ALL` 查询本人的正式提交，可以搜索提交时的题名。工作台使用 `problemId` 限定本题。两处都按语言、判定和提交日期组合筛选。日期取浏览器本地日历，从起始日零点到结束日次日零点，传给服务端的 UTC 时间范围含起点、不含终点。
- 筛选、页码及查看中的 `historySubmissionId` 保存在路由中，与本次结果 `submissionId` 分开。列表存在未完成项时每 2.5 秒更新一次。进入历史详情后暂停列表轮询，每 2 秒查询未完成的结果，源码按需读取。列表或详情查询失败时暂停对应轮询，暂时失败允许手动重试，失去访问权限时隐藏旧数据。
- 个人记录只读。按题目 ID 确认仍公开后可在当前工作台打开。题目下线时，带提交编号的旧链接提供个人记录入口。工作台支持对比同语言草稿，载入前明确目标语言并确认覆盖。
- 单题与全部提交共用 `GET /api/languages` 的语言显示名。目录不可用时优先使用题目已有的显示名，无法识别时保留原编号。筛选参数始终使用语言编号。
- MVP 使用轮询；当并发量或实时性证明确有需要时，可以把进度通道升级为 SSE，但 Query cache
  仍作为页面读取的服务端状态入口。

### 4.6 管理员 AI 助手

`/admin/agent?chat=<会话编号>` 直接打开一位 Bot 的长期聊天。宽屏在管理导航旁并排显示联系人和聊天，窄屏从联系人列表进入聊天并可返回。
联系人按最近消息排列，可按昵称搜索。未发送的文字和产物引用只保存在当前管理页面内，按联系人隔离。
16 款内置 SVG 通过表情和动作提示工作，只保存头像标识。上传照片用外圈提示。历史消息头像静止，系统减少动态效果时保留状态标记。
头像选择器接受 PNG、JPEG 和 WebP，原图最多 10 MiB、3200 万像素。拖动或按方向键移动，滑块调整缩放。取消或退出不上传原图，保存时只传裁剪后的 PNG。
使用 [助手 API](./protocols/agent.md) 时按账号隔离缓存。发送失败重试沿用原消息编号，审批时展示具体内容及摘要，变更冲突后重新读取。
联系人底部的模型管理和 Bot 设置共用模型目录与连接表单。Bot 可跟随默认或指定固定连接。桌面聊天标题栏直接切换当前 Bot 的模型。Key 只从输入框读取并在提交时传给单体，不进入 Query、Mutation 参数、路由或浏览器存储。
账号切换、服务未启用和密钥不可用分别处理。保存配置不发测试请求，跨地址切换和清除连接需说明受影响的 Bot。仅在地址相同时允许沿用密钥。
通过带预期账号头的 fetch 订阅本人全部 Bot 的 SSE 变更。连接建立后重读列表和当前聊天，其他联系人更新无需打开详情。只展示已保存的完整消息，输入提示由任务状态决定，等待审批时不显示输入提示。
发送中和确认后的气泡由同一条客户端消息编号关联。当前聊天新增的收发消息各播放一次入场动效，刷新、翻阅历史和切换联系人不重播，系统减少动态效果时直接显示。
工作模式与公开题面授权在 Bot 设置中单独展示。成功的公开题面编辑可从操作记录按写后版本撤销。工具调用按任务折叠在「对话详情」中，关闭单项记录后回到原任务。待审批操作在聊天和任务详情中都可以处理。
查看和直接编写私有题测试点各自授权。审批和历史共用同一份批次详情，按组展示改动，区分保留原文件、写入空文件和删除整组，指出未验题状态和运行限制的影响。批次与目标题或组数不一致时禁止批准。
用程序生成测试数据独立授权。审批和历史可以核对生成器、标程、限制和逐组参数。生成成功后沿用候选原文预览，明确标注未独立验题，申请应用时只允许追加或整套替换。
新回复超过一屏时从首段开始读。翻看记录时保留阅读位置，用「有新消息」返回未读处。翻阅历史只合并连续的消息。页面可见且抵达当前聊天底部时才确认已读。
离开页面或切换账号关闭连接，任务仍由后端调度。身份失效后停止重连，重新核对会话。

## 5. 路由与页面边界

公开区 / 用户区 / 管理区的路由划分、search params 规则、六种页面状态和应用壳布局见
[`coding-standards/frameworks/react.md`](./coding-standards/frameworks/react.md) §4。


## 6. 代码风格与质量管理

已迁出本文，按层查阅：

- 语言层（类型约定、命名与导入、注释与错误处理、工具分层、命令与门禁）：
  [`coding-standards/languages/typescript.md`](./coding-standards/languages/typescript.md)
- 框架层（状态归属、组件与 Effect、Query 约定、路由边界、样式与可访问性、测试）：
  [`coding-standards/frameworks/react.md`](./coding-standards/frameworks/react.md)
- 跨语言通用（命名、零值陷阱、错误边界、资源、依赖方向、待办锚点）：
  [`coding-standards/project-conventions.md`](./coding-standards/project-conventions.md)

本文只保留技术选型、状态归属的**设计理由**和分阶段引入顺序；具体怎么写以上述三份为准。


## 7. 推荐目录结构

目录按业务能力组织，通用基础设施保持小而清晰：

```text
apps/web/
├── .storybook/             # Storybook 全局配置与主题装配
├── public/theme-init.js    # 首屏偏好
├── scripts/                # OpenAPI 漂移检查
├── src/
│   ├── app/                 # Router、QueryClient、全局 Provider、入口
│   ├── routes/              # TanStack Router 文件路由
│   ├── features/
│   │   ├── auth/
│   │   ├── problems/
│   │   ├── submissions/
│   │   ├── custom-runs/
│   │   └── admin-users/    # 管理端业务之一
│   ├── components/
│   │   └── editors/         # 编辑器适配与正文排版
│   ├── generated/
│   │   └── api/             # OpenAPI 生成类型，禁止手改
│   ├── lib/
│   │   ├── api/             # fetch 薄封装、ApiSuccess/ApiProblem 运行时校验
│   │   └── theme/           # resolver、DOM、持久化与 React 主题 API
│   ├── test/                # Vitest / MSW 公共测试配置
│   └── styles/
├── e2e/                     # Playwright
├── package.json
├── package-lock.json
└── vite.config.ts
```

业务私有组件、schema、query options 留在各自 `features/<name>` 内；只有被多个 feature
真正复用后才提升到 `components` 或 `lib`，不预建“大而全”的公共层。

## 8. 引入顺序

### 阶段 1：应用骨架

React、TypeScript、Vite、TanStack Router、TanStack Query、Tailwind CSS、
HeroUI React、Storybook、ESLint、Prettier、Vitest、Testing Library、MSW。

交付登录、题库、题目详情、代码编辑和提交结果闭环。

### 阶段 2：业务组件

按页面落地 TanStack Form、Zod、HeroUI Table、Monaco Editor、Markdown 渲染、本机草稿、
Web OpenAPI 类型生成和 Playwright 关键路径。

### 阶段 3：有证据再优化

在性能测量证明必要后引入 TanStack Virtual；在出现明确业务需求后再评估 SSE、图表、
快捷键、Pacer、IndexedDB 辅助库或额外客户端状态工具。

## 9. 当前明确不采用

- **TanStack Start**：项目已有独立 Spring Boot 业务后端；增加前端服务端会模糊边界。
- **Next.js**：当前不需要 SSR/SSG/RSC，Vite SPA 更直接。
- **TanStack DB**：MVP 的 REST 数据规模和实时需求由 Query 足以覆盖。
- **TanStack Store / Zustand / Redux Toolkit**：当前没有独立的全局客户端状态问题。
- **Axios**：原生 `fetch` 已满足需求。
- **并行的通用组件库**会引入额外的交互与视觉约定。现有需求统一由 HeroUI 及其底层 React Aria 组件承担。
- **Dexie / `idb`**：当前单文件草稿使用 `localStorage`，有明确存储需求时再评估 IndexedDB。
- **SSE / WebSocket 判题推送**：MVP 先用 Query 轮询，性能或实时性数据证明需要后再升级。
- **Create React App**：已不适合新项目。
- **alpha/beta/RC 依赖**：除非某阶段有明确收益、替代方案和升级计划，否则不进入主链路。

这些不是永久禁令。若业务条件改变，应先记录问题、候选方案和取舍，再修改本文件与
`AGENTS.md`，避免技术栈靠口头约定漂移。

## 10. 已确定能力、尚未选择具体库

以下能力边界已经确定，但现在没有足够信息选择实现库，因此不进入初始 `package.json`：

- **前端错误监控与产品分析**：尚未决定 Sentry、PostHog 或其它服务；先保留统一日志/错误入口，
  不在业务组件散落厂商 SDK。
- **图表库**：排行榜和统计需求尚未形成，不提前选择 Recharts、ECharts 等库。
- **托管与 CDN**：前端产物是 Vite 静态文件，但由 Web 入口、对象存储/CDN 或独立静态服务托管
  仍属于部署阶段决策。
- **云端视觉回归**：Storybook 与本地 story 已确定，是否接入 Chromatic 等服务等 CI 和协作需求
  出现后再决定。
