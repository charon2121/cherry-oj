import { type RefObject, useEffect, useEffectEvent } from 'react';

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** 界面上显示的修饰键：Mac 是 ⌘，其他系统是 Ctrl。 */
export const modKey = mac ? '⌘' : 'Ctrl';

/** 在作答区捕获快捷键，先于编辑器的换行命令处理。题面与挂在外部的浮层有自己的键盘操作。 */
export function useModEnter(
  scope: RefObject<HTMLElement | null>,
  shift: boolean,
  handler: () => void,
) {
  const trigger = useEffectEvent(handler);
  useEffect(() => {
    const pane = scope.current;
    if (!pane) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Enter' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey !== shift ||
        !(event.target instanceof Element) ||
        event.target.closest('[hidden], [inert], [role="dialog"], [role="alertdialog"], input')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) trigger();
    };
    pane.addEventListener('keydown', onKeyDown, true);
    return () => pane.removeEventListener('keydown', onKeyDown, true);
  }, [scope, shift]);
}
