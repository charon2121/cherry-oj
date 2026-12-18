import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { type DraftTestcase, emptyTestDataFile } from '../lib/test-data-draft';
import { TestDataCaseList, TestDataCasePicker } from './test-data-case-picker';

test('editing, renaming and switching keep both test case pickers in sync', async () => {
  const user = userEvent.setup();
  const onChoose = vi.fn();
  const first: DraftTestcase = {
    key: 'saved:01',
    name: '01',
    source: { name: '01', inputBytes: 0, outputBytes: 0 },
  };
  const second: DraftTestcase = { key: 'new:1', name: '02' };
  const picker = (item: DraftTestcase, selectedKey = first.key) => {
    const props = {
      testcases: [item, second],
      selectedKey,
      canEdit: true,
      onChoose,
      onRename: vi.fn(),
      onRemove: vi.fn(),
    };
    return (
      <>
        <TestDataCasePicker {...props} />
        <TestDataCaseList {...props} filter="" onFilterChange={vi.fn()} />
      </>
    );
  };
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

test('the narrow picker searches long lists by name and leaves the file list filter intact', async () => {
  const user = userEvent.setup();
  const onChoose = vi.fn();
  const onFilterChange = vi.fn();
  const testcases = Array.from({ length: 12 }, (_, index) => ({
    key: `new:${index}`,
    name: `case-${index + 1}`,
  }));
  const props = {
    testcases,
    selectedKey: 'new:0',
    canEdit: true,
    onChoose,
    onRename: vi.fn(),
    onRemove: vi.fn(),
  };
  render(
    <>
      <TestDataCasePicker {...props} />
      <TestDataCaseList {...props} filter="case-1" onFilterChange={onFilterChange} />
    </>,
  );

  await user.click(screen.getByRole('button', { name: /测试点$/ }));
  const search = await screen.findByRole('searchbox', { name: '筛选测试点' });
  await user.type(search, 'other');
  expect(await screen.findByText('未找到匹配的测试点')).toBeVisible();
  await user.clear(search);
  await user.type(search, 'n');
  expect(await screen.findByText('未找到匹配的测试点')).toBeVisible();
  await user.clear(search);
  await user.type(search, 'CASE-9.OUT');
  await user.click(await screen.findByRole('option', { name: 'case-9' }));
  expect(onChoose).toHaveBeenCalledWith('new:8');
  expect(onFilterChange).not.toHaveBeenCalled();
});
