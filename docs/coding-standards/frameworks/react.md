# React 与 TanStack 编码规范（`apps/web`）

> 框架层规范。语言层约定见 [`languages/typescript.md`](../languages/typescript.md)，本项目跨语言约定见
> [`project-conventions.md`](../project-conventions.md)。
>
> 修改 Web UI 前阅读 [Web UI 开发约定](../../design-system.md)。

## 1. 状态归属

每类状态只设一个主要所有者，不把所有数据塞进「全局状态库」：

| 状态 | 所有者 |
|---|---|
| 可分享、刷新后应保留的页面状态（页码、关键字、难度、标签） | **TanStack Router search params** |
| 来自 `apps/server` 的题目、用户、提交、判题结果 | **TanStack Query** |
| 出题长表单值、校验错误、dirty / submitting | **TanStack Form** |
| 登录、改密和新建账号 | **HeroUI Form** 与原生校验，异步错误归对应表单 |
| 表格列、当前页的临时选择 | **所属组件**，需分享或恢复的排序、筛选与分页交给 Router |
| 代码草稿、提交恢复记录 | **localStorage**，由对应 feature 按用户、题目和语言读写 |
| 分栏比例等小型非敏感偏好 | `localStorage` |
| 只影响一个组件树的临时交互 | `useState` / `useReducer` |

- 组件里的编辑器值是当前会话副本，**不把整段源码塞进 Query cache 或全局 store**。
- `cherry-oj.theme` 保存明暗模式。首屏脚本与 `src/lib/theme` 统一处理 `light` 和 `dark`，无效值和读取异常回退深色。`cherry-oj.palette` 单独保存画板设置，读取时校验并兼容旧值，缺省或无效时使用 HeroUI 的 Default 预设。
- **鉴权令牌不进入 Web Storage。** 浏览器对源码的本地持久化限于草稿和提交恢复，详见
  [前端方案](../../frontend.md#44-代码草稿)。
- 能从其它状态算出来的值不单独存储，在使用处派生。
- 初期不引入 Zustand、Redux Toolkit 或 TanStack Store。只有出现上述边界无法自然承载的跨页面纯
  客户端状态，且有具体用例和测试时才重新评估。

## 2. 组件与 Effect

- 组件用普通函数，**不用 `React.FC`**；Props、返回值和泛型让 TypeScript 自然推断。
- **能在渲染时计算的值不放进 state，也不用 Effect 同步。** Effect 只用来连接 React 外部系统。
- **网络请求不写在组件 Effect 里**，统一走 Query options / Mutation hooks。
- 列表 key 必须来自稳定业务标识，**禁止用数组下标**掩盖增删和排序问题。
- 加载、空数据、错误、无权限和正常内容是五个明确的 UI 状态，**不能只实现成功路径**。

## 3. Query 与 Mutation

- 每个 feature 集中维护 query key factory 和复用的 `queryOptions`，**组件里不散落裸 key 数组**。
- Mutation 成功后**精确失效**相关 key，不全局清缓存。乐观更新只用于失败时能完整回滚的交互，
  且必须同时实现回滚和最终重新同步。
- 默认 Query 只对网络、超时和 5xx 的**幂等读请求**重试一次；aborted、contract 和 4xx 不自动重试。
- Mutation 默认不重试；写请求必须结合 method、Idempotency-Key 和 endpoint 语义单独决定。
- route loader / `beforeLoad` 可以预取或确保关键 Query，但**不在 Router 和 Query 各缓存一份**。

## 4. 路由与页面边界

- `routes/` 只负责路由装配、search params 校验和页面边界，**具体业务留在 `features/`**。
- 站点导航由站点外壳提供，管理区宽屏使用左侧导航，窄屏使用导航抽屉。当前对象的分区和操作留在对应的业务页面内。业务页面根据内容安排宽度和边距。
- **公开区** `/`、`/problems`、`/problems/$slug`：公开题库与题面可匿名阅读。
- **登录后可用**：`/problems/$slug` 工作台提供作答、提交和本题记录，`/submissions` 提供跨题的个人提交记录。
  登录入口保留安全回跳地址。提交详情和源码由后端按账号授权。修改密码使用 `/account/password`。
- **管理区** `/admin/*`：整个 route group 按角色懒加载，不进普通用户首屏 bundle。
- 题库分页、关键字、难度、标签、排序放类型安全的 search params，Zod 负责默认值与非法值归一化，
  刷新、分享、前进、后退保持一致。
- 每个路由明确实现 pending、empty、error、unauthorized、not-found、success；**页面错误不能只在
  控制台出现**。
- 页面按任务组合 HeroUI v3 组件，本地参考 Storybook（`cd apps/web && npm run storybook`）。

## 5. 样式、组件与可访问性

- 条件 class 使用 `@heroui/react` 导出的 `cn()`，class 顺序交给 `prettier-plugin-tailwindcss`。
- 直接使用 HeroUI v3 组件和主题变量，使用 Tailwind 处理布局。按 [DESIGN.md](../../../DESIGN.md) 配对前景和背景。字段错误使用 `FieldError` 或 `errorMessageVariants`，普通表面上的独立错误文字使用 `text-danger-soft-foreground`。共享编辑器见 `src/components/editors/`。
- 优先选择组件自带的尺寸和语义变体，使用 `onPress` 处理按钮动作。共享视觉设置放在主题中，**不在调用处复制长 class 串**。
- `style` 只用于必须运行时计算的连续值，静态视觉规则放 Tailwind / CSS。
- 优先语义化 HTML：可点击元素用 `button` / `a`，**不拿 `div` 模拟**。
- 所有交互必须能用键盘完成，并有可访问名称、正确 label、焦点态和错误提示关联。
- **不通过颜色单独表达 verdict**：颜色之外还要有 code、名称和图标或形状，并检查明暗主题下的对比度。
- 展示 verdict 时注意 `OLE`、`RAN`、`SE` 都是合法状态，别只处理 AC / WA。

## 6. 测试

- 单元 / 组件测试与被测文件同目录，命名 `*.test.ts(x)`；Playwright 用例只放 `e2e/`。
- **测用户可见行为，不测组件内部 state 和实现细节**；优先 `getByRole`、label 和可见文本。
- 用户操作用 `user-event`，HTTP 用 MSW；**不直接 mock TanStack Query 或 `fetch` 的实现细节**。
- 每个异步测试等待最终可见状态，**禁止靠固定 sleep 碰运气**。
- 默认不用大面积 snapshot；只有输出结构稳定且人工审查确有价值时用小快照。
- 测试数据用具名 builder / factory，避免每个用例复制巨大对象或依赖执行顺序。
