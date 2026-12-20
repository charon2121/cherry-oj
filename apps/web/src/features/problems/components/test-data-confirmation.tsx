import { Typography } from '@heroui/react';
import { useState } from 'react';

import type { TestDataLimits } from '../hooks/use-test-data-limits';
import { limitFields, limitSummary } from '../lib/problem-language-limits';
import type { LimitReview } from '../lib/test-data-limits';
import { ConfirmationDialog } from './problem-workbench-dialogs';

export function TestDataConfirmation({
  action,
  description,
  disabled,
  limits: { review, reason },
  onCancel,
  onConfirm,
}: {
  action: '保存' | '导入';
  description: string;
  disabled: boolean;
  limits: Pick<TestDataLimits, 'review' | 'reason'>;
  onCancel: () => void;
  onConfirm: (review: LimitReview) => void;
}) {
  // 打开时仍在读取的限制可以补入，已展示的数值不能随后台刷新而静默替换。
  const [shown, setShown] = useState(review);
  if (!shown && review) setShown(review);
  const changed = !!shown && JSON.stringify(shown) !== JSON.stringify(review);
  const blocked = disabled || changed || !shown;
  return (
    <ConfirmationDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={action + '公开题目的测试数据'}
      description={description}
      confirmLabel={action + '并沿用限制'}
      confirmDisabled={blocked}
      onConfirm={() => {
        if (!blocked) onConfirm(shown);
      }}
    >
      {reason || changed ? (
        <p className="text-warning-soft-foreground text-sm" role="alert">
          {reason ?? '测试数据或运行限制已变化，请取消后重新核对。'}
        </p>
      ) : (
        shown &&
        !disabled && (
          <div className="bg-surface-secondary grid min-w-0 gap-2 rounded-xl p-3">
            <Typography type="body-sm">
              数据变化时，以下数值将作为手动限制与新数据同时生效。
            </Typography>
            <ul className="divide-separator grid min-w-0 divide-y text-sm">
              {shown.direct.map((limit) => (
                <li key={limit.languageId} className="grid gap-0.5 py-2 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="min-w-0 font-medium wrap-anywhere">{limit.displayName}</span>
                    <span className="text-muted">
                      {limit.kind === 'BASE' ? '基准' : '单独设置'}
                      {limit.method === 'BENCHMARK' && ' · 标程标定'}
                    </span>
                  </div>
                  <span className="wrap-anywhere break-keep tabular-nums">
                    {limitSummary(limitFields(limit))}
                  </span>
                </li>
              ))}
            </ul>
            {shown.derived.length > 0 && (
              <Typography type="body-sm" color="muted">
                另 {shown.derived.length} 门语言将按新数据重新推导。
              </Typography>
            )}
            {shown.direct.some((item) => item.method === 'BENCHMARK') && (
              <Typography type="body-sm" color="muted">
                只沿用数值，原标定结论不适用于新数据。
              </Typography>
            )}
          </div>
        )
      )}
    </ConfirmationDialog>
  );
}
