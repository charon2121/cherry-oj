# Cherry OJ 设计系统规范（v3.0）

> **适用范围**：`apps/web` 全量界面（公开站点、题库与做题工作台、认证流程、管理中心）。
> **唯一真源**：所有 Foundation 与主题色值仅在 `apps/web/design-system/` 中手写一次；本文定义视觉架构、语义契约、构图规范与可访问性门禁，不重复抄写具体色值。

## 1. 设计定位与架构分层

Cherry OJ 采用**参数化驱动、暗色优先的现代卡片化工作台界面（Parametric Card & Island Workspace）**：

- `apps/web/design-system/theme-config.json` 集中配置品牌主色（`accent`）、中性色调（`base`）、暗色中性表面明度偏移（`darkSurfaceLightnessOffset`）、容器圆角（`radius`）、表单控件圆角（`formRadius`）和字体方案（`fontFamily`）。运行 `npm run theme:apply` 重新派生双主题和语义圆角，再运行设计系统门禁校验 WCAG 2.2 AA 对比度。
- 两套主题共享组件结构。页面画布、卡片与悬停状态通过明度区分。
- **中文友好的阅读尺度**：针对中文笔画密度标定 `14px` 标准界面字号与 `15px` 长文阅读字号，正文字重回归 `400` 常规体，标题使用 `600` 半粗体拉开层级。
- **单一可执行真源**：`apps/web/design-system/` 持有 `theme-config.json`、`tokens.foundation.css`、`themes/*.css`、`theme-contract.json`、Tailwind v4 适配器与门禁脚本；`docs/design-system/` 仅存放面向人与智能体的设计说明与组件契约（[`PROMPT.md`](./design-system/PROMPT.md)、[`components.manifest.json`](./design-system/components.manifest.json)），不参与构建输入。

UI 代码按四层单向依赖组织：

1. **Token 与主题层**（`apps/web/design-system/`）：Foundation 尺度 + 双主题语义映射。
2. **基础组件层**（`apps/web/src/components/ui/`）：基于 Base UI 与 shadcn 骨架封装的无业务语义原语。
3. **业务组件层**（`apps/web/src/features/*/components/`）：难度徽章、判题状态、自测工作台、代码编辑器适配等 OJ 专属组合件。
4. **页面模板与外壳层**（`page-templates.tsx`、`apps/web/src/app/shells/`）：统一接管顶栏、侧栏、首屏留白、水平安全区与异步状态挂载位。

---

## 2. 双主题同构契约（Dark-First）

系统内置并正式登记两套完整主题，通过 `themes.manifest.json` 生成首屏零闪烁初始化脚本与运行时注册表：

- 默认暗色主题 **`cherry-black`** 使用近黑的中性画布，卡片和悬停表面略亮。当本地存储缺失、为空、未知或不可读时，一律安全回退到 `cherry-black`。
- **`cherry-white`（浅色主题，`light`）**：柔和浅瓷灰画布搭配纯白浮动卡片与清晰暗墨前景阶梯，适合高照度环境下的题面阅读与日常刷题。

### 跨主题硬性约束

1. **65 键完全同构**：每个已登记主题必须完整定义 `theme-contract.json` 中的全部 65 个语义 token，不得遗漏或私自扩充仅单主题生效的变量。
2. **零主题分支**：组件与业务代码中严禁出现 `.dark`、`dark:*`、硬编码主题 ID 判断、原始十六进制/RGB/HSL/OKLCH 色值、`--ds-raw-*` 或 `color-mix()`。主题切换只改变根节点 `data-theme` 与派生的 `data-color-scheme`，DOM 结构、圆角、字号与布局保持 100% 一致。
3. **组件外禁直连 `--ds-*`**：`src/features/`、`src/app/`、`src/routes/` 统一消费 Tailwind 语义工具类（如 `bg-background`、`bg-panel`、`text-foreground`、`border-border`），仅 `src/components/ui/` 与样式适配层可引用底层 CSS 变量。

---

## 3. 排版与空间尺度

### 3.1 字体栈

- **界面与标题（`--ds-font-sans` / `--ds-font-display`）**：本地打包 `Inter Variable`，中文自动回退系统无衬线字体（PingFang SC / Microsoft YaHei UI / Noto Sans CJK SC）。
- **代码与判题指标（`--ds-font-mono`）**：本地打包 `JetBrains Mono Variable`（优先兼容已安装的 Berkeley Mono），所有编号、耗时、内存、提交短哈希与时间戳开启 `tabular-nums` 等宽数字对齐。

### 3.2 字号与字重阶梯

