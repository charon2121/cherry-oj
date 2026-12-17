import { EditorView } from '@codemirror/view';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import type { createCodeDiff } from '@/components/editors/code-diff-runtime';
import {
  DraftEditor,
  type DraftEditorHandle,
} from '@/features/problems/components/problem-source-editor';
import { CodeDraftController } from '@/features/problems/lib/code-draft';
import { ThemeProvider } from '@/lib/theme';

import { HistoryCode } from './history-code';
import { HistoryDiff } from './history-diff';
import type { HistoryLoad } from './submission-history-panel';

const createDiff = vi.hoisted(() => vi.fn<typeof createCodeDiff>());
vi.mock('@/components/editors/code-diff-runtime', () => ({ createCodeDiff: createDiff }));
vi.mock('@/features/problems/hooks/use-workbench-media', () => ({ useWorkbenchMedia: () => true }));
vi.mock('@tanstack/react-router', () => ({
  useBlocker: () => ({ status: 'idle' }),
  useSearch: () => code.submissionId,
}));

const code = {
  submissionId: '79cc74ec-5b06-4dd9-91bb-0163ec741a9d',
  languageId: 'cpp',
  problemId: '77eb15b1-bda6-44b8-a608-29b8f3b9da24',
  source: 'int main() {\r\n    return 1;\r\n}\r\n',
};
const record: HistoryLoad = {
  userId: 'owner',
  source: code,
  result: {
    id: code.submissionId,
    languageId: code.languageId,
    problemId: code.problemId,
    problemTitle: '数组求和',
    createdAt: '2026-09-07T01:00:00Z',
    status: 'DONE',
    verdict: 'WA',
  },
};

beforeEach(() => {
  createDiff.mockReset();
});

it('个人记录只提供只读查看与复制，保留提交时的原始换行', async () => {
  const user = userEvent.setup();
  render(<HistoryCode code={code} />, { wrapper: ThemeProvider });
  const section = within(screen.getByRole('region', { name: '历史代码' }));
  expect(section.getByRole('textbox', { name: '历史提交代码' })).toHaveAttribute(
    'aria-readonly',
    'true',
  );
  expect(section.getAllByRole('button')).toHaveLength(1);
  await user.click(section.getByRole('button', { name: '复制历史代码' }));
  expect(await navigator.clipboard.readText()).toBe(code.source);
});

it('先切换语言，保持焦点，再由用户选择对比或载入', async () => {
  const user = userEvent.setup();
  const switchLanguage = vi.fn();
  const compare = vi.fn();
  const load = vi.fn();
  const { rerender } = render(
    <HistoryCode
      code={code}
      onCompare={compare}
      onLoad={switchLanguage}
      switchTo={{ id: 'cpp', displayName: 'C++', starterCode: '' }}
    />,
    { wrapper: ThemeProvider },
  );
  expect(screen.queryByRole('button', { name: '对比当前代码' })).toBeNull();
  await user.click(screen.getByRole('button', { name: '切换到 C++' }));
  expect(switchLanguage).toHaveBeenCalledOnce();
  rerender(<HistoryCode code={code} onCompare={compare} onLoad={load} />);
  const button = screen.getByRole('button', { name: '载入编辑器' });
  expect(button).toHaveFocus();
  await user.click(screen.getByRole('button', { name: '对比当前代码' }));
  expect(compare).toHaveBeenCalledOnce();
  expect(load).not.toHaveBeenCalled();
  await user.click(button);
  expect(load).toHaveBeenCalledOnce();
});

it('相同代码展示记录身份和结论，无需加载对比编辑器', async () => {
  render(<HistoryDiff value={record} draft={code.source} language="C++" onClose={vi.fn()} />, {
    wrapper: ThemeProvider,
  });
  const dialog = await screen.findByRole('dialog', { name: '代码对比' });
  expect(dialog).toHaveTextContent('WA');
  expect(dialog).toHaveTextContent('#ec741a9d');
  expect(dialog).toHaveTextContent('历史代码与当前草稿完全相同。');
  expect(createDiff).not.toHaveBeenCalled();
});

