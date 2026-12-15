import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, FileArchive, FileCode2, FlaskConical, Plus } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { RequestState } from '@/components/request-state';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { AdminProblem, EditTestDataRequest } from '@/generated/api';
import { ApiError } from '@/lib/api/api-client';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { modKey } from '@/lib/use-mod-enter';

import { editTestData, TEST_DATA_EDIT_FILE_MAX_BYTES } from '../api/test-data-files-api';
import {
  createTestDataDraft,
  describeTestDataChanges,
  type DraftTestcase,
  fileExtensions,
  isTestDataDraftDirty,
  testcaseNamePattern,
  type TestDataDraft,
  testDataEditRequest,
  type TestDataSide,
  type TestDataText,
  utf8Size,
} from '../lib/test-data-draft';
import { ProblemStage } from './problem-stage';
import { ConfirmationDialog, formatBytes } from './problem-workbench-dialogs';
import { TestDataArchivePanel } from './test-data-archive-panel';
import { TestDataCasePicker } from './test-data-case-picker';
import { TestDataFilePane } from './test-data-file-pane';

type TestDataDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnAction?: { label: string; onReturn: () => void } | undefined;
  problem: AdminProblem;
  blockedReason: string | undefined;
  refresh: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  isUploading: boolean;
  uploadMessage: string | undefined;
  onUpload: (file: File, baseDigest: string | null) => void;
  onCancelUpload: () => void;
  uploadedDigest: string | undefined;
  onGenerate: (view: 'answers' | 'build') => void;
  onCalibrate: () => void;
};

const emptyCases: DraftTestcase[] = [];
type Confirmation = 'close' | 'return' | 'discard' | 'reload' | 'public-save';
const publicTestDataImpact =
  '变更生效后，判题将使用新测试数据。指纹变化时旧标定将过期，重新标定前学生无法提交。';

