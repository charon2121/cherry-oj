import { Button, Checkbox, Disclosure } from '@heroui/react';
import { ShieldCheck } from 'lucide-react';

import type { AgentBot, AgentTool } from '@/generated/api';

import { generationAvailable } from '../api/test-data';

const environment: Record<string, string> = {
  environment_describe: '核对当前授权、部署条件和执行预算。',
  resource_list: '按已有权限浏览资源。查找私有题需同时授权查找和读取题目，仅提供元信息。',
  resource_inspect: '读取指定对象的状态、版本与可用条件。',
  resource_relations: '查找与目标题目或任务有关的资源。',
  resource_compare: '比较同类对象的可见字段和验证结果。',
  evidence_read: '分段读取本次工作的执行回执。',
  environment_changes: '查看构建、验证与任务历史，比较相邻时段的提交统计。',
  condition_wait: '等待语言上线、有可用容量或作业结束，满足条件后继续原工作。',
};

// 工具目录还包含给模型的传参规则。授权时只展示可访问的数据和操作。
function scope(tool: AgentTool, sandboxEnabled: boolean, selected: string[]) {
  if (Object.hasOwn(environment, tool.name)) return environment[tool.name];
  if (tool.name === 'problem_set_languages')
    return '新增或更新私有题的初始代码和驱动，保留其他语言。';
  if (tool.name === 'testdata_verify') {
    if (!generationAvailable(sandboxEnabled, tool))
      return '当前环境没有受信隔离沙箱，无法验证测试数据和自编预期。';
    return '在隔离沙箱核对私有题的数据、候选或自编预期。授权后，验驱动前须先核对同批边界用例。';
  }
  if (tool.name === 'problem_verify_driver') {
    if (!generationAvailable(sandboxEnabled, tool))
      return '当前环境没有受信隔离沙箱，核心代码题只能保留草稿。';
    return selected.includes('problem_set_languages')
      ? '用正确解和错解核对边界及正式数据，失败后可修复驱动并复验。'
      : '用正确解和错解验证驱动。自动修复还需授权「配置私有题语言」。';
  }
  if (tool.name === 'language_list') return '查询平台语言、在线支持和可用的运行配置。';
  if (tool.name === 'problem_set_limits') return '为私有题手动设置基准或单语言覆盖，无需标程。';
  if (tool.name === 'testdata_list')
    return '查看测试点名称、顺序、总数和数据指纹，不读取文件内容。';
  if (tool.name === 'testdata_edit') return '新增、修改、删除或整套替换，不执行程序或验题。';
  if (tool.name === 'testdata_generate') {
    if (!generationAvailable(sandboxEnabled, tool))
      return selected.includes('artifact_create')
        ? '当前环境不能运行。可通过「保存对话产物」起草生成器、标程和参数。'
        : '当前环境不能运行。授权「保存对话产物」后可起草生成器、标程和参数。';
    return '为私有题运行 C++ 生成器和标程。只生成候选，应用需另行审批。';
  }
  if (tool.name === 'artifact_create' && !sandboxEnabled)
    return '保存草稿、程序和报告。可起草生成器与标程，当前环境不能运行。';
  return tool.description;
}

export function ToolPermissions({
  autonomy,
  sandboxEnabled,
  tools,
  selected,
  change,
}: {
  autonomy: AgentBot['autonomy'];
  sandboxEnabled: boolean;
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
                          {scope(item, sandboxEnabled, selected)}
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
