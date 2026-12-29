---
name: Cherry OJ
library: "@heroui/react"
styles: "@heroui/styles"
modes: [light, dark]
source: ../apps/web/src/styles/globals.css
---

# Cherry OJ 视觉约定

[全局样式](../apps/web/src/styles/globals.css)引入 `@heroui/styles`。组件、页面与编辑器读取 [HeroUI v3](https://heroui.com/react/DESIGN.md) 的语义变量。
用户可在[主题画板](../apps/web/README.md#主题画板)选择 HeroUI 的 11 套预设，也可自定义配色、字体和圆角。每套主题都支持浅色和深色模式。单独修改字体、通用圆角或表单圆角时保留当前配色，包括成功、警告、危险和焦点颜色。

## 明暗层次

| 用途 | HeroUI 语义 |
| --- | --- |
| 画布与后台侧栏 | `bg-background text-foreground` |
| 后台工作区与固定步骤栏 | 浅色用 `--background`，深色在 `--background` 与 `--surface` 之间取色，正文用 `text-foreground` |
| 题目列表、正文、代码编辑区 | `bg-surface text-surface-foreground` |
| 工具栏和次级分区 | `bg-surface-secondary text-surface-secondary-foreground` |
| 弹窗与菜单 | `bg-overlay text-overlay-foreground` |
| 输入区 | `bg-field text-field-foreground` |
| 选中导航、次要操作 | `bg-default text-default-foreground` |
| 主操作 | `bg-accent text-accent-foreground` |
| 键盘焦点 | `--focus` |

优先使用组件自带的表面、边界和阴影。分隔线用 `border-separator`，低优先级文字与图标用 `text-muted`。
背景和前景成对使用。默认蓝和更深的实底配白字，亮底配黑字。按渲染后的 sRGB 颜色检查普通、悬停和按下状态，可用按钮文字与底色的对比度至少为 4.5∶1。必要时仅降低显示用强调色的亮度，保留画板原值。次要操作的文字根据所在表面调整明度。切换主题或预览配色时前景和背景同步更新。

默认关闭[鲜艳配色](https://heroui.com/en/docs/react/getting-started/theming#vibrant-palette)。开启后，浅底标签等控件的前景色更饱和，部分颜色组合的对比度会降低。

## 排版与布局

- 正文和导航使用 `font-sans`。预设主题均使用 Inter，中文回退到系统字体。用户调整界面字体时，代码、输入输出和可复制的标识仍使用 `font-mono`。数字列对齐时用等宽数字。
- 视觉层级沿用 [HeroUI Typography](https://heroui.com/en/docs/react/components/typography)。页面标题、章节标题和独立正文优先用 `Typography`。标题标签由文档结构决定，视觉大小由 `type` 决定。需要分开时用 `render` 保留正确的标题级别。

| 用途 | 官方层级 | 默认字号 |
| --- | --- | --- |
| 出题工作台宽屏标题、管理列表页标题 | `h3` | 24px |
| 窄屏出题标题、作答题名 | `h4` | 20px |
| 小节标题 | `h5`、`h6` | 18px、16px |
| 常规正文、触屏题面 | `body` | 16px |
| 桌面题面、导航、表格、表单标签 | `body-sm` 或 `text-sm` | 14px |
| 辅助信息、计数与时间 | `body-xs` 或 `text-xs` | 12px |
| 行内代码、编辑器源码 | `code` 或 `font-mono text-sm` | 14px |

- 表中像素按浏览器根字号 16px 折算。使用组件和主题提供的相对单位，保留用户缩放。题面编辑、预览及作答共用 [Prose 排版](../apps/web/src/components/editors/markdown-prose.ts)。在双栏中从 20px 的章节标题起排，正文用 14px，触屏正文用 16px。
- 题面预览和阅读共用单列排版。输入说明、输出说明依次占满正文宽度，每组样例也先展示输入，再展示输出。作答页的正文随分栏一起伸缩，保留用户调整的宽度。后台录入表单和运行结果对照各自按操作需要布局。
- 以 4px 为间距基准。后台宽屏保留导航与工作区双栏，主内容左右边距与题目列表一致。窄屏将导航收进抽屉。
- 组件使用默认圆角。业务容器按 [HeroUI 官方设计规范](https://heroui.com/react/DESIGN.md) 选用 `rounded-*`，编辑框用 `rounded-field`。内层工具栏可继承容器圆角。颜色取样点等圆形标记使用 `rounded-full`。
- 操作靠近对象。当前步骤用文字和选中标记，完成情况单独显示。帮助文字留给容易误解的条件和操作后果。

## 组件与状态

- 出题提示直接写操作、对象与生效时间。例如“修改保存后立即生效”。避免在起始代码、题面预览、公开确认等位置反复加角色前缀。
- [按钮尺寸](https://heroui.com/en/docs/react/components/button) 默认使用 `md`。密集工具栏、行内操作用 `sm`，需要更大操作区的独立表单或确认操作用 `lg`。图标按钮用 `isIconOnly` 并提供可访问名称。让组件根据断点设置高度、图标与字号，按布局需求调整宽度和排列。
- 每个操作区域突出一个主要动作。取消与补充操作降低强调，删除等危险操作用 `danger` 或 `danger-soft`。
- 焦点、选择、错误分别表达。保留组件的焦点指示。校验错误在对应字段下用文字说明，错误文字、无效标签和必填标记使用适合所在表面的 `danger-soft-foreground`，文字对比度至少为 4.5∶1。输入框描边继续使用 `danger`。
- 成功、警告、失败采用对应语义色并附文字或可访问名称。判题结果保留明确结论，颜色只作辅助。
- 保留键盘导航、焦点返回、忙碌与禁用反馈。动效用于提示位置或状态变化，并兼容减少动画和系统强制颜色。

交互规则见 [UX_SPEC.md](./UX_SPEC.md)。接入方式和验收项见 [Web UI 开发约定](./design-system.md)。
