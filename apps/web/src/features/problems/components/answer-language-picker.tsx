import {
  Autocomplete,
  cn,
  Label,
  ListBox,
  SearchField,
  Select,
  Typography,
  useFilter,
} from '@heroui/react';

type AnswerLanguagePickerProps = {
  languages: readonly { id: string; displayName: string }[];
  value: string;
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
  const { contains } = useFilter({ sensitivity: 'base' });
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
          {({ selectedText }) => <span title={selectedText}>{selectedText}</span>}
        </Select.Value>
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover
        placement="bottom start"
        className={cn('max-w-[calc(100vw-1.5rem)]', searchable && 'w-64')}
      >
        {searchable ? (
          <Autocomplete.Filter
            filter={(name, input, item) => {
              const text = input.trim();
              return contains(name, text) || contains(String(item.key), text);
            }}
          >
            <SearchField
              aria-label="搜索语言"
              // eslint-disable-next-line jsx-a11y/no-autofocus -- 主动展开长列表后可直接搜索。
              autoFocus
              variant="secondary"
              className="shrink-0 px-2 pt-2"
            >
              <SearchField.Group>
                <SearchField.SearchIcon />
                <SearchField.Input className="min-w-0" placeholder="搜索语言" />
                <SearchField.ClearButton aria-label="清除搜索" />
              </SearchField.Group>
            </SearchField>
            {list}
          </Autocomplete.Filter>
        ) : (
          list
        )}
      </Select.Popover>
    </Select>
  );
}
