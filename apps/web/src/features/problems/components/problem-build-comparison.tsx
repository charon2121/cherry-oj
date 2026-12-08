import { Text } from '@/components/ui/typography';
import type { ProblemPackageComparison } from '@/generated/api';

const statuses = {
  MATCH: '候选与当前数据逐字节一致',
  DIFFERENT: '候选与当前数据有差异',
  STALE: '审核基线已变化，请重新构建',
  NO_BASELINE: '已生成，尚无原数据可比对',
};

export function ProblemBuildComparison({ value }: { value: ProblemPackageComparison }) {
  return (
    <section
      aria-label="测试数据比对"
      className="bg-surface-subtle rounded-card grid min-w-0 gap-2 p-3"
    >
      <Text size="sm" className="font-heading">
        {statuses[value.status]}
      </Text>
      {value.changes.length > 0 && (
        <ul className="max-h-48 overflow-y-auto text-sm">
          {value.changes.map((item) => {
            const changes = [];
            if (item.expectedOrdinal === null) changes.push('新增测试点');
            else if (item.actualOrdinal === null) changes.push('缺少测试点');
            else {
              if (item.actualOrdinal !== item.expectedOrdinal)
                changes.push(`顺序 ${item.expectedOrdinal} → ${item.actualOrdinal}`);
              if (item.inputChanged) changes.push(item.name + '.in 已变化');
              if (item.outputChanged) changes.push(item.name + '.out 已变化');
            }
            return (
              <li className="py-1 wrap-anywhere" key={item.name}>
                <span className="font-mono">{item.name}</span> · {changes.join('、')}
              </li>
            );
          })}
        </ul>
      )}
      <details>
        <summary className="text-fg-muted cursor-pointer text-xs">查看数据指纹</summary>
        <dl className="mt-2 grid min-w-0 gap-1 text-xs">
          <dt>原数据</dt>
          <dd className="font-mono wrap-anywhere">{value.expectedDigest ?? '无'}</dd>
          <dt>候选</dt>
          <dd className="font-mono wrap-anywhere">{value.actualDigest}</dd>
        </dl>
      </details>
    </section>
  );
}
