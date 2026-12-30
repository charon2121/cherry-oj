import { Button, cn, Modal, Spinner, Tabs } from '@heroui/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { ArrowLeft, FileCheck2, History, Play } from 'lucide-react';
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';

import { CodeEditor } from '@/components/editors/code-editor';
import { useAdminId } from '@/features/auth/lib/admin-id';
import type {
  StartVerificationRun,
  VerificationKind,
  VerificationOverview,
  VerificationProgram,
} from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { newIdempotencyKey } from '@/lib/api/idempotency-key';
import { utf8Size } from '@/lib/source-size';

import {
  getVerification,
  inProgress,
  saveVerificationProgram,
  startVerificationRun,
} from '../api/verification-api';
import { ConfirmationDialog } from './problem-workbench-dialogs';
import {
  VerificationHistory,
  verificationLabels,
  VerificationReportView,
} from './verification-report';

type Scope = {
  problemId: string;
  digest: string | null;
  names: string[];
  count: number;
  candidateJobId?: string;
  blocked?: string | undefined;
  readOnly?: boolean;
};
type Drafts = Partial<Record<VerificationKind, { source: string; version: number }>>;
const help = {
  ORACLE: '读取原始输入，输出独立计算的答案。系统会与已有答案逐组比对。',
  INPUT: '读取原始输入。输出一行 OK 或 FAIL，可在空格后说明原因。',
  CUSTOM:
    '首行给出输入和答案的 UTF-8 字节数，以空格分隔。随后连续读取两段原文，输出一行 OK 或 FAIL，可附原因。',
};