it('对比加载失败后可重试，按原始顺序比较最新草稿，切换或关闭时释放编辑器', async () => {
  const user = userEvent.setup();
  const goToDiff = vi.fn();
  const dispose = vi.fn();
  createDiff
    .mockImplementationOnce(() => {
      throw new Error('chunk unavailable');
    })
    .mockImplementation((_, options) => {
      options.onChangeCount(2);
      return { goToDiff, dispose };
    });
  const diff = (draft: string) => (
    <HistoryDiff value={record} draft={draft} language="C++" onClose={vi.fn()} />
  );
  const { rerender, unmount } = render(diff('int main() {}'), { wrapper: ThemeProvider });
  expect(await screen.findByRole('alert')).toHaveTextContent('对比视图加载失败，草稿未更改。');
  await user.click(screen.getByRole('button', { name: '重试对比' }));
  await screen.findByText('2 处差异');
  expect(createDiff.mock.calls.at(-1)?.[1]).toMatchObject({
    original: code.source,
    modified: 'int main() {}',
    syntax: 'cpp',
  });
  await user.click(screen.getByRole('button', { name: '下一处差异' }));
  await user.click(screen.getByRole('button', { name: '上一处差异' }));
  expect(goToDiff.mock.calls).toEqual([['next'], ['previous']]);
  rerender(diff('int main() { return 0; }'));
  await waitFor(() =>
    expect(createDiff.mock.calls.at(-1)?.[1].modified).toBe('int main() { return 0; }'),
  );
  expect(dispose).toHaveBeenCalledOnce();
  unmount();
  expect(dispose).toHaveBeenCalledTimes(2);
});

const identity = { userId: record.userId, problemId: code.problemId, languageId: code.languageId };

function renderDraft() {
  const ref = createRef<DraftEditorHandle>();
  const panel = render(
    <DraftEditor
      {...identity}
      ref={ref}
      starterCode="// starter"
      codeMode="ACM"
      languageName="C++"
      readOnly={false}
    />,
    { wrapper: ThemeProvider },
  );
  const view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'C++ 代码编辑器' }));
  if (!view) throw new Error('编辑器未挂载');
  return { ...panel, ref, view };
}

it('拒绝账号、语言和提交身份不匹配的操作，失权后关闭弹窗并保留原草稿', async () => {
  const { ref, view } = renderDraft();
  act(() => {
    ref.current?.requestLoad({ ...record, userId: 'other' });
    ref.current?.requestLoad({ ...record, source: { ...code, languageId: 'c' } });
    ref.current?.requestCompare({ ...record, result: { ...record.result, id: 'other' } });
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => ref.current?.requestLoad(record));
  await screen.findByRole('dialog', { name: '载入历史代码？' });
  act(() => ref.current?.dismissHistory());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(view.state.doc.toString()).toBe('// starter');
});

it('本机保存失败时提供下载，确认期间检测到跨标签冲突后阻止覆盖', async () => {
  const { ref, view, unmount } = renderDraft();
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('QuotaExceededError');
  });
  try {
    act(() => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '// unsaved' } });
      window.dispatchEvent(new Event('pagehide'));
    });
  } finally {
    write.mockRestore();
  }
  act(() => ref.current?.requestLoad(record));
  const dialog = within(await screen.findByRole('dialog', { name: '载入历史代码？' }));
  expect(dialog.getByRole('alert')).toHaveTextContent('当前草稿未保存到本机');
  expect(dialog.getByRole('button', { name: '下载当前草稿' })).toBeEnabled();
  const other = new CodeDraftController(identity, '', { writerId: 'other' });
  other.setValue('// other tab');
  other.flush();
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: other.key + 'other' }));
  });
  expect(dialog.getByRole('alert')).toHaveTextContent('多标签冲突');
  expect(dialog.getByRole('button', { name: '确认载入' })).toBeDisabled();
  expect(view.state.doc.toString()).toBe('// unsaved');
  unmount();
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(other.key)) localStorage.removeItem(key);
  }
});
