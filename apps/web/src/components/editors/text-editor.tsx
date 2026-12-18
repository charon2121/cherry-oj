import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { closeSearchPanel, openSearchPanel, searchKeymap } from '@codemirror/search';
import {
  Compartment,
  EditorState,
  type Extension,
  Prec,
  StateEffect,
  Transaction,
} from '@codemirror/state';
import {
  crosshairCursor,
  Decoration,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightWhitespace,
  keymap,
  lineNumbers,
  placeholder as placeholderExtension,
  rectangularSelection,
} from '@codemirror/view';
import { cn } from '@heroui/react';
import { tags } from '@lezer/highlight';
import { basicSetup, minimalSetup } from 'codemirror';
import {
  type AriaAttributes,
  type Ref,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';

import { useTheme } from '@/lib/theme';

import { codeHighlighting, codeStyles } from './code-block-theme';
import type { EditorSession } from './editor-sessions';
import { editorSearch } from './text-editor-search';

type TextEditorLanguage = 'plain' | 'markdown' | 'cpp' | 'python' | 'java';
type TextEditorSize = 'compact' | 'default' | 'code' | 'fill' | 'auto' | 'expanded' | 'output';
type TextEditorAppearance = 'boxed' | 'bare';
type TextEditorMode = 'default' | 'sample' | 'code' | 'test-data';

type TextEditorHandle = Readonly<{
  focus: () => boolean;
  captureScroll: () => (() => void) | undefined;
  openSearch: () => void;
}>;

const editorHeights: Record<TextEditorSize, string> = {
  fill: '100%',
  compact: '12rem',
  default: '24rem',
  code: '22rem',
  expanded: '100%',
  // 随内容增高：至少两行，超过约 24 行后在编辑器内滚动。
  auto: 'auto',
  output: 'auto',
};

const dismissSearch = Prec.high(
  keymap.of([{ key: 'Escape', run: closeSearchPanel, stopPropagation: true }]),
);

const editorSetups: Record<TextEditorMode, Extension> = {
  default: basicSetup,
  sample: [minimalSetup, keymap.of(searchKeymap), editorSearch, dismissSearch],
  'test-data': [
    minimalSetup,
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    keymap.of(searchKeymap),
    editorSearch,
    dismissSearch,
  ],
  // Keep document editing commands while leaving the find shortcut to the browser.
  code: [
    keymap.of(closeBracketsKeymap),
    minimalSetup,
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    foldGutter(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion(),
    rectangularSelection(),
    crosshairCursor(),
    keymap.of([...foldKeymap, ...completionKeymap]),
  ],
};

const syntaxTheme = syntaxHighlighting(
  HighlightStyle.define([
    {
      tag: [tags.heading, tags.keyword, tags.typeName],
      color: 'light-dark(var(--color-violet-700), var(--color-violet-400))',
    },
    {
      tag: [tags.string, tags.inserted],
      color: 'light-dark(var(--color-emerald-700), var(--color-emerald-400))',
    },
    {
      tag: [tags.number, tags.bool, tags.atom],
      color: 'light-dark(var(--color-sky-700), var(--color-sky-400))',
    },
    { tag: [tags.comment, tags.meta], color: 'var(--muted)', fontStyle: 'italic' },
    { tag: [tags.invalid, tags.deleted], color: 'var(--danger-soft-foreground)' },
    {
      tag: [tags.link, tags.url],
      color: 'var(--accent-soft-foreground)',
      textDecoration: 'underline',
    },
  ]),
);

function languageExtension(language: TextEditorLanguage): Extension {
  if (language === 'markdown') return markdown();
  if (language === 'cpp') return cpp();
  if (language === 'java') return java();
  if (language === 'python') return python();
  return [];
}

// 每次调用 EditorView.theme 都会生成新的样式类。不同文档复用有限的布局组合。
const themes = new Map<string, Extension>();

function editorTheme(size: TextEditorSize, bare: boolean, mode: TextEditorMode): Extension {
  const key = `${size}:${bare}:${mode}`;
  const cached = themes.get(key);
  if (cached) return cached;
  const auto = size === 'auto' || size === 'output';
  const expanded = size === 'expanded';
  const sample = mode === 'sample';
  const defaultPadding = bare && !expanded ? '0 0.75rem' : '0.75rem';
  const theme = EditorView.theme({
    '&': {
      height: editorHeights[size],
      backgroundColor: bare ? 'transparent' : 'var(--surface)',
      color: bare ? 'var(--foreground)' : 'var(--surface-foreground)',
      fontSize: 'var(--text-sm)',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      overflow: 'auto',
      ...(auto
        ? { minHeight: '52px', maxHeight: mode === 'code' ? 'min(22rem, 45svh)' : '504px' }
        : {}),
      // 结果页保留判定、用例切换与标题的空间，两侧输出各自滚动。
      ...(size === 'output' ? { maxHeight: 'clamp(6rem, 100cqh - 10.5rem, 24rem)' } : {}),
      ...(auto && sample ? { flex: '1 1 auto', height: 'auto' } : {}),
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.5rem',
    },
    '.cm-content': {
      caretColor: 'var(--foreground)',
      paddingBlock: mode === 'code' ? (expanded ? '1rem' : '0.625rem') : defaultPadding,
      ...(sample ? { alignSelf: 'stretch' } : {}),
    },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)' },
    ...(mode === 'code' || mode === 'test-data'
      ? codeStyles
      : {
          '.cm-selectionBackground, ::selection': {
            backgroundColor: 'var(--default) !important',
            color: 'var(--default-foreground)',
          },
          '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
          '&.cm-focused .cm-activeLine': { backgroundColor: 'var(--surface-secondary)' },
          '&.cm-focused .cm-activeLineGutter': { color: 'var(--foreground)' },
          '.cm-gutters': {
            backgroundColor: 'transparent',
            color: 'var(--muted)',
            border: 'none',
            ...(expanded ? { fontVariantNumeric: 'tabular-nums' } : {}),
          },
          '.cm-lineNumbers .cm-gutterElement': { paddingInline: '16px 12px', minWidth: '2ch' },
          '.cm-foldGutter': { display: 'none' },
        }),
    // 样例沿标题对齐，源码使用行号定位。
    ...(bare && mode !== 'code' && mode !== 'test-data'
      ? {
          '.cm-gutters': { display: 'none' },
          '&.cm-focused .cm-activeLine': { backgroundColor: 'transparent' },
          '.cm-line': { paddingInline: '16px' },
        }
      : {}),
    ...(sample || mode === 'test-data'
      ? {
          '.cm-searchMatch': {
            backgroundColor: 'color-mix(in oklch, var(--color-amber-500) 25%,transparent)',
          },
          '.cm-searchMatch.cm-searchMatch-selected': {
            backgroundColor: 'var(--default)',
            outline: '2px solid var(--focus)',
            outlineOffset: '-2px',
          },
        }
      : {}),
    '.cm-highlightSpace::before, .cm-highlightTab::before': { color: 'var(--muted)' },
    '.cm-panels': {
      backgroundColor: 'var(--overlay)',
      color: 'var(--overlay-foreground)',
    },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
    '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
    '.cm-textfield': {
      backgroundColor: 'var(--field-background)',
      color: 'var(--field-foreground)',
      border: '1px solid var(--border)',
      borderRadius: 'var(--field-radius)',
    },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: 'var(--default)',
      color: 'var(--default-foreground)',
      border: '1px solid var(--border)',
      borderRadius: 'var(--radius)',
    },
    '.cm-button:hover, .cm-button:active': {
      backgroundImage: 'none',
      backgroundColor: 'var(--default-hover)',
      color: 'var(--default-foreground)',
    },
    '.cm-textfield:focus-visible, .cm-button:focus-visible': {
      outline: '2px solid var(--focus)',
      outlineOffset: '-2px',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--overlay)',
      color: 'var(--overlay-foreground)',
      border: '1px solid var(--border)',
      borderRadius: 'var(--radius)',
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
      backgroundColor: 'var(--default)',
      color: 'var(--default-foreground)',
      outline: '1px solid transparent',
      outlineOffset: '-1px',
    },
    '.cm-tooltip-autocomplete:not(.cm-tooltip-autocomplete-disabled) ul li[aria-selected]': {
      boxShadow: 'inset 2px 0 var(--accent)',
    },
    '.cm-placeholder': { color: 'var(--muted)' },
  });
  themes.set(key, theme);
  return theme;
}

