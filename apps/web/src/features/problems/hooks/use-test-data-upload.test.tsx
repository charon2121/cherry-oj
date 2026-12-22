import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { expect, test, vi } from 'vitest';

import { ApiError } from '@/lib/api/api-client';

import { replaceTestData } from '../api/problems-api';
import { useTestDataUpload } from './use-test-data-upload';

vi.mock('../api/problems-api');

function renderUpload(finish?: () => Promise<void>) {
  const client = new QueryClient();
  const refreshTestData = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const { result } = renderHook(() => useTestDataUpload('problem-id', refreshTestData, finish), {
    wrapper: ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { client, result, refreshTestData };
}

test('a superseded upload cannot clear the cancellation of its replacement', async () => {
  const replace = vi.mocked(replaceTestData).mockReset();
  replace.mockImplementation(
    (_adminId, _problemId, _file, _baseDigest, signal) =>
      new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new ApiError('取消', { kind: 'aborted' })));
      }),
  );
  const { client, result, refreshTestData } = renderUpload();

  act(() => result.current.startUpload(new File(['first'], 'first.zip'), null));
  await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  const [firstUpload] = client.getMutationCache().getAll();

  act(() => result.current.startUpload(new File(['second'], 'second.zip'), null));
  await waitFor(() => {
    expect(replace).toHaveBeenCalledTimes(2);
    expect(firstUpload?.state.status).toBe('error');
    expect(result.current.uploadMessage).toBe('正在上传并检查 ZIP…');
  });

  act(() => result.current.cancelUpload());
  await waitFor(() => {
    expect(result.current.isUploading).toBe(false);
    expect(result.current.uploadMessage).toBe('已停止等待上传结果。请核对当前测试数据。');
  });
  expect(refreshTestData).toHaveBeenCalledOnce();
});

test('a lost upload response refreshes the current test data', async () => {
  vi.mocked(replaceTestData)
    .mockReset()
    .mockRejectedValue(new ApiError('连接中断。', { kind: 'network' }));
  const { result, refreshTestData } = renderUpload();

  act(() => result.current.startUpload(new File(['data'], 'data.zip'), null));

  await waitFor(() => {
    expect(result.current.uploadMessage).toBe('连接中断。 请核对当前测试数据。');
    expect(refreshTestData).toHaveBeenCalledOnce();
  });
});

test('取消后即使 ZIP 成功回包，也只能刷新，不能继续写入限制', async () => {
  const finish = vi.fn<() => Promise<void>>();
  const replace = vi.mocked(replaceTestData).mockReset();
  replace.mockImplementation(
    (_adminId, _id, _file, _baseDigest, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener('abort', () =>
          resolve({
            digest: 'b'.repeat(64),
            testcaseCount: 1,
            totalBytes: 2,
            updatedAt: '2026-11-01T00:00:00Z',
            manifest: { testcaseCount: 1, totalBytes: 2, files: [] },
          }),
        );
      }),
  );
  const { result, refreshTestData } = renderUpload(finish);
  act(() => result.current.startUpload(new File(['data'], 'data.zip'), 'a'.repeat(64)));
  await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  act(() => result.current.cancelUpload());
  await waitFor(() => expect(result.current.isUploading).toBe(false));
  expect(finish).not.toHaveBeenCalled();
  expect(refreshTestData).toHaveBeenCalledOnce();
  expect(result.current.uploadMessage).toContain('上传已完成');
});