export function TestDataVerification({ disabled, ...scope }: Scope & { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const label = scope.candidateJobId ? '验证候选' : scope.names.length ? '验证所选' : '验证数据';
  return (
    <>
      <Button
        aria-label={label}
        variant="secondary"
        size="sm"
        isDisabled={disabled}
        onPress={() => setOpen(true)}
      >
        <FileCheck2 className={scope.candidateJobId ? undefined : '@max-md:hidden'} aria-hidden />
        {scope.candidateJobId ? (
          label
        ) : (
          <span>
            验证<span className="@max-sm:hidden">{scope.names.length ? '所选' : '数据'}</span>
          </span>
        )}
      </Button>
      {open && <VerificationDialog {...scope} onClose={() => setOpen(false)} />}
    </>
  );
}

function VerificationDialog({
  problemId,
  digest,
  names,
  count,
  candidateJobId,
  blocked,
  readOnly,
  onClose,
}: Scope & { onClose: () => void }) {
  const adminId = useAdminId();
  const client = useQueryClient();
  const key = ['admin', adminId, 'verification', problemId] as const;
  const [kind, setKind] = useState<VerificationKind>('ORACLE');
  const [view, setView] = useState<'edit' | 'history' | 'report'>(readOnly ? 'history' : 'edit');
  const [runId, setRunId] = useState('');
  const [drafts, setDrafts] = useState<Drafts>({});
  const [discard, setDiscard] = useState(false);
  const [opened] = useState({ digest, candidateJobId, names, count });
  const heading = useRef<HTMLHeadingElement>(null);
  // 切换视图会卸载原来的按钮。及时把焦点留在当前弹窗，避免 Esc 被外层工作台接收。
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [view]);
  const retry = useRef<StartVerificationRun | null>(null);
  const overview = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getVerification(adminId, problemId, signal),
    gcTime: 0,
    retry: false,
    refetchInterval: (q) =>
      view === 'history' && q.state.data?.runs.some(inProgress) ? 2000 : false,
  });
  const saved = overview.data?.programs.find((p) => p.kind === kind);
  const draft = drafts[kind];
  const source = draft?.source ?? saved?.source ?? '';
  const version = draft?.version ?? saved?.version ?? 0;
  const dirty = !!draft;
  const unsaved = Object.keys(drafts).length > 0;
  const conflict = dirty && version !== (saved?.version ?? 0);
  const scopeChanged = digest !== opened.digest || candidateJobId !== opened.candidateJobId;
  const runBlocked = scopeChanged
    ? '数据已更新，请关闭后重新选择。'
    : (blocked ??
      (!digest
        ? '先保存测试数据，再运行验证。'
        : !overview.data?.enabled
          ? '当前环境未启用受信沙箱，可以编辑和保存程序。'
          : null));
  const size = utf8Size(source);
  const tooLong = size > authoringLimits.sourceBytes;
  const target = opened.candidateJobId ? '候选数据' : opened.names.length ? '已选' : '全部';
  const sizeLabel = opened.names.length || opened.count;
  function openReport(id: string) {
    setRunId(id);
    setView('report');
  }
  function remember(program: VerificationProgram) {
    client.setQueryData<VerificationOverview>(
      key,
      (data) =>
        data && {
          ...data,
          programs: [...data.programs.filter((p) => p.kind !== program.kind), program],
        },
    );
    setDrafts((current) => {
      const next = { ...current };
      delete next[program.kind];
      return next;
    });
  }
  const action = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async (run: boolean) => {
      let selected = saved;
      if (dirty) {
        await client.cancelQueries({ queryKey: key, exact: true });
        selected = await saveVerificationProgram(adminId, problemId, kind, { version, source });
        remember(selected);
      }
      if (!run || !selected || !opened.digest) return;
      // 网络中断时保留请求编号，手动重试也不会重复运行。
      const previous = retry.current;
      const body: StartVerificationRun = {
        clientRequestId:
          previous && previous.kind === kind && previous.version === selected.version
            ? previous.clientRequestId
            : newIdempotencyKey(),
        kind,
        version: selected.version,
        testDataDigest: opened.digest,
        names: opened.names,
        candidateJobId: opened.candidateJobId ?? null,
      };
      retry.current = body;
      const result = await startVerificationRun(adminId, problemId, body);
      retry.current = null;
      return result;
    },
    onSuccess: (result) => {
      if (result) {
        openReport(result.id);
        void overview.refetch();
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409 && error.code !== 'SESSION_CHANGED')
        void overview.refetch();
    },
  });
  const pending = action.isPending;
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      current.pathname !== next.pathname && (unsaved || pending),
    enableBeforeUnload: unsaved || pending,
    withResolver: true,
  });
  function change(text: string) {
    action.reset();
    setDrafts((current) => {
      const next = { ...current };
      if (text === (saved?.source ?? '')) delete next[kind];
      else next[kind] = { source: text, version };
      return next;
    });
  }
  function close() {
    if (pending) return;
    if (unsaved) setDiscard(true);
    else onClose();
  }
  const editable =
    !pending && !readOnly && !tooLong && !conflict && !!source.trim() && !!overview.data;
  function saveShortcut(event: KeyboardEvent<HTMLElement>) {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      !(event.metaKey || event.ctrlKey) ||
      event.key.toLowerCase() !== 's'
    )
      return;
    event.stopPropagation();
    event.preventDefault();
    if (view === 'edit' && !event.repeat && editable && dirty && !discard) action.mutate(false);
  }
  return (
    <>
      <Modal.Backdrop
        isOpen
        isDismissable={!pending}
        isKeyboardDismissDisabled={pending}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <Modal.Container size="lg" scroll="inside">
          <Modal.Dialog
            className="h-[min(46rem,88dvh)] max-w-4xl gap-4 max-sm:p-4"
            render={(props) => <section {...props} onKeyDownCapture={saveShortcut} />}
          >
            <Modal.Header className="flex-row flex-wrap items-center gap-2 pr-8">
              {view === 'report' && (
                <Button
                  size="sm"
                  variant="ghost"
                  isIconOnly
                  aria-label="返回验证记录"
                  onPress={() => {
                    setView('history');
                    void overview.refetch();
                  }}
                >
                  <ArrowLeft aria-hidden />
                </Button>
              )}
              <Modal.Heading ref={heading} tabIndex={-1}>
                {view === 'edit' ? '验证数据' : view === 'report' ? '验证报告' : '验证记录'}
              </Modal.Heading>
              {view === 'edit' && (
                <>
                  <span className="text-muted text-sm">
                    {target} {sizeLabel} 组
                  </span>
                  <Button
                    size="sm"
                    className="ml-auto"
                    variant="ghost"
                    isDisabled={pending}
                    onPress={() => {
                      setView('history');
                      void overview.refetch();
                    }}
                  >
                    <History aria-hidden />
                    验证记录
                  </Button>
                </>
              )}
            </Modal.Header>
            <Modal.Body className="min-h-0 flex-1" key={view}>
              {view === 'report' ? (
                <VerificationReportView adminId={adminId} problemId={problemId} runId={runId} />
              ) : !overview.data ? (
                overview.isError ? (
                  <div role="alert">
                    <p>{apiErrorMessage(overview.error, '读取验证程序失败。')}</p>
                    <Button variant="secondary" onPress={() => void overview.refetch()}>
                      重试
                    </Button>
                  </div>
                ) : (
                  <Spinner aria-label="正在读取验证程序" />
                )
              ) : view === 'history' ? (
                <VerificationHistory runs={overview.data.runs} open={openReport} />
              ) : (
                <div className="flex h-full min-h-72 flex-col gap-3">
                  <Tabs
                    selectedKey={kind}
                    onSelectionChange={(k) => {
                      if (k === 'ORACLE' || k === 'CUSTOM' || k === 'INPUT') {
                        action.reset();
                        setKind(k);
                      }
                    }}
                  >
                    <Tabs.ListContainer className="max-w-full">
                      <Tabs.List aria-label="验证方式">
                        {(['ORACLE', 'INPUT', 'CUSTOM'] as const).map((k) => (
                          <Tabs.Tab key={k} id={k} isDisabled={pending} className="max-sm:px-2">
                            {verificationLabels[k]}
                            {drafts[k] && <span aria-label="未保存"> *</span>}
                            <Tabs.Indicator />
                          </Tabs.Tab>
                        ))}
                      </Tabs.List>
                    </Tabs.ListContainer>
                  </Tabs>
                  <p className="text-muted text-sm">{help[kind]}</p>
                  <div className="border-separator rounded-field flex min-h-48 flex-1 flex-col overflow-hidden border">
                    <div className="bg-default/50 flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span className="font-medium">C++ {version > 0 ? ' · v' + version : ''}</span>
                      <span
                        className={cn(
                          'tabular-nums',
                          tooLong ? 'text-danger-soft-foreground' : 'text-muted',
                        )}
                      >
                        {size.toLocaleString()} / {authoringLimits.sourceBytes.toLocaleString()} B
                      </span>
                    </div>
                    <CodeEditor
                      key={kind}
                      syntax="cpp"
                      aria-label={verificationLabels[kind] + '验证程序'}
                      value={source}
                      onChange={change}
                      readOnly={pending || !!readOnly}
                      className="flex-1"
                    />
                  </div>
                  {conflict ? (
                    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                      服务器上的程序已更新，本地修改已保留。
                      <Button
                        size="sm"
                        variant="outline"
                        onPress={() => change(saved?.source ?? '')}
                      >
                        放弃修改，读取新版
                      </Button>
                    </div>
                  ) : action.isError ? (
                    <p role="alert" className="text-danger-soft-foreground text-sm">
                      {apiErrorMessage(action.error, '操作未完成。')}
                    </p>
                  ) : tooLong ? (
                    <p role="alert" className="text-danger-soft-foreground text-sm">
                      程序超过 64 KiB。
                    </p>
                  ) : runBlocked ? (
                    <p role="status" className="text-muted text-sm">
                      {runBlocked}
                    </p>
                  ) : null}
                </div>
              )}
            </Modal.Body>
            <Modal.Footer>
              {view === 'edit' && !readOnly ? (
                <>
                  <Button
                    variant="outline"
                    isDisabled={!dirty || !editable}
                    onPress={() => action.mutate(false)}
                  >
                    {pending && !action.variables ? <Spinner size="sm" /> : null}保存程序
                  </Button>
                  <Button
                    isDisabled={!editable || !!runBlocked}
                    onPress={() => action.mutate(true)}
                  >
                    {pending && action.variables ? <Spinner size="sm" /> : <Play aria-hidden />}
                    {dirty ? '保存并运行' : '运行验证'}
                  </Button>
                </>
              ) : (
                <Button variant="secondary" onPress={() => (readOnly ? close() : setView('edit'))}>
                  {readOnly ? '关闭' : '返回程序'}
                </Button>
              )}
            </Modal.Footer>
            <Modal.CloseTrigger aria-label="关闭验证窗口" isDisabled={pending} />
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
      <ConfirmationDialog
        open={discard || blocker.status === 'blocked'}
        title="放弃未保存的验证程序？"
        description="已保存的程序和运行记录会保留。"
        confirmLabel="放弃修改"
        confirmDisabled={pending}
        onOpenChange={(open) => {
          if (!open) {
            setDiscard(false);
            blocker.reset?.();
          }
        }}
        onConfirm={() => {
          if (blocker.status === 'blocked') blocker.proceed();
          else onClose();
        }}
      />
    </>
  );
}
