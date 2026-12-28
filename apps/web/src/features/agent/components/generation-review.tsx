import { Tabs, Typography } from '@heroui/react';

import { CopyButton } from '@/components/copy-button';
import { StatusAlert } from '@/components/status-alert';

import type { generationReview } from '../api/test-data';
import { DataVersions } from './operation-fields';

type Props = {
  plan: NonNullable<ReturnType<typeof generationReview>>;
  pending: boolean;
};

function Program({ title, source }: { title: string; source: string }) {
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex items-center justify-between">
        <Typography type="h6" className="min-w-0 wrap-anywhere">
          {title}
        </Typography>
        <CopyButton label={`复制${title}`} value={source} compact />
      </div>
      <pre
        aria-label={title + '源码'}
        className="bg-surface-secondary max-h-64 min-w-0 scrollbar-thin overflow-auto rounded-lg p-3 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap"
      >
        {source}
      </pre>
    </div>
  );
}

export function GenerationReview({ plan, pending }: Props) {
  const { request, data } = plan;
  const { cases, generatorSource, languageId, referenceSource, limits } = request;
  const mib = 1024 * 1024;
  const memory =
    limits.memoryBytes % mib ? `${limits.memoryBytes} B` : `${limits.memoryBytes / mib} MiB`;
  return (
    <>
      {pending && (
        <StatusAlert variant="warning" title={`沙箱生成 ${cases.length} 组候选`}>
          候选未独立验题，写入私有题需另行审批。
        </StatusAlert>
      )}
      <Typography type="body-sm" className="tabular-nums">
        标程单点限制 · CPU {limits.cpuNs / 1_000_000} ms · 墙钟 {limits.clockNs / 1_000_000} ms ·
        内存 {memory}
      </Typography>
      <Tabs className="min-w-0">
        <Tabs.ListContainer className="max-w-full">
          <Tabs.List
            aria-label="生成方案"
            className="[&_[role=tab]]:whitespace-nowrap [&_[role=tab]]:max-sm:px-1"
          >
            <Tabs.Tab id="generator">
              生成器
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="reference">
              标程
              <Tabs.Indicator />
            </Tabs.Tab>
            <Tabs.Tab id="cases">
              参数 · {cases.length}
              <Tabs.Indicator />
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>
        <Tabs.Panel id="generator" className="min-w-0">
          <Program title="C++ 生成器" source={generatorSource} />
        </Tabs.Panel>
        <Tabs.Panel id="reference" className="min-w-0">
          <Program title={languageId + ' 标程'} source={referenceSource} />
        </Tabs.Panel>
        <Tabs.Panel id="cases" className="min-w-0">
          <ol
            aria-label="生成参数"
            className="grid max-h-72 min-w-0 scrollbar-thin list-decimal gap-3 overflow-auto pl-8 text-sm"
          >
            {cases.map(({ name, generatorInput }) => (
              <li key={name} className="min-w-0">
                <span className="font-mono wrap-anywhere">{name}</span>
                <pre
                  aria-label={name + ' 参数'}
                  className="bg-surface-secondary mt-1 rounded-lg p-2 wrap-anywhere whitespace-pre-wrap"
                >
                  {generatorInput || <span className="text-muted font-sans">空参数</span>}
                </pre>
              </li>
            ))}
          </ol>
        </Tabs.Panel>
      </Tabs>
      <DataVersions values={data} />
    </>
  );
}
