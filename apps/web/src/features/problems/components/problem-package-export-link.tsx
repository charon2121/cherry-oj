import { buttonVariants, cn } from '@heroui/react';
import { Download } from 'lucide-react';

import { packageUrl } from '../api/problem-package-api';

export function ProblemPackageExportLink({
  problemId,
  title,
  compact = false,
  hasUnsavedContent = false,
  className,
}: {
  problemId: string;
  title: string;
  compact?: boolean;
  hasUnsavedContent?: boolean;
  className?: string;
}) {
  return (
    <a
      href={packageUrl(problemId)}
      target="_blank"
      rel="noreferrer"
      title={`下载「${title}」已保存的 JSON 题包`}
      aria-label={compact ? `导出「${title}」的题包` : undefined}
      className={cn(
        buttonVariants({
          size: compact ? 'sm' : 'md',
          isIconOnly: compact,
          variant: compact ? 'ghost' : 'outline',
        }),
        className,
      )}
    >
      <Download aria-hidden="true" />
      {compact ? null : hasUnsavedContent ? '导出已保存题包' : '导出题包'}
    </a>
  );
}
