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
import { Compartment, EditorState, type Extension, Prec, Transaction } from '@codemirror/state';
import {
  crosshairCursor,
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
import { tags } from '@lezer/highlight';
import { basicSetup, minimalSetup } from 'codemirror';
import {
  type AriaAttributes,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
} from 'react';

import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

import { editorSearch } from './text-editor-search';

type TextEditorLanguage = 'plain' | 'markdown' | 'cpp' | 'python' | 'java';
type TextEditorSize = 'compact' | 'default' | 'code' | 'fill' | 'auto' | 'expanded';
type TextEditorAppearance = 'boxed' | 'bare';
type TextEditorMode = 'default' | 'sample' | 'code' | 'test-data';

type TextEditorHandle = Readonly<{
  getContentElement: () => HTMLElement | null;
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
    { tag: [tags.heading, tags.keyword, tags.typeName], color: 'var(--ds-brand-foreground)' },
    { tag: [tags.string, tags.inserted], color: 'var(--ds-success-foreground)' },
    { tag: [tags.number, tags.bool, tags.atom], color: 'var(--ds-special-foreground)' },
    { tag: [tags.comment, tags.meta], color: 'var(--ds-fg-muted)', fontStyle: 'italic' },
    { tag: [tags.invalid, tags.deleted], color: 'var(--ds-danger-foreground)' },
    { tag: [tags.link, tags.url], color: 'var(--ds-info-foreground)', textDecoration: 'underline' },
  ]),
);

function languageExtension(language: TextEditorLanguage): Extension {
  if (language === 'markdown') return markdown();
  if (language === 'cpp') return cpp();
  if (language === 'java') return [java(), indentUnit.of('    '), EditorState.tabSize.of(4)];
  if (language === 'python') return [python(), indentUnit.of('    '), EditorState.tabSize.of(4)];
  return [];
}

