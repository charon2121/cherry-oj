import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { ProblemPackageExportLink } from './problem-package-export-link';

it('keeps a keyboard accessible link to the saved package', async () => {
  render(<ProblemPackageExportLink title="求和" problemId="sum" />);
  const link = screen.getByRole('link', { name: '导出题包' });
  expect(link).toHaveAttribute('href', '/api/admin/problems/sum/package');
  await userEvent.tab();
  expect(link).toHaveFocus();
});

it('protects the opener when exporting in a new tab', () => {
  render(<ProblemPackageExportLink title="求和" problemId="sum" compact />);
  const link = screen.getByRole('link', { name: '导出「求和」的题包' });
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noreferrer');
});

it('makes it clear when the local edits are excluded', () => {
  render(<ProblemPackageExportLink title="求和" problemId="sum" hasUnsavedContent />);
  expect(screen.getByRole('link', { name: '导出已保存题包' })).toBeVisible();
});
