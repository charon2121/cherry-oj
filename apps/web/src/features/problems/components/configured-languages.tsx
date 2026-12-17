import { Button, Popover, Typography } from '@heroui/react';

import type { ProblemSummary } from '@/generated/api';

/** 题库和题面展示题目配置，作答选择器另按就绪语言过滤。 */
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
        <Popover>
          <Button
            size="sm"
            variant="secondary"
            className="relative z-10 shrink-0 tabular-nums"
            aria-label={`查看全部 ${languages.length} 门配置语言`}
          >
            +{languages.length - 2}
          </Button>
          <Popover.Content placement="bottom end" className="max-w-[min(18rem,90vw)]">
            <Popover.Dialog aria-label="配置语言" className="p-3">
              <Typography type="body-xs" color="muted" className="mb-2">
                配置语言
              </Typography>
              <ul className="max-h-[50dvh] space-y-1 overflow-auto text-sm">
                {languages.map((language) => (
                  <li key={language.id} className="wrap-anywhere">
                    {language.displayName}
                  </li>
                ))}
              </ul>
            </Popover.Dialog>
          </Popover.Content>
        </Popover>
      ) : null}
    </span>
  );
}
