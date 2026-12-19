import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { TestData } from '@/generated/api';

import { TestDataArchivePanel } from './test-data-archive-panel';

const saved: TestData = {
  digest: 'a'.repeat(64),
  testcaseCount: 1,
  totalBytes: 2,
  updatedAt: '2026-11-01T00:00:00Z',
  manifest: {
    testcaseCount: 1,
    totalBytes: 2,
    files: [
      { name: '01.in', sizeBytes: 1, sha256: 'b'.repeat(64) },
      { name: '01.out', sizeBytes: 1, sha256: 'c'.repeat(64) },
    ],
  },
};

test('ZIP drop rejects mixed files and lets the user retry with a single archive', () => {
  const upload = vi.fn();
  render(
    <TestDataArchivePanel
      chooseRef={null}
      testData={null}
      imported={false}
      isPublic={false}
      blockedReason={undefined}
      isUploading={false}
      uploadMessage={undefined}
      onUpload={upload}
      onCancelUpload={vi.fn()}
    />,
  );
  const target = screen.getByRole('region', { name: 'ZIP 拖放区' });
  const archive = new File(['archive'], 'data.ZIP');
  const testcase = new File(['1'], '01.in');
  for (const files of [[archive, testcase], [testcase]]) {
    fireEvent.drop(target, { dataTransfer: { files } });
    expect(screen.getByRole('alert')).toHaveTextContent('请一次仅选择一份 ZIP 文件。');
    expect(upload).not.toHaveBeenCalled();
  }
  fireEvent.drop(target, { dataTransfer: { files: [archive] } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(upload).toHaveBeenCalledExactlyOnceWith(archive);
});

test('reviewing a digest keeps the next ZIP import closed until explicitly requested', async () => {
  const user = userEvent.setup();
  const upload = vi.fn();
  render(
    <TestDataArchivePanel
      chooseRef={null}
      testData={saved}
      imported
      isPublic={false}
      blockedReason={undefined}
      isUploading={false}
      uploadMessage="已导入测试数据，共 1 组。"
      onUpload={upload}
      onCancelUpload={vi.fn()}
    />,
  );
  const digest = screen.getByRole('button', { name: '数据指纹' });
  const again = screen.getByRole('button', { name: '再次导入 ZIP' });
  await user.tab();
  expect(digest).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByText(saved.digest)).toBeVisible();
  expect(again).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('button', { name: '选择 ZIP' })).toBeNull();
  await user.tab();
  expect(again).toHaveFocus();
  await user.keyboard(' ');
  await user.tab();
  expect(screen.getByRole('button', { name: '选择 ZIP' })).toHaveFocus();
  expect(screen.getByText(saved.digest)).toBeVisible();
  expect(upload).not.toHaveBeenCalled();
});

test('ZIP upload has indeterminate progress, allows cancellation and permits retry after failure', async () => {
  const user = userEvent.setup();
  const cancel = vi.fn();
  const upload = vi.fn();
  const panel = (pending: boolean) => (
    <TestDataArchivePanel
      chooseRef={null}
      testData={null}
      imported={false}
      isPublic={false}
      blockedReason={undefined}
      isUploading={pending}
      uploadMessage={pending ? '正在上传并检查 ZIP…' : '上传失败。'}
      onUpload={upload}
      onCancelUpload={cancel}
    />
  );
  const { rerender } = render(panel(true));
  const progress = screen.getByRole('progressbar', { name: '测试数据正在上传并检查' });
  expect(progress).not.toHaveAttribute('aria-valuenow');
  expect(screen.getByRole('button', { name: '选择 ZIP' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: '取消上传' }));
  expect(cancel).toHaveBeenCalledOnce();
  rerender(panel(false));
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('上传失败。');
  expect(screen.getByRole('button', { name: '选择 ZIP' })).toBeEnabled();
  const file = new File(['archive'], 'data.zip', { type: 'application/zip' });
  await user.upload(screen.getByLabelText('测试数据 ZIP'), file);
  expect(upload).toHaveBeenCalledWith(file);
});
