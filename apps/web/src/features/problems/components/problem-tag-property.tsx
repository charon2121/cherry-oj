import { Button, Chip, CloseButton, Input, Popover, Toolbar } from '@heroui/react';
import { Plus, Tag } from 'lucide-react';
import { type KeyboardEvent, useId, useRef, useState } from 'react';

import { validProblemTag } from '../lib/problem-tags';

type ProblemTagPropertyProps = Readonly<{
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}>;

// 题目属性行中的标签选择器：已有标签以小徽章展示并支持一键移除；点击"添加标签"在弹出框内连续回车录入。
function focusTagInput(node: HTMLInputElement | null) {
  node?.focus({ preventScroll: true });
}

export function ProblemTagProperty({ value, onChange, disabled = false }: ProblemTagPropertyProps) {
  const group = useRef<HTMLDivElement>(null);
  const messageId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [showError, setShowError] = useState(false);
  const candidate = draft.trim();
  const error = !validProblemTag(candidate)
    ? '每个标签不能超过 32 个字符。'
    : value.includes(candidate)
      ? '这个标签已经添加。'
      : value.length >= 20
        ? '最多添加 20 个标签。'
        : undefined;
  const message = showError && error;

  const addDraft = () => {
    if (!candidate) return;
    if (error) {
      setShowError(true);
      return;
    }
    onChange([...value, candidate]);
    setDraft('');
    setShowError(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      setDraft('');
      setShowError(false);
      setOpen(false);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      addDraft();
    } else if (event.key === 'Backspace' && !draft && value.length > 0) {
      // 删完输入内容后仍按着退格时，不能连带删除之前录入的标签。
      if (event.repeat) return;
      onChange(value.slice(0, -1));
    }
  };

  const tags = value.map((tag, index) => (
    <Chip key={tag} variant="soft" className="max-w-full min-w-0">
      <Chip.Label className="min-w-0 wrap-anywhere whitespace-normal">{tag}</Chip.Label>
      {disabled ? null : (
        <CloseButton
          aria-label={`删除标签 ${tag}`}
          onPress={() => {
            // 末尾始终有添加按钮。移除当前按钮前把焦点交给下一个标签或添加入口。
            const next = group.current?.querySelectorAll('button')[index + 1];
            next?.focus({ preventScroll: true });
            onChange(value.filter((item) => item !== tag));
          }}
        />
      )}
    </Chip>
  ));
  const className = 'flex min-w-0 flex-wrap items-center gap-1.5';
  if (disabled) {
    return value.length ? (
      <div role="group" aria-label="题目标签" className={className}>
        {tags}
      </div>
    ) : null;
  }
  return (
    <Toolbar ref={group} aria-label="题目标签" className={className}>
      {tags}
      <Popover
        isOpen={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) addDraft();
        }}
      >
        <Button
          variant="ghost"
          size="sm"
          isIconOnly={value.length > 0}
          className="text-muted max-w-full min-w-0 gap-2"
          aria-label="添加标签"
        >
          {value.length === 0 ? (
            <>
              <Tag aria-hidden />
              添加标签
            </>
          ) : (
            <Plus aria-hidden />
          )}
        </Button>
        <Popover.Content placement="bottom start" className="w-64">
          <Popover.Dialog aria-label="添加标签" className="p-2">
            <Input
              ref={focusTagInput}
              aria-label="标签名"
              aria-invalid={!!message}
              aria-describedby={message ? messageId : undefined}
              value={draft}
              placeholder={value.length >= 20 ? '已达 20 个上限' : '标签名'}
              onChange={(event) => {
                setDraft(event.target.value);
                setShowError(false);
              }}
              onKeyDown={onKeyDown}
              fullWidth
            />
            {message ? (
              <p
                id={messageId}
                role="status"
                className="text-danger-soft-foreground min-w-0 px-3.5 py-2 text-sm"
              >
                {message}
              </p>
            ) : null}
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    </Toolbar>
  );
}
