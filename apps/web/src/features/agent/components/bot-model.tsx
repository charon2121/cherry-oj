import { Button, Description, Label, ListBox, Select, Typography } from '@heroui/react';
import { Boxes, Plus } from 'lucide-react';

import { OptionFilter } from '@/components/option-filter';
import type { AgentBot, AgentConfig } from '@/generated/api';

export function modelFor(config: AgentConfig, id: string | null) {
  return config.connections.find((item) => item.id === (id ?? config.defaultConnectionId));
}

// 指定的模型不可用时禁止回落到默认服务，避免把对话送到另一个地址。
export function chatConfig(config: AgentConfig, bot: AgentBot): AgentConfig {
  const current = modelFor(config, bot.connectionId);
  return {
    ...config,
    model: current?.name ?? null,
    baseUrl: current?.baseUrl ?? null,
    hasApiKey: !!current?.hasApiKey,
    enabled: bot.enabled && config.tasksEnabled && !!current?.available,
  };
}

type Props = {
  config: AgentConfig;
  selected: string | null;
  select: (id: string | null) => void;
  manage: (onCreated: (id: string) => void) => void;
  disabled: boolean;
};

export function BotModel({ config, selected, select, manage, disabled }: Props) {
  const fallback = modelFor(config, null);
  const follow = 'follow';
  const choices = (
    <ListBox
      className="max-h-72"
      renderEmptyState={() => (
        <Typography type="body-sm" className="p-2">
          没有匹配的模型
        </Typography>
      )}
    >
      <ListBox.Item id={follow} textValue={`跟随默认 · ${fallback?.name ?? ''}`}>
        <Label className="truncate">跟随默认 · {fallback?.name}</Label>
        <ListBox.ItemIndicator />
      </ListBox.Item>
      {config.connections.map((item) => (
        <ListBox.Item
          key={item.id}
          id={item.id}
          textValue={`${item.name} ${item.model} ${item.baseUrl}`}
        >
          <div className="grid min-w-0 flex-1">
            <Label className="truncate">
              {item.name}
              {!item.available && ' · 密钥不可用'}
            </Label>
            <Description className="truncate">
              {item.model} · {new URL(item.baseUrl).host}
            </Description>
          </div>
          <ListBox.ItemIndicator />
        </ListBox.Item>
      ))}
    </ListBox>
  );
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex items-center justify-between gap-1">
        <Label>使用模型</Label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          isDisabled={disabled}
          aria-label="模型连接"
          onPress={() => manage((id) => select(fallback ? id : null))}
        >
          {fallback ? <Boxes aria-hidden /> : <Plus aria-hidden />}
          {fallback ? '模型管理' : '添加模型'}
        </Button>
      </div>
      {fallback && (
        <Select
          aria-label="使用模型"
          className="w-full min-w-0"
          isDisabled={disabled}
          value={selected ?? follow}
          onChange={(key) => {
            if (typeof key === 'string') select(key === follow ? null : key);
          }}
        >
          <Select.Trigger className="w-full min-w-0">
            <Select.Value className="min-w-0 truncate">
              {() =>
                selected
                  ? (modelFor(config, selected)?.name ?? '请重新选择')
                  : `跟随默认 · ${fallback.name}`
              }
            </Select.Value>
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover className="max-w-[calc(100vw-2rem)]">
            {config.connections.length > 7 ? (
              <OptionFilter label="搜索模型">{choices}</OptionFilter>
            ) : (
              choices
            )}
          </Select.Popover>
        </Select>
      )}
    </div>
  );
}
