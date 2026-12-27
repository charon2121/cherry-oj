import type { z } from 'zod';

import type { ApiMeta, ApiProblem, EditTestDataData, ReplaceTestDataData } from '@/generated/api';

import { apiProblemSchema, apiSuccessSchema, requestIdSchema } from './api-schemas';

export type ApiPath = '/api' | `/api/${string}`;
export type ApiErrorKind = 'http' | 'network' | 'timeout' | 'aborted' | 'contract';
export type ApiHttpMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

export type ApiSuccess<T> = {
  data: T;
  meta: ApiMeta;
};

export type ApiJsonResponse<T> = ApiSuccess<T> & {
  status: number;
  location: string | undefined;
};

type ApiErrorOptions = {
  kind: ApiErrorKind;
  status?: number;
  code?: string;
  requestId?: string;
  problem?: ApiProblem;
  retryAfterNs?: bigint;
};

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly requestId: string | undefined;
  readonly problem: ApiProblem | undefined;
  readonly retryAfterNs: bigint | undefined;

  constructor(message: string, options: ApiErrorOptions) {
    super(message);
    this.name = 'ApiError';
    this.kind = options.kind;
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId;
    this.problem = options.problem;
    this.retryAfterNs = options.retryAfterNs;
  }
}

type TestDataHeaders =
  | Required<Pick<EditTestDataData['headers'], 'X-Test-Data-Base' | 'X-Reuse-Limits'>>
  | Required<Pick<ReplaceTestDataData['headers'], 'X-Test-Data-Base'>>;

export type ApiRequestOptions = {
  testDataHeaders?: TestDataHeaders;
  method?: ApiHttpMethod;
  body?: object;
  /** 已编码的 JSON 保留文件字节和整数原文。 */
  rawJson?: Blob;
  preserveIntegers?: boolean;
  signal?: AbortSignal;
  csrfToken?: string;
  idempotencyKey?: string;
  expectedUserId?: string;
};

function errorOptions(response: Response): Pick<ApiErrorOptions, 'status'> {
  return { status: response.status };
}

function contractError(message: string, response?: Response) {
  return new ApiError(message, {
    kind: 'contract',
    ...(response ? errorOptions(response) : {}),
  });
}

function mediaType(response: Response) {
  return response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
}

function retryAfterNs(response: Response) {
  const value = response.headers.get('retry-after')?.trim();
  if (value === undefined || value.length === 0) {
    return undefined;
  }
  if (/^\d+$/.test(value)) {
    return BigInt(value) * 1_000_000_000n;
  }

  const retryAtMs = Date.parse(value);
  if (Number.isNaN(retryAtMs)) {
    return undefined;
  }
  return BigInt(Math.max(0, retryAtMs - Date.now())) * 1_000_000n;
}

function requireRequestId(response: Response) {
  const result = requestIdSchema.safeParse(response.headers.get('x-request-id'));
  if (!result.success) {
    throw contractError('服务端响应缺少有效的 X-Request-Id。', response);
  }
  return result.data;
}

async function readJson(response: Response, expectedMediaType: string, preserveIntegers = false) {
  if (mediaType(response) !== expectedMediaType) {
    throw contractError(`服务端返回了不受支持的媒体类型，应为 ${expectedMediaType}。`, response);
  }

  try {
    if (preserveIntegers) {
      const raw = JSON as typeof JSON & { rawJSON?: (source: string) => unknown };
      return JSON.parse(
        await response.text(),
        (_key: string, value: unknown, context?: { source?: string }) => {
          if (typeof value !== 'number' || Number.isSafeInteger(value)) return value;
          if (!context?.source || !raw.rawJSON) {
            throw contractError(
              '当前浏览器无法精确读取这组 64 位整数，请更新浏览器后重试。',
              response,
            );
          }
          return raw.rawJSON(context.source);
        },
      ) as unknown;
    }
    return (await response.json()) as unknown;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw contractError('服务端返回了无法解析的 JSON。', response);
  }
}

