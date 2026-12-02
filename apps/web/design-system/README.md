# Cherry OJ Web 设计系统包

本目录是 `apps/web` 的可执行设计系统真源（v3.0），采用**参数化主题配置**（`theme-config.json`）驱动暗色默认（`cherry-black`）与浅色对等（`cherry-white`）的双主题语义 Token、排版刻度、语义圆角与 Tailwind v4 桥接，不依赖仓库 `docs/` 目录。

## 参数化调优（无需手改 CSS 色值）

修改 [`theme-config.json`](./theme-config.json) 中的以下参数即可一键调整整站风格：

- `defaultTheme`：默认主题（`cherry-black` / `cherry-white`）
- `accent`：品牌主色 OKLCH 种子（`lightness` / `chroma` / `hue`），自动派生亮暗两套主按钮、悬停态、链接与柔和底色，并保证 WCAG 2.2 AA 对比度
- `base`：中性基色色调（`chroma` / `hue`），`chroma: 0` 为纯粹中性灰，调高 `chroma` 可为全站画布与卡片注入统一色温
- 可选参数 `darkSurfaceLightnessOffset` 为暗色主题的画布、卡片、交互表面和弱分隔线设置 OKLCH 明度偏移。范围为 `[-0.1, 0]`，省略时取 `0`。数值越小，表面越深。
- `radius`：容器圆角档位（`none` / `small` / `medium` / `large`），驱动 `--ds-radius` 及派生的 `--ds-radius-card`、`--ds-radius-item`、`--ds-radius-dialog`
- `formRadius`：表单与交互控件圆角档位（`none` / `small` / `medium` / `large` / `full`），驱动 `--ds-field-radius` 及 `--ds-radius-badge`
- `fontFamily`：全站字体方案（`inter` / `system` / `mono`）

## 构建与校验

在 `apps/web` 下执行：

```bash
npm run theme:apply
npm run check:design-system
```

也可单独运行底层脚本：

```bash
node design-system/tools/apply-config.mjs --check
node design-system/tools/build.mjs --check
node design-system/tools/check.mjs
node design-system/tools/check.mjs --self-test
```