function captureCodeScroll(view: EditorView) {
  // 从大窗口返回时优先保住可见的光标。若已滚去别处阅读，就保留视口首行。
  const { head } = view.state.selection.main;
  const caret = view.coordsAtPos(head);
  const bounds = view.scrollDOM.getBoundingClientRect();
  if (
    caret &&
    caret.bottom > bounds.top &&
    caret.top < bounds.bottom &&
    caret.left >= bounds.left &&
    caret.right <= bounds.right
  ) {
    return EditorView.scrollIntoView(head);
  }
  return view.scrollSnapshot();
}

type TextEditorProps = Readonly<{
  value: string;
  onChange: (value: string) => void;
  language?: TextEditorLanguage;
  mode?: TextEditorMode;
  size?: TextEditorSize;
  wrap?: boolean;
  showWhitespace?: boolean;
  ref?: Ref<TextEditorHandle>;
  session?: EditorSession | undefined;
  placeholder?: string;
  /** 只读文档的临时标记，按编辑器坐标定位，不改变原文、选区或复制内容。 */
  emphasis?: { from: number; to: number; className: string } | undefined;
  className?: string;
  id?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  onBlur?: () => void;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: AriaAttributes['aria-invalid'];
  /** bare：不带自己的边框与底色，嵌在外层代码块里使用。 */
  appearance?: TextEditorAppearance;
}>;

