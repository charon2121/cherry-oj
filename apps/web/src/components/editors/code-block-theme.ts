import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';

const codeHighlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.meta], class: 'text-violet-800 dark:text-violet-300' },
    {
      tag: [tags.typeName, tags.className],
      class: 'text-sky-800 dark:text-sky-300/90',
    },
    {
      tag: [tags.number, tags.bool, tags.atom],
      class: 'text-amber-800 dark:text-amber-300/90',
    },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
      class: 'text-blue-800 dark:text-blue-300',
    },
    { tag: [tags.string, tags.character], class: 'text-teal-800 dark:text-teal-300/90' },
    {
      tag: tags.comment,
      color: 'color-mix(in srgb, var(--muted) 80%, var(--foreground))',
      fontStyle: 'italic',
    },
    { tag: tags.invalid, class: 'text-danger-soft-foreground underline decoration-wavy' },
  ]),
);

const codeStyles = {
  '.cm-line': { paddingInline: '0.75rem' },
  '.cm-gutters': {
    backgroundColor: 'color-mix(in oklab, var(--surface-secondary) 45%, var(--surface))',
    color: 'var(--muted)',
    borderInlineEnd: '1px solid var(--border)',
    fontSize: 'var(--text-xs)',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    paddingInline: '0.75rem 0.125rem',
    minWidth: 'calc(2ch + 0.875rem)',
  },
  '.cm-lineNumbers:last-child .cm-gutterElement': { paddingInlineEnd: '0.75rem' },
  '.cm-foldGutter': { width: '1.125rem', textAlign: 'center' },
  '.cm-foldGutter span': { display: 'block', fontSize: 'var(--text-sm)' },
  '.cm-foldGutter span:hover': { backgroundColor: 'var(--border)', color: 'var(--foreground)' },
  '.cm-foldPlaceholder': {
    color: 'var(--foreground)',
    backgroundColor: 'var(--surface-secondary)',
    borderColor: 'var(--border)',
    paddingInline: '0.25rem',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLineGutter': {
    backgroundColor: 'var(--default)',
    color: 'var(--default-foreground)',
    fontWeight: '600',
  },
  '&.cm-focused .cm-lineNumbers .cm-activeLineGutter': {
    boxShadow: 'inset 2px 0 var(--accent)',
    // 强制颜色模式会移除阴影，保留可由系统着色的轮廓。
    outline: '1px solid transparent',
    outlineOffset: '-1px',
  },
  // CodeMirror 把当前行和选区叠在语法高亮下。两层都用半透明灰，主色只标记行号。
  '&.cm-focused .cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--foreground) 4%, transparent)',
  },
  '.cm-selectionBackground': {
    backgroundColor: 'color-mix(in srgb, var(--foreground) 15%, transparent) !important',
  },
  '.cm-matchingBracket': {
    color: 'var(--foreground)',
    backgroundColor: 'var(--surface-secondary)',
    outline: '1px solid var(--muted)',
    borderRadius: 'var(--radius)',
  },
  '.cm-nonmatchingBracket': {
    color: 'var(--danger-soft-foreground)',
    textDecoration: 'underline wavy',
  },
};

export { codeHighlighting, codeStyles };
