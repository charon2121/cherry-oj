import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { SubmissionData } from '@/generated/api';
import { verdictLabels } from '@/lib/verdict-labels';

import { SubmissionResult } from './submission-panel';
import { formatCpu, formatMemory, SubmissionVerdict } from './submission-result';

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

it('keeps compact results in sync with the full verdict vocabulary', () => {
  const { rerender } = render(<SubmissionVerdict compact value={submission} />);
  expect(screen.getByText('等待判题')).toBeVisible();
  rerender(<SubmissionVerdict compact value={{ ...submission, status: 'JUDGING' }} />);
  expect(screen.getByText('正在判题')).toBeVisible();
  for (const verdict of Object.keys(verdictLabels) as (keyof typeof verdictLabels)[]) {
    rerender(<SubmissionVerdict compact value={{ ...submission, status: 'DONE', verdict }} />);
    expect(screen.getByText(`${verdict} · ${verdictLabels[verdict]}`)).toBeVisible();
  }
});

it('keeps nonzero measurements visible below display precision', () => {
  expect(formatCpu(1)).toBe('<0.01 ms');
  expect(formatCpu(10_000)).toBe('0.01 ms');
  expect(formatMemory(1)).toBe('1 B');
  expect(formatMemory(1_024)).toBe('1 KiB');
  expect(formatMemory(1_048_576)).toBe('1 MiB');
});

it('distinguishes simultaneous results and keeps precise values and seconds available', () => {
  const previous: SubmissionData = {
    ...submission,
    status: 'DONE',
    verdict: 'WA',
    cpuNs: 19_587_100,
    memoryBytes: 4_603_904,
    createdAt: '2026-09-07T01:00:23Z',
  };
  render(
    <>
      <SubmissionResult
        language="C++"
        value={{ ...submission, id: '2', status: 'DONE', verdict: 'AC' }}
      />
      <SubmissionResult language="C++" historical value={previous} />
    </>,
  );
  expect(screen.getByRole('region', { name: '本次提交结果' })).toHaveTextContent('AC · 通过');
  const history = within(screen.getByRole('region', { name: '历史提交结果' }));
  expect(history.getByRole('status')).toHaveTextContent('WA · 答案错误');
  expect(history.getByText(/\d{2}:\d{2}:23$/)).toHaveAttribute('datetime', previous.createdAt);
  expect(history.getByText('CPU 19.59 ms')).toHaveAttribute('title', '19587100 ns');
  expect(history.getByText('内存 4.39 MiB')).toHaveAttribute('title', '4603904 B');
});

it('copies unwrapped diagnostics verbatim and can expand a result already open in history', async () => {
  const user = userEvent.setup();
  const message =
    'Main.cpp: In function main\nMain.cpp:13:23: error: expected ;\n13 | \treturn 1\n   | \t        ^';
  render(
    <SubmissionResult
      language="C++"
      alsoInHistory
      value={{ ...submission, status: 'DONE', verdict: 'CE', message }}
    />,
  );
  expect(screen.getByText('CE · 编译错误')).toBeVisible();
  const details = screen.getByRole('button', { name: '结果详情' });
  expect(details).toHaveAttribute('aria-expanded', 'false');
  await user.click(details);
  expect(details).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Main.cpp:13:23')).toBeVisible();
  expect(screen.getByText('expected ;')).toBeVisible();
  const output = screen.getByRole('region', { name: '编译器输出' });
  expect(output).toHaveAttribute('tabindex', '0');
  expect(output.textContent).toBe(message);
  await user.click(screen.getByRole('button', { name: '复制编译诊断' }));
  expect(await navigator.clipboard.readText()).toBe(message);
});
