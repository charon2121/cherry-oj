// 触屏作答使用 CodeMirror，打开对比时才需要初始化 Monaco 的本地 worker 与语法。
import './code-editor-runtime';

import { editor } from 'monaco-editor/editor/editor.api';

import type { ThemeSnapshot } from '@/lib/theme';

import { codeEditorThemeName, readCodeEditorTheme } from './code-editor-theme';

type CodeDiffOptions = {
  original: string;
  modified: string;
  syntax: 'cpp' | 'python' | 'java' | 'plain';
  colorScheme: ThemeSnapshot['colorScheme'];
  onChangeCount: (count: number) => void;
};

/** 独立的只读模型，避免对比操作影响工作区的选区、编辑历史或草稿。 */
export function createCodeDiff(host: HTMLElement, options: CodeDiffOptions) {
  const colors = readCodeEditorTheme(host, options.colorScheme);
  editor.defineTheme(codeEditorThemeName, colors.theme);
  const view = editor.createDiffEditor(host, {
    ...colors.options,
    theme: codeEditorThemeName,
    autoDetectHighContrast: false,
    automaticLayout: true,
    tabFocusMode: true,
    editContext: false,
    readOnly: true,
    domReadOnly: true,
    originalEditable: false,
    originalAriaLabel: '历史代码（只读）',
    modifiedAriaLabel: '当前草稿（只读）',
    renderSideBySide: true,
    useInlineViewWhenSpaceIsLimited: true,
    renderSideBySideInlineBreakpoint: 720,
    renderIndicators: true,
    renderGutterMenu: false,
    renderMarginRevertIcon: false,
    renderOverviewRuler: false,
    ignoreTrimWhitespace: false,
    diffWordWrap: 'on',
    renderLineHighlight: 'none',
    enableSplitViewResizing: false,
    minimap: { enabled: false },
    folding: false,
    bracketPairColorization: { enabled: false },
    guides: { indentation: false, bracketPairs: false },
    smoothScrolling: false,
    lineNumbersMinChars: 3,
    scrollBeyondLastLine: false,
    contextmenu: false,
    stickyScroll: { enabled: false },
  });
  const language = options.syntax === 'plain' ? 'plaintext' : options.syntax;
  let original: editor.ITextModel | undefined;
  let modified: editor.ITextModel | undefined;
  const listener = view.onDidUpdateDiff(() => {
    const changes = view.getLineChanges();
    if (!changes) return;
    options.onChangeCount(changes.length);
    if (changes.length) view.revealFirstDiff();
  });
  function dispose() {
    listener.dispose();
    view.dispose();
    original?.dispose();
    modified?.dispose();
  }
  try {
    original = editor.createModel(options.original, language);
    modified = editor.createModel(options.modified, language);
    original.updateOptions({ tabSize: 4 });
    modified.updateOptions({ tabSize: 4 });
    view.setModel({ original, modified });
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    goToDiff: (direction: 'previous' | 'next') => view.goToDiff(direction),
    dispose,
  };
}
