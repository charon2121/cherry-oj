import {
  AlertDialog,
  Button,
  FieldError,
  Form,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
  toast,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@heroui/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useRef, useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot, AgentConfig, AgentConnection } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries } from '../api/agent-api';
import { ModelAddressField, modelEndpoint, ModelKeyField, openAiUrl } from './model-fields';
import { ModelList, useDefaultConnection } from './model-list';

const openAiDefaults = { baseUrl: openAiUrl, model: 'gpt-4.1-mini' };
const customDefaults = { baseUrl: '', model: '' };

type Selection = { type: 'add' } | { type: 'edit' | 'reuse'; connection: AgentConnection };

function initialValue(original: AgentConfig, selection: Selection) {
  const editing = selection.type === 'edit' ? selection.connection : undefined;
  const source = selection.type === 'add' ? undefined : selection.connection;

  const current = {
    baseUrl: source?.baseUrl ?? openAiUrl,
    model: selection.type === 'reuse' ? '' : (editing?.model ?? openAiDefaults.model),
  };
  const fromOpenAi = current.baseUrl === openAiUrl;
  return {
    original,
    selection,
    name: editing && editing.name !== editing.model ? editing.name : '',
    ...current,
    // 每个模板只在本次编辑中保留非敏感的输入。
    openAi: fromOpenAi ? current : openAiDefaults,
    custom: fromOpenAi ? customDefaults : current,
    hasNewKey: false,
    keyCleared: false,
  };
}

type ModelConnectionProps = {
  config: AgentConfig;
  bots: AgentBot[];
  currentBot?: AgentBot | undefined;
  repairId?: string | undefined;
  onCreated?: (id: string) => void;
  onAddressChange: () => void;
  onClose: () => void;
};
type Confirmation = 'replace' | 'clear' | 'discard' | 'back';

