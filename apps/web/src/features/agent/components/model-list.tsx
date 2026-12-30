import {
  AlertDialog,
  Button,
  Chip,
  Modal,
  SearchField,
  Spinner,
  toast,
  Typography,
} from '@heroui/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import { useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot, AgentConfig, AgentConnection } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries } from '../api/agent-api';

type ModelListProps = {
  config: AgentConfig;
  bots: AgentBot[];
  currentBot: AgentBot | undefined;
  search: string;
  onSearch: (value: string) => void;
  onEdit: (connection: AgentConnection) => void;
  onAdd: (source?: AgentConnection) => void;
  defaultModel: ReturnType<typeof useDefaultConnection>;
  onClose: () => void;
};

type SwitchTarget = { connection: AgentConnection; version: number };

export function useDefaultConnection(config: AgentConfig, onAddressChange: () => void) {
  const owner = useAdminId();
  const client = useQueryClient();
  const { queryKey } = agentQueries.config(owner);
  const [target, setTarget] = useState<SwitchTarget>();
  const changeDefault = useMutation({
    networkMode: 'always',
    mutationFn: ({ connection, version }: SwitchTarget) =>
      agentApi.setDefaultConnection(owner, connection.id, version),
    onSuccess: async (saved, { connection }) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, saved);
      if (config.baseUrl !== connection.baseUrl) onAddressChange();
      setTarget(undefined);
      toast.success(`默认模型已切换为「${connection.name}」`);
    },
    onError: () => {
      setTarget(undefined);
      void client.invalidateQueries({ queryKey });
    },
  });
  const busy = changeDefault.isPending;
  return { target, setTarget, changeDefault, busy };
}

export function ModelList({
  config,
  bots,
  currentBot,
  search,
  onSearch,
  onEdit,
  onAdd,
  defaultModel,
  onClose,
}: ModelListProps) {
  const { target, setTarget, changeDefault, busy } = defaultModel;
  const full = config.connections.length >= 32;
  const followers = bots.filter((bot) => !bot.connectionId);
  const currentId = currentBot && (currentBot.connectionId ?? config.defaultConnectionId);
  const term = search.trim().toLocaleLowerCase();
  const matches = config.connections
    .filter(({ name, model, baseUrl }) =>
      [name, model, baseUrl].some((value) => value.toLocaleLowerCase().includes(term)),
    )
    .sort((a, b) => Number(b.id === currentId) - Number(a.id === currentId));

  function choose(connection: AgentConnection) {
    const next = { connection, version: config.version };
    if (connection.baseUrl !== config.baseUrl) setTarget(next);
    else changeDefault.mutate(next);
  }

  return (
    <>
      <Modal.Header>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Modal.Heading>模型连接</Modal.Heading>
          <Button size="sm" onPress={() => onAdd()} isDisabled={busy || full}>
            <Plus aria-hidden />
            添加模型
          </Button>
        </div>
        {full && (
          <Typography type="body-sm" color="muted">
            已保存 32 个模型。清除不用的连接后可继续添加。
          </Typography>
        )}
        {(config.connections.length > 5 || search) && (
          <SearchField
            aria-label="搜索模型"
            variant="secondary"
            fullWidth
            value={search}
            onChange={onSearch}
          >
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input placeholder="搜索名称、模型 ID 或接口地址" />
              <SearchField.ClearButton aria-label="清空搜索" />
            </SearchField.Group>
          </SearchField>
        )}
        <ErrorNotice
          message={
            changeDefault.error
              ? apiErrorMessage(changeDefault.error, '未能切换默认模型，请重试。')
              : undefined
          }
        />
      </Modal.Header>
      <Modal.Body>
        {matches.length === 0 && (
          <Typography type="body-sm" className="py-5 text-center">
            没有匹配的模型
          </Typography>
        )}
        <ul className="divide-separator divide-y">
          {matches.map((connection) => {
            const { id, name, baseUrl, model, available } = connection;
            const selected = config.defaultConnectionId === id;
            const current = currentId === id;
            const usage = bots.filter(
              (bot) => (bot.connectionId ?? config.defaultConnectionId) === id,
            ).length;
            return (
              <li className="grid min-w-0 gap-2 py-3" key={id}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-overlay-foreground font-medium wrap-anywhere">{name}</span>
                  {selected && <Chip size="sm">全局默认</Chip>}
                  {current && currentBot && (
                    <Chip size="sm" color="accent" className="max-w-full">
                      <Check aria-hidden />
                      <Chip.Label className="flex min-w-0 gap-1">
                        <span className="truncate" title={currentBot.name}>
                          {currentBot.name}
                        </span>{' '}
                        <span className="shrink-0">
                          · {currentBot.connectionId ? '固定使用' : '跟随默认'}
                        </span>
                      </Chip.Label>
                    </Chip>
                  )}
                  {!available && (
                    <Chip size="sm" color="warning">
                      需更新密钥
                    </Chip>
                  )}
                  {usage > (current ? 1 : 0) && (
                    <span className="ml-auto text-xs">{usage} 个 Bot 使用</span>
                  )}
                </div>
                <div className="grid gap-0.5 text-xs wrap-anywhere">
                  {name !== model && <span className="font-mono">{model}</span>}
                  <span className="line-clamp-2" title={baseUrl}>
                    {baseUrl}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="tertiary"
                    aria-label={`编辑 ${name}`}
                    onPress={() => onEdit(connection)}
                    isDisabled={busy}
                  >
                    编辑
                  </Button>
                  {available && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`复用 ${name} 接口`}
                      onPress={() => onAdd(connection)}
                      isDisabled={busy || full}
                    >
                      复用接口
                    </Button>
                  )}
                  {!selected && available && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="ml-auto"
                      aria-label={`设为默认 ${name}`}
                      onPress={() => choose(connection)}
                      isDisabled={busy}
                      isPending={busy && changeDefault.variables?.connection.id === id}
                    >
                      {busy && changeDefault.variables?.connection.id === id && (
                        <Spinner size="sm" color="current" aria-hidden />
                      )}
                      设为默认
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Modal.Body>
      <Modal.Footer>
        <Button size="sm" variant="tertiary" onPress={onClose} isDisabled={busy}>
          关闭
        </Button>
      </Modal.Footer>
      {target && (
        <AlertDialog.Backdrop
          isOpen
          isKeyboardDismissDisabled={busy}
          onOpenChange={(open) => {
            if (!open && !busy) setTarget(undefined);
          }}
        >
          <AlertDialog.Container size="sm">
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Heading>切换默认模型？</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body className="grid gap-2 wrap-anywhere">
                <p>
                  切换到「{target.connection.name}」后，跟随默认模型的 Bot 将向{' '}
                  {target.connection.baseUrl} 发送对话及相关上下文。
                </p>
                {followers.length > 0 && (
                  <p>
                    这 {followers.length} 个 Bot
                    将停止未完成的任务，取消待审批操作、提醒和订阅。单独指定模型的 Bot
                    不受影响。已发出的请求无法撤回。
                    <span className="block wrap-anywhere">
                      受影响的联系人 · {followers.map((bot) => bot.name).join('、')}
                    </span>
                  </p>
                )}
                {target.version !== config.version && (
                  <p role="alert">模型连接已变化。请取消后重新选择。</p>
                )}
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button slot="close" variant="tertiary" isDisabled={busy}>
                  取消
                </Button>
                <Button
                  isPending={busy}
                  isDisabled={target.version !== config.version}
                  onPress={() => changeDefault.mutate(target)}
                >
                  确认切换
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      )}
    </>
  );
}
