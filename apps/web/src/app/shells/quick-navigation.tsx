import { Button, cn, Kbd, Modal, Tooltip, Typography } from '@heroui/react';
import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';

import { modKey } from '@/lib/use-mod-enter';

import type { QuickNavigationContent, Scope } from './quick-navigation-content';

function QuickNavigation({ scope, className }: { scope: Scope; className?: string }) {
  const [open, setOpen] = useState(false);
  const [Content, setContent] = useState<typeof QuickNavigationContent>();
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    const openFromKeyboard = (event: KeyboardEvent) => {
      if (
        open ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k' ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')
      ) {
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input, textarea, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="code-editor-host"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', openFromKeyboard);
    return () => window.removeEventListener('keydown', openFromKeyboard);
  }, [open]);

  useEffect(() => {
    if (!open || Content || loadFailed) return;
    let active = true;
    void import('./quick-navigation-content').then(
      (module) => {
        if (active) setContent(() => module.QuickNavigationContent);
      },
      () => {
        if (active) setLoadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [open, Content, loadFailed]);

  return (
    <>
      <Tooltip>
        <Button
          variant="ghost"
          aria-label="快速跳转"
          aria-keyshortcuts="Meta+K Control+K"
          aria-haspopup="dialog"
          aria-expanded={open}
          onPress={() => setOpen(true)}
          className={cn('min-w-9 px-2', className)}
        >
          <Search aria-hidden="true" />
          <span className={cn('hidden', scope === 'admin' ? 'lg:inline' : 'sm:inline')}>
            快速跳转
          </span>
          <Kbd
            aria-hidden="true"
            className={cn(
              'text-default-foreground/75 hidden px-1.5 font-mono',
              scope === 'admin' ? 'xl:inline' : 'lg:inline',
            )}
          >
            {modKey} K
          </Kbd>
        </Button>
        <Tooltip.Content>{`快速跳转（${modKey} K）`}</Tooltip.Content>
      </Tooltip>
      <Modal.Backdrop isOpen={open} onOpenChange={setOpen}>
        <Modal.Container placement="top" className="pt-[min(12dvh,6rem)]">
          <Modal.Dialog className="max-h-[80dvh] gap-0">
            <Modal.CloseTrigger aria-label="关闭快速跳转" />
            <Modal.Header className="pe-12 pb-3">
              <Modal.Heading>快速跳转</Modal.Heading>
            </Modal.Header>
            {Content ? (
              <Content scope={scope} onChoose={() => setOpen(false)} />
            ) : loadFailed ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <Typography type="body-sm" role="alert">
                  快速跳转暂时无法加载。
                </Typography>
                <Button variant="outline" onPress={() => setLoadFailed(false)}>
                  重试
                </Button>
              </div>
            ) : (
              <Typography type="body-sm" color="muted" className="px-4 py-3" role="status">
                正在打开快速跳转…
              </Typography>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}

export { QuickNavigation };
