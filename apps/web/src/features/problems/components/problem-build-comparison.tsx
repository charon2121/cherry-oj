import { Button, Disclosure, Typography } from '@heroui/react';
import type { ReactNode } from 'react';

import type { ProblemPackageComparison } from '@/generated/api';

const statuses = {
  MATCH: '候选与当前数据逐字节一致',
  DIFFERENT: '候选与当前数据有差异',
  STALE: '审核基线已变化，请重新构建',
  NO_BASELINE: '已生成，尚无原数据可比对',
};

export function ProblemBuildComparison({
  value,
  outputsOnly = false,
  action,
}: {
  value: ProblemPackageComparison;
  outputsOnly?: boolean;
  action?: ReactNode;
}) {
  const entries = outputsOnly
    ? value.changes.filter((item) => item.actualOrdinal !== null && item.outputChanged)
    : value.changes;
  return (
    <section
      aria-label="测试数据比对"
      className="bg-surface-secondary grid min-w-0 gap-2 rounded-xl p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Typography type="body-sm" weight="semibold" className="min-w-0">
          {outputsOnly
            ? entries.length
              ? `${entries.length} 组输出有变化，输入与顺序保持不变`
              : '所选输出与原数据一致，无需更新'
            : statuses[value.status]}
        </Typography>
        {action}
      </div>
      {entries.length > 0 && (
        <ul className="max-h-48 overflow-y-auto text-sm">
          {entries.map((item) => {
            const changes = [];
            if (item.expectedOrdinal === null) changes.push('仅候选包含');
            else if (item.actualOrdinal === null) changes.push('仅原数据包含');
            else {
              if (!outputsOnly && item.actualOrdinal !== item.expectedOrdinal)
                changes.push(`顺序 ${item.expectedOrdinal} → ${item.actualOrdinal}`);
              if (item.inputChanged) changes.push(item.name + '.in 已变化');
              if (item.outputChanged) changes.push(item.name + '.out 已变化');
            }
            return (
              <li className="py-1 wrap-anywhere" key={item.name}>
                {changes.length === 1 && (item.inputChanged || item.outputChanged) ? (
                  <span className="font-mono">{changes[0]}</span>
                ) : (
                  <>
                    <span className="font-mono">{item.name}</span> · {changes.join('、')}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Disclosure className="min-w-0">
        <Disclosure.Heading level={3}>
          <Button slot="trigger" variant="ghost" size="sm">
            查看数据指纹
            <Disclosure.Indicator />
          </Button>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body>
            <dl className="grid min-w-0 gap-1 text-xs">
              <dt>原数据</dt>
              <dd className="font-mono wrap-anywhere">{value.expectedDigest ?? '无'}</dd>
              <dt>候选</dt>
              <dd className="font-mono wrap-anywhere">{value.actualDigest}</dd>
            </dl>
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    </section>
  );
}
