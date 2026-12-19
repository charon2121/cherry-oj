import { useEffect, useEffectEvent, useState } from 'react';

import type { AdminProblem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { getMaterials } from '../api/problem-package-api';

type Mode = 'preview' | ((source: string) => void) | false;
type Read =
  | { state: 'idle' | 'loading' | 'empty' }
  | { state: 'ready'; source: string }
  | { state: 'failed'; message: string };

// 自动预填只提供当前语言的初值，不写入草稿。手动载入则合并到最新的编辑状态。
export function useSavedReference(
  { id, rowVersion }: AdminProblem,
  languageId: string,
  mode: Mode,
) {
  const key = mode && [id, rowVersion, languageId, mode === 'preview'].join(':');
  const initial = { key, state: mode === 'preview' ? 'loading' : 'idle' } as const;
  const [read, setRead] = useState<Read & { key: typeof key }>(initial);
  if (read.key !== key) setRead(initial);
  const loading = read.state === 'loading';
  const accept = useEffectEvent((requestKey: string, result: Read) => {
    if (requestKey !== key) return;
    if (result.state === 'ready' && typeof mode === 'function') mode(result.source);
    setRead({ key, ...result });
  });
  useEffect(() => {
    if (!key || !loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(requestKey: string) {
      // 严格模式会立即清理一次挂载。只为仍在显示的编辑器发出读取。
      await Promise.resolve();
      if (signal.aborted) return;
      try {
        const material = await getMaterials(id, signal);
        if (signal.aborted) return;
        if (material.rowVersion !== rowVersion) {
          accept(requestKey, { state: 'failed', message: '题目已更新，请刷新后再载入。' });
          return;
        }
        const source = material.references.find(
          (item) => item.languageId === languageId,
        )?.referenceSource;
        accept(requestKey, source?.trim() ? { state: 'ready', source } : { state: 'empty' });
      } catch (error) {
        if (!signal.aborted)
          accept(requestKey, {
            state: 'failed',
            message: apiErrorMessage(error, '标程读取失败。'),
          });
      }
    }
    void load(key);
    return () => controller.abort();
  }, [id, rowVersion, languageId, key, loading]);
  return {
    read,
    loading,
    source: read.state === 'ready' ? read.source : undefined,
    load: () => setRead({ key, state: 'loading' }),
  };
}