export function TestDataDialog({
  open,
  onOpenChange,
  returnAction,
  problem,
  blockedReason,
  refresh,
  onDirtyChange,
  isUploading,
  uploadMessage,
  onUpload,
  onCancelUpload,
  uploadedDigest,
  onGenerate,
  onCalibrate,
}: TestDataDialogProps) {
  const [view, setView] = useState<'methods' | 'files' | 'zip'>('files');
  const [selectedKey, setSelectedKey] = useState<string>();
  const [side, setSide] = useState<TestDataSide>('input');
  const [filter, setFilter] = useState('');
  const [nameAction, setNameAction] = useState<'add' | 'rename'>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [archive, setArchive] = useState<{ file: File; baseDigest: string | null }>();
  const [status, setStatus] = useState<string>();
  const [validationError, setValidationError] = useState<string>();
  const [draft, setDraft] = useState<TestDataDraft>();
  const nextKey = useRef(0);
  const firstMethod = useRef<HTMLButtonElement>(null);
  const baseline = useMemo(() => createTestDataDraft(problem.testData), [problem.testData]);
  const current = draft ?? baseline;
  const testcases = current?.testcases ?? emptyCases;
  const selected = testcases.find((item) => item.key === selectedKey) ?? testcases[0];
  const dirty = draft !== undefined;
  const scope = draft && describeTestDataChanges(draft);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const save = useMutation({
    gcTime: 0,
    mutationFn: (request: EditTestDataRequest) => editTestData(problem.id, request),
    onSuccess: async (updated, request) => {
      setStatus(
        updated.digest === request.baseDigest
          ? '已保存。'
          : `已保存 ${updated.testcaseCount} 组测试数据。${
              request.baseDigest === null ? '' : '旧标定已过期，请重新标定。'
            }`,
      );
      if (selected) setSelectedKey(`saved:${selected.name}`);
      await refresh();
      setDraft(undefined);
      save.reset();
    },
  });
  const conflict =
    dirty &&
    (draft.baseDigest !== baseline?.baseDigest ||
      (save.error instanceof ApiError && save.error.code === 'TEST_DATA_CHANGED'));
  const canEdit =
    current !== undefined && blockedReason === undefined && !isUploading && !save.isPending;
  const canSave = canEdit && dirty && testcases.length > 0 && !conflict;
  const archiveBlockedReason = dirty ? '请先保存或放弃在线编辑的修改。' : blockedReason;
  const canImport = archiveBlockedReason === undefined && !isUploading && !save.isPending;
  const savedDigest = problem.testData?.digest ?? null;
  const archiveIsStale = archive !== undefined && archive.baseDigest !== savedDigest;

  const choosing = view === 'methods' || (view === 'files' && !problem.testData && !dirty);
  const emptyOutputs = testcases.filter((item) => !item.source && !item.output?.text).length;
  const imported = !!problem.testData && uploadedDigest === savedDigest && !isUploading;
  const allowGeneration = problem.visibility === 'PRIVATE' && problem.status === 'ACTIVE';
  const methods = [
    {
      title: 'ZIP 导入',
      source: '已有完整输入和答案',
      detail: '上传包含同名 .in 和 .out 文件的 ZIP。',
      icon: FileArchive,
      action: () => setView('zip'),
      enabled: canImport,
    },
    {
      title: '用标程生成答案',
      source: '已有输入和标准程序',
      detail: '上传 .in 或手填输入，生成 .out 后核对并应用。',
      icon: FileCode2,
      action: () => onGenerate('answers'),
      enabled: allowGeneration && canImport,
    },
    {
      title: '新增测试点',
      source: '只有少量测试点',
      detail: '在线填写一组输入和预期输出。',
      icon: Plus,
      action: () => setNameAction('add'),
      enabled: canEdit,
    },
    {
      title: '高级生成与验题',
      source: '需要生成输入并验证',
      detail: '运行生成器和标程，再用独立解与错误解法验证。',
      icon: FlaskConical,
      action: () => onGenerate('build'),
      enabled: allowGeneration && canImport,
    },
  ];

  function updateCases(update: (cases: DraftTestcase[]) => DraftTestcase[]) {
    setDraft((previous) => {
      const base = previous ?? baseline;
      if (!base) return undefined;
      const next = { ...base, testcases: update(base.testcases) };
      return isTestDataDraftDirty(next) ? next : undefined;
    });
    setStatus(undefined);
    setValidationError(undefined);
  }

  function choose(key: string) {
    setSelectedKey(key);
  }

  function selectArchive(file: File) {
    if (!canImport) return;
    if (problem.visibility === 'PUBLIC') setArchive({ file, baseDigest: savedDigest });
    else onUpload(file, savedDigest);
  }

  function updateText(original: TestDataText, value: string) {
    if (!selected) return;
    updateCases((cases) =>
      cases.map((item) => {
        if (item.key !== selected.key) return item;
        const updated = { ...item };
        if (value === original.text) delete updated[side];
        else updated[side] = { original, text: value };
        return updated;
      }),
    );
  }

  function saveDraft() {
    if (!canSave || !draft) return;
    const request = testDataEditRequest(draft);
    for (const item of request.testcases) {
      for (const [extension, value] of [
        ['in', item.input],
        ['out', item.output],
      ] as const) {
        if (value !== undefined && utf8Size(value) > TEST_DATA_EDIT_FILE_MAX_BYTES) {
          setValidationError(
            `${item.name}.${extension} 超过单文件编辑上限 ${formatBytes(TEST_DATA_EDIT_FILE_MAX_BYTES)}。`,
          );
          return;
        }
      }
    }
    save.mutate(request);
  }

  function requestSave() {
    if (!canSave) return;
    if (problem.visibility === 'PUBLIC') setConfirmation('public-save');
    else saveDraft();
  }

  function resetDraft() {
    setDraft(undefined);
    setValidationError(undefined);
    setStatus(undefined);
    save.reset();
  }

  function close(onExit: () => void = () => onOpenChange(false)) {
    resetDraft();
    setArchive(undefined);
    setView('files');
    setFilter('');
    onExit();
  }

  function requestClose(action: 'close' | 'return' = 'close') {
    if (save.isPending) return;
    if (dirty) setConfirmation(action);
    else close(action === 'return' ? returnAction?.onReturn : undefined);
  }

  function renameOrAdd(name: string) {
    if (nameAction === 'rename' && selected) {
      updateCases((cases) =>
        cases.map((item) => (item.key === selected.key ? { ...item, name } : item)),
      );
    } else {
      const key = `new:${nextKey.current++}`;
      updateCases((cases) => [...cases, { key, name }]);
      choose(key);
      setSide('input');
      setFilter('');
    }
    setView('files');
    setNameAction(undefined);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose();
      }}
    >
      <ProblemStage
        stage="data"
        title={problem.title}
        initialFocus={choosing && canImport ? firstMethod : undefined}
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.shiftKey ||
            choosing ||
            view !== 'files' ||
            event.nativeEvent.isComposing ||
            event.altKey ||
            !(event.metaKey || event.ctrlKey) ||
            event.key.toLowerCase() !== 's'
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && !confirmation && !nameAction) requestSave();
        }}
      >
        <DialogHeader className="border-border flex shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-5 sm:py-3">
          <DialogTitle className="shrink-0 text-xl">测试数据</DialogTitle>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:gap-2">
            {!choosing && view === 'files' && allowGeneration && (
              <Button variant="ghost" disabled={!canImport} onClick={() => setView('methods')}>
                生成数据
              </Button>
            )}
            {(!choosing || !!problem.testData) && (
              <Button
                variant="outline"
                onClick={() => setView(!choosing && view === 'files' ? 'zip' : 'files')}
              >
                {!choosing && view === 'files' ? (
                  <>
                    <FileArchive aria-hidden="true" />
                    ZIP 导入
                  </>
                ) : (
                  <>
                    <ArrowLeft aria-hidden="true" />
                    {problem.testData || dirty ? '返回文件编辑' : '返回选择'}
                  </>
                )}
              </Button>
            )}
          </div>
        </DialogHeader>
        {returnAction ? (
          <div className="border-border shrink-0 border-b px-3 py-1 sm:px-5">
            <Button
              variant="ghost"
              disabled={save.isPending || isUploading}
              onClick={() => requestClose('return')}
            >
              <ArrowLeft aria-hidden="true" />
              {returnAction.label}
            </Button>
          </div>
        ) : null}
        {choosing ? (
          <section
            aria-label="选择测试数据来源"
            className="min-h-0 grow overflow-y-auto px-4 py-6 sm:px-8 sm:py-10"
          >
            <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)] lg:gap-14">
              <div>
                <h3 className="text-foreground text-xl font-semibold tracking-tight">
                  你准备好了哪些数据？
                </h3>
                <p className="text-muted-foreground mt-2 text-sm">
                  {problem.testData
                    ? '当前已有 ' +
                      problem.testData.testcaseCount +
                      ' 组。应用生成结果时将整份替换。'
                    : '隐藏测试点用于判题，学生只能看到题面中的样例。'}
                </p>
              </div>
              <div className="grid min-w-0 border-t">
                {methods.map(({ title, source, detail, icon: Icon, action, enabled }, index) => (
                  <Button
                    key={title}
                    ref={index === 0 ? firstMethod : undefined}
                    aria-label={title}
                    aria-describedby={'method-' + index}
                    variant="outline"
                    disabled={!enabled}
                    onClick={action}
                    className="group/method border-border focus-visible:inset-ring-ring h-auto w-full min-w-0 justify-start gap-4 rounded-none border-0 border-b bg-transparent px-2 py-4 text-left whitespace-normal focus-visible:inset-ring-2 sm:px-4"
                    size="lg"
                  >
                    <Icon aria-hidden="true" className="size-5" />
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                      <strong className="text-sm font-semibold sm:text-base">{title}</strong>
                      <small className="text-foreground/75 text-xs">{source}</small>
                      <span
                        className="text-muted-foreground group-hover/method:text-foreground/75 w-full text-xs font-normal sm:text-sm"
                        id={'method-' + index}
                      >
                        {detail}
                      </span>
                    </span>
                    <ChevronRight aria-hidden="true" />
                  </Button>
                ))}
              </div>
              {(blockedReason || !allowGeneration) && (
                <p role="status" className="text-muted-foreground text-sm">
                  {blockedReason ?? '生成答案和高级验题仅适用于在用的私有题目。'}
                </p>
              )}
            </div>
          </section>
        ) : view === 'files' ? (
          <>
            <div className="flex min-h-0 grow flex-col sm:grid sm:grid-cols-[13rem_minmax(0,1fr)] lg:grid-cols-[15rem_minmax(0,1fr)]">
              <TestDataCasePicker
                testcases={testcases}
                selectedKey={selected?.key}
                filter={filter}
                canEdit={canEdit}
                onFilterChange={setFilter}
                onChoose={choose}
                onAdd={() => setNameAction('add')}
                onRename={() => setNameAction('rename')}
                onRemove={() =>
                  updateCases((cases) => cases.filter((item) => item.key !== selected?.key))
                }
              />
              {selected && current ? (
                <Tabs
                  value={side}
                  onValueChange={(value: unknown) => {
                    if (value === 'input' || value === 'output') setSide(value);
                  }}
                  className="min-h-0 min-w-0 grow"
                >
                  <TestDataFilePane
                    problemId={problem.id}
                    baseDigest={current.baseDigest}
                    testcase={selected}
                    side={side}
                    fileTabs={
                      <TabsList
                        aria-label="选择文件"
                        activateOnFocus
                        variant="line"
                        className="min-w-0 shrink flex-nowrap justify-start gap-0 p-0"
                      >
                        {(['input', 'output'] as const).map((fileSide) => {
                          const extension = fileExtensions[fileSide];
                          const name = `${selected.name}.${extension}`;
                          return (
                            <TabsTrigger
                              key={fileSide}
                              value={fileSide}
                              aria-label={name}
                              title={name}
                              className="data-active:border-foreground h-10 min-h-9 min-w-0 flex-none shrink justify-start rounded-none border-b-2 border-transparent px-2.5 px-3 font-mono text-xs focus-visible:outline-offset-[-2px] data-active:bg-transparent data-active:shadow-none sm:px-3 sm:text-sm"
                            >
                              <span className="flex min-w-0">
                                <span className="truncate">{selected.name}</span>
                                <span className="shrink-0">.{extension}</span>
                              </span>
                            </TabsTrigger>
                          );
                        })}
                      </TabsList>
                    }
                    readOnly={!canEdit}
                    onChange={updateText}
                    onRefresh={() => {
                      if (dirty) setConfirmation('reload');
                      else void refresh();
                    }}
                  />
                </Tabs>
              ) : (
                <div className="bg-muted min-h-0 grow overflow-y-auto p-4">
                  <RequestState
                    variant={current ? 'empty' : 'error'}
                    title={current ? '还没有测试点' : '无法读取测试点清单'}
                  >
                    {current ? '可新增一组输入和输出，或放弃修改。' : '请关闭后重新打开测试数据。'}
                  </RequestState>
                </div>
              )}
            </div>
            <div className="border-border flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t px-3 py-2.5 sm:px-5 sm:py-3">
              <div className="min-w-0 grow basis-36">
                {conflict ? (
                  <p role="alert" className="text-destructive min-w-0 text-xs">
                    服务器上的测试数据已更新。当前草稿仍保留，可以复制内容，或放弃草稿后加载最新数据。
                  </p>
                ) : validationError || save.isError ? (
                  <p role="alert" className="text-destructive min-w-0 text-xs">
                    {validationError ?? apiErrorMessage(save.error, '测试数据保存失败。')}
                  </p>
                ) : (
                  <p
                    role="status"
                    className="text-muted-foreground flex min-w-0 items-center gap-2 text-sm"
                  >
                    {dirty && !blockedReason ? (
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full bg-amber-500"
                      />
                    ) : null}
                    {blockedReason ??
                      status ??
                      (dirty ? (testcases.length ? scope : '至少保留一组测试点才能保存') : '')}
                  </p>
                )}
              </div>
              {emptyOutputs > 0 && (
                <p className="min-w-0 text-xs text-amber-800 dark:text-amber-400">
                  有 {emptyOutputs} 组新测试点未填输出。留空会保存为空文件，不会自动生成答案。
                </p>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                {!dirty && !blockedReason && problem.testData && !isUploading && (
                  <Button onClick={() => close(onCalibrate)}>开始标定</Button>
                )}
                {dirty ? (
                  <Button
                    variant="ghost"
                    disabled={save.isPending}
                    onClick={() => setConfirmation('discard')}
                  >
                    {conflict ? '放弃草稿并刷新' : '放弃修改'}
                  </Button>
                ) : null}
                <Button
                  className="text-sm"
                  disabled={!canSave}
                  loading={save.isPending}
                  aria-keyshortcuts="Meta+S Control+S"
                  onClick={requestSave}
                >
                  保存修改
                  <kbd aria-hidden="true" className="hidden font-mono text-xs lg:inline">
                    {modKey === '⌘' ? '⌘ S' : 'Ctrl+S'}
                  </kbd>
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="min-h-0 grow overflow-y-auto p-4 sm:p-5">
            {imported && (
              <div className="mb-5 flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={() => setView('files')}>
                  查看测试点
                </Button>
                {!blockedReason && <Button onClick={() => close(onCalibrate)}>开始标定</Button>}
              </div>
            )}
            <TestDataArchivePanel
              imported={imported}
              isPublic={problem.visibility === 'PUBLIC'}
              testData={problem.testData}
              blockedReason={archiveBlockedReason}
              isUploading={isUploading}
              uploadMessage={
                uploadedDigest && !imported
                  ? (uploadMessage ?? '') + ' 当前显示的数据与本次导入结果不一致，请先刷新核对。'
                  : uploadMessage
              }
              onUpload={selectArchive}
              onCancelUpload={onCancelUpload}
            />
          </div>
        )}
      </ProblemStage>
      {nameAction ? (
        <TestcaseNameDialog
          initialName={nameAction === 'rename' ? (selected?.name ?? '') : ''}
          title={nameAction === 'rename' ? '重命名测试点' : '新增测试点'}
          usedNames={testcases
            .filter((item) => nameAction !== 'rename' || item.key !== selected?.key)
            .map((item) => item.name)}
          onClose={() => setNameAction(undefined)}
          onConfirm={renameOrAdd}
        />
      ) : null}
      <ConfirmationDialog
        open={open && archive !== undefined}
        onOpenChange={(next) => {
          if (!next) setArchive(undefined);
        }}
        title="导入公开题目的测试数据"
        description={
          archiveIsStale
            ? '当前测试数据已更新。请取消并核对数据后重新选择 ZIP。'
            : (archiveBlockedReason ??
              `将导入 ${archive?.file.name ?? ''}。${publicTestDataImpact}`)
        }
        confirmLabel="确认导入"
        confirmDisabled={!canImport || archiveIsStale}
        onConfirm={() => {
          if (archive && canImport && !archiveIsStale) onUpload(archive.file, archive.baseDigest);
        }}
      />
      <ConfirmationDialog
        open={confirmation !== undefined}
        onOpenChange={(next) => {
          if (!next) setConfirmation(undefined);
        }}
        title={confirmation === 'public-save' ? '保存公开题目的测试数据' : '放弃测试数据修改'}
        description={
          confirmation === 'public-save'
            ? `${scope ?? ''}。${publicTestDataImpact}`
            : '当前未保存的文件修改将丢失。'
        }
        confirmLabel={confirmation === 'public-save' ? '确认保存' : '放弃修改'}
        onConfirm={async () => {
          if (confirmation === 'public-save') saveDraft();
          else if (confirmation === 'close' || confirmation === 'return')
            close(confirmation === 'return' ? returnAction?.onReturn : undefined);
          else {
            if (conflict || confirmation === 'reload') await refresh();
            resetDraft();
          }
        }}
      />
    </Dialog>
  );
}

function TestcaseNameDialog({
  initialName,
  title,
  usedNames,
  onClose,
  onConfirm,
}: {
  initialName: string;
  title: string;
  usedNames: string[];
  onClose: () => void;
  onConfirm: (name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState(initialName);
  const [attempted, setAttempted] = useState(false);
  const error = !testcaseNamePattern.test(name)
    ? '名称需以英文字母或数字开头，可包含字母、数字、点、下划线或连字符，最多 124 个字符。'
    : usedNames.includes(name)
      ? '此名称已存在。'
      : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setAttempted(true);
            if (!error) onConfirm(name);
          }}
        >
          <label htmlFor={id} className="text-secondary-foreground text-sm">
            测试点名称
          </label>
          <Input
            id={id}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            placeholder="例如 01"
            maxLength={124}
            aria-invalid={attempted && Boolean(error)}
          />
          {attempted && error ? (
            <p role="alert" className="text-destructive min-w-0 text-xs">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="lg" />}>取消</DialogClose>
            <Button type="submit" size="lg">
              确定
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