function exceptionName(value: unknown) {
  if (typeof value !== 'object' || value === null || !('name' in value)) {
    return undefined;
  }
  return typeof value.name === 'string' ? value.name : undefined;
}

function failureKind(error: unknown, signal?: AbortSignal): 'aborted' | 'network' | 'timeout' {
  const reason = signal?.reason as unknown;
  if (exceptionName(error) === 'TimeoutError' || exceptionName(reason) === 'TimeoutError') {
    return 'timeout';
  }
  if (signal?.aborted || exceptionName(error) === 'AbortError') {
    return 'aborted';
  }
  return 'network';
}

function failureMessage(kind: 'aborted' | 'network' | 'timeout') {
  switch (kind) {
    case 'aborted':
      return '请求已取消。';
    case 'timeout':
      return '请求超时。';
    case 'network':
      return '无法连接服务器。';
  }
}

async function send(
  path: ApiPath,
  options: ApiRequestOptions,
  accept = 'application/json, application/problem+json',
) {
  const headers = new Headers({ ...options.testDataHeaders, Accept: accept });
  let body: string | Blob | FormData | undefined;

  if (options.rawJson !== undefined) {
    if (options.body !== undefined) throw contractError('JSON 请求包含两份正文。');
    body = options.rawJson;
    headers.set('Content-Type', 'application/json');
  } else if (options.body instanceof Blob) {
    body = options.body;
    headers.set('Content-Type', body.type || 'application/octet-stream');
  } else if (options.body instanceof FormData) {
    // 浏览器负责生成 multipart 边界，不能设置 JSON 的 Content-Type。
    body = options.body;
  } else if (options.body !== undefined) {
    if (options.body === null || Array.isArray(options.body)) {
      throw contractError('JSON 请求 body 必须是 object。');
    }
    try {
      body = JSON.stringify(options.body);
    } catch {
      throw contractError('请求 body 无法序列化为 JSON object。');
    }
    if (body === undefined || !body.trimStart().startsWith('{')) {
      throw contractError('请求 body 无法序列化为 JSON object。');
    }
    headers.set('Content-Type', 'application/json');
  }
  if (options.csrfToken !== undefined) {
    headers.set('X-CSRF-Token', options.csrfToken);
  }
  if (options.idempotencyKey !== undefined) {
    headers.set('Idempotency-Key', options.idempotencyKey);
  }

  if (options.expectedUserId !== undefined) {
    headers.set('X-Expected-User-Id', options.expectedUserId);
  }
  try {
    return await fetch(path, {
      credentials: 'include',
      headers,
      method: options.method ?? 'GET',
      ...(body === undefined ? {} : { body }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    const kind = failureKind(error, options.signal);
    throw new ApiError(failureMessage(kind), { kind });
  }
}

async function throwProblem(response: Response): Promise<never> {
  const requestId = requireRequestId(response);
  const body = await readJson(response, 'application/problem+json');
  const result = apiProblemSchema.safeParse(body);

  if (!result.success) {
    throw contractError('服务端错误响应不符合 ApiProblem 契约。', response);
  }
  if (result.data.status !== response.status) {
    throw contractError('服务端错误响应的 HTTP status 与 body.status 不一致。', response);
  }
  if (result.data.meta.requestId !== requestId) {
    throw contractError('服务端错误响应的 header 与 body request ID 不一致。', response);
  }

  const problem = result.data as ApiProblem;
  const retryDelayNs = retryAfterNs(response);
  throw new ApiError(problem.detail ?? problem.title, {
    kind: 'http',
    status: response.status,
    code: problem.code,
    requestId,
    problem,
    ...(retryDelayNs === undefined ? {} : { retryAfterNs: retryDelayNs }),
  });
}

export async function requestJson<T>(
  path: ApiPath,
  dataSchema: z.ZodType<T>,
  options: ApiRequestOptions = {},
): Promise<ApiJsonResponse<T>> {
  const response = await send(path, options);
  if (!response.ok) {
    return throwProblem(response);
  }
  if (response.status === 204) {
    throw contractError('JSON 请求收到了无响应体的 204。', response);
  }

  const requestId = requireRequestId(response);
  const body = await readJson(response, 'application/json', options.preserveIntegers);
  const result = apiSuccessSchema(dataSchema).safeParse(body);
  if (!result.success) {
    throw contractError('服务端成功响应不符合 ApiSuccess 契约。', response);
  }
  if (result.data.meta.requestId !== requestId) {
    throw contractError('服务端成功响应的 header 与 body request ID 不一致。', response);
  }

  const location = response.headers.get('location') ?? undefined;
  if ((response.status === 201 || response.status === 202) && location === undefined) {
    throw contractError('201/202 响应必须提供 Location。', response);
  }

  return {
    ...(result.data as ApiSuccess<T>),
    status: response.status,
    location,
  };
}

export async function requestVoid(
  path: ApiPath,
  options: ApiRequestOptions = {},
): Promise<ApiMeta> {
  const response = await send(path, options);
  if (!response.ok) {
    return throwProblem(response);
  }
  if (response.status !== 204) {
    throw contractError('无响应体请求必须返回 204。', response);
  }

  return { requestId: requireRequestId(response) };
}

/** SSE 也走同一套会话、账号和失败响应检查。原生 EventSource 无法带上预期账号头。 */
export async function requestEvents(path: ApiPath, expectedUserId: string, signal: AbortSignal) {
  const response = await send(
    path,
    { expectedUserId, signal },
    'text/event-stream, application/problem+json',
  );
  if (!response.ok) return throwProblem(response);
  requireRequestId(response);
  if (
    response.status !== 200 ||
    mediaType(response) !== 'text/event-stream' ||
    response.body === null
  ) {
    void response.body?.cancel().catch(() => undefined);
    throw contractError('实时消息格式无效。', response);
  }
  return response.body;
}

/** 在线浏览只读取有明确上限的文件，下载由浏览器直接流式处理。 */
export async function requestBytes(
  path: ApiPath,
  maxBytes: number,
  signal?: AbortSignal,
  file?: { expectedUserId: string; mediaType: 'image/png' },
) {
  const expected = file?.mediaType ?? 'application/octet-stream';
  const response = await send(
    path,
    { ...(signal ? { signal } : {}), ...(file ? { expectedUserId: file.expectedUserId } : {}) },
    `${expected}, application/problem+json`,
  );
  if (!response.ok) return throwProblem(response);
  requireRequestId(response);
  const length = response.headers.get('content-length');
  const size = length !== null && /^\d+$/.test(length) ? Number(length) : Number.NaN;
  if (
    response.status !== 200 ||
    mediaType(response) !== expected ||
    (file && size < 1) ||
    !Number.isSafeInteger(size) ||
    size > maxBytes
  ) {
    void response.body?.cancel().catch(() => undefined);
    throw contractError('文件响应无效或超出大小上限。', response);
  }

  const bytes = new Uint8Array(size);
  const reader = response.body?.getReader();
  let offset = 0;
  if (reader) {
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (chunk.value.byteLength > bytes.byteLength - offset) {
          void reader.cancel().catch(() => undefined);
          throw contractError('文件字节数与响应声明的长度不一致。', response);
        }
        bytes.set(chunk.value, offset);
        offset += chunk.value.byteLength;
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const kind = failureKind(error, signal);
      throw new ApiError(failureMessage(kind), { kind });
    } finally {
      reader.releaseLock();
    }
  }
  if (offset !== size) throw contractError('文件字节数与响应声明的长度不一致。', response);
  return bytes;
}

export async function requestMultipart<T>(
  path: ApiPath,
  formData: FormData,
  dataSchema: z.ZodType<T>,
  options: Pick<
    ApiRequestOptions,
    'csrfToken' | 'expectedUserId' | 'signal' | 'testDataHeaders'
  > & {
    method?: 'POST' | 'PUT';
  } = {},
): Promise<ApiJsonResponse<T>> {
  return requestJson(path, dataSchema, {
    ...options,
    method: options.method ?? 'POST',
    body: formData,
  });
}
