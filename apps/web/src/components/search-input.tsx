import { cn, InputGroup, Kbd } from '@heroui/react';
import { Search } from 'lucide-react';
import type { ComponentProps } from 'react';

export function SearchInput({
  containerClassName,
  shortcut,
  ...props
}: ComponentProps<typeof InputGroup.Input> & { containerClassName?: string; shortcut?: string }) {
  return (
    <InputGroup className={cn('min-w-0', containerClassName)}>
      <InputGroup.Prefix>
        <Search className="size-4" aria-hidden />
      </InputGroup.Prefix>
      <InputGroup.Input className="min-w-0" type="search" placeholder="搜索…" {...props} />
      {shortcut && (
        <InputGroup.Suffix>
          <Kbd aria-hidden>
            <Kbd.Content>{shortcut}</Kbd.Content>
          </Kbd>
        </InputGroup.Suffix>
      )}
    </InputGroup>
  );
}
