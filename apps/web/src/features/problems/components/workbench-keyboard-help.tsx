import { Keyboard } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { modKey } from '@/lib/use-mod-enter';

const helpShortcut = modKey === '⌘' ? '⌥ /' : 'Alt + /';
const saveShortcut = modKey === '⌘' ? '⌘ S' : 'Ctrl + S';

export function WorkbenchKeyboardHelp({ editable }: { editable: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const origin = useRef<HTMLElement>(null);

  useEffect(() => {
    function showShortcuts(event: KeyboardEvent) {
      if (
        open ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        !event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        (event.key !== '/' && event.code !== 'Slash')
      )
        return;

      const target = event.target;
      if (
        (target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.closest(
              'input, textarea, select, [role="textbox"], [role="combobox"], [role="dialog"], [role="menu"], [role="listbox"]',
            ))) ||
        document.querySelector('[role="dialog"][data-open], dialog[open]')
      )
        return;

      event.preventDefault();
      origin.current = target instanceof HTMLElement && target !== document.body ? target : null;
      setOpen(true);
    }

    window.addEventListener('keydown', showShortcuts);
    return () => window.removeEventListener('keydown', showShortcuts);
  }, [open]);

  const shortcuts = [
    { label: '切换分区按钮', keys: ['←', '→'] },
    { label: '进入聚焦的分区', keys: ['Enter'] },
    ...(editable ? [{ label: '保存当前题目的修改（弹窗内不生效）', keys: [saveShortcut] }] : []),
  ];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button ref={trigger} type="button" variant="ghost" className="px-2" />}
        aria-label="工作台快捷键"
        aria-keyshortcuts="Alt+/"
        title={`工作台快捷键（${helpShortcut}）`}
        onClick={() => {
          origin.current = trigger.current;
        }}
      >
        <Keyboard aria-hidden="true" />
        <span
          aria-hidden="true"
          className="text-muted-foreground hidden font-mono text-xs lg:inline"
        >
          {helpShortcut}
        </span>
      </DialogTrigger>
      <DialogContent
        initialFocus={heading}
        finalFocus={() => (origin.current?.isConnected ? origin.current : trigger.current)}
        className="sm:max-w-sm"
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
            工作台快捷键
          </DialogTitle>
          <DialogDescription>用 Tab 进入分区栏，再用方向键选择要编辑的部分。</DialogDescription>
        </DialogHeader>
        <dl className="divide-border divide-y">
          <div className="flex flex-wrap items-center justify-between gap-2 py-2">
            <dt className="text-secondary-foreground text-sm">查看此快捷键列表</dt>
            <dd>
              <Kbd>{helpShortcut}</Kbd>
            </dd>
          </div>
          {shortcuts.map(({ label, keys }) => (
            <div key={label} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <dt className="text-secondary-foreground text-sm">{label}</dt>
              <dd className="flex flex-wrap gap-1">
                {keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>知道了</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
