import { cn, Label, ListBox, Select, Typography } from '@heroui/react';

import { OptionFilter } from '@/components/option-filter';

type AnswerLanguagePickerProps = {
  languages: readonly { id: string; displayName: string }[];
  value: string | null;
  onChange: (id: string) => void;
  isDisabled?: boolean;
  label?: string;
};

export function AnswerLanguagePicker({
  languages,
  value,
  onChange,
  isDisabled = false,
  label = '作答语言',
}: AnswerLanguagePickerProps) {
  // 一屏能列完时，直接选取可以避免触屏用户打开菜单就弹出键盘。
  const searchable = languages.length > 7;
  const list = (
    <ListBox
      className="max-h-72"
      renderEmptyState={() => (
        <Typography type="body-sm" color="muted" role="status" className="px-3 py-2">
          没有匹配的语言
        </Typography>
      )}
    >
      {languages.map(({ id, displayName }) => (
        <ListBox.Item key={id} id={id} textValue={displayName}>
          <Label className="wrap-anywhere">{displayName}</Label>
          <ListBox.ItemIndicator />
        </ListBox.Item>
      ))}
    </ListBox>
  );

  return (
    <Select
      className="w-42 max-w-full min-w-0"
      isDisabled={isDisabled || !languages.length}
      value={value}
      onChange={(key) => {
        if (typeof key === 'string' && key !== value) onChange(key);
      }}
    >
      <Label className="sr-only">{label}</Label>
      <Select.Trigger className="w-full min-w-0">
        <Select.Value className="min-w-0 truncate">
          {({ selectedText }) => <span title={selectedText}>{selectedText || label}</span>}
        </Select.Value>
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover
        placement="bottom start"
        className={cn('max-w-[calc(100vw-1.5rem)]', searchable && 'w-64')}
      >
        {searchable ? <OptionFilter label="搜索语言">{list}</OptionFilter> : list}
      </Select.Popover>
    </Select>
  );
}
