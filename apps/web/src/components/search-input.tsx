import { Search } from 'lucide-react';
import type { ComponentProps } from 'react';

import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Kbd } from '@/components/ui/kbd';

export function SearchInput({
  containerClassName,
  shortcut,
  ...props
}: ComponentProps<'input'> & { containerClassName?: string; shortcut?: string }) {
  return (
    <InputGroup className={containerClassName}>
      <InputGroupInput type="search" placeholder="搜索…" {...props} />
      <InputGroupAddon>
        <Search aria-hidden />
      </InputGroupAddon>
      {shortcut && (
        <InputGroupAddon align="inline-end">
          <Kbd aria-hidden className="rounded border px-1.5 font-mono text-xs">
            {shortcut}
          </Kbd>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
