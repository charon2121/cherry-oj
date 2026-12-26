import type { AgentEvent } from '@/generated/api';
import { ApiError, requestEvents } from '@/lib/api/api-client';

import { chatPath } from './agent-api';
import { eventSchema } from './schemas';

const maxFrameLength = 512 * 1024;
function checkLength(length: number) {
  if (length > maxFrameLength) throw new ApiError('实时事件过长。', { kind: 'contract' });
}

/** 分隔符和 UTF-8 字符都可能跨网络分片。只有完整事件才能影响界面。 */
export async function readEvents(
  stream: ReadableStream<Uint8Array>,
  id: string,
  accept: (event: AgentEvent) => void,
  onChunk?: () => void,
) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const reader = stream.getReader();
  let pending = '';
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      onChunk?.();
      pending += decoder.decode(next.value, { stream: true });
      for (;;) {
        const separator = /\r?\n\r?\n/.exec(pending);
        if (separator === null) break;
        checkLength(separator.index);
        const block = pending.slice(0, separator.index);
        pending = pending.slice(separator.index + separator[0].length);
        const data = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        const event = eventSchema.parse(JSON.parse(data) as unknown);
        if (event.conversationId !== id)
          throw new ApiError('实时事件与当前对话不一致。', { kind: 'contract' });
        accept(event);
      }
      checkLength(pending.length);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export type ConnectionState = 'live' | 'reconnecting' | 'blocked';

export function subscribeToChat(
  owner: string,
  id: string,
  cursor: () => number,
  accept: (event: AgentEvent) => void,
  status: (value: ConnectionState) => void,
) {
  const controller = new AbortController();
  const signal = controller.signal;
  let reconnect: number | undefined;
  let notice: number | undefined;
  let delay = 500;
  async function connect() {
    // 服务端每 15 秒发送心跳。页面不主动轮询，连续漏掉三次才重建连接。
    const request = new AbortController();
    const stop = () => request.abort();
    signal.addEventListener('abort', stop, { once: true });
    let idle: number | undefined;
    function heartbeat() {
      window.clearTimeout(idle);
      idle = window.setTimeout(stop, 45000);
    }
    heartbeat();
    try {
      const body = await requestEvents(
        `${chatPath(id)}/events?after=${cursor()}`,
        owner,
        request.signal,
      );
      if (signal.aborted) return;
      window.clearTimeout(notice);
      notice = undefined;
      status('live');
      await readEvents(
        body,
        id,
        (event) => {
          delay = 500;
          if (!signal.aborted) accept(event);
        },
        heartbeat,
      );
    } catch (error) {
      if (signal.aborted) return;
      if (
        error instanceof ApiError &&
        error.status !== undefined &&
        [401, 403, 404, 409].includes(error.status)
      ) {
        window.clearTimeout(notice);
        status('blocked');
        return;
      }
    } finally {
      signal.removeEventListener('abort', stop);
      window.clearTimeout(idle);
    }
    if (!signal.aborted) {
      notice ??= window.setTimeout(() => status('reconnecting'), 1200);
      reconnect = window.setTimeout(() => void connect(), delay);
      delay = Math.min(15000, delay * 2);
    }
  }
  void connect();
  return () => {
    controller.abort();
    window.clearTimeout(reconnect);
    window.clearTimeout(notice);
  };
}
