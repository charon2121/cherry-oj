import { Label, Switch, ToggleButton, ToggleButtonGroup, Typography } from '@heroui/react';

import type { AgentBot, AgentTool } from '@/generated/api';

type Policy = Pick<AgentBot, 'autonomy' | 'scope' | 'tools'>;

const modes = {
  ADVISOR: ['顾问', '查询、分析和生成对话草稿，不能写入业务。'],
  COPILOT: ['协作', '查询可直接执行，写入和运行前由你审批。'],
  AUTONOMOUS: ['自主', '授权内自动处理。应用程序生成的候选数据、标定和停止其他任务仍需审批。'],
} satisfies Record<AgentBot['autonomy'], [string, string]>;

const publicTools = ['problem_update_public', 'problem_revert'];
export function isVisibleTool(tool: AgentTool, value: Policy) {
  if (value.autonomy === 'ADVISOR' && tool.approval) return false;
  return tool.name !== 'problem_publish' && !publicTools.includes(tool.name);
}

export function BotPolicy({
  value,
  update,
  catalog,
}: {
  value: Policy;
  update: (value: Partial<Policy>) => void;
  catalog: AgentTool[];
}) {
  const canEdit = value.scope === 'ALL' && value.tools.includes('problem_update_public');
  const names = publicTools.filter((name) => catalog.some((tool) => tool.name === name));
  return (
    <div className="grid min-w-0 gap-3">
      <Label>工作模式</Label>
      <ToggleButtonGroup
        aria-label="工作模式"
        selectionMode="single"
        disallowEmptySelection
        className="w-full"
        selectedKeys={[value.autonomy]}
        onSelectionChange={(keys) => {
          const autonomy = (Object.keys(modes) as AgentBot['autonomy'][]).find((key) =>
            keys.has(key),
          );
          if (autonomy && autonomy !== value.autonomy)
            update({
              autonomy,
              // 操作从逐次审批变为自动生效时，须单独选择公开权限。
              ...(autonomy !== 'COPILOT' && {
                tools: value.tools.filter((name) => name !== 'problem_publish'),
              }),
            });
        }}
      >
        {Object.entries(modes).map(([id, [label]]) => (
          <ToggleButton key={id} id={id} className="flex-1">
            {label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Typography type="body-sm" color="muted">
        {modes[value.autonomy][1]}
        {value.autonomy !== 'ADVISOR' && !canEdit && ' 未开放公开题面编辑。'}
      </Typography>
      {value.autonomy === 'AUTONOMOUS' && value.tools.includes('testdata_edit') && (
        <Typography type="body-sm" className="text-warning-soft-foreground">
          私有题测试点会直接保存，包括删除和整套替换。数据变更后需重新确认运行限制。
        </Typography>
      )}
      {value.autonomy !== 'ADVISOR' && catalog.some((t) => t.name === 'problem_publish') && (
        <Switch
          isSelected={value.tools.includes('problem_publish')}
          onChange={(on) =>
            update({
              tools: on
                ? [...value.tools, 'problem_publish']
                : value.tools.filter((name) => name !== 'problem_publish'),
            })
          }
        >
          <Switch.Content>
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
            {value.autonomy === 'AUTONOMOUS' ? '允许自动公开私有题' : '允许申请公开私有题'}
          </Switch.Content>
        </Switch>
      )}
      {value.autonomy !== 'ADVISOR' && names.includes('problem_update_public') && (
        <div className="grid gap-2">
          <Switch
            isSelected={canEdit}
            onChange={(on) =>
              update({
                scope: on ? 'ALL' : 'PRIVATE',
                tools: on
                  ? [...new Set([...value.tools, ...names])]
                  : value.tools.filter((name) => !publicTools.includes(name)),
              })
            }
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
              允许编辑和撤销公开题面
            </Switch.Content>
          </Switch>
          {canEdit && value.autonomy === 'AUTONOMOUS' && (
            <Typography type="body-sm" className="text-warning-soft-foreground">
              公开题面修改会直接生效。保留原权限且没有后续修改时可撤销。
            </Typography>
          )}
        </div>
      )}
    </div>
  );
}
