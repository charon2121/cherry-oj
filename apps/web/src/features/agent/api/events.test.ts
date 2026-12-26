import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentDetail, AgentEvent } from '@/generated/api';
import * as api from '@/lib/api/api-client';

import { mergeHistory, prependHistory } from './agent-api';
import { readEvents, subscribeToChat } from './events';

const id = '78b94c97-519e-4a58-ae11-44d94771a287';
const run = '966ba351-9aa1-4264-b4bb-075efe6af1ca';
const time = '2026-12-01T00:00:00Z';
const change = {
  conversationId: id,
  revision: 2,
  runId: null,
  type: 'CHANGE',
  text: null,
} as const;
const delta = { ...change, type: 'DELTA', runId: run, text: '进行中 🍒' } as const;

function streamOf(data: string, split = false) {
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      const bytes = new TextEncoder().encode(data);
      if (split) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      } else controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe('对话事件', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('能跨字节解析多行事件，忽略注释和断线前未完成的事件', async () => {
    const frames = [
      ': connected',
      '',
      'data: ' + JSON.stringify(delta),
      '',
      ': alive',
      '',
      'data: {',
      'data: ' + JSON.stringify(change).slice(1),
      '',
      'data: ' + JSON.stringify(change),
    ].join('\r\n');
    const events: AgentEvent[] = [];
    await readEvents(streamOf(frames, true), id, (event) => events.push(event));
    expect(events).toEqual([delta, change]);
  });

  it.each([
    { ...change, conversationId: run },
    { ...change, type: 'UNKNOWN' },
    { ...change, text: '冒充状态' },
    { ...delta, runId: null },
    { ...delta, text: 'x'.repeat(512 * 1024) },
  ])('拒绝错误对话、错误状态和过长的事件 %#', async (event) => {
    const accept = vi.fn();
    await expect(
      readEvents(streamOf('data:' + JSON.stringify(event) + '\n\n'), id, accept),
    ).rejects.toThrow();
    expect(accept).not.toHaveBeenCalled();
  });

  it('漏掉心跳时按最后落地的版本重连，离开页面后不再重连', async () => {
    vi.useFakeTimers();
    const request = vi.spyOn(api, 'requestEvents').mockImplementation((_path, _owner, signal) =>
      Promise.resolve(
        new ReadableStream<Uint8Array<ArrayBuffer>>({
          start(controller) {
            signal.addEventListener('abort', () => controller.error(new Error('aborted')), {
              once: true,
            });
          },
        }),
      ),
    );
    let cursor = 2;
    const status = vi.fn();
    const stop = subscribeToChat(run, id, () => cursor, vi.fn(), status);
    try {
      await vi.advanceTimersByTimeAsync(44000);
      expect(request).toHaveBeenCalledTimes(1);
      cursor = 7;
      await vi.advanceTimersByTimeAsync(3000);
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[1]?.[0]).toContain('after=7');
      expect(status).not.toHaveBeenCalledWith('reconnecting');
    } finally {
      stop();
    }
    await vi.advanceTimersByTimeAsync(60000);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('会话发生变化时停止重连并要求核对身份', async () => {
    vi.useFakeTimers();
    const request = vi
      .spyOn(api, 'requestEvents')
      .mockRejectedValue(new api.ApiError('会话变化', { status: 409, kind: 'contract' }));
    const status = vi.fn();
    const stop = subscribeToChat(run, id, () => 1, vi.fn(), status);
    await vi.advanceTimersByTimeAsync(60000);
    stop();
    expect(status).toHaveBeenCalledWith('blocked');
    expect(request).toHaveBeenCalledTimes(1);
  });
});

function page(revision: number, ...positions: number[]): AgentDetail {
  return {
    conversation: {
      id,
      botId: id,
      title: '题库',
      revision,
      active: false,
      needsApproval: false,
      updatedAt: time,
    },
    hasEarlier: positions[0] !== 1,
    messages: positions.map((sequence) => ({
      id,
      sequence,
      role: 'USER',
      text: String(sequence),
      clientMessageId: null,
      artifactId: null,
      runId: run,
      createdAt: time,
    })),
    runs: [],
    actions: [],
    artifacts: [],
    triggers: [],
  };
}

describe('对话历史', () => {
  it('向前翻页不能提前确认尚未收到的回复版本', () => {
    const earlier = prependHistory(page(8, 3, 4), page(9, 1, 2));
    expect(earlier).toEqual(page(8, 1, 2, 3, 4));
    expect(mergeHistory(earlier, page(9, 4, 5))).toEqual(page(9, 1, 2, 3, 4, 5));
  });

  it('迟到的响应不覆盖新状态，断层或不同对话不可拼接', () => {
    const latest = page(12, 8, 9);
    expect(mergeHistory(latest, page(10, 7, 8))).toEqual(page(12, 7, 8, 9));
    expect(mergeHistory(page(10, 1, 2), latest)).toEqual(latest);
    const another = page(12, 7);
    another.conversation.id = run;
    expect(prependHistory(latest, another)).toEqual(latest);
  });
});