function editorTheme(size: TextEditorSize, bare: boolean, mode: TextEditorMode): Extension {
  const auto = size === 'auto';
  const expanded = size === 'expanded';
  const sample = mode === 'sample';
  return EditorView.theme({
    '&': {
      height: editorHeights[size],
      backgroundColor: bare ? 'transparent' : 'var(--ds-surface)',
      color: 'var(--ds-fg)',
      fontSize: expanded ? 'var(--ds-text-sm)' : 'var(--ds-text-xs)',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      overflow: 'auto',
      ...(auto
        ? { minHeight: '52px', maxHeight: mode === 'code' ? 'min(22rem, 45svh)' : '504px' }
        : {}),
      ...(auto && sample ? { flex: '1 1 auto', height: 'auto' } : {}),
      fontFamily: 'var(--ds-font-mono)',
      lineHeight: expanded ? '24px' : '20px',
    },
    // 行内代码块紧接标题，弹窗里的编辑区留出独立的上下内边距。
    '.cm-content': {
      caretColor: 'var(--ds-fg-2)',
      paddingBlock: bare && !expanded ? '0 var(--ds-space-3)' : 'var(--ds-space-3)',
      ...(sample ? { alignSelf: 'stretch' } : {}),
    },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ds-fg-2)' },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--ds-selection-surface) !important',
      color: 'var(--ds-selection-foreground)',
    },
    '.cm-activeLine, .cm-activeLineGutter': {
      backgroundColor: 'transparent',
    },
    '&.cm-focused .cm-activeLine': {
      backgroundColor: 'var(--ds-surface-translucent-hover)',
    },
    '&.cm-focused .cm-activeLineGutter': { color: 'var(--ds-fg-2)' },
    // 行号与代码共用底色，通过更柔和的字色区分。
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: expanded ? 'var(--ds-fg-muted)' : 'var(--ds-fg-disabled)',
      border: 'none',
      ...(expanded ? { fontVariantNumeric: 'tabular-nums' } : {}),
    },
    '.cm-lineNumbers .cm-gutterElement': { paddingInline: '16px 12px', minWidth: '2ch' },
    '.cm-foldGutter': { display: 'none' },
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
          '.cm-searchMatch': { backgroundColor: 'var(--ds-warning-surface)' },
          '.cm-searchMatch.cm-searchMatch-selected': {
            backgroundColor: 'var(--ds-selection-surface)',
            outline: '1px solid var(--ds-focus)',
            outlineOffset: '-1px',
          },
        }
      : {}),
    '.cm-highlightSpace::before, .cm-highlightTab::before': { color: 'var(--ds-fg-muted)' },
    '.cm-panels': {
      backgroundColor: 'var(--ds-surface-raised)',
      color: 'var(--ds-fg)',
    },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--ds-border)' },
    '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--ds-border)' },
    '.cm-textfield': {
      backgroundColor: 'var(--ds-surface)',
      color: 'var(--ds-fg)',
      border: '1px solid var(--ds-border-strong)',
    },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: 'var(--ds-surface-subtle)',
      color: 'var(--ds-fg)',
      border: '1px solid var(--ds-border-strong)',
    },
    '.cm-textfield:focus-visible, .cm-button:focus-visible': {
      outline: '1px solid var(--ds-focus)',
      outlineOffset: '-1px',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--ds-surface-raised)',
      color: 'var(--ds-fg)',
      border: '1px solid var(--ds-border-strong)',
    },
    '.cm-placeholder': { color: 'var(--ds-fg-muted)' },
  });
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
  placeholder?: string;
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
  appearance = 'boxed',
  placeholder,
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
  const initialValueRef = useRef(value);
  const changeRef = useRef(onChange);
  const blurRef = useRef(onBlur);
  const applyingExternalValue = useRef(false);
  const composingRef = useRef(false);
  const lastReportedValueRef = useRef(value);
  const settings = useRef(new Compartment());
  const scrollAfterResize = useRef<ReturnType<EditorView['scrollSnapshot']> | undefined>(undefined);
  const { colorScheme } = useTheme();

  useImperativeHandle(
    ref,
    () => ({
      getContentElement() {
        return viewRef.current?.contentDOM ?? null;
      },
      openSearch() {
        if (viewRef.current) openSearchPanel(viewRef.current);
      },
      captureScroll() {
        const view = viewRef.current;
        if (!view) return undefined;
        const snapshot = view.scrollSnapshot();
        return () => {
          scrollAfterResize.current = snapshot;
        };
      },
    }),
    [],
  );

  useEffect(() => {
    changeRef.current = onChange;
    blurRef.current = onBlur;
  }, [onBlur, onChange]);

  useEffect(() => {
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
    const view = new EditorView({
      parent: hostRef.current,
      doc: initialValueRef.current,
      extensions: [
        syntaxTheme,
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
        settings.current.of([]),
      ],
    });
    viewRef.current = view;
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
      composingRef.current = false;
      view.destroy();
      viewRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const attributes: Record<string, string> = {
      id: contentId,
      'aria-label': ariaLabel ?? '文本编辑器',
      'aria-required': String(required),
    };
    if (ariaDescribedBy) attributes['aria-describedby'] = ariaDescribedBy;
    if (ariaInvalid === true || ariaInvalid === 'true') attributes['aria-invalid'] = 'true';
    if (disabled) attributes['aria-disabled'] = 'true';

    const extensions: Extension[] = [
      editorSetups[mode],
      EditorView.contentAttributes.of(attributes),
      EditorState.readOnly.of(readOnly || disabled),
      EditorView.editable.of(!readOnly && !disabled),
      languageExtension(language),
      EditorView.darkTheme.of(colorScheme === 'dark'),
      editorTheme(size, appearance === 'bare', mode),
    ];
    if (wrap) extensions.push(EditorView.lineWrapping);
    if (showWhitespace) extensions.push(highlightWhitespace());
    if (placeholder) extensions.push(placeholderExtension(placeholder));
    const effects = [settings.current.reconfigure(extensions)];
    // 按新字号和行距恢复滚动位置，避免先按原编辑区的高度定位。
    if (scrollAfterResize.current) effects.push(scrollAfterResize.current);
    scrollAfterResize.current = undefined;
    view.dispatch({ effects });
  }, [
    appearance,
    ariaDescribedBy,
    ariaInvalid,
    ariaLabel,
    colorScheme,
    contentId,
    disabled,
    language,
    mode,
    placeholder,
    readOnly,
    required,
    showWhitespace,
    size,
    wrap,
  ]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || composingRef.current || view.compositionStarted) return;
    const currentValue = view.state.doc.toString();
    if (currentValue === value) return;
    applyingExternalValue.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: currentValue.length, insert: value },
        ...(mode === 'default' ? {} : { annotations: Transaction.addToHistory.of(false) }),
      });
      lastReportedValueRef.current = value;
    } finally {
      applyingExternalValue.current = false;
    }
  }, [mode, value]);

  return (
    <div
      ref={hostRef}
      data-slot="text-editor"
      data-disabled={disabled ? '' : undefined}
      data-invalid={ariaInvalid === true || ariaInvalid === 'true' ? '' : undefined}
      className={cn(
        appearance === 'boxed'
          ? 'focus-within:outline-ring border-border-solid bg-surface data-invalid:border-danger-border rounded-item overflow-hidden border focus-within:outline-1 focus-within:-outline-offset-1'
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
