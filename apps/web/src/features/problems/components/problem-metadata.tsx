import { Button, Popover, Typography } from '@heroui/react';
import type { ReactNode } from 'react';

import type { ProblemSummary } from '@/generated/api';

function MoreProblemValues({
  title,
  label,
  remaining,
  children,
}: {
  title: string;
  label: string;
  remaining: number;
  children: ReactNode;
}) {
  return (
    <Popover>
      <Button
        size="sm"
        variant="ghost"
        className="relative z-10 shrink-0 tabular-nums"
        aria-label={label}
      >
        +{remaining}
      </Button>
      <Popover.Content placement="bottom end" className="max-w-[min(18rem,90vw)]">
        <Popover.Dialog aria-label={title} className="p-3">
          <Typography type="body-xs" color="muted" className="mb-2">
            {title}
          </Typography>
          <ul className="max-h-[50dvh] space-y-1 overflow-auto text-sm wrap-anywhere">
            {children}
          </ul>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

export function CatalogTags({ tags }: Pick<ProblemSummary, 'tags'>) {
  if (!tags.length) return null;
  const limit = 3;
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="min-w-0 wrap-anywhere">{tags.slice(0, limit).join(' · ')}</span>
      {tags.length > limit && (
        <MoreProblemValues
          title="题目标签"
          label={`查看全部 ${tags.length} 个标签`}
          remaining={tags.length - limit}
        >
          {tags.map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </MoreProblemValues>
      )}
    </span>
  );
}

/** 题库展示题目配置，作答选择器另按就绪语言过滤。 */
export function ConfiguredLanguages({
  languages,
}: {
  languages: ProblemSummary['allowedLanguages'];
}) {
  if (!languages.length) return <span>—</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs">
      <span className="min-w-0 wrap-anywhere">
        {languages
          .slice(0, 2)
          .map((language) => language.displayName)
          .join(' / ')}
      </span>
      {languages.length > 2 ? (
        <MoreProblemValues
          title="配置语言"
          label={`查看全部 ${languages.length} 门配置语言`}
          remaining={languages.length - 2}
        >
          {languages.map((language) => (
            <li key={language.id}>{language.displayName}</li>
          ))}
        </MoreProblemValues>
      ) : null}
    </span>
  );
}
