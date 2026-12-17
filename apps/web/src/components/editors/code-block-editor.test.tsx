import { EditorView } from '@codemirror/view';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { ThemeProvider } from '@/lib/theme';

import { CodeBlockEditor } from './code-block-editor';
import { EditorSessions } from './editor-sessions';

function activeEditor() {
  const view = EditorView.findFromDOM(screen.getByRole('textbox'));
  if (!view) throw new Error('编辑器未挂载');
  return view;
}

test('Tab visits the whole sample toolbar once, arrows reach each action, then Tab enters the editor', async () => {
  const user = userEvent.setup();
  render(
    <ThemeProvider>
      <CodeBlockEditor
        mode="sample"
        value="42"
        onChange={vi.fn()}
        aria-label="样例输入"
        copyLabel="复制输入"
      />
    </ThemeProvider>,
  );
  await user.tab();
  const whitespace = screen.getByRole('button', { name: '显示空白字符' });
  expect(whitespace).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(whitespace).toHaveAttribute('aria-pressed', 'true');
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('button', { name: '复制输入' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(await navigator.clipboard.readText()).toBe('42');
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('button', { name: '放大编辑' })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('textbox', { name: '样例输入' })).toHaveFocus();
});

test('a language switch restores only that document’s selection and undo stack with the new change handler', async () => {
  const user = userEvent.setup();
  const sessions = new EditorSessions();
  const change = vi.fn();
  const resume = vi.fn();
  const editor = (language: 'cpp' | 'java', value: string, onChange = change) => (
    <ThemeProvider>
      <CodeBlockEditor
        mode="code"
        language={language}
        value={value}
        onChange={onChange}
        aria-label={language}
        session={{ sessions, id: language }}
      />
    </ThemeProvider>
  );
  const { rerender } = render(editor('cpp', 'return;'));
  const first = activeEditor();
  act(() => {
    first.dispatch({ changes: { from: 6, insert: ' 0' }, selection: { anchor: 6, head: 8 } });
  });
  expect(change).toHaveBeenLastCalledWith('return 0;');
  rerender(editor('java', 'return 0;'));
  expect(activeEditor().state.selection.main.head).toBe(0);
  rerender(editor('cpp', 'return 0;', resume));
  const restored = activeEditor();
  expect(restored.state.selection.main).toMatchObject({ anchor: 6, head: 8 });
  act(() => restored.focus());
  await user.keyboard('{Control>}z{/Control}');
  expect(resume).toHaveBeenCalledExactlyOnceWith('return;');
  expect(change).toHaveBeenCalledTimes(1);
  rerender(editor('java', 'return 0;'));
  rerender(editor('cpp', 'return 1;', resume));
  act(() => activeEditor().focus());
  await user.keyboard('{Control>}y{/Control}');
  expect(activeEditor().state.doc.toString()).toBe('return 1;');
  expect(resume).toHaveBeenCalledTimes(1);
});
