import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';

const codeHighlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.meta], class: 'text-rose-900 dark:text-rose-300' },
    {
      tag: [tags.typeName, tags.className, tags.number, tags.bool, tags.atom],
      class: 'text-sky-800 dark:text-sky-300',
    },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
      class: 'text-violet-900 dark:text-violet-300',
    },
    { tag: [tags.string, tags.character], class: 'text-emerald-800 dark:text-emerald-300' },
    { tag: tags.comment, class: 'text-neutral-600 dark:text-neutral-400' },
    { tag: tags.invalid, class: 'text-destructive underline decoration-wavy' },
  ]),
);

const codeStyles = {
  '.cm-line': { paddingInline: '0.75rem' },
  '.cm-gutters': {
    backgroundColor: 'var(--sidebar)',
    color: 'color-mix(in oklab, var(--muted-foreground) 85%, var(--foreground))',
    borderInlineEnd: '1px solid var(--border)',
    fontSize: 'var(--text-xs)',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    paddingInline: '0.75rem 0.125rem',
    minWidth: 'calc(2ch + 0.875rem)',
  },
  '.cm-foldGutter': { width: '1.125rem', textAlign: 'center' },
  '.cm-foldGutter span': { display: 'block', fontSize: 'var(--text-sm)' },
  '.cm-foldGutter span:hover': { backgroundColor: 'var(--border)', color: 'var(--foreground)' },
  '.cm-foldPlaceholder': {
    color: 'var(--foreground)',
    backgroundColor: 'var(--muted)',
    borderColor: 'var(--input)',
    paddingInline: '0.25rem',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLineGutter': {
    backgroundColor: 'var(--muted)',
    color: 'var(--foreground)',
    fontWeight: '600',
  },
  '&.cm-focused .cm-lineNumbers .cm-activeLineGutter': {
    boxShadow: 'inset 2px 0 var(--foreground)',
    // 强制颜色模式会移除阴影，保留可由系统着色的轮廓。
    outline: '1px solid transparent',
    outlineOffset: '-1px',
  },
  // CodeMirror 自绘选区。当前行用半透明底色，避免盖住选区层。
  '&.cm-focused .cm-activeLine': {
    backgroundColor:
      'light-dark(color-mix(in srgb, var(--foreground) 5%, transparent), color-mix(in srgb, var(--foreground) 9%, transparent))',
  },
  '.cm-selectionBackground': {
    backgroundColor:
      'light-dark(color-mix(in srgb, var(--color-sky-800) 18%, transparent), color-mix(in srgb, var(--color-sky-300) 25%, transparent)) !important',
  },
  '.cm-matchingBracket': {
    color: 'var(--foreground)',
    backgroundColor: 'var(--muted)',
    outline: '1px solid var(--ring)',
    borderRadius: '0.125rem',
  },
  '.cm-nonmatchingBracket': { color: 'var(--destructive)', textDecoration: 'underline wavy' },
};

export { codeHighlighting, codeStyles };
