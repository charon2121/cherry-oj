import { Button, cn, Dropdown, Label, ListBox, Popover } from '@heroui/react';
import { Check, ChevronDown, MoreHorizontal, Plus } from 'lucide-react';
import { type ReactElement, type ReactNode, useState } from 'react';

import { OptionFilter } from '@/components/option-filter';
import type { PublishLanguageCheck } from '@/generated/api';

import { languageReadiness, type problemLanguageOptions } from '../lib/problem-language-options';

export const inlineLanguageLimit = 4;
const maxLanguages = 32;
type Option = ReturnType<typeof problemLanguageOptions>[number];
type Choice = Pick<Option, 'id' | 'displayName'> & {
  label: string;
  tone: string;
  disabled: boolean;
};

export function LanguageList({
  choices,
  label,
  current,
  capacity,
  onChoose,
  children,
}: {
  choices: Choice[];
  label: string;
  current?: Choice;
  capacity?: number;
  onChoose: (ids: string[]) => void;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const multiple = capacity !== undefined;
  const selected = picked.filter((id) =>
    choices.some((choice) => choice.id === id && !choice.disabled),
  );
  const full = multiple && selected.length >= capacity;
  function choose(ids: string[]) {
    setOpen(false);
    onChoose(ids);
  }
  const list = (
    <ListBox
      aria-label={label}
      selectionMode={multiple ? 'multiple' : 'none'}
      {...(multiple
        ? {
            selectedKeys: selected,
            onSelectionChange: (keys) => {
              if (keys !== 'all') setPicked(Array.from(keys, String));
            },
          }
        : { onAction: (id) => choose([String(id)]) })}
      className="min-h-0 overflow-y-auto overscroll-contain"
      renderEmptyState={() => (
        <p role="status" className="text-muted px-3 py-2 text-sm">
          没有匹配的语言
        </p>
      )}
    >
      {choices.map((choice) => (
        <ListBox.Item
          key={choice.id}
          id={choice.id}
          textValue={[choice.displayName, choice.label].join(' ')}
          isDisabled={choice.disabled || (full && !selected.includes(choice.id))}
        >
          <Label className="min-w-0 flex-1 wrap-anywhere">{choice.displayName}</Label>
          {choice.label && (
            <span className={cn('max-w-1/2 text-right text-sm', choice.tone)}>{choice.label}</span>
          )}
          {multiple ? (
            <ListBox.ItemIndicator />
          ) : (
            choice === current && <Check aria-label="当前语言" className="size-4 shrink-0" />
          )}
        </ListBox.Item>
      ))}
    </ListBox>
  );
  return (
    <Popover
      isOpen={open}
      onOpenChange={(next) => {
        if (next) setPicked([]);
        setOpen(next);
      }}
    >
      {children}
      <Popover.Content
        placement={current ? 'bottom start' : 'bottom end'}
        className="flex w-80 max-w-[calc(100vw-1.5rem)] flex-col"
      >
        <Popover.Dialog
          aria-label={label}
          className="flex max-h-[min(24rem,55dvh)] min-h-0 flex-col p-0"
        >
          {choices.length > 7 ? (
            <OptionFilter
              label={'搜索' + label}
              placeholder={current ? '搜索名称、ID 或状态' : '搜索语言名称或 ID'}
            >
              {list}
            </OptionFilter>
          ) : (
            list
          )}
          {multiple && (
            <div className="border-separator flex shrink-0 items-center justify-end gap-2 border-t p-2">
              {full && (
                <span className="text-muted mr-auto text-sm" role="status">
                  上限 32 门
                </span>
              )}
              <Button size="sm" variant="ghost" onPress={() => setOpen(false)}>
                取消
              </Button>
              <Button
                size="sm"
                isDisabled={!selected.length || selected.length > capacity}
                onPress={() => choose(selected)}
              >
                {selected.length ? `添加 ${selected.length} 门` : '添加'}
              </Button>
            </div>
          )}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

export function ProblemLanguageChoices({
  sectionId,
  options,
  currentId,
  checked,
  sharedCalibration,
  editable,
  saving,
  catalogError,
  onSelect,
  onAdd,
  onRemove,
  tools,
  pendingReferences,
}: {
  sectionId: string;
  options: Option[];
  currentId: string | undefined;
  checked: PublishLanguageCheck[] | undefined;
  sharedCalibration: boolean;
  editable: boolean;
  saving: boolean;
  catalogError: boolean;
  onSelect: (id: string) => void;
  onAdd: (ids: string[]) => void;
  onRemove: (id: string) => void;
  tools?: ReactNode;
  pendingReferences: ReadonlyMap<string, unknown>;
}) {
  const attention: Choice[] = [];
  const configured: Choice[] = [];
  const available: Choice[] = [];
  for (const option of options) {
    const { id, displayName, draft, original, issue, change } = option;
    const check = change ? undefined : checked?.find((item) => item.languageId === id);
    const status =
      [issue, change].filter(Boolean).join(' · ') || languageReadiness(check, sharedCalibration);
    const label = draft
      ? [status, pendingReferences.has(id) && '标程未保存'].filter(Boolean).join(' · ')
      : original
        ? '待移除 · 恢复'
        : '';
    const choice = {
      id,
      displayName,
      label,
      tone: cn(
        'text-muted',
        (issue || status === '无在线节点') && 'text-warning-soft-foreground',
        label === '可作答' && 'text-success-soft-foreground',
      ),
      disabled: !draft && (saving || (!original && catalogError)),
    };
    if (draft) {
      configured.push(choice);
      if (issue || (status && check && !check.ready)) attention.push(choice);
    } else if (editable) available.push(choice);
  }
  const current = configured.find(({ id }) => id === currentId);
  const pendingRemoval = available.some(({ label }) => label);
  function switchLanguage(ids: string[]) {
    if (ids[0]) onSelect(ids[0]);
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
      {current && configured.length > inlineLanguageLimit ? (
        <>
          <LanguageList
            choices={configured}
            current={current}
            label="本题语言"
            onChoose={switchLanguage}
          >
            <Button
              variant="outline"
              aria-label={`本题语言 ${current.displayName}${current.label ? '，' + current.label : ''}`}
              className="min-w-0 basis-full justify-between gap-2 @md:max-w-80 @md:grow @md:basis-72"
            >
              <span className="min-w-0 truncate" title={current.displayName}>
                {current.displayName}
              </span>
              {current.label && (
                <span className={cn('ml-auto max-w-3/5 truncate font-normal', current.tone)}>
                  {current.label}
                </span>
              )}
              <ChevronDown aria-hidden className="text-muted size-4 shrink-0" />
            </Button>
          </LanguageList>
          {attention.length > 0 && (
            <LanguageList
              choices={attention}
              current={current}
              label="待处理语言"
              onChoose={switchLanguage}
            >
              <Button
                variant="ghost"
                className="text-warning-soft-foreground shrink-0 gap-1.5"
                size="sm"
              >
                {attention.length} 门待处理
                <ChevronDown aria-hidden className="size-4" />
              </Button>
            </LanguageList>
          )}
        </>
      ) : (
        <ul aria-label="本题语言" className="contents min-w-0 flex-wrap gap-1 @md:flex">
          {configured.map(({ id, displayName, label, tone }) => {
            const selected = id === currentId;
            const statusId = `${sectionId}-status-${id}`;
            return (
              <li key={id} className="max-w-full min-w-0">
                <Button
                  aria-label={`${editable ? '编辑' : '查看'} ${displayName}`}
                  {...(label && { 'aria-describedby': statusId })}
                  aria-pressed={selected}
                  variant={selected ? 'secondary' : 'ghost'}
                  className="max-w-full min-w-0 justify-start gap-1.5 forced-colors:aria-pressed:outline"
                  onPress={() => onSelect(id)}
                >
                  <span
                    title={displayName}
                    className={cn('min-w-0 truncate', selected && 'font-semibold')}
                  >
                    {displayName}
                  </span>
                  {label && (
                    <span
                      id={statusId}
                      className={cn(
                        'inline-flex max-w-[65cqw] shrink-0 items-center gap-1 text-sm font-normal',
                        tone,
                      )}
                    >
                      {label === '可作答' && <Check aria-hidden className="size-4" />}
                      <span className="truncate" title={label}>
                        {label}
                      </span>
                    </span>
                  )}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {current && editable && configured.length > 1 && (
        <Dropdown>
          <Button
            isDisabled={saving}
            aria-label="当前语言操作"
            render={(props) => <button {...props} title={`${current.displayName} 操作`} />}
            variant="ghost"
            isIconOnly
            size="sm"
          >
            <MoreHorizontal aria-hidden />
          </Button>
          <Dropdown.Popover placement="bottom end" className="max-w-[calc(100vw-1.5rem)] min-w-44">
            <Dropdown.Menu>
              <Dropdown.Item
                id="remove"
                textValue={'移除 ' + current.displayName}
                variant="danger"
                onAction={() => onRemove(current.id)}
              >
                <Label className="wrap-anywhere">移除 {current.displayName}</Label>
              </Dropdown.Item>
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      )}
      {available.length === 0 ? null : configured.length >= maxLanguages ? (
        <span className="text-muted text-sm" role="status">
          已达 32 门上限
        </span>
      ) : (
        <LanguageList
          choices={available}
          label="可添加语言"
          onChoose={onAdd}
          capacity={maxLanguages - configured.length}
        >
          <Button
            variant="outline"
            size="sm"
            isDisabled={available.every(({ disabled }) => disabled)}
          >
            <Plus aria-hidden className="size-4" />
            {pendingRemoval ? '添加或恢复语言' : '添加语言'}
          </Button>
        </LanguageList>
      )}
      <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1">{tools}</div>
    </div>
  );
}
