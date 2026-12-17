import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createRef } from 'react';
import { expect, test } from 'vitest';

import { authKeys } from '@/features/auth/api/session-query';
import type { ProblemDetail } from '@/generated/api';
import { ThemeProvider } from '@/lib/theme';
import { server } from '@/test/mocks/server';

import { CustomRunWorkbench } from './custom-run-workbench';
import { useRunInputs } from './use-run-inputs';

const userId = 'd0e35399-6487-4ac8-8138-8d5bd60eb003';
const problem: ProblemDetail = {
  problemId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772',
  slug: 'sum',
  title: '求和',
  codeMode: 'ACM',
  difficulty: 'EASY',
  tags: [],
  statementMarkdown: '求和',
  inputDescriptionMarkdown: '两个整数',
  outputDescriptionMarkdown: '和',
  hintMarkdown: null,
  constraintsMarkdown: null,
  allowedLanguages: [{ id: 'cpp', displayName: 'C++', starterCode: '' }],
  samples: [
    { ordinal: 1, input: '1 2', output: '3', explanationMarkdown: null },
    { ordinal: 2, input: '2 3', output: '5', explanationMarkdown: null },
  ],
};

function success(data: object) {
  const requestId = 'req_01K37XZ3MFXBK92WMG67G4XFN0';
  return HttpResponse.json(
    { data, meta: { requestId } },
    { headers: { 'X-Request-Id': requestId } },
  );
}

test('keyboard selection is reversible and the shortcut runs only the chosen sample', async () => {
  const client = new QueryClient();
  client.setQueryData(authKeys.session(), {
    authenticated: true,
    user: { id: userId, status: 'ACTIVE', passwordChangeRequired: false },
  });
  const requests: unknown[] = [];
  server.use(
    http.get('/api/auth/csrf', () =>
      success({ token: 'test-csrf-token-0123456789', headerName: 'X-CSRF-Token' }),
    ),
    http.post('/api/custom-runs', async ({ request }) => {
      requests.push(await request.json());
      return success({
        problemId: problem.problemId,
        languageId: 'cpp',
        status: 'COMPLETED',
        cpuNs: 1000000,
        memoryBytes: 4096,
        stdout: { text: '5', capturedBytes: 1, truncated: false },
        stderr: { text: '', capturedBytes: 0, truncated: false },
        effectiveLimits: { cpuNs: 1000000000, memoryBytes: 268435456, clockNs: 3000000000 },
      });
    }),
  );
  const user = userEvent.setup();
  const pane = createRef<HTMLDivElement>();
  function Workbench() {
    return (
      <CustomRunWorkbench
        inputs={useRunInputs(problem)}
        shortcutScope={pane}
        userId={userId}
        problem={problem}
        source="int main() {}"
        disabled={false}
        showSubmissionFirst={() => false}
        renderSubmission={({ runControl, renderResults }) => renderResults(null, runControl, null)}
      />
    );
  }
  render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <div ref={pane}>
          <Workbench />
        </div>
      </ThemeProvider>
    </QueryClientProvider>,
  );
  const scope = screen.getByRole('button', { name: /^运行范围/ });
  scope.focus();
  await user.keyboard('{Enter}{ArrowDown}{Escape}');
  await waitFor(() => expect(scope).toHaveFocus());
  expect(scope).toHaveTextContent('全部样例 (2)');
  await user.keyboard('{Enter}{ArrowDown}{ArrowDown}');
  expect(screen.getByRole('menuitemradio', { name: '仅样例 2' })).toHaveFocus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(scope).toHaveFocus());
  expect(scope).toHaveTextContent('仅样例 2');
  expect(requests).toHaveLength(0);
  await user.keyboard('{Control>}{Enter}{/Control}');
  expect(await screen.findByText('样例 2 · 通过')).toBeInTheDocument();
  expect(requests).toEqual([
    { problemId: problem.problemId, languageId: 'cpp', source: 'int main() {}', inputText: '2 3' },
  ]);
  const disclosure = screen.getByRole('button', { name: '本次运行的输入' });
  expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  disclosure.focus();
  await user.keyboard('{Enter}');
  expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByRole('textbox', { name: '输入' })).toHaveTextContent('2 3');
  await user.keyboard(' ');
  expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  client.clear();
});
