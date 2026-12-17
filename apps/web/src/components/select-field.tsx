import { cn, Description, FieldError, Label, ListBox, Select } from '@heroui/react';
import { type Ref } from 'react';

import type { FieldProps } from './form-field';

type SelectFieldProps = Omit<FieldProps, 'children' | 'label'> & {
  label: string;
  labelPlacement?: 'stacked' | 'hidden';
  triggerRef?: Ref<HTMLButtonElement>;
  items: readonly { value: string; label: string }[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
};

export function SelectField({
  items,
  value,
  onValueChange,
  triggerRef,
  labelPlacement,
  placeholder,
  ...field
}: SelectFieldProps) {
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
      onChange={(key) => onValueChange(String(key ?? ''))}
      className={cn('max-w-full min-w-0', field.className)}
      fullWidth={!compact}
    >
      <Label className={compact ? 'sr-only' : ''}>{field.label}</Label>
      <Select.Trigger
        ref={triggerRef}
        className={compact ? 'w-auto max-w-full min-w-0' : 'w-full min-w-0'}
      >
        <Select.Value className="min-w-0 truncate" />
        <Select.Indicator />
      </Select.Trigger>
      {field.description && <Description>{field.description}</Description>}
      {field.error && (
        <FieldError>
          <span role="alert">{field.error}</span>
        </FieldError>
      )}
      <Select.Popover className="max-w-[calc(100vw-1rem)] min-w-fit">
        <ListBox>
          {items.map((item) => (
            <ListBox.Item key={item.value} id={item.value} textValue={item.label}>
              <Label>{item.label}</Label>
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
