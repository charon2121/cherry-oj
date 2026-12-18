import { cn, Description, FieldError, Label, ListBox, Select, Typography } from '@heroui/react';
import { type Ref, useState } from 'react';

import type { FieldProps } from './form-field';
import { OptionFilter } from './option-filter';

type SelectFieldProps = Omit<FieldProps, 'children' | 'label'> & {
  label: string;
  labelPlacement?: 'stacked' | 'hidden';
  triggerRef?: Ref<HTMLButtonElement>;
  items: readonly { value: string; label: string }[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  searchLabel?: string;
  searchKeys?: boolean;
};

export function SelectField({
  items,
  value,
  onValueChange,
  triggerRef,
  labelPlacement,
  placeholder,
  searchLabel,
  searchKeys = false,
  ...field
}: SelectFieldProps) {
  const searchable = searchLabel && items.length > 7;
  // 退出动效结束前再次打开时，旧的搜索框可能仍然挂载。
  const [session, setSession] = useState(0);
  const options = (
    <ListBox
      className={searchable ? 'max-h-72' : ''}
      renderEmptyState={() => (
        <Typography type="body-sm" color="muted" role="status" className="px-3 py-2">
          没有匹配的选项
        </Typography>
      )}
    >
      {items.map((item) => (
        <ListBox.Item key={item.value} id={item.value} textValue={item.label}>
          <Label className="wrap-anywhere">{item.label}</Label>
          <ListBox.ItemIndicator />
        </ListBox.Item>
      ))}
    </ListBox>
  );
  const compact = labelPlacement === 'hidden';
  const invalid = !!(field.invalid || field.error);
  return (
    <Select
      isDisabled={!!field.disabled}
      isRequired={!!field.required}
      isInvalid={invalid}
      validationBehavior="aria"
      placeholder={placeholder ?? '请选择'}
      value={value === '' && !items.some((item) => item.value === '') ? null : value}
      onOpenChange={(open) => {
        if (open && searchable) setSession((n) => n + 1);
      }}
      onChange={(key) => onValueChange(String(key ?? ''))}
      className={cn('max-w-full min-w-0', field.className)}
      fullWidth={!compact}
    >
      <Label className={compact ? 'sr-only' : ''}>{field.label}</Label>
      <Select.Trigger
        ref={triggerRef}
        className={compact ? 'w-auto max-w-full min-w-0' : 'w-full min-w-0'}
      >
        <Select.Value className="min-w-0 truncate">
          {({ selectedText, isPlaceholder }) =>
            isPlaceholder ? (
              (placeholder ?? '请选择')
            ) : (
              <span title={selectedText}>{selectedText}</span>
            )
          }
        </Select.Value>
        <Select.Indicator />
      </Select.Trigger>
      {field.description && <Description>{field.description}</Description>}
      {field.error && (
        <FieldError>
          <span role="alert">{field.error}</span>
        </FieldError>
      )}
      <Select.Popover className={cn('max-w-[calc(100vw-1rem)]', searchable ? 'w-72' : 'min-w-fit')}>
        {searchable ? (
          <OptionFilter key={session} label={searchLabel} includeKeys={searchKeys}>
            {options}
          </OptionFilter>
        ) : (
          options
        )}
      </Select.Popover>
    </Select>
  );
}
