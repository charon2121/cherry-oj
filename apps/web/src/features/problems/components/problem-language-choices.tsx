import { Button, cn, Dropdown, Label, ListBox, Popover } from '@heroui/react';
import { Check, ChevronDown, MoreHorizontal, Plus, Undo2 } from 'lucide-react';
import { type ReactElement, useState } from 'react';

import { OptionFilter } from '@/components/option-filter';
import type { PublishLanguageCheck } from '@/generated/api';

import { languageReadiness, type problemLanguageOptions } from '../lib/problem-language-options';

export const inlineLanguageLimit = 4;

type Option = ReturnType<typeof problemLanguageOptions>[number];
type Choice = Pick<Option, 'id' | 'displayName'> & {
  label: string;
  tone: string;
  disabled: boolean;
  select: () => void;
};

function LanguageList({
  choices,
  label,
  current,
  children,
}: {
  choices: Choice[];
  label: string;
  current?: Choice;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const list = (
    <ListBox
      aria-label={label}
      selectionMode="none"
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
          isDisabled={choice.disabled}
          onAction={() => {
            setOpen(false);
            choice.select();
          }}
        >
          <Label className="min-w-0 flex-1 wrap-anywhere">{choice.displayName}</Label>
          {choice.label && (
            <span className={cn('max-w-1/2 text-right text-sm', choice.tone)}>{choice.label}</span>
          )}
          {choice === current && <Check aria-label="当前语言" className="size-4 shrink-0" />}
        </ListBox.Item>
      ))}
    </ListBox>
  );
  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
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
  onChoose,
  onRemove,
}: {
  sectionId: string;
  options: Option[];
  currentId: string | undefined;
  checked: PublishLanguageCheck[] | undefined;
  sharedCalibration: boolean;
  editable: boolean;
  saving: boolean;
  catalogError: boolean;
  onChoose: (option: Option) => void;
  onRemove: (id: string) => void;
}) {
  const attention: Choice[] = [];
  const configured: Choice[] = [];
  const available: Choice[] = [];
  for (const option of options) {
    const { id, displayName, draft, original, issue, change } = option;
    const check = change ? undefined : checked?.find((item) => item.languageId === id);
    const label = draft
      ? [issue, change].filter(Boolean).join(' · ') || languageReadiness(check, sharedCalibration)
      : original
        ? '待移除 · 撤销'
        : '';
    const choice = {
      id,
      displayName,
      label,
      tone: cn(
        'text-muted',
        (issue || label === '无在线节点') && 'text-warning-soft-foreground',
        label === '可作答' && 'text-success-soft-foreground',
      ),
      disabled: !draft && (saving || (!original && catalogError)),
      select: () => onChoose(option),
    };
    if (draft) {
      configured.push(choice);
      if (issue || (label && check && !check.ready)) attention.push(choice);
    } else if (editable) available.push(choice);
  }
  const current = configured.find(({ id }) => id === currentId);
  const actions = current && editable && configured.length > 1 && (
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
  );
  const pendingRemoval = available.some(({ label }) => label);
  // 目录规模决定如何添加，本题语言的数量独立决定如何切换。
  const configuredPicker = current && configured.length > inlineLanguageLimit;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {configuredPicker ? (
        <>
          <div className="flex w-full min-w-0 items-center gap-1 @md:max-w-96 @md:flex-1">
            <LanguageList choices={configured} current={current} label="本题语言">
              <Button
                variant="outline"
                aria-label={`本题语言 ${current.displayName}${current.label ? '，' + current.label : ''}`}
                className="min-w-0 flex-1 justify-between gap-2"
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
            {actions}
          </div>
          {attention.length > 0 && (
            <LanguageList choices={attention} current={current} label="待处理语言">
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
        <ul aria-label="本题语言" className="contents min-w-0 flex-wrap gap-1.5 @md:flex">
          {configured.map(({ id, displayName, label, tone, select }) => {
            const selected = id === currentId;
            const statusId = `${sectionId}-status-${id}`;
            return (
              <li
                key={id}
                className={cn(
                  'flex min-w-0 items-center rounded-xl border transition-colors motion-reduce:transition-none',
                  selected
                    ? 'border-accent/60 bg-accent-soft/50 text-foreground forced-colors:outline'
                    : 'bg-surface text-surface-foreground',
                  selected && actions && 'pr-1',
                )}
              >
                <Button
                  aria-label={`${editable ? '编辑' : '查看'} ${displayName}`}
                  {...(label && { 'aria-describedby': statusId })}
                  aria-pressed={selected}
                  variant="ghost"
                  className="aria-pressed:hover:text-foreground h-auto min-w-0 flex-wrap justify-start gap-x-2 gap-y-0.5 px-3 py-2 text-left whitespace-normal aria-pressed:hover:bg-transparent"
                  onPress={select}
                >
                  <span
                    title={displayName}
                    className={cn('max-w-full min-w-0 truncate', selected && 'font-semibold')}
                  >
                    {displayName}
                  </span>
                  {label && (
                    <span
                      id={statusId}
                      className={cn(
                        'inline-flex min-w-0 items-center gap-1 text-sm font-normal wrap-anywhere',
                        tone,
                      )}
                    >
                      {label === '可作答' && <Check aria-hidden className="size-4" />}
                      {label}
                    </span>
                  )}
                </Button>
                {selected && actions}
              </li>
            );
          })}
        </ul>
      )}
      {available.length === 0 ? null : configured.length >= 32 ? (
        <span className="text-muted ml-auto text-sm" role="status">
          已达 32 门上限
        </span>
      ) : options.length > inlineLanguageLimit ? (
        <LanguageList choices={available} label="可添加语言">
          <Button
            variant="outline"
            className="ml-auto shrink-0"
            isDisabled={available.every(({ disabled }) => disabled)}
          >
            <Plus aria-hidden className="size-4" />
            {pendingRemoval ? '添加或恢复语言' : '添加语言'}
          </Button>
        </LanguageList>
      ) : (
        <ul aria-label="可添加语言" className="flex min-w-0 flex-wrap gap-1 @md:ml-auto">
          {available.map(({ id, displayName, label, disabled, select }) => (
            <li key={id} className="min-w-0">
              <Button
                aria-label={`${label ? '撤销移除' : '添加'} ${displayName}`}
                className="max-w-full min-w-0 gap-1"
                variant={label ? 'secondary' : 'ghost'}
                size="sm"
                isDisabled={disabled}
                onPress={select}
              >
                {label ? (
                  <Undo2 aria-hidden className="size-4" />
                ) : (
                  <Plus aria-hidden className="size-4" />
                )}
                <span title={displayName} className="truncate">
                  {displayName}
                </span>
                {label && <span>{label}</span>}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
