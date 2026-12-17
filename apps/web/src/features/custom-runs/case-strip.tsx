import { Button, Dropdown, ScrollShadow } from '@heroui/react';
import { ChevronDown } from 'lucide-react';
import { type ReactNode, type Ref, useState } from 'react';

type Choice = {
  key: string;
  name: string;
  icon?: ReactNode;
  status?: string;
};

// 用例数超出当前栏宽时保留横向浏览，并提供不依赖触控板的直接选择。
export function CaseStrip({
  label,
  items,
  selected,
  selectedRef,
  onSelect,
}: {
  label: string;
  items: readonly Choice[];
  selected: string;
  selectedRef: Ref<HTMLButtonElement>;
  onSelect: (key: string) => void;
}) {
  const [overflow, setOverflow] = useState(false);
  return (
    <div className="flex min-w-[min(100%,10rem)] flex-1 items-center gap-1">
      <ScrollShadow
        role="group"
        aria-label={label}
        orientation="horizontal"
        size={14}
        hideScrollBar
        onVisibilityChange={(visibility) => setOverflow(visibility !== 'none')}
        className="flex min-w-0 flex-1 items-center gap-1"
      >
        {items.map((item) => (
          <Button
            key={item.key}
            ref={selected === item.key ? selectedRef : undefined}
            onPress={() => onSelect(item.key)}
            aria-pressed={selected === item.key}
            variant="ghost"
            size="sm"
            className="aria-pressed:bg-accent-soft aria-pressed:text-accent-soft-foreground shrink-0 focus-visible:-outline-offset-2 aria-pressed:font-semibold forced-colors:aria-pressed:outline"
          >
            {item.icon}
            {item.name}
            {item.status && <span className="sr-only">（{item.status}）</span>}
          </Button>
        ))}
      </ScrollShadow>
      {overflow && (
        <Dropdown>
          <Button size="sm" variant="ghost" isIconOnly aria-label="全部用例">
            <ChevronDown aria-hidden />
          </Button>
          <Dropdown.Popover className="max-h-[min(22rem,60dvh)] min-w-40" placement="bottom end">
            <Dropdown.Menu
              aria-label={label}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[selected]}
              onAction={(key) => onSelect(String(key))}
            >
              {items.map((item) => (
                <Dropdown.Item key={item.key} id={item.key} textValue={item.name}>
                  <Dropdown.ItemIndicator />
                  {item.icon}
                  {item.name}
                  {item.status && <span className="text-muted text-xs">{item.status}</span>}
                </Dropdown.Item>
              ))}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      )}
    </div>
  );
}
