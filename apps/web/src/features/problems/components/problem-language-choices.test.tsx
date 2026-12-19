import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { problemLanguageOptions } from '../lib/problem-language-options';
import { ProblemLanguageChoices } from './problem-language-choices';

test('批量添加按剩余容量禁用选项，取消后不保留临时选择', async () => {
  const user = userEvent.setup();
  const add = vi.fn();
  const catalog = Array.from({ length: 33 }, (_, index) => ({
    id: 'lang' + index,
    displayName: '语言 ' + index,
    updatedAt: '2026-12-01',
    solutionPrefix: '',
  }));
  const saved = catalog
    .slice(0, 31)
    .map((item) => ({ ...item, starterCode: '', judgeTemplate: null }));
  const options = problemLanguageOptions({
    problem: { codeMode: 'ACM', allowedLanguages: saved },
    catalog,
    saved,
    drafts: saved,
    edited: {},
    validated: {},
  });
  render(
    <ProblemLanguageChoices
      sectionId="programs"
      options={options}
      currentId="lang1"
      checked={undefined}
      sharedCalibration={false}
      editable
      saving={false}
      catalogError={false}
      onSelect={vi.fn()}
      onAdd={add}
      onRemove={vi.fn()}
      pendingReferences={new Map()}
    />,
  );
  const open = screen.getByRole('button', { name: '添加语言' });
  await user.click(open);
  await user.click(await screen.findByRole('option', { name: '语言 31' }));
  expect(screen.getByRole('option', { name: '语言 32' })).toHaveAttribute('aria-disabled', 'true');
  await user.click(screen.getByRole('button', { name: '取消' }));
  expect(add).not.toHaveBeenCalled();
  await user.click(open);
  expect(await screen.findByRole('option', { name: '语言 31' })).toHaveAttribute(
    'aria-selected',
    'false',
  );
  await user.click(screen.getByRole('option', { name: '语言 32' }));
  await user.click(screen.getByRole('button', { name: '添加 1 门' }));
  expect(add).toHaveBeenCalledExactlyOnceWith(['lang32']);
});
