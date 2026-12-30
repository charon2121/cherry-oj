import {
  Button,
  Form,
  Input,
  Label,
  Spinner,
  TextArea,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CalendarClock, Radio } from 'lucide-react';
import { useRef, useState } from 'react';

import { ErrorNotice } from '@/features/auth/components/error-notice';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type { AgentBot, AgentDetail, AgentMemory, AgentTriggerRequest } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { agentApi, agentQueries } from '../api/agent-api';
import { refreshChat } from '../hooks/use-chat';

function Remove({
  label,
  remove,
  busy,
  consequence,
}: {
  label: string;
  remove: () => void;
  busy: boolean;
  consequence?: string;
}) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <div className="flex flex-wrap gap-1">
      {consequence && (
        <Typography type="body-sm" className="w-full">
          {consequence}
        </Typography>
      )}
      <Button size="sm" variant="danger" onPress={remove} isPending={busy}>
        确认{label}
      </Button>
      <Button size="sm" variant="ghost" onPress={() => setConfirm(false)} isDisabled={busy}>
        取消
      </Button>
    </div>
  ) : (
    <Button size="sm" variant="ghost" onPress={() => setConfirm(true)} isDisabled={busy}>
      {label}
    </Button>
  );
}

type Note = { memory?: AgentMemory; text: string };
export function Memories({ bot }: { bot: AgentBot }) {
  const client = useQueryClient();
  const owner = useAdminId();
  const query = agentQueries.memories(owner, bot.id);
  const memories = useQuery(query);
  const [note, edit] = useState<Note>({ text: '' });
  const input = useRef<HTMLTextAreaElement>(null);
  const reset = () => {
    edit({ text: '' });
    input.current?.focus();
  };
  const refresh = () => client.invalidateQueries({ queryKey: query.queryKey });
  const save = useMutation({
    gcTime: 0,
    mutationFn: ({ memory, text }: Note) =>
      memory
        ? agentApi.editMemory(owner, bot.id, memory.id, memory.version, text)
        : agentApi.remember(owner, bot.id, text),
    onSuccess: reset,
    onSettled: refresh,
  });
  const forget = useMutation({
    gcTime: 0,
    mutationFn: (entry: AgentMemory) => agentApi.forget(owner, bot.id, entry.id, entry.version),
    onSuccess: () => input.current?.focus(),
    onSettled: refresh,
  });
  const error = memories.error ?? save.error ?? forget.error;
  const long = [...note.text].length > 1000;
  const busy = save.isPending || forget.isPending;
  return (
    <div className="grid gap-4">
      {bot.memoryEnabled ? (
        <Form
          className="grid min-w-0 gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (note.text.trim() && !long && !busy) save.mutate(note);
          }}
        >
          <TextField
            value={note.text}
            onChange={(text) => edit({ ...note, text })}
            isReadOnly={busy}
            isInvalid={long}
            isRequired
          >
            <Label>{note.memory ? '编辑记忆' : '添加记忆'}</Label>
            <TextArea ref={input} rows={3} placeholder="只记录可以发送给模型的偏好" />
          </TextField>
          {long && <ErrorNotice message="每条记忆最多 1,000 个字符。" />}
          <div className="flex justify-end gap-2">
            {note.memory && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onPress={() => {
                  reset();
                  save.reset();
                }}
                isDisabled={busy}
              >
                取消
              </Button>
            )}
            <Button
              type="submit"
              size="sm"
              isDisabled={long || !note.text.trim() || forget.isPending}
              isPending={save.isPending}
            >
              保存记忆
            </Button>
          </div>
        </Form>
      ) : (
        <Typography type="body-sm" color="muted">
          此 Bot 已关闭记忆。已有记忆不会发给模型，可在 Bot 设置里重新开启。
        </Typography>
      )}
      {error && <ErrorNotice message={apiErrorMessage(error, '无法更新记忆。')} />}
      {memories.isPending && <Spinner aria-label="加载记忆" size="sm" />}
      {memories.data?.items.length === 0 && (
        <Typography type="body-sm" color="muted">
          暂无记忆
        </Typography>
      )}
      {memories.data?.items.map((entry) => (
        <article key={entry.id} className="border-separator grid min-w-0 gap-2 border-t pt-3">
          <p className="text-sm wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
          <div className="flex flex-wrap justify-end gap-1">
            {bot.memoryEnabled && (
              <Button
                variant="secondary"
                size="sm"
                isDisabled={busy || !!note.text}
                onPress={() => {
                  edit({ memory: entry, text: entry.text });
                  input.current?.focus();
                }}
              >
                编辑
              </Button>
            )}
            {entry.id !== note.memory?.id && (
              <Remove label="删除" busy={busy} remove={() => forget.mutate(entry)} />
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

export function Reminders({
  state,
  enabled,
  paused,
}: {
  state: AgentDetail;
  enabled: boolean;
  paused: boolean;
}) {
  const client = useQueryClient();
  const owner = useAdminId();
  const chat = state.conversation.id;
  const [notice, notify] = useState('');
  const [event, onEvent] = useState(false);
  const [date, setDate] = useState('');
  const [instruction, change] = useState('');
  const [dateError, setDateError] = useState<string>();
  const refresh = () => refreshChat(client, owner, chat);
  const create = useMutation({
    gcTime: 0,
    mutationFn: (request: AgentTriggerRequest) => agentApi.trigger(owner, chat, request),
    onMutate: () => notify(''),
    onSuccess: (saved) => {
      notify(saved.kind === 'ONCE' ? '一次提醒已设置。' : '已订阅节点注册。');
      change('');
      setDate('');
      return refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => agentApi.removeTrigger(owner, chat, id),
    onMutate: () => notify(''),
    onSuccess: () => notify('已取消后续触发，已开始的任务不受影响。'),
    onSettled: refresh,
  });
  const full = state.triggers.length >= 16;
  const long = [...instruction].length > 1000;
  function submit() {
    const due = new Date(date);
    if (
      !event &&
      (!Number.isFinite(due.valueOf()) ||
        due.valueOf() <= Date.now() ||
        due.valueOf() > Date.now() + 365 * 86400000)
    ) {
      setDateError('请选择未来 365 天内的时间。');
      return;
    }
    if (!create.isPending && instruction.trim() && !long)
      create.mutate({
        kind: event ? 'NODE_REGISTERED' : 'ONCE',
        instruction,
        dueAt: event ? null : due.toISOString(),
      });
  }
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      {enabled && !full && (
        <Form
          className="grid min-w-0 grid-cols-1 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <ToggleButtonGroup
            className="w-full min-w-0"
            aria-label="触发条件"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[event ? 'node' : 'once']}
            isDisabled={create.isPending}
            onSelectionChange={(keys) => {
              onEvent(keys.has('node'));
              setDateError(undefined);
              create.reset();
            }}
          >
            <ToggleButton id="once" className="min-w-0 flex-1 px-1">
              <CalendarClock aria-hidden />
              一次提醒
            </ToggleButton>
            <ToggleButton id="node" className="min-w-0 flex-1 px-1">
              <Radio aria-hidden />
              节点注册
            </ToggleButton>
          </ToggleButtonGroup>
          {event ? (
            <Typography type="body-sm" color="muted">
              判题节点注册时触发，每小时最多一次。
            </Typography>
          ) : (
            <div className="grid min-w-0 grid-cols-1 gap-1">
              <Label htmlFor="agent-due">本地时间</Label>
              <Input
                id="agent-due"
                className="w-full min-w-0 text-sm"
                type="datetime-local"
                value={date}
                required
                disabled={create.isPending}
                onChange={(e) => {
                  setDate(e.target.value);
                  setDateError(undefined);
                }}
              />
              <ErrorNotice message={dateError} />
            </div>
          )}
          <TextField
            className="min-w-0"
            value={instruction}
            onChange={change}
            isRequired
            isInvalid={long}
            isDisabled={create.isPending}
          >
            <Label>届时交给 Bot 的任务</Label>
            <TextArea
              className="w-full min-w-0"
              rows={3}
              placeholder={event ? '检查节点与任务积压情况' : '整理本次出题进度'}
            />
          </TextField>
          {long && <ErrorNotice message="每项任务最多 1,000 个字符。" />}
          <Button
            type="submit"
            size="sm"
            className="justify-self-end"
            isPending={create.isPending}
            isDisabled={!instruction.trim() || long || (!event && !date)}
          >
            <Bell aria-hidden />
            {event ? '订阅事件' : '设置提醒'}
          </Button>
        </Form>
      )}
      {!enabled && (
        <Typography type="body-sm" color="muted">
          {paused
            ? '已暂停，重新启用后不补发过期提醒。'
            : '当前无法新建提醒，已有提醒和订阅仍可查看或取消。'}
        </Typography>
      )}
      {full && (
        <Typography type="body-sm" color="muted">
          已达到 16 项上限。需要新增时请先取消不再使用的提醒或订阅。
        </Typography>
      )}
      {notice && (
        <Typography type="body-sm" role="status">
          {notice}
        </Typography>
      )}
      {create.isError && <ErrorNotice message={apiErrorMessage(create.error, '无法设置提醒。')} />}
      {remove.isError && (
        <ErrorNotice message={apiErrorMessage(remove.error, '取消未确认，请核对当前清单。')} />
      )}
      {state.triggers.length > 0 && (
        <Typography type="h6">
          {paused ? '已暂停的提醒与订阅' : '有效提醒与订阅'} · {state.triggers.length}
        </Typography>
      )}
      {!state.triggers.length && (
        <Typography type="body-sm" color="muted">
          暂无提醒或订阅
        </Typography>
      )}
      {state.triggers.map((item) => (
        <article key={item.id} className="border-separator grid min-w-0 gap-2 border-t pt-3">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <Typography type="body-sm" color="muted">
              {item.kind === 'ONCE'
                ? item.dueAt
                  ? `一次提醒 · 本地时间 ${new Date(item.dueAt).toLocaleString()}`
                  : '一次提醒 · 时间待核对'
                : '节点注册 · 每小时最多一次'}
            </Typography>
            <Remove
              label={item.kind === 'ONCE' ? '取消提醒' : '取消订阅'}
              consequence="仅取消后续触发。已开始的任务需单独停止。"
              remove={() => remove.mutate(item.id)}
              busy={remove.isPending}
            />
          </div>
          <p className="text-sm wrap-anywhere whitespace-pre-wrap">{item.instruction}</p>
          {item.lastFiredAt && (
            <Typography type="body-sm" color="muted">
              最近触发于 {new Date(item.lastFiredAt).toLocaleString()}
              。触发不代表已执行，请在聊天中核对结果。
            </Typography>
          )}
        </article>
      ))}
    </div>
  );
}
