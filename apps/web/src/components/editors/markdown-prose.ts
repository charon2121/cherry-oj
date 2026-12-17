import { cn, typographyVariants } from '@heroui/react';

// 题面在双栏中采用 body-sm，触屏回到 body。段落和列表继承容器的字号与行高，
// 避免 Prose 默认的正文大小覆盖双栏排版。标题保留原生语义，视觉层级从 h4 开始。
const body = typographyVariants({ type: 'body-sm' });
export const markdownProseClasses = cn(
  body.base(),
  'pointer-coarse:text-base pointer-coarse:leading-7 wrap-anywhere',
  '[&_:is(p,li)]:[font-size:inherit] [&_:is(p,li)]:[line-height:inherit]',
  '[&_p+p]:mt-2 [&_:is(ul,ol)]:my-2',
  '[&_:is(h1,h2,h3)]:mt-5 [&_:is(h1,h2,h3)]:mb-2',
  '[&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base',
  '[&>:first-child]:mt-0 [&>:last-child]:mb-0',
  '[&_a]:text-accent-soft-foreground',
  // 整段代码由 pre 提供背景和内边距，内层 code 只保留等宽排版。
  '[&_pre>code]:bg-transparent [&_pre>code]:p-0',
  '[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm',
  '[&_th]:text-muted [&_th]:border-b [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-medium',
  '[&_td]:border-b [&_td]:px-3 [&_td]:py-2',
);

// Tiptap 持有可编辑节点，用同一套官方 Prose 样式，避免额外包裹影响光标。
export const markdownEditorClasses = cn(body.prose(), markdownProseClasses);
