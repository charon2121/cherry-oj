import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { modKey } from '@/lib/use-mod-enter';
import { cn } from '@/lib/utils';

import type { QuickNavigationContent, Scope } from './quick-navigation-content';

function QuickNavigation({ scope, className }: { scope: Scope; className?: string }) {
  const [open, setOpen] = useState(false);
  const [Content, setContent] = useState<typeof QuickNavigationContent>();
  const [loadFailed, setLoadFailed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const shouldReturnFocus = useRef(true);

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
        document.querySelector(
          '[role="dialog"][data-open], [role="alertdialog"][data-open], [aria-modal="true"]:not([data-ending-style])',
        )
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
      previousFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      shouldReturnFocus.current = true;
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

  function openChanged(next: boolean) {
    if (next) {
      previousFocus.current = trigger.current;
      shouldReturnFocus.current = true;
    }
    setOpen(next);
  }

  return (
    <Dialog open={open} onOpenChange={openChanged}>
      <DialogTrigger
        ref={trigger}
        render={
          <Button
            size="sm"
            variant="ghost"
            aria-label="快速跳转"
            aria-keyshortcuts="Meta+K Control+K"
            title={`快速跳转（${modKey} K）`}
            className={cn('gap-2 px-1.5 sm:px-2', className)}
          />
        }
      >
        <Search aria-hidden="true" />
        <span className={cn('hidden', scope === 'admin' ? 'lg:inline' : 'sm:inline')}>
          快速跳转
        </span>
        <kbd
          aria-hidden="true"
          className={cn(
            'rounded-micro border-border-soft bg-surface-subtle text-fg-meta hidden border px-1.5 py-0.5 font-mono text-xs',
            scope === 'admin' ? 'xl:inline' : 'lg:inline',
          )}
        >
          {modKey} K
        </kbd>
      </DialogTrigger>
      <DialogContent
        size="md"
        placement="top"
        initialFocus={input}
        finalFocus={() => {
          if (!shouldReturnFocus.current) return false;
          return previousFocus.current?.isConnected ? previousFocus.current : trigger.current;
        }}
        className="flex max-h-[75dvh] flex-col gap-0 overflow-hidden p-0 sm:p-0"
      >
        <DialogHeader className="px-4 pt-4 pr-14 pb-2.5">
          <DialogTitle>快速跳转</DialogTitle>
          <DialogDescription className="sr-only">
            输入题目标题、标识或页面名称。用方向键选择，回车打开。
          </DialogDescription>
        </DialogHeader>
        {Content ? (
          <Content
            scope={scope}
            input={input}
            onEscape={() => setOpen(false)}
            onChoose={() => {
              shouldReturnFocus.current = false;
              setOpen(false);
            }}
          />
        ) : loadFailed ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <p className="text-fg-2 text-sm" role="alert">
              快速跳转暂时无法加载。
            </p>
            <Button variant="secondary" size="sm" onClick={() => setLoadFailed(false)}>
              重试
            </Button>
          </div>
        ) : (
          <p className="text-fg-meta px-4 py-3 text-sm" role="status">
            正在打开快速跳转…
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export { QuickNavigation };
