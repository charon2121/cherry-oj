import { EditorView } from '@codemirror/view';
import { Tabs } from '@heroui/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createRef } from 'react';
import { expect, test, vi } from 'vitest';

import { EditorSessions } from '@/components/editors/editor-sessions';
import type { TextEditorHandle } from '@/components/editors/text-editor';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/test/mocks/server';

import type { TestDataSide } from '../lib/test-data-draft';
import { TestDataFilePane } from './test-data-file-pane';

test('revisiting input keeps its selection and avoids a new request until the digest changes', async () => {
  const user = userEvent.setup();
  const reads: string[] = [];
  server.use(
    http.get('/api/admin/problems/sum/test-data/files/:name', ({ request, params }) => {
      const digest = new URL(request.url).searchParams.get('digest');
      const text = digest === 'latest' ? '9' : params.name === '01.in' ? '1 2' : '3';
      reads.push(`${String(params.name)}:${digest}`);
      return new HttpResponse(new TextEncoder().encode(text), {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(text.length),
          'X-Request-Id': 'req_test_data_file_pane',
        },
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const sessions = new EditorSessions();
  const editorRef = createRef<TextEditorHandle>();
  const pane = (side: TestDataSide, digest = 'original') => (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <Tabs selectedKey={side}>
          <TestDataFilePane
            editorRef={editorRef}
            sessions={sessions}
            problemId="sum"
            baseDigest={digest}
            testcase={{
              key: 'saved:01',
              name: '01',
              source: { name: '01', inputBytes: 3, outputBytes: 1 },
            }}
            fileTabs={
              <Tabs.ListContainer className="max-w-full shrink-0">
                <Tabs.List aria-label="选择文件">
                  <Tabs.Tab id="input">
                    输入
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="output">
                    输出
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            }
            side={side}
            readOnly={false}
            onChange={vi.fn()}
            onRefresh={vi.fn()}
          />
        </Tabs>
      </ThemeProvider>
    </QueryClientProvider>
  );
  const { rerender, unmount } = render(pane('input'));
  const view = EditorView.findFromDOM(await screen.findByRole('textbox', { name: '01.in' }));
  if (!view) throw new Error('编辑器未挂载');
  await user.tab();
  expect(screen.getByRole('tab', { name: '输入' })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('button', { name: '查找' })).toHaveFocus();
  await user.tab();
  expect(view.contentDOM).toHaveFocus();
  act(() => view.dispatch({ selection: { anchor: 1, head: 3 } }));
  expect(reads).toEqual(['01.in:original']);

  rerender(pane('output'));
  expect(await screen.findByRole('textbox', { name: '01.out' })).toHaveTextContent('3');
  rerender(pane('input'));
  const resumed = screen.getByRole('textbox', { name: '01.in' });
  expect(resumed).toHaveTextContent('1 2');
  expect(EditorView.findFromDOM(resumed)?.state.selection.main).toMatchObject({
    anchor: 1,
    head: 3,
  });
  expect(reads).toEqual(['01.in:original', '01.out:original']);
  rerender(pane('input', 'latest'));
  const refreshed = await screen.findByRole('textbox', { name: '01.in' });
  expect(refreshed).toHaveTextContent('9');
  expect(EditorView.findFromDOM(refreshed)?.state.selection.main.head).toBe(0);
  expect(reads).toEqual(['01.in:original', '01.out:original', '01.in:latest']);
  unmount();
  await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0));
});
