import { AlertDialog, Button, Chip, Typography } from '@heroui/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import { problemKeys } from '@/features/problems/api/problems-api';
import type { AgentBot, AgentEdit } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries } from '../api/agent-api';
import { refreshChat } from '../hooks/use-chat';
import { labels } from './operation-fields';

export function StatementEdit({
  bot,
  actionId,
  edit,
}: {
  bot: AgentBot;
  actionId: string;
  edit: AgentEdit;
}) {
  const owner = useAdminId();
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const chat = bot.conversationId;
  const revert = useMutation({
    mutationFn: (version: number) => agentApi.revert(owner, chat, actionId, version),
    onSettled: () => {
      setConfirm(false);
      const key = agentQueries.action(owner, chat, actionId).queryKey;
      void client.invalidateQueries({ queryKey: key.slice(0, 3) });
      void refreshChat(client, owner, chat);
      void client.invalidateQueries({ queryKey: problemKeys.admin });
      void client.invalidateQueries({ queryKey: problemKeys.all });
    },
  });
  const fields = edit.fields.map((key) => labels.get(key) ?? key).join('、');
  const allowed =
    bot.scope === 'ALL' &&
    bot.autonomy !== 'ADVISOR' &&
    bot.tools.includes('problem_update_public');
  const changed = revert.error instanceof ApiError && revert.error.status === 409;
  const restored = edit.reverted || revert.isSuccess;
  return (
    <div className="bg-default/60 grid gap-2 rounded-xl p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Typography type="h6">公开题面 · 版本 {edit.version}</Typography>
        {restored ? (
          <Chip size="sm" color="success">
            已撤销
          </Chip>
        ) : (
          allowed && (
            <Button
              size="sm"
              variant="secondary"
              isDisabled={changed || !allowed}
              onPress={() => setConfirm(true)}
            >
              <Undo2 aria-hidden />
              撤销修改
            </Button>
          )
        )}
      </div>
      <Typography type="body-sm">变更了{fields}</Typography>
      {!allowed && !restored && (
        <Typography type="body-sm" color="muted">
          当前 Bot 已无公开题面编辑权限，无法撤销。
        </Typography>
      )}
      {!restored && revert.isError && (
        <ErrorNotice
          message={
            changed
              ? '题目或授权已变化，未覆盖后续修改。'
              : apiErrorMessage(revert.error, '撤销失败，请重新核对。')
          }
        />
      )}
      {confirm && allowed && !restored && (
        <AlertDialog.Backdrop
          isOpen
          isKeyboardDismissDisabled={revert.isPending}
          onOpenChange={(open) => {
            if (!open && !revert.isPending) setConfirm(false);
          }}
        >
          <AlertDialog.Container size="sm">
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Heading>撤销这次公开题面修改？</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                将恢复修改前的{fields}。若版本已变化，撤销会中止。
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" slot="close" isDisabled={revert.isPending}>
                  取消
                </Button>
                <Button
                  variant="danger"
                  isPending={revert.isPending}
                  onPress={() => revert.mutate(edit.version)}
                >
                  确认撤销
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      )}
    </div>
  );
}
