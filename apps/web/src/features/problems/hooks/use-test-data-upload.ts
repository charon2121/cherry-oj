import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { useAdminId } from '@/features/auth/lib/admin-id';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { replaceTestData } from '../api/problems-api';
import type { LimitReview } from '../lib/test-data-limits';
import type { TestDataLimits } from './use-test-data-limits';

export function useTestDataUpload(
  problemId: string,
  refreshTestData: () => Promise<void>,
  finish: TestDataLimits['finish'] = refreshTestData,
) {
  const expectedUserId = useAdminId();
  const activeUpload = useRef<AbortController | undefined>(undefined);
  const [uploadMessage, setUploadMessage] = useState<string>();

  useEffect(
    () => () => {
      activeUpload.current?.abort();
      activeUpload.current = undefined;
    },
    [],
  );

  const upload = useMutation({
    mutationFn: ({
      file,
      baseDigest,
      controller,
      review,
    }: {
      file: File;
      baseDigest: string | null;
      review: LimitReview | undefined;
      controller: AbortController;
    }) => replaceTestData(expectedUserId, problemId, file, baseDigest, controller.signal, review),
    onSuccess: async (uploaded, { controller, baseDigest, review }) => {
      if (activeUpload.current === controller) {
        activeUpload.current = undefined;
        if (controller.signal.aborted) {
          setUploadMessage('上传已完成。请核对测试数据和运行限制。');
          return refreshTestData();
        }
        const summary = `已导入测试数据，共 ${uploaded.testcaseCount} 组。`;
        setUploadMessage(
          uploaded.digest === baseDigest ? `${summary}内容与原测试数据一致。` : summary,
        );
        return finish(uploaded, review);
      }
      await refreshTestData();
    },
    onError: async (error, { controller }) => {
      if (activeUpload.current !== controller) return;
      activeUpload.current = undefined;
      if (error instanceof ApiError && error.kind === 'aborted') {
        setUploadMessage('已停止等待上传结果。请核对当前测试数据。');
        await refreshTestData();
        return;
      }
      const message = apiErrorMessage(error, '上传失败。');
      if (error instanceof ApiError && error.status === 409 && error.code !== 'SESSION_CHANGED') {
        setUploadMessage(`${message} 请核对当前数据和限制后重新选择 ZIP。`);
        await refreshTestData();
      } else if (
        error instanceof ApiError &&
        (error.kind !== 'http' || (error.status ?? 500) >= 500)
      ) {
        setUploadMessage(`${message} 请核对当前测试数据。`);
        await refreshTestData();
      } else {
        setUploadMessage(message);
      }
    },
  });

  function startUpload(file: File, baseDigest: string | null, review?: LimitReview) {
    activeUpload.current?.abort();
    const controller = new AbortController();
    activeUpload.current = controller;
    setUploadMessage('正在上传并检查 ZIP…');
    upload.mutate({ file, baseDigest, controller, review });
  }

  function cancelUpload() {
    activeUpload.current?.abort();
  }

  return {
    isUploading: upload.isPending,
    uploadedDigest: upload.isSuccess ? upload.data.digest : undefined,
    replaced:
      upload.isSuccess &&
      !upload.variables.controller.signal.aborted &&
      !upload.variables.review &&
      upload.variables.baseDigest !== null &&
      upload.variables.baseDigest !== upload.data.digest,
    uploadMessage,
    startUpload,
    cancelUpload,
  };
}