export function ModelConnection({
  config,
  bots,
  currentBot,
  repairId,
  onAddressChange,
  onClose,
  onCreated,
}: ModelConnectionProps) {
  const [search, setSearch] = useState('');
  const defaultModel = useDefaultConnection(config, onAddressChange);
  const [form, setForm] = useState(() => {
    const target = config.connections.find(({ id }) => id === repairId);
    return initialValue(config, target ? { type: 'edit', connection: target } : { type: 'add' });
  });
  const [listing, setListing] = useState(
    config.connections.length > 0 && form.selection.type !== 'edit',
  );
  const owner = useAdminId();
  const client = useQueryClient();
  const query = agentQueries.config(owner);
  const [confirm, setConfirm] = useState<Confirmation>();
  const key = useRef<HTMLInputElement>(null);
  const { original, selection } = form;
  const editing = selection.type === 'edit' ? selection.connection : undefined;
  const source = selection.type === 'add' ? undefined : selection.connection;
  const canReturn = config.connections.length > 0;
  const bound = editing ? bots.filter((bot) => bot.connectionId === editing.id) : [];
  const isDefault = editing?.id === original.defaultConnectionId;
  const impacted = isDefault ? [...bound, ...bots.filter((bot) => !bot.connectionId)] : bound;
  const affected = impacted.length;
  const cannotDelete =
    bound.length > 0
      ? `请先为「${bound.map((bot) => bot.name).join('、')}」改选模型，再清除连接。`
      : isDefault && original.connections.length > 1
        ? '清除前需先将其他模型设为默认。'
        : undefined;
  const discard = confirm === 'back' || confirm === 'discard';
  const baseUrl = form.baseUrl.trim();
  const model = form.model.trim();
  const address = modelEndpoint(baseUrl);
  const replacing = editing && !!address && address !== editing.baseUrl;
  const needsKey = !source?.available || !source.hasApiKey || address !== source.baseUrl;
  const reuse = selection.type === 'reuse' && !needsKey;
  const name = form.name.trim() || model;
  const validName = [...name].length <= 60;
  const defaults = initialValue(original, selection);
  const provider = address === openAiUrl ? 'openAi' : 'custom';
  const hidden = provider === 'openAi' ? 'custom' : 'openAi';
  const dirty =
    form.hasNewKey ||
    model !== defaults.model ||
    baseUrl !== defaults.baseUrl ||
    form.name.trim() !== defaults.name;
  const unsaved =
    dirty ||
    form[hidden].baseUrl !== defaults[hidden].baseUrl ||
    form[hidden].model !== defaults[hidden].model;
  const validKey = !needsKey || form.hasNewKey;
  const validModel = /^[!-~]{1,128}$/.test(model);

  const write = useMutation({
    gcTime: 0,
    networkMode: 'always',
    // 只在提交时读取输入框，避免把密钥放进 Mutation 参数和缓存。
    mutationFn: async (action: 'save' | 'clear') => {
      if (action === 'clear') {
        if (!editing) throw new Error('请先选择要清除的模型。');
        return agentApi.deleteConnection(owner, editing.id, original.version);
      }
      const apiKey = key.current?.value ?? '';
      const body = {
        name,
        baseUrl,
        model,
        version: original.version,
        apiKey,
        ...(reuse && !apiKey && source && { reuseFromId: source.id }),
      };
      return editing
        ? agentApi.updateConnection(owner, editing.id, body)
        : agentApi.createConnection(owner, body);
    },
    onSuccess: async (saved, action) => {
      await client.cancelQueries({ queryKey: query.queryKey });
      client.setQueryData(query.queryKey, saved);
      if (replacing || action === 'clear' || !original.defaultConnectionId) onAddressChange();
      if (!editing && onCreated) {
        const created = saved.connections.find(
          (row) => !original.connections.some(({ id }) => row.id === id),
        );
        if (created) onCreated(created.id);
      }
      toast.success(action === 'clear' ? '模型连接已清除' : '模型连接已保存');
      onClose();
    },
    onError: (error, action) => {
      setConfirm(undefined);
      void client.invalidateQueries({ queryKey: query.queryKey });
      // 另一标签页刚给 Bot 指定模型时，删除也会冲突，但模型目录版本不变。
      if (action === 'clear' && error instanceof ApiError && error.status === 409) {
        void client.invalidateQueries({ queryKey: agentQueries.bots(owner).queryKey });
      }
    },
  });
  const reload = useMutation({
    mutationFn: () => client.fetchQuery({ ...query, staleTime: 0 }),
    onSuccess: (current) => {
      const refreshed = current.connections.find((row) => row.id === source?.id);
      if (selection.type === 'add' && current.connections.length < 32) {
        setForm(initialValue(current, selection));
      } else if (
        refreshed &&
        (selection.type === 'edit' ||
          (selection.type === 'reuse' && current.connections.length < 32))
      ) {
        setForm(initialValue(current, { type: selection.type, connection: refreshed }));
      } else {
        toast.info('模型列表已变化，请重新选择。');
        if (current.connections.length) setListing(true);
        else onClose();
      }
      write.reset();
    },
  });
  const busy = write.isPending || reload.isPending || defaultModel.busy;
  const conflict =
    config.version !== original.version ||
    (write.variables === 'save' &&
      write.error instanceof ApiError &&
      write.error.status === 409 &&
      write.error.code !== 'SESSION_CHANGED');
  const blocked = conflict
    ? '模型连接已变化，请返回编辑页重新核对。'
    : confirm === 'clear'
      ? cannotDelete
      : undefined;
  const error = reload.error ?? write.error;
  function update(patch: Partial<typeof form>) {
    setForm((value) => ({ ...value, ...patch }));
    if (!conflict && write.isError) write.reset();
  }
  function changeAddress(value: string, switchTo?: typeof provider) {
    // 密钥只属于输入时的地址。切换服务时同时销毁旧输入框和显示状态。
    const nextAddress = modelEndpoint(value.trim());
    const changed = nextAddress !== address;
    const nextProvider = nextAddress === openAiUrl ? 'openAi' : 'custom';
    update({
      ...(nextProvider !== provider && {
        [provider]: { baseUrl: form.baseUrl, model: form.model },
      }),
      ...(switchTo && { model: form[switchTo].model }),
      baseUrl: value,
      hasNewKey: form.hasNewKey && !changed,
      keyCleared: form.keyCleared || (form.hasNewKey && changed),
    });
  }

  function open(next: Selection) {
    defaultModel.changeDefault.reset();
    write.reset();
    reload.reset();
    setForm(initialValue(config, next));
    setListing(false);
  }
  return (
    <>
      <Modal.Backdrop
        isOpen
        isDismissable={listing && !busy && !defaultModel.target}
        isKeyboardDismissDisabled={busy || !!confirm || !!defaultModel.target}
        onOpenChange={(open) => {
          if (open || busy || confirm || defaultModel.target) return;
          if (listing) return onClose();
          if (unsaved) setConfirm('discard');
          else onClose();
        }}
      >
        <Modal.Container size={listing ? 'lg' : 'md'} scroll="inside">
          <Modal.Dialog aria-label="模型连接">
            {listing ? (
              <ModelList
                bots={bots}
                config={config}
                currentBot={currentBot}
                search={search}
                onSearch={setSearch}
                onAdd={(connection) =>
                  open(connection ? { type: 'reuse', connection } : { type: 'add' })
                }
                onEdit={(connection) => open({ type: 'edit', connection })}
                defaultModel={defaultModel}
                onClose={onClose}
              />
            ) : (
              <>
                <Modal.Header>
                  <div className="flex min-w-0 items-center gap-2">
                    {canReturn && (
                      <Button
                        isIconOnly
                        variant="ghost"
                        size="sm"
                        aria-label="返回模型列表"
                        isDisabled={busy}
                        onPress={() => (unsaved ? setConfirm('back') : setListing(true))}
                      >
                        <ArrowLeft aria-hidden />
                      </Button>
                    )}
                    <Modal.Heading className="shrink-0">模型连接</Modal.Heading>
                    <span className="text-muted ml-auto min-w-0 truncate text-sm">
                      {editing
                        ? editing.name
                        : original.connections.length
                          ? '添加模型'
                          : '添加默认模型'}
                    </span>
                  </div>
                </Modal.Header>
                <Modal.Body>
                  <Form
                    id="model-connection"
                    method="post"
                    className="grid grid-cols-1 gap-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (
                        busy ||
                        conflict ||
                        confirm ||
                        !address ||
                        !validModel ||
                        !validKey ||
                        !validName ||
                        (editing && !dirty)
                      )
                        return;
                      if (replacing) setConfirm('replace');
                      else write.mutate('save');
                    }}
                  >
                    <ToggleButtonGroup
                      aria-label="模型服务"
                      selectionMode="single"
                      disallowEmptySelection
                      selectedKeys={[provider]}
                      isDisabled={busy}
                      className="w-full"
                      onSelectionChange={(keys) => {
                        const next = keys.has('custom') ? 'custom' : 'openAi';
                        if (provider !== next) changeAddress(form[next].baseUrl, next);
                      }}
                    >
                      <ToggleButton id="openAi" className="flex-1">
                        OpenAI
                      </ToggleButton>
                      <ToggleButton id="custom" className="flex-1">
                        自定义服务
                      </ToggleButton>
                    </ToggleButtonGroup>
                    <ModelAddressField
                      value={form.baseUrl}
                      readOnly={busy}
                      onChange={changeAddress}
                    />
                    <TextField
                      name="model"
                      isRequired
                      isReadOnly={busy}
                      fullWidth
                      autoComplete="off"
                      value={form.model}
                      onChange={(value) => update({ model: value })}
                      {...(validModel ? { isInvalid: false } : {})}
                      validate={() => validModel || '请输入有效模型名。'}
                    >
                      <Label>模型名（Model ID）</Label>
                      <Input
                        spellCheck={false}
                        autoCapitalize="none"
                        placeholder="填写服务商提供的模型 ID"
                      />
                      <FieldError>请输入不含空格的模型名，最多 128 个字符。</FieldError>
                    </TextField>

                    <TextField
                      name="name"
                      isReadOnly={busy}
                      fullWidth
                      autoComplete="off"
                      value={form.name}
                      onChange={(value) => update({ name: value })}
                      {...(validName ? { isInvalid: false } : {})}
                      validate={() => validName || '显示名称不能超过 60 个字符。'}
                    >
                      <Label>显示名称</Label>
                      <Input placeholder={model || '留空使用模型名'} />
                      <FieldError>
                        {form.name.trim()
                          ? '显示名称不能超过 60 个字符。'
                          : '模型名较长，请填写 60 个字符以内的显示名称。'}
                      </FieldError>
                    </TextField>
                    <ModelKeyField
                      key={`${original.version}:${address ?? ''}`}
                      inputRef={key}
                      readOnly={busy}
                      required={needsKey}
                      reason={
                        form.keyCleared
                          ? '已清空为其他地址填写的 API Key。'
                          : replacing
                            ? '更换地址需重新填写 API Key。'
                            : reuse && source && !form.hasNewKey
                              ? `留空将复用「${source.name}」的 API Key。`
                              : source && !source.available
                                ? '原密钥不可用，请重新填写。'
                                : undefined
                      }
                      onKeyChange={(hasNewKey) => update({ hasNewKey, keyCleared: false })}
                    />
                    {!original.connections.length && bots.length > 0 && (
                      <Typography type="body-sm" color="muted">
                        首次连接会停止所有 Bot
                        的未完成任务，取消待审批操作、提醒和订阅。已有对话和已完成的操作保留。
                      </Typography>
                    )}
                    {cannotDelete && (
                      <Typography className="wrap-anywhere" type="body-sm" color="muted">
                        {cannotDelete}
                      </Typography>
                    )}
                    {!config.tasksEnabled && (
                      <Typography type="body-sm" color="muted">
                        任务服务未启用。可以先保存连接，启用后再发送消息。
                      </Typography>
                    )}
                    {conflict && (
                      <Typography
                        type="body-sm"
                        role="alert"
                        className="text-warning-soft-foreground"
                      >
                        模型连接已变化。当前输入仍保留，重新加载将放弃这些修改。
                      </Typography>
                    )}
                    <ErrorNotice
                      message={
                        error && (!conflict || reload.isError)
                          ? apiErrorMessage(error, '操作失败，请稍后重试。')
                          : undefined
                      }
                    />
                  </Form>
                </Modal.Body>
                <Modal.Footer className="flex-wrap gap-1">
                  {editing && !conflict && (
                    <Button
                      variant="danger-soft"
                      size="sm"
                      className="mr-auto"
                      isDisabled={busy || !!cannotDelete}
                      onPress={() => setConfirm('clear')}
                    >
                      清除连接
                    </Button>
                  )}
                  <Button
                    variant="tertiary"
                    size="sm"
                    isDisabled={busy}
                    onPress={() => (unsaved ? setConfirm('discard') : onClose())}
                  >
                    取消
                  </Button>
                  {conflict ? (
                    <Button size="sm" isPending={reload.isPending} onPress={() => reload.mutate()}>
                      放弃并重载
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      size="sm"
                      form="model-connection"
                      isPending={write.isPending && write.variables === 'save'}
                      isDisabled={busy || (!!editing && !dirty)}
                    >
                      {write.isPending && write.variables === 'save' && (
                        <Spinner size="sm" color="current" aria-hidden />
                      )}
                      保存连接
                    </Button>
                  )}
                </Modal.Footer>
              </>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
      {confirm && (
        <AlertDialog.Backdrop
          isOpen
          isKeyboardDismissDisabled={busy}
          onOpenChange={(open) => {
            if (!open && !busy) setConfirm(undefined);
          }}
        >
          <AlertDialog.Container size="sm">
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Heading>
                  {discard
                    ? '放弃未保存的修改？'
                    : confirm === 'clear'
                      ? '清除模型连接？'
                      : '更换模型服务地址？'}
                </AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                {discard ? (
                  '已保存的连接不受影响。'
                ) : blocked ? (
                  <p role="alert" className="wrap-anywhere">
                    {blocked}
                  </p>
                ) : (
                  <div className="grid gap-2 text-sm wrap-anywhere">
                    <p>
                      {confirm === 'clear'
                        ? original.connections.length === 1
                          ? '清除后需重新填写 API Key 才能发送消息。'
                          : `将移除「${editing?.name}」及其密钥。其他模型不受影响。`
                        : `后续对话及相关上下文将发送到 ${address}。`}
                    </p>
                    {affected > 0 && (
                      <p>
                        使用此连接的 {affected} 个 Bot
                        将停止未完成的任务，取消待审批操作、提醒和订阅。已有对话和已完成的操作保留。已发出的请求无法撤回。
                        <span className="block">
                          受影响的联系人 · {impacted.map((bot) => bot.name).join('、')}
                        </span>
                      </p>
                    )}
                  </div>
                )}
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button slot="close" variant="tertiary" isDisabled={busy}>
                  继续编辑
                </Button>
                <Button
                  variant="danger"
                  isPending={write.isPending}
                  isDisabled={!discard && !!blocked}
                  onPress={() => {
                    if (confirm === 'back') {
                      setConfirm(undefined);
                      setListing(true);
                    } else if (confirm === 'discard') onClose();
                    else write.mutate(confirm === 'clear' ? 'clear' : 'save');
                  }}
                >
                  {discard ? '放弃修改' : confirm === 'clear' ? '确认清除' : '确认更换'}
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      )}
    </>
  );
}
