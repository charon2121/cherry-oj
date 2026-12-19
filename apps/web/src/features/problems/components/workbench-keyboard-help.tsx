import { Button, Kbd, Modal, Typography } from '@heroui/react';
import { type RefObject, useCallback, useEffect, useRef } from 'react';

import { modKey } from '@/lib/use-mod-enter';

const helpShortcut = modKey === '⌘' ? '⌥ /' : 'Alt + /';
const saveShortcut = modKey === '⌘' ? '⌘ S' : 'Ctrl + S';

export function WorkbenchKeyboardHelp({
  editable,
  open,
  setOpen,
  trigger,
}: {
  editable: boolean;
  open: boolean;
  setOpen: (next: boolean) => void;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const origin = useRef<HTMLElement>(null);

  const heading = useCallback(
    (node: HTMLElement | null) => {
      if (!node) return;
      node.focus();
      return () => {
        const target = origin.current;
        origin.current = null;
        requestAnimationFrame(() => (target?.isConnected ? target : trigger.current)?.focus());
      };
    },
    [trigger],
  );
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
        document.querySelector('[role="dialog"], dialog[open]')
      )
        return;

      event.preventDefault();
      origin.current = target instanceof HTMLElement && target !== document.body ? target : null;
      setOpen(true);
    }

    window.addEventListener('keydown', showShortcuts);
    return () => window.removeEventListener('keydown', showShortcuts);
  }, [open, setOpen]);

  const shortcuts = [
    { label: '切换分区', keys: ['↑', '↓', '←', '→'] },
    { label: '进入聚焦的分区', keys: ['Enter'] },
    ...(editable
      ? [
          { label: '题面 · 下一项', keys: [modKey, 'Enter'] },
          { label: '题面 · 上一项', keys: [modKey, 'Shift', 'Enter'] },
          { label: '测试点 · 新建下一组', keys: [modKey, 'Shift', 'Enter'] },
          { label: '测试点 · 重命名', keys: ['F2'] },
          { label: '保存当前分区的编辑', keys: [saveShortcut] },
        ]
      : []),
  ];

  return (
    <Modal.Backdrop isOpen={open} onOpenChange={setOpen}>
      <Modal.Container size="sm">
        <Modal.Dialog>
          <Modal.CloseTrigger aria-label="关闭" />
          <Modal.Header>
            <Modal.Heading ref={heading} tabIndex={-1} className="outline-none">
              工作台快捷键
            </Modal.Heading>
            <Typography type="body-sm" color="muted">
              用 Tab 进入分区栏，再用方向键选择要编辑的部分。
            </Typography>
          </Modal.Header>
          <Modal.Body className="text-foreground">
            <dl className="divide-border divide-y">
              <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                <dt className="text-default-foreground text-sm">查看此快捷键列表</dt>
                <dd>
                  <Kbd>{helpShortcut}</Kbd>
                </dd>
              </div>
              {shortcuts.map(({ label, keys }) => (
                <div key={label} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <dt className="text-default-foreground text-sm">{label}</dt>
                  <dd className="flex flex-wrap gap-1">
                    {keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="outline" onPress={() => setOpen(false)}>
              知道了
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
