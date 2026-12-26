import {
  AlertDialog,
  Button,
  Description,
  FieldError,
  Form,
  Input,
  InputGroup,
  Label,
  Modal,
  Spinner,
  TextField,
  toast,
  Typography,
} from '@heroui/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff } from 'lucide-react';
import { useRef, useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentConfig } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries } from '../api/agent-api';

function initialValue(original: AgentConfig) {
  return {
    original,
    baseUrl: original.baseUrl ?? 'https://api.openai.com/v1',
    model: original.model ?? 'gpt-4.1-mini',
    hasNewKey: false,
    invalidKey: false,
    visible: false,
  };
}

// 仅用于判断能否沿用密钥。提交用户填的原地址，公网及路径检查由服务端完成。
function endpoint(value: string) {
  const [, origin, path = ''] = /^(https:\/\/[^\\/?#@\s]+)(\/[a-z0-9._~/-]*)?$/i.exec(value) ?? [];
  if (!origin || !URL.canParse(value) || value.length > 1024 || /\/\.{1,2}(\/|$)|\/\//.test(path))
    return;
  return (
    origin.toLowerCase().replace(/:443$/, '') + path.replace(/\/$/, '').replace(/\/responses$/, '')
  );
}

type Props = {
  config: AgentConfig;
  hasBots: boolean;
  onAddressChange: () => void;
  onClose: () => void;
};
type Confirmation = 'replace' | 'clear' | 'discard';
const validApiKey = /^[!-~]{0,4096}$/;

export function ModelConnection({ config, hasBots, onAddressChange, onClose }: Props) {
  const owner = useAdminId();
  const client = useQueryClient();
  const query = agentQueries.config(owner);
  const [form, setForm] = useState(() => initialValue(config));
  const [confirm, setConfirm] = useState<Confirmation>();
  const key = useRef<HTMLInputElement>(null);
  const { original, visible } = form;
  const baseUrl = form.baseUrl.trim();
  const model = form.model.trim();
  const address = endpoint(baseUrl);
  const replacing = original.hasApiKey && !!address && address !== original.baseUrl;
  const needsKey = !original.hasApiKey || replacing || (original.tasksEnabled && !original.enabled);
  const defaults = initialValue(original);
  const dirty = form.hasNewKey || model !== defaults.model || baseUrl !== defaults.baseUrl;
  const validKey = !form.invalidKey && (!needsKey || form.hasNewKey);
  const validModel = /^[!-~]{1,128}$/.test(model);

  const write = useMutation({
    gcTime: 0,
    networkMode: 'always',
    // 只在提交时读取输入框，避免把密钥放进 Mutation 参数和缓存。
    mutationFn: async (action: 'save' | 'clear') => {
      if (action === 'clear') {
        await agentApi.clearConfig(owner, original.version);
        return;
      }
      return agentApi.saveConfig(owner, {
        baseUrl,
        model,
        version: original.version,
        apiKey: key.current?.value ?? '',
      });
    },
    onSuccess: async (saved) => {
      await client.cancelQueries({ queryKey: query.queryKey });
      if (saved) {
        client.setQueryData(query.queryKey, saved);
      } else {
        // 清除成功返回 204。重读期间即使网络中断，也不能继续按原连接允许发信。
        client.setQueryData(query.queryKey, {
          ...config,
          enabled: false,
          hasApiKey: false,
          baseUrl: null,
          model: null,
          version: original.version + 1,
        });
        void client.invalidateQueries({ queryKey: query.queryKey });
      }
      if (saved?.baseUrl !== original.baseUrl) onAddressChange();
      toast.success(saved ? '模型连接已保存' : '模型连接已清除');
      onClose();
    },
    onError: () => {
      setConfirm(undefined);
      void client.invalidateQueries({ queryKey: query.queryKey });
    },
  });
  const reload = useMutation({
    mutationFn: () => client.fetchQuery({ ...query, staleTime: 0 }),
    onSuccess: (current) => {
      setForm(initialValue(current));
      write.reset();
    },
  });
  const busy = write.isPending || reload.isPending;
  const conflict =
    config.version !== original.version ||
    (write.error instanceof ApiError &&
      write.error.status === 409 &&
      write.error.code !== 'SESSION_CHANGED');
  const error = reload.error ?? write.error;
  function update(patch: Partial<typeof form>) {
    setForm((value) => ({ ...value, ...patch }));
    if (!conflict && write.isError) write.reset();
  }

  return (
    <>
      <Modal.Backdrop
        isOpen
        isDismissable={false}
        isKeyboardDismissDisabled={busy || !!confirm}
        onOpenChange={(open) => {
          if (open || busy || confirm) return;
          if (dirty) setConfirm('discard');
          else onClose();
        }}
      >
        <Modal.Container size="md" scroll="inside">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading>模型连接</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <Form
                id="model-connection"
                method="post"
                className="grid grid-cols-1 gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (busy || conflict || confirm || !address || !validModel || !validKey) return;
                  if (replacing) setConfirm('replace');
                  else write.mutate('save');
                }}
              >
                <Typography type="body-sm" color="muted">
                  我的 Bot 共用此连接，需兼容 OpenAI Responses API。
                </Typography>
                <TextField
                  name="baseUrl"
                  type="url"
                  isRequired
                  isReadOnly={busy}
                  fullWidth
                  autoComplete="off"
                  value={form.baseUrl}
                  onChange={(value) => update({ baseUrl: value })}
                  {...(address ? { isInvalid: false } : {})}
                  validate={() => !!address || '请填写有效地址。'}
                >
                  <Label>接口地址（Base URL）</Label>
                  <Input
                    spellCheck={false}
                    autoCapitalize="none"
                    placeholder="https://api.openai.com/v1"
                  />
                  <FieldError>请填写公网 HTTPS 地址，不含用户名、参数或片段。</FieldError>
                </TextField>
                <TextField
                  key={original.version}
                  type={visible ? 'text' : 'password'}
                  isRequired={needsKey}
                  isReadOnly={busy}
                  fullWidth
                  autoComplete="off"
                  {...(validKey ? { isInvalid: false } : {})}
                  onChange={(value) =>
                    update({
                      hasNewKey: value.length > 0,
                      invalidKey: !validApiKey.test(value),
                    })
                  }
                  validate={(value) =>
                    validApiKey.test(value) || '请输入不含空格的 API Key，最多 4,096 个字符。'
                  }
                >
                  <Label>API Key</Label>
                  <InputGroup fullWidth>
                    <InputGroup.Input
                      ref={key}
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={needsKey ? '输入 API Key' : '已保存，留空沿用'}
                    />
                    <InputGroup.Suffix className="pr-1">
                      <Button
                        type="button"
                        size="sm"
                        isIconOnly
                        variant="ghost"
                        onPress={() => update({ visible: !visible })}
                        aria-label={visible ? '隐藏 API Key' : '显示 API Key'}
                      >
                        {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                      </Button>
                    </InputGroup.Suffix>
                  </InputGroup>
                  {replacing && <Description>更换地址需重新填写 API Key。</Description>}
                  <FieldError>
                    {({ validationErrors, validationDetails }) =>
                      validationDetails.valueMissing ? '请填写 API Key。' : validationErrors[0]
                    }
                  </FieldError>
                </TextField>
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
                  <Label>模型名</Label>
                  <Input spellCheck={false} autoCapitalize="none" placeholder="gpt-4.1-mini" />
                  <FieldError>请输入不含空格的模型名，最多 128 个字符。</FieldError>
                </TextField>
                {!original.hasApiKey && hasBots && (
                  <Typography type="body-sm" color="muted">
                    首次连接会停止所有 Bot
                    的未完成任务，取消待审批操作、提醒和订阅。已有对话和已完成的操作保留。
                  </Typography>
                )}
                {!config.tasksEnabled && (
                  <Typography type="body-sm" color="muted">
                    任务服务未启用。可以先保存连接，启用后再发送消息。
                  </Typography>
                )}
                {conflict && (
                  <Typography type="body-sm" role="alert" className="text-warning-soft-foreground">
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
              {original.hasApiKey && !conflict && (
                <Button
                  variant="danger-soft"
                  size="sm"
                  className="mr-auto"
                  isDisabled={busy}
                  onPress={() => setConfirm('clear')}
                >
                  清除连接
                </Button>
              )}
              <Button variant="tertiary" size="sm" isDisabled={busy} onPress={onClose}>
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
                  isDisabled={busy || (original.hasApiKey && !dirty)}
                >
                  {write.isPending && write.variables === 'save' && (
                    <Spinner size="sm" color="current" aria-hidden />
                  )}
                  保存连接
                </Button>
              )}
            </Modal.Footer>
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
                  {confirm === 'discard'
                    ? '放弃未保存的修改？'
                    : confirm === 'clear'
                      ? '清除模型连接？'
                      : '更换模型服务地址？'}
                </AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                {confirm === 'discard' ? (
                  '已保存的连接不受影响。'
                ) : (
                  <div className="grid gap-2 text-sm wrap-anywhere">
                    <p>
                      {confirm === 'clear'
                        ? '清除后需重新填写 API Key 才能发送消息。'
                        : `后续对话及相关上下文将发送到 ${address}。`}
                    </p>
                    <p>
                      你的所有 Bot
                      将停止未完成的任务，取消待审批操作、提醒和订阅。已有对话和已完成的操作保留。
                    </p>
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
                  isDisabled={confirm !== 'discard' && conflict}
                  onPress={() => {
                    if (confirm === 'discard') onClose();
                    else write.mutate(confirm === 'clear' ? 'clear' : 'save');
                  }}
                >
                  {confirm === 'discard'
                    ? '放弃修改'
                    : confirm === 'clear'
                      ? '确认清除'
                      : '确认更换'}
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      )}
    </>
  );
}
