import { ListBox, Typography } from '@heroui/react';
import { useState } from 'react';

import { StatusAlert } from '@/components/status-alert';
import { CandidateFile } from '@/features/problems/components/problem-candidate-files';
import type { AgentTestDataEditArguments } from '@/generated/api';

import { directorySize, type TestDataReview } from '../api/test-data';
import { DataVersions } from './operation-fields';

const labels = { ADD: '新增', UPDATE: '修改', DELETE: '删除' };

function Changes({ changes }: Pick<AgentTestDataEditArguments, 'changes'>) {
  const [selected, select] = useState(0);
  const current = changes[selected] ?? changes[0]!;
  const { name, input, output, op } = current;
  return (
    <section aria-label="测试点变更" className="@container grid min-w-0">
      <div className="grid min-w-0 grid-cols-1 items-start gap-3 @md:grid-cols-[minmax(9rem,28%)_minmax(0,1fr)]">
        {changes.length > 1 && (
          <ListBox
            aria-label="选择测试点"
            className="border-border max-h-32 min-w-0 scrollbar-thin overflow-auto rounded-lg border p-1 @md:max-h-72"
            selectionMode="single"
            selectionBehavior="replace"
            disallowEmptySelection
            selectedKeys={[selected]}
            onSelectionChange={(keys) => {
              if (keys !== 'all') select(Number([...keys][0]));
            }}
          >
            {changes.map((item, index) => (
              <ListBox.Item
                key={item.name}
                id={index}
                textValue={item.name}
                className="data-[selected=true]:bg-accent-soft data-[selected=true]:text-accent-soft-foreground min-w-0 gap-2"
              >
                <span className="shrink-0 text-xs">{labels[item.op]}</span>
                <span className="truncate font-mono" title={item.name}>
                  {item.name}
                </span>
                <ListBox.ItemIndicator className="ml-auto shrink-0" />
              </ListBox.Item>
            ))}
          </ListBox>
        )}
        <div key={name} className="grid min-w-0 gap-3 only:col-span-full">
          <Typography type="h6" className="wrap-anywhere">
            {labels[op]} · {name}
          </Typography>
          {op === 'DELETE' ? (
            <Typography type="body-sm">移除这组测试点的输入和输出文件。</Typography>
          ) : (
            <>
              {input === null ? (
                <Typography type="body-sm" color="muted">
                  保留原输入
                </Typography>
              ) : (
                <CandidateFile name={name + '.in'} content={input} />
              )}
              {output === null ? (
                <Typography type="body-sm" color="muted">
                  保留原输出
                </Typography>
              ) : (
                <CandidateFile name={name + '.out'} content={output} output />
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function DirectTestData({ review }: { review: TestDataReview }) {
  if (review.kind === 'list') {
    const { request, data } = review;
    return (
      <>
        <Typography type="h6">
          {data.testcaseCount === 0 ? (
            '查询时尚无测试点'
          ) : (
            <>
              共 {data.testcaseCount} 组 · 第 {data.page} 页
            </>
          )}
        </Typography>
        {data.testcaseCount > 0 && data.names.length === 0 && (
          <Typography type="body-sm" color="muted">
            这一页没有测试点。
          </Typography>
        )}
        {data.names.length > 0 && (
          <ol
            start={(data.page - 1) * directorySize + 1}
            className="grid min-w-0 list-decimal gap-1 pl-9 font-mono text-sm wrap-anywhere"
          >
            {data.names.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ol>
        )}
        <DataVersions
          values={{
            problemId: request.problemId,
            testDataDigest: data.testDataDigest === 'NONE' ? '尚无数据' : data.testDataDigest,
          }}
        />
      </>
    );
  }
  const { request, data, outcome, added, updated, removed } = review;
  const description =
    request.mode === 'REPLACE'
      ? '整套替换'
      : [added && '新增 ' + added, updated && '修改 ' + updated, removed && '删除 ' + removed]
          .filter(Boolean)
          .join('、');
  return (
    <>
      <StatusAlert
        variant={outcome ? 'info' : 'warning'}
        title={
          <>
            {description} · {data.currentCount} 组 → {data.testcaseCount} 组
          </>
        }
      >
        {outcome ? (outcome.changed ? '已保存。' : '内容未变化，原运行限制保留。') : null}
        未独立验题。
        {data.currentCount > 0 &&
          (outcome?.changed
            ? '请重新确认运行限制。'
            : !outcome && '数据变更后需重新确认运行限制。')}
      </StatusAlert>
      <Changes changes={request.changes} />
      <DataVersions
        values={{
          problemId: request.problemId,
          rowVersion: data.rowVersion,
          原数据指纹: request.baseDigest === 'NONE' ? '尚无数据' : request.baseDigest,
          ...(outcome && { 保存后指纹: outcome.testDataDigest }),
        }}
      />
    </>
  );
}
