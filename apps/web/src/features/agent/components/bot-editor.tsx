import {
  AlertDialog,
  Button,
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot, AgentBotRequest, AgentConfig } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries } from '../api/agent-api';
import { isDirectTool } from '../api/test-data';
import { isActive } from '../run-state';
import { AvatarPicker } from './avatar-picker';
import { type BotAction, botActions } from './bot-actions';
import { BotMark } from './bot-mark';
import { BotModel, modelFor } from './bot-model';
import { BotPolicy, isVisibleTool } from './bot-policy';
import { ToolPermissions } from './tool-permissions';

type BotDraft = Omit<Required<AgentBotRequest>, 'avatarFileId'> & { photo: string | Blob | null };

type EditorProps = {
  initial?: AgentBot;
  config: AgentConfig;
  modelOnly: boolean;
  onConfigure: (onCreated: (id: string) => void) => void;
  onClose: () => void;
  onSaved: (bot: AgentBot) => Promise<void>;
  onAction: (bot: AgentBot, kind: BotAction) => void;
};

export function BotEditor({
  initial,
  config,
  modelOnly,
  onConfigure,
  onClose,
  onSaved,
  onAction,
}: EditorProps) {
  const owner = useAdminId();
  const client = useQueryClient();
  const [value, setValue] = useState<BotDraft>(() => ({
    name: initial?.name ?? '',
    avatar: initial?.avatar ?? 'BOT',
    photo: initial?.avatarFileId ?? null,
    autonomy: initial?.autonomy ?? 'COPILOT',
    scope: initial?.scope ?? 'PRIVATE',
    connectionId: initial?.connectionId ?? null,
    instructions: initial?.instructions ?? '',
    tools:
      initial?.tools ??
      config.tools
        .filter(
          (t) =>
            t.group !== '环境感知' &&
            !t.approval &&
            !t.name.startsWith('memory_') &&
            !isDirectTool(t.name),
        )
        .map((t) => t.name),
    memoryEnabled: initial?.memoryEnabled ?? false,
    maxSteps: initial?.maxSteps ?? 12,
    tokenBudget: initial?.tokenBudget ?? 100000,
  }));
  const [baseline] = useState(value);
  const [decision, setDecision] = useState<'discard' | 'impact'>();
  const snapshot = useQuery({
    ...agentQueries.detail(owner, initial?.conversationId ?? ''),
    enabled: false,
  }).data;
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
      if (!initial || initial.connectionId !== fields.connectionId) {
        // 目录和 Bot 独立更新。只复核切换涉及的连接，不因其他模型的改动丢弃表单。
        const fresh = await client.fetchQuery({ ...agentQueries.config(owner), staleTime: 0 });
        const changed = (id: string | null) => {
          const before = modelFor(config, id);
          const after = modelFor(fresh, id);
          return (
            before?.id !== after?.id ||
            before?.baseUrl !== after?.baseUrl ||
            before?.model !== after?.model
          );
        };
        if (changed(fields.connectionId) || (initial && changed(initial.connectionId)))
          throw new Error('模型连接已变化，请核对后再保存。');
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
  const profile = modelFor(config, value.connectionId);
  const invalidModel = !!value.connectionId && !profile;
  const changedAddress =
    !!initial && modelFor(config, initial.connectionId)?.baseUrl !== profile?.baseUrl;
  const samePolicy =
    initial !== undefined &&
    !changedAddress &&
    initial.autonomy === value.autonomy &&
    initial.scope === value.scope &&
    initial.instructions === value.instructions &&
    initial.maxSteps === value.maxSteps &&
    initial.tokenBudget === value.tokenBudget &&
    initial.memoryEnabled === value.memoryEnabled &&
    initial.tools.length === value.tools.length &&
    initial.tools.every((name) => value.tools.includes(name));
  const unchanged =
    samePolicy &&
    initial.connectionId === value.connectionId &&
    initial.name === value.name.trim() &&
    initial.avatar === value.avatar &&
    initial.avatarFileId === value.photo;
  const dirty = initial ? !unchanged : JSON.stringify(value) !== JSON.stringify(baseline);
  const risk = !!initial && !samePolicy;
  const saveChanges = () => save.mutate({ ...value, name: value.name.trim() });
  const close = () => (dirty ? setDecision('discard') : onClose());
  const work = snapshot?.runs.filter(isActive);
  const pending = snapshot?.actions.filter((a) => a.status === 'PENDING');
  const subscriptions = snapshot?.triggers.filter((t) => t.kind === 'NODE_REGISTERED');
  const notices = snapshot?.triggers.filter((t) => t.kind === 'ONCE');
  const selected = config.tools.filter(
    (tool) =>
      isVisibleTool(tool, value) && (value.memoryEnabled || !tool.name.startsWith('memory_')),
  );
  return (
    <>
      <Modal.Backdrop
        isOpen
        onOpenChange={(open) => {
          if (!open && !save.isPending) close();
        }}
        isDismissable={false}
        isKeyboardDismissDisabled={save.isPending}
      >
        <Modal.Container size={modelOnly ? 'sm' : 'lg'} scroll="inside">
          <Modal.Dialog>
            <Modal.Header>
              <Modal.Heading className="wrap-anywhere">
                {modelOnly
                  ? `为 ${initial?.name} 选择模型`
                  : initial
                    ? `编辑 Bot · ${initial.name}`
                    : '创建 Bot'}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              {initial && !modelOnly && (
                <div className="border-separator mb-4 grid gap-2 border-b pb-3">
                  {dirty && (
                    <Typography type="body-sm" color="muted">
                      请先保存或取消设置修改，再管理此 Bot。
                    </Typography>
                  )}
                  <div className="grid grid-cols-2 gap-1 sm:flex sm:flex-wrap">
                    {botActions(initial.enabled).map(([kind, label, Icon]) => (
                      <Button
                        key={kind}
                        size="sm"
                        variant={kind === 'delete' ? 'danger-soft' : 'ghost'}
                        className={kind === 'delete' ? 'sm:ml-auto' : ''}
                        isDisabled={dirty || save.isPending}
                        onPress={() => onAction(initial, kind)}
                      >
                        <Icon aria-hidden size={16} />
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <Form
                id="agent-bot"
                className="grid grid-cols-1 gap-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (invalidModel || invalidName || long || unchanged || save.isPending) return;
                  if (risk) setDecision('impact');
                  else saveChanges();
                }}
              >
                {!modelOnly && (
                  <>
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
                    <Disclosure>
                      <Disclosure.Heading>
                        <Button slot="trigger" type="button" variant="ghost" size="sm">
                          更换头像
                          <Disclosure.Indicator />
                        </Button>
                      </Disclosure.Heading>
                      <Disclosure.Content>
                        <Disclosure.Body className="py-2">
                          <AvatarPicker
                            value={value}
                            initial={initial}
                            disabled={save.isPending}
                            choose={update}
                          />
                        </Disclosure.Body>
                      </Disclosure.Content>
                    </Disclosure>
                  </>
                )}
                <BotModel
                  config={config}
                  selected={value.connectionId}
                  select={(connectionId) => update({ connectionId })}
                  manage={onConfigure}
                  disabled={save.isPending}
                />
                {invalidModel && <ErrorNotice message="所选模型已被移除，请重新选择。" />}
                {!modelOnly && (
                  <>
                    <TextField
                      name="instructions"
                      value={value.instructions}
                      onChange={(instructions) => update({ instructions })}
                      isInvalid={long}
                    >
                      <Label>工作指令</Label>
                      <TextArea
                        rows={2}
                        placeholder="可选，描述职责、偏好和工作方式"
                        className="resize-y"
                      />
                      <FieldError>最多 4,000 个字符。</FieldError>
                    </TextField>
                    <BotPolicy catalog={config.tools} value={value} update={update} />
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
                          程序隔离执行{config.sandboxEnabled ? '已启用' : '未启用'}
                        </Typography>
                      </div>
                      <Typography type="body-sm" color="muted">
                        {selected.some((tool) => tool.name === 'testdata_edit')
                          ? '私有题可直接填写测试点，无需标程或隔离执行。'
                          : '实际执行还受工作模式、题目范围和运行环境限制。'}
                      </Typography>
                      <ToolPermissions
                        autonomy={value.autonomy}
                        sandboxEnabled={config.sandboxEnabled}
                        tools={selected}
                        selected={value.tools}
                        change={(tools) => update({ tools })}
                      />
                    </div>
                    <Disclosure>
                      <Disclosure.Heading>
                        <Button
                          type="button"
                          slot="trigger"
                          variant="ghost"
                          className="w-full min-w-0 justify-start px-1"
                        >
                          任务预算
                          <span className="text-muted ml-auto truncate font-normal tabular-nums">
                            {value.maxSteps} 次 · {value.tokenBudget.toLocaleString()} Token
                          </span>
                          <Disclosure.Indicator />
                        </Button>
                      </Disclosure.Heading>
                      <Disclosure.Content>
                        <Disclosure.Body className="grid grid-cols-1 gap-3 py-3 sm:grid-cols-2">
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
                        </Disclosure.Body>
                      </Disclosure.Content>
                    </Disclosure>
                  </>
                )}
                <ErrorNotice
                  message={save.isError ? apiErrorMessage(save.error, '保存失败。') : undefined}
                />
              </Form>
            </Modal.Body>
            <Modal.Footer className="flex-wrap">
              {risk && (
                <Typography
                  role="status"
                  type="body-sm"
                  className="text-warning-soft-foreground w-full wrap-anywhere"
                >
                  {changedAddress && profile && `后续消息和相关上下文将发往 ${profile.baseUrl}。`}
                  保存将停止该 Bot 未完成的任务，取消待审批操作、提醒和订阅。
                </Typography>
              )}
              <Button slot="close" variant="tertiary" isDisabled={save.isPending}>
                取消
              </Button>
              <Button
                type="submit"
                form="agent-bot"
                isPending={save.isPending}
                isDisabled={invalidModel || unchanged}
              >
                {save.isPending && <Spinner size="sm" color="current" aria-hidden />}
                {risk ? '核对影响' : initial ? '保存设置' : '创建并对话'}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
      {decision && (
        <AlertDialog.Backdrop
          isOpen
          onOpenChange={(open) => {
            if (!open) setDecision(undefined);
          }}
        >
          <AlertDialog.Container size="sm">
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Heading className="wrap-anywhere">
                  {decision === 'discard' ? '放弃本次编辑？' : `核对「${initial?.name}」的变更`}
                </AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                {decision === 'discard' ? (
                  '未保存的更改会丢失，已保存的设置不受影响。'
                ) : (
                  <div className="grid gap-3 text-sm wrap-anywhere">
                    <p>保存将停止此 Bot 的未完成任务，取消待审批操作、提醒和订阅。</p>
                    {changedAddress && profile && (
                      <p>
                        后续对话和已授权的上下文将发往 {profile.baseUrl}。已发出的请求无法撤回。
                      </p>
                    )}
                    {snapshot && work && pending && notices && subscriptions ? (
                      <p>
                        上次读取时有 {work.length} 个未完成任务（含 {pending.length} 项待审批）、
                        {notices.length} 个提醒和 {subscriptions.length}{' '}
                        个订阅。以保存时的状态为准。
                      </p>
                    ) : (
                      <p>尚未取得工作清单，具体数量未知。</p>
                    )}
                    <p>已提交的操作不会撤销，聊天和产物会保留。</p>
                  </div>
                )}
              </AlertDialog.Body>
              <AlertDialog.Footer className="flex-wrap">
                <Button slot="close" variant="tertiary">
                  返回编辑
                </Button>
                <Button
                  variant="danger"
                  isDisabled={save.isPending || (decision === 'impact' && invalidModel)}
                  onPress={() => {
                    setDecision(undefined);
                    if (decision === 'discard') onClose();
                    else saveChanges();
                  }}
                >
                  {decision === 'discard'
                    ? '放弃编辑'
                    : work?.length === 0 && !snapshot?.triggers.length && !pending?.length
                      ? '确认保存'
                      : '停止并保存'}
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      )}
    </>
  );
}
