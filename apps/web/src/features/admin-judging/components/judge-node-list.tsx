import { Button, Chip, Disclosure, Typography } from '@heroui/react';
import { Server } from 'lucide-react';

import { SelectField } from '@/components/select-field';
import type { JudgeNode } from '@/generated/api';

const heartbeat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' });

function LanguagesWithoutOnlineNodes({ ids }: { ids: readonly string[] }) {
  const list = (
    <ul aria-label="无在线节点的语言" className="flex min-w-0 flex-wrap gap-1.5">
      {ids.map((id) => (
        <li key={id} className="min-w-0">
          <Chip variant="soft" color="warning" className="max-w-full font-mono wrap-anywhere">
            {id}
          </Chip>
        </li>
      ))}
    </ul>
  );
  if (ids.length > 6) {
    return (
      <Disclosure>
        <Disclosure.Heading>
          <Button
            slot="trigger"
            variant="ghost"
            size="sm"
            className="text-warning-soft-foreground -ml-2"
          >
            {ids.length} 门语言无在线节点
            <Disclosure.Indicator />
          </Button>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body>{list}</Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    );
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="text-warning-soft-foreground">无在线节点</span>
      {list}
    </div>
  );
}

function NodeLanguages({
  languages,
  selected,
}: {
  languages: readonly string[];
  selected: string;
}) {
  const text = (
    <span className="text-muted block font-mono text-xs leading-5 wrap-anywhere">
      {languages.join(' · ') || '未声明语言'}
    </span>
  );
  if (languages.length <= 6) return text;
  return (
    <Disclosure>
      <Disclosure.Heading>
        <Button
          size="sm"
          slot="trigger"
          variant="ghost"
          className="text-muted -ml-2 max-w-full px-2"
        >
          {selected && <span className="min-w-0 truncate font-mono">{selected}</span>}
          <span className="shrink-0">{languages.length} 门语言</span>
          <Disclosure.Indicator />
        </Button>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body>{text}</Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}

export function JudgeNodeList({
  items,
  selected,
  onSelect,
}: {
  items: readonly JudgeNode[];
  selected: string;
  onSelect: (language: string) => void;
}) {
  const online = items.filter((item) => item.online);
  const support = new Map<string, number>();
  for (const node of items) {
    for (const id of new Set(node.languages)) {
      support.set(id, (support.get(id) ?? 0) + Number(node.online));
    }
  }
  // 从题目进入时，即使已经没有节点声明这门语言，也要明确显示空结果。
  if (selected && !support.has(selected)) support.set(selected, 0);
  const languages = [...support.keys()].sort();
  const onlineIds = languages.filter((id) => support.get(id));
  const offlineIds = languages.filter((id) => support.get(id) === 0);
  const filtered = selected ? items.filter((node) => node.languages.includes(selected)) : items;
  return (
    <>
      <div className="grid min-w-0 gap-3 py-4 text-sm">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span role="status" className="font-medium tabular-nums">
            {online.length ? (
              <>
                {selected && '全部节点 '}
                {online.length} / {items.length} 在线
              </>
            ) : (
              <span className="text-warning-soft-foreground">当前没有在线节点</span>
            )}
          </span>
          {!selected && offlineIds.length > 0 && <LanguagesWithoutOnlineNodes ids={offlineIds} />}
        </div>
        {languages.length > 6 || selected ? (
          <SelectField
            label="按判题语言筛选节点"
            labelPlacement="hidden"
            className="w-full [&_button]:w-full"
            searchLabel="搜索语言标识"
            value={selected}
            onValueChange={onSelect}
            items={[
              { value: '', label: '全部语言 · ' + onlineIds.length + ' 门在线' },
              ...languages.map((id) => ({
                value: id,
                label: id + ' · ' + support.get(id) + ' 个在线节点',
              })),
            ]}
          />
        ) : onlineIds.length ? (
          <ul aria-label="在线语言" className="flex min-w-0 flex-wrap gap-1.5">
            {onlineIds.map((id) => (
              <li key={id} className="min-w-0">
                <Chip className="max-w-full font-mono" variant="soft">
                  <Chip.Label className="truncate" title={id}>
                    {id}
                  </Chip.Label>
                </Chip>
              </li>
            ))}
          </ul>
        ) : (
          online.length > 0 && (
            <Typography type="body-sm" color="muted">
              在线节点尚未声明支持的语言
            </Typography>
          )
        )}
      </div>
      {!filtered.length && (
        <Typography
          role="status"
          type="body-sm"
          className="border-separator border-t py-4 wrap-anywhere"
        >
          没有节点声明支持 {selected}
        </Typography>
      )}
      <ul
        aria-label="判题节点列表"
        className="border-separator divide-separator min-w-0 divide-y border-t empty:hidden"
      >
        {filtered.map((node) => (
          <li
            key={node.nodeId}
            className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-3 py-3 text-sm"
          >
            <span className="bg-default text-default-foreground mt-0.5 grid size-8 place-items-center rounded-xl">
              <Server aria-hidden className="size-4" />
            </span>
            <div className="grid min-w-0 gap-1">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <strong className="min-w-0 font-medium wrap-anywhere">{node.nodeId}</strong>
                <span
                  className={
                    node.online
                      ? 'text-success-soft-foreground shrink-0'
                      : 'text-warning-soft-foreground shrink-0'
                  }
                >
                  {node.online ? '在线' : '离线'}
                </span>
              </div>
              <NodeLanguages languages={[...new Set(node.languages)].sort()} selected={selected} />
              <span className="text-muted text-xs tabular-nums">
                心跳{' '}
                <time dateTime={node.lastSeenAt}>
                  {heartbeat.format(new Date(node.lastSeenAt))}
                </time>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
