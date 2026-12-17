import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { type DraftTestcase, emptyTestDataFile } from '../lib/test-data-draft';
import { TestDataCasePicker } from './test-data-case-picker';

test('editing, renaming and switching keep both test case pickers in sync', async () => {
  const user = userEvent.setup();
  const onChoose = vi.fn();
  const first: DraftTestcase = {
    key: 'saved:01',
    name: '01',
    source: { name: '01', inputBytes: 0, outputBytes: 0 },
  };
  const second: DraftTestcase = { key: 'new:1', name: '02' };
  const picker = (item: DraftTestcase, selectedKey = first.key) => (
    <TestDataCasePicker
      testcases={[item, second]}
      selectedKey={selectedKey}
      canEdit
      filter=""
      onFilterChange={vi.fn()}
      onChoose={onChoose}
      onRename={vi.fn()}
      onRemove={vi.fn()}
    />
  );
  const { rerender } = render(picker(first));
  const list = within(screen.getByRole('complementary', { name: '测试点列表' }));
  const select = screen.getByRole('button', { name: /测试点$/ });
  expect(select).toHaveTextContent('01');
  expect(list.getByRole('button', { name: '01', pressed: true })).toBeVisible();
  rerender(picker({ ...first, input: { original: emptyTestDataFile, text: '1' } }));
  expect(list.getByRole('button', { name: '01，已修改', pressed: true })).toBeVisible();
  const renamed = { ...first, name: 'renamed' };
  rerender(picker(renamed));
  expect(select).toHaveTextContent('renamed');
  await user.click(list.getByRole('button', { name: '02，已修改' }));
  expect(onChoose).toHaveBeenCalledWith(second.key);
  rerender(picker(renamed, second.key));
  expect(select).toHaveTextContent('02');
  expect(list.getByRole('button', { name: '02，已修改', pressed: true })).toBeVisible();
});
