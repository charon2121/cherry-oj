import {
  AlertDialog,
  Button,
  FieldError,
  Form,
  Input,
  Label,
  Modal,
  TextField,
  toast,
  Typography,
} from '@heroui/react';
import { useMutation } from '@tanstack/react-query';
import { Copy, Eraser, PauseCircle, PlayCircle, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, canKeepChat } from '../api/agent-api';
import { BotMark } from './bot-mark';

export function botActions(enabled: boolean) {
  return [
    ['copy', '复制 Bot', Copy],
    enabled
      ? (['disable', '停用 Bot', PauseCircle] as const)
      : (['enable', '启用 Bot', PlayCircle] as const),
    ['clear', '清空聊天记录', Eraser],
    ['delete', '删除 Bot', Trash2],
  ] as const;
}

export type BotAction = ReturnType<typeof botActions>[number][0];
export type BotOperation = {
  kind: BotAction;
  bot: AgentBot;
  revision: number | undefined;
};

const confirmations = {
  disable: ['停用', '未完成的任务会停止，待审批操作会取消。聊天和记忆保留，提醒与订阅暂停。'],
  enable: ['启用', '可以继续聊天，订阅和未到期的提醒恢复生效。不会重启旧任务或补发过期提醒。'],
  clear: ['清空', '永久清除全部消息、产物和操作详情。保留 Bot 设置、长期记忆、提醒和订阅。'],
  delete: ['删除', '永久删除联系人、聊天、产物、操作详情、长期记忆、提醒和订阅。'],
} as const;

async function apply(owner: string, { kind, bot, revision }: BotOperation, name: string) {
  const { id, version } = bot;
  switch (kind) {
    case 'copy':
      return agentApi.copyBot(owner, id, { version, name });
    case 'enable':
    case 'disable':
      return agentApi.setBotEnabled(owner, id, { version, enabled: kind === 'enable' });
    case 'clear':
    case 'delete':
      if (revision === undefined) throw new Error('请先更新联系人列表。');
      if (kind === 'clear') return agentApi.clearBotHistory(owner, id, version, revision);
      await agentApi.deleteBot(owner, id, version, revision);
      return null;
  }
}

type Props = {
  operation: BotOperation;
  hasDraft: boolean;
  changed: boolean;
  onCancel: () => void;
  onSaved: (value: AgentBot | null) => Promise<void>;
  onRefresh: () => void;
};

export function BotActionDialog({
  operation,
  hasDraft,
  changed,
  onCancel,
  onSaved,
  onRefresh,
}: Props) {
  const owner = useAdminId();
  const { kind, bot } = operation;
  const [name, setName] = useState(() => [...bot.name].slice(0, 37).join('') + ' 副本');
  const invalid = !name.trim() || [...name.trim()].length > 40;
  const mutation = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: () => apply(owner, operation, name.trim()),
    onSuccess: (value) => {
      toast.success(
        kind === 'copy'
          ? `已创建「${name.trim()}」`
          : kind === 'clear'
            ? `已清空「${bot.name}」的聊天记录`
            : `已${confirmations[kind][0]}「${bot.name}」`,
      );
      return onSaved(value);
    },
    onError: onRefresh,
  });
  const { isPending, error } = mutation;
  const conflict = error instanceof ApiError && (error.status === 409 || error.status === 404);
  // 复制没有幂等键。响应丢失后先核对联系人，避免在原弹窗中误建第二个副本。
  const uncertain =
    kind === 'copy' &&
    (canKeepChat(error) || (error instanceof ApiError && error.kind === 'contract'));
  const blocked = changed || conflict || uncertain;
  const notice = (
    <ErrorNotice
      message={
        isPending
          ? undefined
          : uncertain
            ? '未确认副本是否创建成功，请返回联系人列表核对。'
            : error
              ? apiErrorMessage(error, '操作失败，请重新核对。')
              : changed
                ? '联系人或聊天已变化，请返回核对后重新操作。'
                : undefined
      }
    />
  );
  const backdrop = {
    isOpen: true,
    isDismissable: false,
    isKeyboardDismissDisabled: isPending,
    onOpenChange: (open: boolean) => {
      if (!open && !isPending) onCancel();
    },
  };
  const cancel = (
    <Button slot="close" variant="tertiary" isDisabled={isPending}>
      取消
    </Button>
  );
  const portrait = <BotMark avatar={bot.avatar} avatarFileId={bot.avatarFileId} large />;
  if (kind === 'copy') {
    return (
      <Modal.Backdrop {...backdrop}>
        <Modal.Container size="sm">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading className="wrap-anywhere">复制「{bot.name}」</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <Form
                id="copy-bot"
                className="grid gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!invalid && !isPending && !blocked) mutation.mutate();
                }}
              >
                <div className="flex items-center gap-3">
                  {portrait}
                  <TextField
                    className="min-w-0 flex-1"
                    value={name}
                    onChange={setName}
                    isRequired
                    isInvalid={invalid}
                    isReadOnly={isPending}
                  >
                    <Label>副本名称</Label>
                    <Input autoComplete="off" />
                    <FieldError>请输入 1 至 40 个字符。</FieldError>
                  </TextField>
                </div>
                <Typography type="body-sm" color="muted">
                  副本创建后即启用，沿用头像、指令、模型、预算和授权。聊天、长期记忆、任务和订阅不会复制。
                </Typography>
                {notice}
              </Form>
            </Modal.Body>
            <Modal.Footer className="flex-wrap">
              {cancel}
              <Button
                type="submit"
                form="copy-bot"
                isPending={isPending}
                isDisabled={blocked || invalid}
              >
                创建副本
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    );
  }
  const [verb, summary] = confirmations[kind];
  const erase = kind === 'clear' || kind === 'delete';
  return (
    <AlertDialog.Backdrop {...backdrop}>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <AlertDialog.Header>
            {portrait}
            <AlertDialog.Heading className="wrap-anywhere">
              {verb}「{bot.name}」{kind === 'clear' && '的聊天记录'}？
            </AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <div className="grid gap-2 text-sm">
              <p>{summary}</p>
              {erase && (
                <p>
                  未完成的任务和审批将取消。已保存的题目、测试数据、模型连接和业务审计保留，原聊天中的撤销入口将移除。
                </p>
              )}
              {erase && hasDraft && <p>此聊天在当前页面的草稿和未确认消息也会丢失。</p>}
              {notice}
            </div>
          </AlertDialog.Body>
          <AlertDialog.Footer className="flex-wrap">
            {cancel}
            <Button
              variant={kind === 'enable' ? 'primary' : 'danger'}
              isPending={isPending}
              isDisabled={blocked}
              onPress={() => mutation.mutate()}
            >
              确认{verb}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}