function TextEditor({
  value,
  onChange,
  language = 'plain',
  mode = 'default',
  size = 'default',
  wrap = true,
  showWhitespace = false,
  ref,
  session,
  appearance = 'boxed',
  placeholder,
  emphasis,
  className,
  id,
  disabled = false,
  readOnly = false,
  required = false,
  onBlur,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}: TextEditorProps) {
  const generatedId = useId();
  const contentId = id ?? `text-editor-${generatedId}`;
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | undefined>(undefined);
  const focusedDocument = useRef<{ id: string | undefined } | null>(null);
  const sessions = session?.sessions;
  const documentId = session?.id;
  const changeRef = useRef(onChange);
  const blurRef = useRef(onBlur);
  const applyingExternalValue = useRef(false);
  const composingRef = useRef(false);
  const lastReportedValueRef = useRef(value);
  const settings = useRef(new Compartment());
  const scrollAfterResize = useRef<ReturnType<typeof captureCodeScroll> | undefined>(undefined);
  const { colorScheme } = useTheme();
  const markFrom = emphasis?.from;
  const markTo = emphasis?.to;
  const markClass = emphasis?.className;

  useImperativeHandle(
    ref,
    () => ({
      focus() {
        const view = viewRef.current;
        if (!view) return false;
        view.focus();
        if (!view.hasFocus) return false;
        // 弹窗移动挂载点会清空浏览器选区。若聚焦早于 selectionchange，CodeMirror
        // 仍以为原生选区和内部一致。只补齐丢失的范围，不派发编辑或改写撤销历史。
        const range = view.state.selection.main;
        const selection = view.contentDOM.ownerDocument.getSelection();
        if (!range.empty && selection?.isCollapsed && !view.compositionStarted) {
          const anchor = view.domAtPos(range.anchor, range.anchor === range.from ? 1 : -1);
          const head = view.domAtPos(range.head, range.head === range.from ? 1 : -1);
          selection.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset);
        }
        return true;
      },
      openSearch() {
        if (viewRef.current) openSearchPanel(viewRef.current);
      },
      captureScroll() {
        const view = viewRef.current;
        if (!view) return undefined;
        const snapshot =
          mode === 'code' && size === 'expanded' ? captureCodeScroll(view) : view.scrollSnapshot();
        return () => {
          scrollAfterResize.current = snapshot;
        };
      },
    }),
    [mode, size],
  );

  useLayoutEffect(() => {
    changeRef.current = onChange;
    blurRef.current = onBlur;
  }, [onBlur, onChange]);

  const configuration = useMemo(() => {
    const attributes: Record<string, string> = {
      id: contentId,
      tabindex: disabled ? '-1' : '0',
      'aria-readonly': String(readOnly || disabled),
      'aria-label': ariaLabel ?? '文本编辑器',
      'aria-required': String(required),
    };
    if (ariaDescribedBy) attributes['aria-describedby'] = ariaDescribedBy;
    if (ariaInvalid === true || ariaInvalid === 'true') attributes['aria-invalid'] = 'true';
    if (disabled) attributes['aria-disabled'] = 'true';

    const extensions: Extension[] = [
      mode === 'code' ? codeHighlighting : syntaxTheme,
      editorSetups[mode],
      EditorView.contentAttributes.of(attributes),
      EditorState.readOnly.of(readOnly || disabled),
      EditorView.editable.of(!readOnly && !disabled),
      languageExtension(language),
      EditorView.darkTheme.of(colorScheme === 'dark'),
      editorTheme(size, appearance === 'bare', mode),
    ];
    if (mode === 'code' || language === 'java' || language === 'python') {
      extensions.push(indentUnit.of('    '), EditorState.tabSize.of(4));
    }
    if (wrap) extensions.push(EditorView.lineWrapping);
    if (showWhitespace) extensions.push(highlightWhitespace());
    if (placeholder) extensions.push(placeholderExtension(placeholder));
    if (
      readOnly &&
      markClass &&
      markFrom !== undefined &&
      markTo !== undefined &&
      markTo > markFrom
    ) {
      const mark = Decoration.mark({ class: markClass }).range(markFrom, markTo);
      extensions.push(
        EditorView.decorations.of((view) =>
          mark.to <= view.state.doc.length ? Decoration.set(mark) : Decoration.none,
        ),
        // CodeMirror 默认也会滚动所有外层容器，自动定位不应把结果标题或操作栏推走。
        EditorView.scrollHandler.of((view, range, options) => {
          if (options.y !== 'start' || range.head !== markFrom) return false;
          // 布局读取必须等当前更新结束。滚动目标可能还在虚拟视口外。
          view.requestMeasure({
            read(editor) {
              if (markFrom > editor.state.doc.length) return;
              const position = editor.coordsAtPos(markFrom);
              const bounds = editor.scrollDOM.getBoundingClientRect();
              const top = position?.top ?? editor.documentTop + editor.lineBlockAt(markFrom).top;
              return {
                top: editor.scrollDOM.scrollTop + top - bounds.top,
                left: position ? editor.scrollDOM.scrollLeft + position.left - bounds.left - 24 : 0,
              };
            },
            write(offset, editor) {
              if (!offset) return;
              editor.scrollDOM.scrollTop = offset.top;
              editor.scrollDOM.scrollLeft = Math.max(0, offset.left);
            },
          });
          return true;
        }),
      );
    }
    return extensions;
  }, [
    appearance,
    ariaDescribedBy,
    ariaInvalid,
    ariaLabel,
    colorScheme,
    contentId,
    disabled,
    language,
    markClass,
    markFrom,
    markTo,
    mode,
    placeholder,
    readOnly,
    required,
    showWhitespace,
    size,
    wrap,
  ]);
  const readInitial = useEffectEvent(() => ({ value, configuration }));

  useLayoutEffect(() => {
    if (!hostRef.current) return;

    let compositionFrame: number | undefined;
    const notifyChange = (view: EditorView) => {
      const source = view.state.doc.toString();
      if (source === lastReportedValueRef.current) return;
      lastReportedValueRef.current = source;
      changeRef.current(source);
    };
    const beginComposition = () => {
      composingRef.current = true;
      if (compositionFrame !== undefined) window.cancelAnimationFrame(compositionFrame);
      compositionFrame = undefined;
    };
    const finishComposition = () => {
      if (compositionFrame !== undefined) window.cancelAnimationFrame(compositionFrame);
      // CodeMirror flushes the final DOM mutation after compositionend (on the next
      // animation frame on Android). Report after that flush, not the last candidate.
      compositionFrame = window.requestAnimationFrame(() => {
        compositionFrame = undefined;
        const view = viewRef.current;
        if (!view || view.compositionStarted) return;
        composingRef.current = false;
        notifyChange(view);
      });
    };
    const initial = readInitial();
    lastReportedValueRef.current = initial.value;
    const snapshot = documentId ? sessions?.take(documentId, initial.value) : undefined;
    const extensions = [
      EditorView.updateListener.of((update) => {
        if (
          update.docChanged &&
          !applyingExternalValue.current &&
          !composingRef.current &&
          !update.view.compositionStarted
        ) {
          notifyChange(update.view);
        }
      }),
      EditorView.domEventHandlers({
        compositionstart() {
          beginComposition();
          return false;
        },
        compositionend() {
          finishComposition();
          return false;
        },
        blur() {
          blurRef.current?.();
          return false;
        },
      }),
      settings.current.of(initial.configuration),
    ];
    // 首次挂载就携带完整设置，避免绘制一份无样式、无行号的中间文档。
    const state = snapshot
      ? snapshot.state.update({ effects: StateEffect.reconfigure.of(extensions) }).state
      : EditorState.create({ doc: initial.value, extensions });
    const view = new EditorView({
      parent: hostRef.current,
      state,
      ...(snapshot ? { scrollTo: snapshot.scroll } : {}),
    });
    viewRef.current = view;
    // 同一文档重新安装视图时保留表单交给编辑器的焦点（包括开发模式的重复挂载）。
    if (
      focusedDocument.current &&
      focusedDocument.current.id === documentId &&
      document.activeElement === document.body
    ) {
      view.contentDOM.focus({ preventScroll: true });
    }
    focusedDocument.current = null;
    // New Android browsers can deliver IME events to the standard EditContext
    // instead of the content element. Observe that native EventTarget as well.
    const nativeContext: unknown = Reflect.get(view.contentDOM, 'editContext');
    const editContext = nativeContext instanceof EventTarget ? nativeContext : null;
    editContext?.addEventListener('compositionstart', beginComposition);
    editContext?.addEventListener('compositionend', finishComposition);
    return () => {
      if (compositionFrame !== undefined) window.cancelAnimationFrame(compositionFrame);
      editContext?.removeEventListener('compositionstart', beginComposition);
      editContext?.removeEventListener('compositionend', finishComposition);
      if (documentId && !composingRef.current) sessions?.put(documentId, view);
      composingRef.current = false;
      if (document.activeElement === view.contentDOM) focusedDocument.current = { id: documentId };
      view.destroy();
      viewRef.current = undefined;
    };
  }, [sessions, documentId]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || settings.current.get(view.state) === configuration) return;
    const effects = [settings.current.reconfigure(configuration)];
    // 按新字号和行距恢复滚动位置，避免先按原编辑区的高度定位。
    if (scrollAfterResize.current) effects.push(scrollAfterResize.current);
    scrollAfterResize.current = undefined;
    view.dispatch({ effects });
  }, [configuration]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || composingRef.current || view.compositionStarted) return;
    // 表单回传刚刚上报的值时，不再为每次按键拼接整份文档。
    if (lastReportedValueRef.current === value) return;
    applyingExternalValue.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        ...(mode === 'default' ? {} : { annotations: Transaction.addToHistory.of(false) }),
      });
      lastReportedValueRef.current = value;
    } finally {
      applyingExternalValue.current = false;
    }
  }, [mode, value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !readOnly || markFrom === undefined || markFrom > view.state.doc.length) return;
    view.dispatch({ effects: EditorView.scrollIntoView(markFrom, { y: 'start' }) });
  }, [readOnly, markFrom, value]);

  return (
    <div
      ref={hostRef}
      data-slot="text-editor"
      data-disabled={disabled ? '' : undefined}
      data-invalid={ariaInvalid === true || ariaInvalid === 'true' ? '' : undefined}
      className={cn(
        appearance === 'boxed'
          ? 'bg-surface text-surface-foreground border-border focus-within:border-focus data-invalid:border-danger focus-within:ring-focus/20 rounded-field overflow-hidden border focus-within:ring-3'
          : 'min-w-0',
        className,
      )}
    />
  );
}

export {
  TextEditor,
  type TextEditorAppearance,
  type TextEditorHandle,
  type TextEditorLanguage,
  type TextEditorProps,
  type TextEditorSize,
};
