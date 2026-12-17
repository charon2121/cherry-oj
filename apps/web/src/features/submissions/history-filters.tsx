import { Button, cn, Input, Popover, Tooltip } from '@heroui/react';
import { CalendarRange, RefreshCw, Search, X } from 'lucide-react';
import { type Ref, useId, useState } from 'react';

import { SelectField } from '@/components/select-field';
import { verdictLabels } from '@/lib/verdict-labels';

import catalog from '../../../../../contracts/languages.json';
import { type HistorySearch, verdictSchema } from './submission-history-api';

type Apply = (patch: HistorySearch) => void;

export function hasFilters(search: HistorySearch) {
  return Boolean(
    search.historyQuery ||
    search.historyVerdict ||
    search.historyLanguage ||
    search.historyFrom ||
    search.historyTo,
  );
}

export const clearFilters: HistorySearch = {
  historyQuery: undefined,
  historyLanguage: undefined,
  historyVerdict: undefined,
  historyFrom: undefined,
  historyTo: undefined,
  historyPage: 1,
};

function DateFilter({ search, apply }: { search: HistorySearch; apply: Apply }) {
  const startId = useId();
  const endId = useId();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const invalid = Boolean(from && to && from > to);
  const label =
    search.historyFrom || search.historyTo
      ? [search.historyFrom ?? '不限', search.historyTo ?? '不限'].join(' 至 ')
      : undefined;
  return (
    <Popover
      isOpen={open}
      onOpenChange={(next) => {
        if (next) {
          setFrom(search.historyFrom ?? '');
          setTo(search.historyTo ?? '');
        }
        setOpen(next);
      }}
    >
      <Button
        aria-label={label ? '提交时间，' + label : '提交时间'}
        variant={label ? 'secondary' : 'ghost'}
        className="min-w-0 shrink"
      >
        <CalendarRange aria-hidden />
        <span className="@max-[32rem]/filters:sr-only">时间</span>
      </Button>
      <Popover.Content placement="bottom start" className="w-72 max-w-[calc(100vw-1.5rem)]">
        <Popover.Dialog className="space-y-3">
          <Popover.Heading>提交时间</Popover.Heading>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (invalid) return;
              apply({ historyFrom: from || undefined, historyTo: to || undefined });
              setOpen(false);
            }}
          >
            <label htmlFor={startId} className="grid gap-1 text-sm">
              开始日期
              <Input
                id={startId}
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label htmlFor={endId} className="grid gap-1 text-sm">
              结束日期
              <Input id={endId} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
            {invalid && (
              <span role="alert" className="text-danger-soft-foreground text-sm">
                结束日期不能早于开始日期。
              </span>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" type="button" onPress={() => setOpen(false)}>
                取消
              </Button>
              <Button type="submit" isDisabled={invalid}>
                应用
              </Button>
            </div>
          </form>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

function TitleSearch({ value, apply }: { value: string; apply: Apply }) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      role="search"
      aria-label="按题名搜索提交"
      className="flex min-w-0 flex-1 items-center gap-1 @max-[44rem]/filters:basis-full"
      onSubmit={(event) => {
        event.preventDefault();
        apply({ historyQuery: draft.trim() || undefined });
      }}
    >
      <Input
        type="search"
        className="w-full min-w-0"
        aria-label="提交时的题名"
        placeholder="搜索题目"
        maxLength={100}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <Button aria-label="搜索" variant="ghost" isIconOnly type="submit">
        <Search aria-hidden />
      </Button>
    </form>
  );
}

export function HistoryFilters({
  search,
  languages,
  personal,
  onChange,
  total,
  fetching,
  refreshRef,
  onRefresh,
}: {
  search: HistorySearch;
  languages: readonly { id: string; displayName: string }[];
  personal: boolean;
  onChange: Apply;
  total: number | undefined;
  fetching: boolean;
  refreshRef: Ref<HTMLButtonElement>;
  onRefresh: () => void;
}) {
  const options = new Map<string, string>(languages.map((item) => [item.id, item.displayName]));
  for (const id of Object.keys(catalog.languages)) if (!options.has(id)) options.set(id, id);
  if (search.historyLanguage && !options.has(search.historyLanguage))
    options.set(search.historyLanguage, search.historyLanguage);
  const apply: Apply = (patch) => onChange({ ...patch, historyPage: 1 });
  return (
    <div className="border-separator @container/filters shrink-0 border-b">
      <div className="flex min-w-0 flex-wrap items-center gap-1 px-2 py-2 @min-[32rem]/filters:gap-2 @min-[32rem]/filters:px-4">
        {personal && (
          <TitleSearch key={search.historyQuery} value={search.historyQuery ?? ''} apply={apply} />
        )}
        <SelectField
          label="判定"
          labelPlacement="hidden"
          className="max-w-44 @max-[32rem]/filters:flex-1"
          value={search.historyVerdict ?? 'ALL'}
          items={[
            { value: 'ALL', label: '全部判定' },
            ...verdictSchema.options.map((value) => ({
              value,
              label: value + ' · ' + verdictLabels[value],
            })),
          ]}
          onValueChange={(value) =>
            apply({ historyVerdict: value === 'ALL' ? undefined : verdictSchema.parse(value) })
          }
        />
        <SelectField
          label="语言"
          labelPlacement="hidden"
          className="max-w-36 @max-[32rem]/filters:flex-1"
          value={search.historyLanguage ?? ''}
          items={[
            { value: '', label: '全部语言' },
            ...[...options].map(([value, label]) => ({ value, label })),
          ]}
          onValueChange={(value) => apply({ historyLanguage: value || undefined })}
        />
        <DateFilter search={search} apply={apply} />
        <span
          className="text-muted ml-auto text-xs whitespace-nowrap tabular-nums @max-[32rem]/filters:sr-only"
          role="status"
        >
          {total !== undefined && total + ' 条'}
        </span>
        <Tooltip delay={400}>
          <Button
            ref={refreshRef}
            aria-label="刷新"
            variant="ghost"
            isIconOnly
            aria-disabled={fetching}
            onPress={() => {
              if (!fetching) onRefresh();
            }}
          >
            <RefreshCw aria-hidden className={cn(fetching && 'motion-safe:animate-spin')} />
          </Button>
          <Tooltip.Content>刷新</Tooltip.Content>
        </Tooltip>
      </div>
      {(search.historyFrom || search.historyTo || search.historyQuery) && (
        <div className="flex min-w-0 flex-wrap gap-1 px-3 pb-2">
          {search.historyQuery && (
            <Button
              variant="tertiary"
              size="sm"
              className="max-w-full min-w-0"
              onPress={() => apply({ historyQuery: undefined })}
              aria-label={'清除题名筛选 ' + search.historyQuery}
            >
              <span className="truncate">{search.historyQuery}</span>
              <X aria-hidden />
            </Button>
          )}
          {(search.historyFrom || search.historyTo) && (
            <Button
              variant="tertiary"
              size="sm"
              aria-label="清除时间筛选"
              onPress={() => apply({ historyFrom: undefined, historyTo: undefined })}
            >
              {search.historyFrom ?? '不限'} 至 {search.historyTo ?? '不限'}
              <X aria-hidden />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
