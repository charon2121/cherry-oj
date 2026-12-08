import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { ProblemPackageImportDialog } from './problem-package-import-dialog';

test('checks the original file and retains the source and submission key when retrying', async () => {
  const user = userEvent.setup();
  const preview = vi.fn().mockResolvedValue({
    title: '两数之和',
    slug: 'sum',
    languageIds: ['cpp'],
    sampleCount: 1,
    testcaseCount: 2,
    warnings: [],
  });
  const restore = vi.fn().mockRejectedValueOnce(new Error('连接中断')).mockResolvedValue(undefined);
  render(<ProblemPackageImportDialog preview={preview} restore={restore} />);
  await user.click(screen.getByRole('button', { name: '导入题包' }));
  const file = new File(['{"n":9223372036854775807}'], 'sum.cherry-problem.json', {
    type: 'application/json',
  });
  await user.upload(screen.getByLabelText('题包文件'), file);
  await user.click(screen.getByRole('button', { name: '检查题包' }));
  expect(preview.mock.calls[0]?.[0]).toBe(file);
  expect(await screen.findByText('两数之和')).toBeVisible();
  const slug = screen.getByRole('textbox', { name: '新题目标识' });
  await user.clear(slug);
  await user.type(slug, 'sum-copy');
  const submit = screen.getByRole('button', { name: '导入为私有题目' });
  await user.click(submit);
  expect(await screen.findByText('连接中断')).toBeVisible();
  await user.click(submit);
  expect(restore.mock.calls[0]).toEqual([file, 'sum-copy', expect.any(String)]);
  expect(restore.mock.calls[1]).toEqual(restore.mock.calls[0]);
});
