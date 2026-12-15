import { Menu } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';

export function PhoneMenu({
  name,
  children,
  className,
}: {
  name: string;
  className: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button
            className={className}
            aria-label={'打开' + name}
            title={'打开' + name}
            variant="ghost"
            size="icon"
          >
            <Menu aria-hidden />
          </Button>
        }
      />
      <SheetContent
        closeLabel={'关闭' + name}
        side="left"
        className="w-72 max-w-[92vw] overflow-y-auto p-4 sm:max-w-xs"
      >
        <SheetTitle className="px-2">{name}</SheetTitle>
        {children(() => setOpen(false))}
      </SheetContent>
    </Sheet>
  );
}
