import { syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef, StrictMode, useLayoutEffect, useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { FormField } from '@/components/form-field';
import { ThemeProvider } from '@/lib/theme';

import { TextEditor, type TextEditorHandle } from './text-editor';

function pressEditorShortcut(editor: HTMLElement, key: 'f' | 'z') {
  const isMac = /Mac/.test(navigator.platform);
  return fireEvent.keyDown(editor, {
    key,
    code: `Key${key.toUpperCase()}`,
    ctrlKey: !isMac,
    metaKey: isMac,
  });
}

function renderEditor(onChange = vi.fn()) {
  render(
    <ThemeProvider>
      <FormField label="题目正文" description="支持 Markdown">
        <TextEditor
          value="初始内容"
          onChange={onChange}
          language="markdown"
          size="compact"
          aria-label="题目正文 Markdown"
        />
      </FormField>
    </ThemeProvider>,
  );
  return onChange;
}

describe('TextEditor', () => {
  it('retains a single focus request when a newly inserted editor remounts', () => {
    function Sample() {
      const input = useRef<TextEditorHandle>(null);
      const requested = useRef(false);
      useLayoutEffect(() => {
        if (!requested.current) input.current?.focus();
        requested.current = true;
      }, []);
      return (
        <TextEditor
          ref={input}
          size="compact"
          aria-label="样例 1 输入"
          value=""
          onChange={vi.fn()}
        />
      );
    }
    render(
      <StrictMode>
        <ThemeProvider>
          <Sample />
        </ThemeProvider>
      </StrictMode>,
    );
    expect(screen.getByRole('textbox', { name: '样例 1 输入' })).toHaveFocus();
  });

  it('marks the differing output without changing the selection or original text', () => {
    const onChange = vi.fn();
    const output = (value: string, from: number) => (
      <ThemeProvider>
        <TextEditor
          size="output"
          value={value}
          readOnly
          onChange={onChange}
          emphasis={{ from, to: from + 1, className: 'difference' }}
          aria-label="实际输出"
        />
      </ThemeProvider>
    );
    const { rerender } = render(output('1\r\n2', 2));
    const editor = screen.getByRole('textbox', { name: '实际输出' });
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('CodeMirror view was not mounted');
    expect(editor.querySelector('.difference')).toHaveTextContent('2');
    expect(view.state.doc.toString()).toBe('1\n2');
    expect(view.state.selection.main.head).toBe(0);
    expect(editor).not.toHaveFocus();

    rerender(output('1 2 3 4', 6));
    expect(editor.querySelector('.difference')).toHaveTextContent('4');
    expect(view.state.doc.toString()).toBe('1 2 3 4');
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(['compact', 'expanded'] as const)(
    'indents C and C++ blocks by four spaces in the %s admin editor',
    (size) => {
      const source = 'int main() {\n    if (true) {}\n}';
      render(
        <ThemeProvider>
          <TextEditor
            value={source}
            onChange={vi.fn()}
            mode="code"
            size={size}
            language="cpp"
            aria-label="驱动代码"
          />
        </ThemeProvider>,
      );
      const editor = screen.getByRole('textbox', { name: '驱动代码' });
      const view = EditorView.findFromDOM(editor);
      if (!view) throw new Error('CodeMirror view was not mounted');
      act(() => view.dispatch({ selection: { anchor: source.indexOf('}') } }));
      fireEvent.keyDown(editor, { key: 'Enter', code: 'Enter', keyCode: 13 });
      expect(view.state.doc.toString()).toBe('int main() {\n    if (true) {\n        \n    }\n}');
      expect(view.state.tabSize).toBe(4);
    },
  );

  it('parses Python blocks and indents a new body by four spaces', () => {
    render(
      <ThemeProvider>
        <TextEditor
          value="class Solution:"
          onChange={() => undefined}
          language="python"
          aria-label="Python 参考程序"
        />
      </ThemeProvider>,
    );
    const editor = screen.getByRole('textbox', { name: 'Python 参考程序' });
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('CodeMirror view was not mounted');
    expect(syntaxTree(view.state).topNode.firstChild?.name).toBe('ClassDefinition');
    act(() => view.dispatch({ selection: { anchor: view.state.doc.length } }));
    fireEvent.keyDown(editor, { key: 'Enter', code: 'Enter', keyCode: 13 });
    expect(view.state.doc.toString()).toBe('class Solution:\n    ');
  });
  it('parses Java and indents a class body by four spaces', () => {
    render(
      <ThemeProvider>
        <TextEditor
          value="class Solution {"
          onChange={vi.fn()}
          language="java"
          aria-label="Java 参考程序"
        />
      </ThemeProvider>,
    );
    const editor = screen.getByRole('textbox', { name: 'Java 参考程序' });
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('CodeMirror view was not mounted');
    expect(syntaxTree(view.state).topNode.firstChild?.name).toBe('ClassDeclaration');
    act(() => view.dispatch({ selection: { anchor: view.state.doc.length } }));
    fireEvent.keyDown(editor, { key: 'Enter', code: 'Enter', keyCode: 13 });
    expect(view.state.doc.toString()).toBe('class Solution {\n    ');
  });
  it('holds IME candidates and publishes only the committed source', async () => {
    const onChange = renderEditor();
    const editor = screen.getByRole('textbox', { name: '题目正文 Markdown' });
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('CodeMirror view was not mounted');

    fireEvent.compositionStart(editor);
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'zhong' } }));
    // Longer than the caller's draft debounce: no candidate may reach onChange.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 550)));
    expect(onChange).not.toHaveBeenCalled();
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '中文' } }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.compositionEnd(editor, { data: '中文' });
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith('中文'));
  });

  it('does not overwrite an ongoing composition with a controlled value', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ThemeProvider>
        <TextEditor value="初始内容" onChange={onChange} aria-label="输入法编辑器" />
      </ThemeProvider>,
    );
    const editor = screen.getByRole('textbox', { name: '输入法编辑器' });
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('CodeMirror view was not mounted');
    fireEvent.compositionStart(editor);
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'pin' } }));
    rerender(
      <ThemeProvider>
        <TextEditor value="父级旧快照" onChange={onChange} aria-label="输入法编辑器" />
      </ThemeProvider>,
    );
    expect(view.state.doc.toString()).toBe('pin');
    expect(onChange).not.toHaveBeenCalled();
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '拼音' } }));
    fireEvent.compositionEnd(editor, { data: '拼音' });
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith('拼音'));

    rerender(
      <ThemeProvider>
        <TextEditor value="明确重置" onChange={onChange} aria-label="输入法编辑器" />
      </ThemeProvider>,
    );
    expect(view.state.doc.toString()).toBe('明确重置');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending composition notification when the editor unmounts', async () => {
    const onChange = vi.fn();
    const { unmount } = render(
      <ThemeProvider>
        <TextEditor value="" onChange={onChange} aria-label="卸载编辑器" />
      </ThemeProvider>,
    );
    const editor = screen.getByRole('textbox', { name: '卸载编辑器' });
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('CodeMirror view was not mounted');
    fireEvent.compositionStart(editor);
    act(() => view.dispatch({ changes: { from: 0, insert: '中文' } }));
    fireEvent.compositionEnd(editor, { data: '中文' });
    unmount();
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('also observes compositions delivered by a native EditContext', async () => {
    const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'editContext');
    const context = new EventTarget();
    Object.defineProperty(HTMLElement.prototype, 'editContext', {
      configurable: true,
      writable: true,
      value: context,
    });
    try {
      const onChange = vi.fn();
      const { unmount } = render(
        <ThemeProvider>
          <TextEditor value="" onChange={onChange} aria-label="原生输入法编辑器" />
        </ThemeProvider>,
      );
      const view = EditorView.findFromDOM(
        screen.getByRole('textbox', { name: '原生输入法编辑器' }),
      );
      if (!view) throw new Error('CodeMirror view was not mounted');
      context.dispatchEvent(new Event('compositionstart'));
      act(() => view.dispatch({ changes: { from: 0, insert: 'hou' } }));
      expect(onChange).not.toHaveBeenCalled();
      act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '后' } }));
      context.dispatchEvent(new Event('compositionend'));
      await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith('后'));
      unmount();
    } finally {
      if (previous) Object.defineProperty(HTMLElement.prototype, 'editContext', previous);
      else Reflect.deleteProperty(HTMLElement.prototype, 'editContext');
    }
  });

  it('connects the visible label and description to the editable surface', () => {
    renderEditor();
    const editor = screen.getByRole('textbox', { name: '题目正文 Markdown' });
    expect(editor).toHaveTextContent('初始内容');
    expect(editor).toHaveAccessibleDescription('支持 Markdown');
  });

  it('accepts controlled updates without trapping Tab navigation', () => {
    renderEditor();
    const editor = screen.getByRole('textbox', { name: '题目正文 Markdown' });
    expect(fireEvent.keyDown(editor, { key: 'Tab', code: 'Tab' })).toBe(true);
  });

  it('applies an external value without reporting it as a user edit', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ThemeProvider>
        <TextEditor value="初始内容" onChange={onChange} mode="code" aria-label="受控编辑器" />
      </ThemeProvider>,
    );

    rerender(
      <ThemeProvider>
        <TextEditor
          value="服务端最新内容"
          onChange={onChange}
          mode="code"
          aria-label="受控编辑器"
        />
      </ThemeProvider>,
    );

    expect(screen.getByRole('textbox', { name: '受控编辑器' })).toHaveTextContent('服务端最新内容');
    pressEditorShortcut(screen.getByRole('textbox', { name: '受控编辑器' }), 'z');
    expect(screen.getByRole('textbox', { name: '受控编辑器' })).toHaveTextContent('服务端最新内容');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('retains the selection and undo history while changing the code editor view', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ThemeProvider>
        <TextEditor value="return;" onChange={onChange} mode="code" aria-label="驱动代码" />
      </ThemeProvider>,
    );
    const editor = screen.getByRole('textbox', { name: '驱动代码' });
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('CodeMirror view was not mounted');
    act(() => {
      view.dispatch({ changes: { from: 6, insert: ' 0' }, selection: { anchor: 8 } });
    });

    rerender(
      <ThemeProvider>
        <TextEditor
          value="return 0;"
          onChange={onChange}
          mode="code"
          size="expanded"
          wrap={false}
          aria-label="驱动代码"
        />
      </ThemeProvider>,
    );

    expect(screen.getByRole('textbox', { name: '驱动代码' })).toBe(editor);
    expect(view.state.selection.main.head).toBe(8);
    pressEditorShortcut(editor, 'z');
    expect(onChange).toHaveBeenLastCalledWith('return;');
  });

  it('restores a reversed selection when moving the editor clears the native range before selectionchange', () => {
    const ref = createRef<TextEditorHandle>();
    render(
      <ThemeProvider>
        <TextEditor
          ref={ref}
          value="class Solution {};"
          onChange={vi.fn()}
          mode="code"
          language="cpp"
        />
      </ThemeProvider>,
    );
    const node = screen.getByRole('textbox');
    const view = EditorView.findFromDOM(node);
    if (!view) throw new Error('CodeMirror view was not mounted');
    const selection = document.getSelection();
    act(() => {
      view.focus();
      view.dispatch({ selection: { anchor: 14, head: 6 } });
    });
    expect(selection?.toString()).toBe('Solution');
    act(() => {
      // 移动挂载点会先清空 DOM 选区，selectionchange 通知可能晚于弹窗的初始聚焦。
      selection?.removeAllRanges();
      ref.current?.focus();
    });
    expect(node).toHaveFocus();
    expect(selection?.toString()).toBe('Solution');
    expect(view.state.selection.main).toMatchObject({ anchor: 14, head: 6 });
  });

  it('leaves the find shortcut to the browser in code mode', () => {
    render(
      <ThemeProvider>
        <TextEditor value="return 0;" onChange={vi.fn()} mode="code" aria-label="起始代码" />
      </ThemeProvider>,
    );
    const editor = screen.getByRole('textbox', { name: '起始代码' });
    expect(pressEditorShortcut(editor, 'f')).toBe(true);
    expect(screen.queryByRole('textbox', { name: '查找内容' })).not.toBeInTheDocument();
  });

  it('searches selected sample text and restores focus when closing the panel', () => {
    render(
      <ThemeProvider>
        <TextEditor
          value={'入口\n另一个入口'}
          onChange={vi.fn()}
          mode="sample"
          aria-label="样例输入"
        />
      </ThemeProvider>,
    );
    const editor = screen.getByRole('textbox', { name: '样例输入' });
    const view = EditorView.findFromDOM(editor);
    if (!view) throw new Error('CodeMirror view was not mounted');
    act(() => view.dispatch({ selection: { anchor: 0, head: 2 } }));
    pressEditorShortcut(editor, 'f');

    const query = screen.getByRole('textbox', { name: '查找内容' });
    expect(query).toHaveFocus();
    expect(query).toHaveValue('入口');
    expect(screen.queryByRole('textbox', { name: '替换为' })).not.toBeInTheDocument();

    fireEvent.keyDown(query, { key: 'Enter', code: 'Enter' });
    expect(view.state.selection.main.from).toBe(6);
    fireEvent.keyDown(query, { key: 'Enter', code: 'Enter', shiftKey: true });
    expect(view.state.selection.main.from).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: '显示替换' }));
    const replacement = screen.getByRole('textbox', { name: '替换为' });
    expect(replacement).toHaveFocus();
    fireEvent.keyDown(replacement, { key: 'Escape', code: 'Escape' });
    expect(query).not.toBeInTheDocument();
    expect(editor).toHaveFocus();
  });
});
