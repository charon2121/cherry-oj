import {
  Alert,
  Button,
  Checkbox,
  Disclosure,
  FieldError,
  Form,
  Input,
  Label,
  Modal,
  NumberField,
  Spinner,
  Switch,
  TextArea,
  TextField,
  Typography,
} from '@heroui/react';
import { useMutation } from '@tanstack/react-query';
import { ChevronRight, Plug, ShieldCheck } from 'lucide-react';
import { useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot, AgentBotRequest, AgentConfig, AgentTool } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi } from '../api/agent-api';
import { AvatarPicker } from './avatar-picker';
import { BotMark } from './bot-mark';

function ToolPermissions({
  tools,
  selected,
  change,
}: {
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
                  {count} / {items.length}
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
                          {item.approval && (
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

type BotDraft = Omit<AgentBotRequest, 'avatarFileId'> & { photo: string | Blob | null };

type EditorProps = {
  initial?: AgentBot;
  config: AgentConfig;
  onConfigure: () => void;
  onClose: () => void;
  onSaved: (bot: AgentBot) => void;
};

export function BotEditor({ initial, config, onConfigure, onClose, onSaved }: EditorProps) {
  const owner = useAdminId();
  const [value, setValue] = useState<BotDraft>(() => ({
    name: initial?.name ?? '',
    avatar: initial?.avatar ?? 'BOT',
    photo: initial?.avatarFileId ?? null,
    instructions: initial?.instructions ?? '',
    tools:
      initial?.tools ??
      config.tools.filter((t) => !t.approval && !t.name.startsWith('memory_')).map((t) => t.name),
    memoryEnabled: initial?.memoryEnabled ?? false,
    maxSteps: initial?.maxSteps ?? 12,
    tokenBudget: initial?.tokenBudget ?? 100000,
  }));
  const update = (patch: Partial<BotDraft>) => setValue((old) => ({ ...old, ...patch }));
  const upload = useMutation({
    gcTime: 0,
    mutationFn: (photo: Blob) => agentApi.uploadAvatar(owner, photo),
  });
  const save = useMutation({
    gcTime: 0,
    mutationFn: async ({ photo, ...fields }: BotDraft) => {
      // 裁剪和取消均在本地完成。头像已上传但保存失败时，重试沿用同一个文件。
      let avatarFileId: string | null;
      if (photo instanceof Blob) {
        const file =
          upload.variables === photo && upload.data ? upload.data : await upload.mutateAsync(photo);
        avatarFileId = file.id;
      } else {
        avatarFileId = photo;
      }
      const body = { ...fields, avatarFileId };
      return initial
        ? agentApi.editBot(owner, initial.id, { ...body, version: initial.version })
        : agentApi.createBot(owner, body);
    },
    onSuccess: onSaved,
  });
  const invalidName = value.name.length > 0 && (!value.name.trim() || [...value.name].length > 40);
  const long = [...value.instructions].length > 4000;
  const samePolicy =
    initial !== undefined &&
    initial.instructions === value.instructions &&
    initial.maxSteps === value.maxSteps &&
    initial.tokenBudget === value.tokenBudget &&
    initial.memoryEnabled === value.memoryEnabled &&
    initial.tools.length === value.tools.length &&
    initial.tools.every((name) => value.tools.includes(name));
  const unchanged =
    samePolicy &&
    initial.name === value.name.trim() &&
    initial.avatar === value.avatar &&
    initial.avatarFileId === value.photo;
  const selected = config.tools.filter(
    (tool) => value.memoryEnabled || !tool.name.startsWith('memory_'),
  );
  return (
    <Modal.Backdrop
      isOpen
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
      isDismissable={false}
      isKeyboardDismissDisabled={save.isPending}
    >
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog>
          <Modal.Header>
            <Modal.Heading>{initial ? '编辑 Bot' : '创建 Bot'}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <Form
              id="agent-bot"
              className="grid grid-cols-1 gap-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!invalidName && !long && !unchanged && !save.isPending)
                  save.mutate({ ...value, name: value.name.trim() });
              }}
            >
              <div className="flex items-center gap-4">
                <BotMark
                  avatar={value.avatar}
                  avatarFileId={typeof value.photo === 'string' ? value.photo : null}
                  preview={value.photo instanceof Blob ? value.photo : null}
                  large
                />
                <TextField
                  name="name"
                  className="min-w-36 flex-1"
                  value={value.name}
                  onChange={(name) => update({ name })}
                  isRequired
                  isInvalid={invalidName}
                >
                  <Label>名称</Label>
                  <Input placeholder="例如，算法出题助手" />
                  <FieldError>
                    {invalidName ? '请输入 1 至 40 个字符。' : '请填写名称。'}
                  </FieldError>
                </TextField>
              </div>
              <AvatarPicker
                value={value}
                initial={initial}
                disabled={save.isPending}
                choose={update}
              />
              <Button
                type="button"
                variant="tertiary"
                className="min-w-0 justify-start"
                fullWidth
                onPress={onConfigure}
                isDisabled={save.isPending}
              >
                <Plug aria-hidden />
                模型连接
                <span className="text-muted ml-auto min-w-0 truncate font-normal">
                  {config.model ?? '未配置'}
                </span>
                <ChevronRight aria-hidden />
              </Button>
              <TextField
                name="instructions"
                value={value.instructions}
                onChange={(instructions) => update({ instructions })}
                isInvalid={long}
              >
                <Label>工作指令</Label>
                <TextArea
                  rows={4}
                  placeholder="描述它的职责、偏好和工作方式"
                  className="resize-y"
                />
                <FieldError>最多 4,000 个字符。</FieldError>
              </TextField>
              <Switch
                isSelected={value.memoryEnabled}
                onChange={(memoryEnabled) =>
                  update({
                    memoryEnabled,
                    tools: memoryEnabled
                      ? value.tools
                      : value.tools.filter((name) => !name.startsWith('memory_')),
                  })
                }
              >
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  使用本 Bot 的长期记忆
                </Switch.Content>
              </Switch>
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Typography type="h6">工具授权</Typography>
                  <Typography type="body-sm" color="muted">
                    隔离执行{config.sandboxEnabled ? '已启用' : '未启用'}
                  </Typography>
                </div>
                <ToolPermissions
                  tools={selected}
                  selected={value.tools}
                  change={(tools) => update({ tools })}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <NumberField
                  minValue={1}
                  maxValue={32}
                  value={value.maxSteps}
                  onChange={(maxSteps) => update({ maxSteps })}
                  isRequired
                >
                  <Label>每项任务最多调用次数</Label>
                  <NumberField.Group>
                    <NumberField.DecrementButton />
                    <NumberField.Input className="min-w-0 flex-1" />
                    <NumberField.IncrementButton />
                  </NumberField.Group>
                  <FieldError>请输入 1 至 32。</FieldError>
                </NumberField>
                <NumberField
                  minValue={1024}
                  maxValue={500000}
                  value={value.tokenBudget}
                  onChange={(tokenBudget) => update({ tokenBudget })}
                  isRequired
                >
                  <Label>每项任务 Token 预算</Label>
                  <NumberField.Group>
                    <NumberField.Input className="w-full min-w-0" />
                  </NumberField.Group>
                  <FieldError>请输入 1,024 至 500,000。</FieldError>
                </NumberField>
              </div>
              {initial && !samePolicy && (
                <Alert status="warning">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>
                      保存后将停止该 Bot 的进行中任务，并取消已有提醒和订阅。
                    </Alert.Title>
                  </Alert.Content>
                </Alert>
              )}
              <ErrorNotice
                message={save.isError ? apiErrorMessage(save.error, '保存失败。') : undefined}
              />
            </Form>
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="tertiary" isDisabled={save.isPending}>
              取消
            </Button>
            <Button
              type="submit"
              form="agent-bot"
              isPending={save.isPending}
              isDisabled={unchanged}
            >
              {save.isPending && <Spinner size="sm" color="current" aria-hidden />}
              {initial ? '保存设置' : '创建并对话'}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