| 角色 | Token / 工具类 | 尺寸与字重 | 典型用途 |
| --- | --- | --- | --- |
| 辅助元信息 / 徽章 | `text-xs` / `text-cap` | `12px–13px` / `400–500` | 标签徽章、列表尾部元信息、快捷键、分组顶栏 |
| 标准界面正文 | `text-sm` | `14px` / `400` | 按钮、输入框、下拉项、导航项、列表主标题、表单说明 |
| 题面阅读正文 | `text-base` / `markdownProseClasses` | `15px` / `400`（行高 `24px`） | 题目描述、输入输出说明、提示与 Markdown 长文 |
| 卡片与分节标题 | `text-15` / `text-base font-heading` | `15px–16px` / `600` | 题面分节标题、工作台子块标题、导览卡片标题 |
| 页面主标题 | `Heading size="xl"` | `20px` / `600` | 列表页 Toolbar 标题、登录与改密卡片标题 |
| 题面与导览大标题 | `text-2xl` | `24px` / `600` | 做题页题面主标题、后台 KPI 指标核心数值、首页主标题 |

### 3.3 布局骨架常量

- **全局顶栏高度（`--ds-header-height`）**：`56px`，固定 `1px` 底边框与纯实色面板背景。
- **管理侧栏宽度**：桌面展开为 `240px`（`--ds-sidebar-width`），折叠为 `64px`（`--ds-admin-sidebar-collapsed-width`）。展开时显示文字，折叠时显示图标。窄屏通过 `Sheet` 展示带文字的导航。
- **标准线条宽度（`--ds-hairline`）**：统一为 `1px`，保证在 1x 普通显示器与 2x Retina 屏幕上呈现一致的锐利边缘。
- **响应式水平安全区**：手机 `16px`、平板 `24px`、桌面 `32px`，由页面模板与 `Container` 统一持有，业务内容不再重复叠加外层水平边距。

---

## 4. 表面、卡片与交互原语

1. **画布与卡片分层**：页面根容器使用 `--ds-canvas`（`bg-background`）；承载内容集合的卡片、列表外框、侧栏与顶栏使用 `--ds-panel`（`bg-panel`）配 `border-border` 与 `shadow-subtle`；卡片内部的分组带、代码块底色与分段槽使用 `--ds-surface-subtle`（`bg-surface-subtle`）。
2. **参数化语义圆角体系**：基础组件与业务页面统一消费语义圆角工具类，避免硬编码像素圆角：
   - `rounded-field`（`--ds-field-radius`）：按钮、输入框、搜索栏、下拉触发器、分段 `Tabs`、筛选胶囊与导航项；
   - `rounded-card`（`--ds-radius-card`）：主卡片、数据列表外框、通知横幅与页面状态容器；
   - `rounded-item`（`--ds-radius-item`）：列表行、下拉选项、编辑器框与图标底块；
   - `rounded-dialog`（`--ds-radius-dialog`）：模态对话框、气泡卡片与弹出菜单；
   - `rounded-badge`（`--ds-radius-badge`）：状态徽章与计数胶囊。
   通过 `theme-config.json` 中的 `radius` 与 `formRadius`（或在运行时覆盖 `:root` 上的 `--ds-radius` / `--ds-field-radius`），即可全局同步切换直角、紧凑圆角或大圆角风格。
3. **控件尺寸**：表单标准输入框、下拉框与主操作按钮高度为 `36px`（`min-h-9`）；工具栏紧凑筛选、次级动作与行内小按钮高度为 `32px`（`h-8`）。
4. **分段控制器 `Tabs`**：标签切换统一采用浅底圆角托盘（`bg-surface-subtle p-1 rounded-lg`）配抬升激活滑块（`data-active:bg-panel data-active:shadow-ring rounded-md`），让当前激活视图一目了然。
5. **克制动效**：常规悬停与状态切换使用 `150ms` 颜色/阴影过渡；弹出菜单、对话框与侧边抽屉允许 `150ms–200ms` 的透明度配合微幅缩放/位移过渡（如 `scale-98`），并在 `prefers-reduced-motion: reduce` 下全部归零。

---

## 5. 品牌色、语义状态与判题表达

1. 站点标志和核心主操作使用樱桃红品牌色（`primary` / `brand`）。管理侧栏当前项使用中性表面和前景色。破坏性操作使用 `danger` / `destructive` 语义色。
2. **题目难度双重编码（`DifficultyBadge` / `DifficultyIcon`）**：难度同时使用递增条形图（简单 1 格、中等 2 格、困难 3 格、未评级 0 格）与柔和语义色徽章（绿 `success`、琥珀 `warning`、红 `danger`、中性 `neutral`），兼顾快速扫视与无障碍辨识。
3. **提交生命周期与 Verdict 分离**：
   - 未完成态（`PENDING` / `JUDGING`）展示有序阶段文本与进度计数，不伪造最终判定码。
   - 已完成态必须穷尽 `contracts/verdict.json` 中的全部合法值（含 `AC`、`WA`、`TLE`、`MLE`、`OLE`、`CE`、`RE`、`RAN`、`SE`），同时输出**稳定英文缩写 + 中文名称 + 形状/状态点**，绝不单独依赖红绿文字传达结果。

