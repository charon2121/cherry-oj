import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import type { SubmissionData } from '@/generated/api';

import { SubmissionResult } from './submission-panel';

const submission: SubmissionData = {
  id: '273d4d76-103e-4978-a592-dd05ba776781',
  problemId: '5f16b8c1-9c31-4d46-a2aa-9ba02cf65772',
  problemTitle: '两数之和',
  languageId: 'cpp',
  createdAt: '2026-09-07T01:00:00Z',
  status: 'PENDING',
};

it('distinguishes queued, judged and passed counts without disclosing hidden outputs', () => {
  const result = (patch: Partial<SubmissionData>) => (
    <SubmissionResult language="C++" value={{ ...submission, ...patch }} />
  );
  const { rerender } = render(result({}));
  expect(screen.getByRole('status')).toHaveTextContent('等待判题');
  expect(screen.getByRole('progressbar', { name: '判题进度' })).not.toHaveAttribute(
    'aria-valuenow',
  );

  rerender(
    result({
      status: 'JUDGING',
      executedTestcaseCount: 3,
      passedTestcaseCount: 2,
      testcaseCount: 5,
    }),
  );
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
  expect(screen.getByRole('status')).toHaveTextContent('正在判题 3 / 5');
  expect(screen.getByRole('status')).toHaveTextContent('通过 2 / 5');

  rerender(
    result({
      status: 'DONE',
      verdict: 'WA',
      message: 'hidden test output',
      cpuNs: 0,
      memoryBytes: 0,
    }),
  );
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('WA · 答案错误');
  expect(screen.queryByText('hidden test output')).not.toBeInTheDocument();
  expect(screen.getByText('CPU 0 ms')).toBeVisible();
  expect(screen.getByText('内存 0 KiB')).toBeVisible();
  expect(screen.getByText('C++')).toBeVisible();
  expect(screen.getByText('#ba776781')).toHaveAttribute('title', submission.id);
});

it.each(['CE', 'SE'] as const)('renders %s diagnostics as plain text', (verdict) => {
  const message = '<strong>error</strong>';
  render(
    <SubmissionResult language="C++" value={{ ...submission, status: 'DONE', verdict, message }} />,
  );
  expect(screen.getByText(message)).toBeVisible();
});
