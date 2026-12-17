import { Button, Drawer } from '@heroui/react';
import { Menu } from 'lucide-react';
import type { ReactNode } from 'react';

export function PhoneMenu({
  name,
  children,
  className,
}: {
  name: string;
  className: string;
  children: (close: () => void) => ReactNode;
}) {
  return (
    <Drawer>
      <Button className={className} aria-label={'打开' + name} variant="ghost" isIconOnly>
        <Menu aria-hidden />
      </Button>
      <Drawer.Backdrop>
        <Drawer.Content placement="left" className="w-72 max-w-[92vw]">
          <Drawer.Dialog>
            {({ close }) => (
              <>
                <Drawer.CloseTrigger aria-label={'关闭' + name} />
                <Drawer.Header>
                  <Drawer.Heading>{name}</Drawer.Heading>
                </Drawer.Header>
                <Drawer.Body className="flex min-h-0 flex-1 flex-col gap-4 px-4">
                  {children(close)}
                </Drawer.Body>
              </>
            )}
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}