---

## 6. 核心页面构图规范

1. **双端应用外壳与首页导览**：
   - 用户端采用 `56px` 顶栏，使用面板表面和细分隔线区分导航与主内容。当前栏目以中性短线标识，桌面在栏目下缘，窄屏抽屉在栏目左缘。当前栏目跟随路由归属，查询条件只影响页面内容。
   - 首页首屏呈现练习入口和题目搜索，下方使用公开题库数据展示最近更新。品牌插图位于操作区旁，窄屏让操作先于插图出现。
   - 管理端采用贴边的固定左侧栏、带面包屑与操作槽的顶栏，以及使用当前主题画布的工作区。导航分为工作台与平台配置，当前项使用中性表面和短竖线。账号和主题切换留在侧栏与移动抽屉的底部。桌面折叠偏好保存在当前浏览器。判题总览先展示节点在线情况与在线节点支持的语言，再列出节点状态和最近心跳。
2. **聚焦认证卡片**：登录页与修改密码页采用窄容器居中卡片（最大宽度约 `440px–460px`），标题、说明、表单字段、全宽主按钮与内联错误提示收纳于同一张卡片内，保证在 `1280×720` 标准视口与 `320px` 窄屏下均完整可达且无横向滚动。
3. **列表与管理表**（`ListPageTemplate`、`Toolbar`、`DataList` 或 `Table`）
   - 公开题库优先展示搜索与常用难度。语言、代码模式和标签可展开编辑，已应用的条件可在结果上方直接移除，排序与结果相邻。桌面提供列标题，窄屏在题名下保留难度、配置语言和代码模式。
   - 后台题目管理直接在页面画布上呈现一张连续的表，保留查询结果的顺序，以细线分隔各行。可见性与归档标记随题目显示。宽屏按列比较属性，窄屏将属性排在题名下方。每行保留可见的导出操作，与打开题目的热区独立。
   - 其他管理列表的工具条第一行放置页面标题、准确计数胶囊、搜索框与主操作按钮，第二行放置即时生效的筛选器。
   - 其余列表整体包裹在圆角带框卡片内，行间以 `1px` 柔和分隔线切分。分组列表每组独立成卡并带浅底标题栏。
   - 需要整行点击时，通过标题内真实 `<Link>` 或 `<button>` 的 `::after` 伪元素扩展热区。
4. **工作台构图**：
   - **做题页（`WorkbenchPageTemplate variant="coding"`）**采用连续分栏。题面与提交记录在左，代码和可收起的测试区在右。两条分隔线可以拖拽或用键盘调整。专注编辑收起左栏，收起测试区时保留运行和提交入口。窄屏在顶栏切换题目与代码，代码区与测试区可以互相跳转。切换布局时保留编辑器与测试会话。
   - **后台出题工作台（`AdminProblemWorkbench`）**：左侧文档卡片专注题面、样例与多语言模板撰写，右侧粘性属性卡片集中承载难度、可见性、标签与测试数据/标定/公开检查入口。
   - 后台样例输入和输出按纯文本录入，支持分别复制与显示空白字符。代码字段显示行号，顶部操作使用图标。样例和代码均可在对话框中放大编辑，对话框内外共享同一文档的编辑状态。`Tab` 用于移动焦点。

---

## 7. 可访问性与工程门禁

1. **对比度硬门禁**：`apps/web/design-system/tools/check.mjs` 自动校验两套主题共 **296 组**语义配对——正文文本对比度 `>= 4.5:1`，大号标题、控件边界、焦点环与必要图标对比度 `>= 3.0:1`，禁止使用 `opacity` 降低禁用态或占位符对比度。
2. 表单控件与有边框的代码编辑器使用独立的中性灰 `--ds-focus` 表示焦点，在支持的表面上保持至少 `3.0:1` 的对比度。焦点轮廓为单条 `1px` 贴边或内缩线，由控件或复合控件的外层绘制，保持布局稳定。系统强制色模式（`forced-colors: active`）下使用系统焦点色。
3. **窄屏与缩放韧性**：所有页面在 `320px` 视口宽度与 `200%` 缩放等价宽度（`640px`）下不得产生横向滚动条，主操作与导航入口必须保持可触达。
4. **日常验证命令**：修改任何设计 token、基础组件或页面样式后，必须通过 `cd apps/web && npm run check:design-system`、`npm run check` 与 Playwright 关键链路回归。
