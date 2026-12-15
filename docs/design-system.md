# Web UI 开发约定

用户端、认证页和后台统一采用 [shadcn/ui](https://ui.shadcn.com/docs/installation/vite)，使用 [Geist Sans 和 Geist Mono](https://github.com/vercel/geist-font)。交互依据 [UX 规范](../UX_SPEC.md)，技术边界见 [前端工程约定](./frontend.md) 和 [Web 工具链](../apps/web/TOOLCHAIN.md)。

## 组件与页面

- [components.json](../apps/web/components.json) 指定 Base Nova、neutral、Base UI 和 Lucide。直接从 `@/components/ui/<组件名>` 导入。缺少组件时在 `apps/web` 运行 `npx shadcn add <组件名>`。更新已有组件前核对差异，保留可访问名称、键盘行为和必要的业务适配。
- 页面依据任务组合原生语义元素和 shadcn/ui 组件。筛选、分页、数据提交、取消和草稿恢复由业务层负责。避免再封装一套通用控件、页面模板或样式别名。
- 表单用 Field、Label、Input、Select、Textarea 等组件。图标按钮用 Button 并提供中文可访问名称。站内导航用路由链接，整行可点时仍保留可聚焦的真实链接或按钮。
- [全局样式](../apps/web/src/styles/globals.css) 使用 shadcn/ui 的 CSS 变量和 Tailwind 工具类。明暗模式由根元素 `dark` 类切换，默认深色。颜色和前景成对使用。编辑器读同一主题，Monaco 需要先将颜色转换为 sRGB。
- 登录、题库和后台共享主题偏好。布局样式按路由加载。品牌图、编辑器、题目工作区的专有交互由对应模块维护。

## 交付自检八问

1. 页面标题、当前对象和主操作是否明确？
2. 基础控件是否直接使用 shadcn/ui，业务状态是否留在所属功能内？
3. 导航、执行、取消和危险操作的语义及结果是否清楚？
4. 空数据、加载、失败、禁用和重试时是否保留已输入内容与下一步？
5. 是否可以用键盘完成操作，关闭弹层后焦点是否回到合理位置？
6. 标签、错误说明、图标按钮和异步反馈能否由辅助技术读出？
7. 明暗主题、减少动画、强制颜色、长中文和 320px 窄屏下是否可用？
8. 是否执行了相应的 [Web 检查和浏览器回归](../apps/web/README.md#组件审核与端到端验收)，并检查视觉差异？
