import { Button, Checkbox, Disclosure } from '@heroui/react';
import { ShieldCheck } from 'lucide-react';

import type { AgentBot, AgentTool } from '@/generated/api';

export function ToolPermissions({
  autonomy,
  tools,
  selected,
  change,
}: {
  autonomy: AgentBot['autonomy'];
  tools: AgentTool[];
  selected: string[];
  change: (next: string[]) => void;
}) {
  const groups = new Map<string, AgentTool[]>();
  for (const tool of tools) {
    const group = groups.get(tool.group) ?? [];
    group.push(tool);
    groups.set(tool.group, group);
  }
  function select(items: AgentTool[], on: boolean) {
    const names = new Set(items.map((t) => t.name));
    change(
      on ? [...new Set([...selected, ...names])] : selected.filter((value) => !names.has(value)),
    );
  }
  return (
    <div className="divide-separator border-separator divide-y rounded-xl border px-3">
      {[...groups.entries()].map(([name, items]) => {
        const count = items.filter((item) => selected.includes(item.name)).length;
        return (
          <Disclosure key={name} className="py-1">
            <Disclosure.Heading className="flex items-center gap-2">
              <Checkbox
                aria-label={`授权全部${name}工具`}
                isSelected={count === items.length}
                isIndeterminate={count > 0 && count < items.length}
                onChange={(on) => select(items, on)}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                </Checkbox.Content>
              </Checkbox>
              <Button
                type="button"
                variant="ghost"
                slot="trigger"
                className="min-w-0 flex-1 justify-between"
              >
                <span>{name}</span>
                <span className="text-muted ml-auto font-normal tabular-nums">
                  已选 {count} / {items.length}
                </span>
                <Disclosure.Indicator />
              </Button>
            </Disclosure.Heading>
            <Disclosure.Content>
              <Disclosure.Body className="grid gap-3 py-3 pl-3">
                {items.map((item) => (
                  <Checkbox
                    key={item.name}
                    isSelected={selected.includes(item.name)}
                    onChange={(on) => select([item], on)}
                  >
                    <Checkbox.Content className="items-start gap-3">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <span className="grid gap-1 text-sm">
                        <span className="flex flex-wrap gap-x-2">
                          {item.label}
                          {item.approval &&
                            (autonomy !== 'AUTONOMOUS' ||
                              ['testdata_apply', 'calibration_run', 'task_cancel'].includes(
                                item.name,
                              )) && (
                              <span className="text-warning-soft-foreground inline-flex items-center gap-1 text-xs">
                                <ShieldCheck aria-hidden className="size-3.5" />
                                需审批
                              </span>
                            )}
                        </span>
                        <span className="text-muted text-xs font-normal wrap-anywhere">
                          {item.description}
                        </span>
                      </span>
                    </Checkbox.Content>
                  </Checkbox>
                ))}
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
        );
      })}
    </div>
  );
}
