import type { EditTestDataRequest, TestData } from '@/generated/api';
import { ApiError, requestBytes, requestJson } from '@/lib/api/api-client';
import { withCsrf } from '@/lib/api/csrf';

import type { LimitReview } from '../lib/test-data-limits';
import { testDataSchema } from './problems-api';
import { testDataConfirmation } from './test-data-limits';

export const TEST_DATA_EDIT_FILE_MAX_BYTES = 512 * 1024;
export const TEST_DATA_EDIT_REQUEST_MAX_BYTES = 2 * 1024 * 1024;

export const testDataFileKey = (problemId: string, digest: string | null, fileName: string) =>
  ['test-data-file', problemId, digest, fileName] as const;

const testDataPath = (problemId: string) =>
  `/api/admin/problems/${encodeURIComponent(problemId)}/test-data` as const;

export function testDataFileUrl(problemId: string, fileName: string, digest: string) {
  return `${testDataPath(problemId)}/files/${encodeURIComponent(fileName)}?digest=${encodeURIComponent(digest)}` as const;
}

export function getTestDataFile(
  problemId: string,
  fileName: string,
  digest: string,
  signal?: AbortSignal,
) {
  return requestBytes(
    testDataFileUrl(problemId, fileName, digest),
    TEST_DATA_EDIT_FILE_MAX_BYTES,
    signal,
  );
}

export async function editTestData(
  expectedUserId: string,
  problemId: string,
  request: EditTestDataRequest,
  review?: LimitReview,
): Promise<TestData> {
  if (
    new TextEncoder().encode(JSON.stringify(request)).byteLength > TEST_DATA_EDIT_REQUEST_MAX_BYTES
  ) {
    throw new ApiError('本次改动超过 2 MiB 的保存上限，请减少改动或改用 ZIP 导入。', {
      kind: 'contract',
    });
  }
  return withCsrf(
    async (csrfToken) =>
      (
        await requestJson(testDataPath(problemId), testDataSchema, {
          ...testDataConfirmation(problemId, review, request.baseDigest),
          method: 'PATCH',
          body: request,
          expectedUserId,
          csrfToken,
        })
      ).data,
  );
}
