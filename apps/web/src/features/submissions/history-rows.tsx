import { Button, cn } from '@heroui/react';
import { ChevronRight } from 'lucide-react';
import { useId } from 'react';

import type { SubmissionData } from '@/generated/api';

import {
  formatCpu,
  formatMemory,
  formatSubmissionTime,
  SubmissionVerdict,
} from './submission-result';

const clock = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

function groupByDay(items: SubmissionData[]) {
  const groups = new Map<string, SubmissionData[]>();
  for (const row of items) {
    const day = date.format(new Date(row.createdAt));
    const group = groups.get(day);
    if (group) group.push(row);
    else groups.set(day, [row]);
  }
  return groups;
}

const grid =
  'grid w-full min-w-0 items-center gap-x-3 gap-y-1 @min-[41rem]/records:gap-x-4 @min-[34rem]/records:grid-cols-[minmax(0,1fr)_4.5rem_5rem_5rem_4.5rem_1rem] @min-[41rem]/records:grid-cols-[minmax(0,1fr)_4.5rem_5rem_5.25rem_5.5rem_4.5rem_1rem]';

export function HistoryRows({
  items,
  personal,
  languageName,
  onOpen,
  lastViewed,
}: {
  items: SubmissionData[];
  personal: boolean;
  languageName: (id: string) => string;
  onOpen: (row: SubmissionData) => void;
  lastViewed: string | undefined;
}) {
  const listId = useId();
  const layout = cn(
    grid,
    personal &&
      '@min-[60rem]/records:grid-cols-[minmax(0,1fr)_10rem_5rem_8rem_6.5rem_6rem_5rem_1rem]',
  );
  return (
    <section aria-label={personal ? '我的提交记录' : '本题提交记录'} className="@container/records">
      <div
        aria-hidden
        className={cn(
          layout,
          'text-muted border-separator bg-surface sticky top-0 z-10 hidden border-b px-4 py-2 text-xs font-medium @min-[34rem]/records:grid',
        )}
      >
        {personal && <span className="hidden @min-[60rem]/records:block">题目</span>}
        <span>判定</span>
        <span className="text-right">通过用例</span>
        <span>语言</span>
        <span className="text-right">CPU</span>
        <span className="hidden text-right @min-[41rem]/records:block">内存</span>
        <span className="text-right">提交时间</span>
      </div>
      {[...groupByDay(items)].map(([day, rows]) => (
        <div key={day}>
          <h3 className="bg-surface-secondary text-surface-secondary-foreground border-separator border-b px-4 py-1.5 text-xs font-medium tabular-nums">
            {day}
          </h3>
          <ul className="divide-separator divide-y">
            {rows.map((row) => {
              const id = listId + row.id;
              const language = languageName(row.languageId);
              const passed =
                row.passedTestcaseCount != null && row.testcaseCount != null
                  ? row.passedTestcaseCount + ' / ' + row.testcaseCount
                  : undefined;
              const cpu = row.cpuNs != null ? formatCpu(row.cpuNs) : undefined;
              const memory = row.memoryBytes != null ? formatMemory(row.memoryBytes) : undefined;
              return (
                <li key={row.id} data-record-row={row.id}>
                  <Button
                    fullWidth
                    variant="ghost"
                    aria-labelledby={personal ? id + '-title ' + id : id}
                    aria-describedby={id + '-summary'}
                    onPress={() => onOpen(row)}
                    className={cn(
                      'hover:bg-surface-secondary focus-visible:bg-surface-secondary h-auto min-h-11 justify-start px-4 py-2.5 text-left text-sm font-normal whitespace-normal focus-visible:-outline-offset-2',
                      lastViewed === row.id && 'bg-accent/5',
                    )}
                  >
                    <span
                      className={cn(layout, 'grid-cols-[minmax(0,1fr)_auto_1rem] tabular-nums')}
                    >
                      {personal && (
                        <span
                          title={row.problemTitle}
                          className="col-span-full truncate font-medium @min-[60rem]/records:col-span-1"
                          id={id + '-title'}
                        >
                          {row.problemTitle}
                        </span>
                      )}
                      <span id={id} className="min-w-0 text-sm">
                        <SubmissionVerdict value={row} compact />
                      </span>
                      <span className="text-right text-sm font-medium">
                        {passed ?? (
                          <span className="text-muted @max-[34rem]/records:hidden">—</span>
                        )}
                      </span>
                      <span
                        title={language}
                        className="text-muted col-start-1 line-clamp-2 min-w-0 text-xs text-balance wrap-anywhere @min-[34rem]/records:col-auto @min-[34rem]/records:text-sm"
                      >
                        {language}
                      </span>
                      <span
                        className="hidden text-right text-xs @min-[34rem]/records:inline @min-[41rem]/records:text-sm"
                        title={row.cpuNs != null ? row.cpuNs + ' ns' : undefined}
                      >
                        {cpu ?? '—'}
                      </span>
                      <span
                        className="hidden text-right text-sm @min-[41rem]/records:inline"
                        title={row.memoryBytes != null ? row.memoryBytes + ' B' : undefined}
                      >
                        {memory ?? '—'}
                      </span>
                      <time
                        dateTime={row.createdAt}
                        title={formatSubmissionTime(row.createdAt) + ' · #' + row.id.slice(-8)}
                        className="text-muted text-right text-xs @min-[41rem]/records:text-sm"
                      >
                        {clock.format(new Date(row.createdAt))}
                      </time>
                      <ChevronRight
                        className={cn(
                          'text-muted col-start-3 row-span-2 size-4 @min-[34rem]/records:col-auto @min-[34rem]/records:row-auto',
                          personal ? 'row-start-2' : 'row-start-1',
                        )}
                        aria-hidden
                      />
                    </span>
                    <span id={id + '-summary'} className="sr-only">
                      {language}，{formatSubmissionTime(row.createdAt)}，
                      {passed && '通过 ' + passed} {cpu} {memory} #{row.id.slice(-8)}
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
