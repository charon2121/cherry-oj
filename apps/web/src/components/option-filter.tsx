import { Autocomplete, SearchField, useFilter } from '@heroui/react';
import type { ReactNode } from 'react';

export function OptionFilter({
  children,
  label,
  placeholder = label,
  includeKeys = true,
  matchesName,
}: {
  children: ReactNode;
  label: string;
  placeholder?: string;
  includeKeys?: boolean;
  matchesName?: (name: string, query: string) => boolean;
}) {
  const { contains } = useFilter({ sensitivity: 'base' });
  return (
    <Autocomplete.Filter
      filter={(name, input, item) => {
        const text = input.trim();
        return (
          (matchesName ?? contains)(name, text) || (includeKeys && contains(String(item.key), text))
        );
      }}
    >
      <SearchField
        aria-label={label}
        // eslint-disable-next-line jsx-a11y/no-autofocus -- 主动展开长列表后可直接搜索。
        autoFocus
        variant="secondary"
        className="shrink-0 px-2 pt-2"
      >
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input className="min-w-0" placeholder={placeholder} />
          <SearchField.ClearButton aria-label="清除搜索" />
        </SearchField.Group>
      </SearchField>
      {children}
    </Autocomplete.Filter>
  );
}
