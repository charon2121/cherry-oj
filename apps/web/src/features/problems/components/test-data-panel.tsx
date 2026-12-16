import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type { TextEditorHandle } from '@/components/editors/text-editor';
import { RequestState } from '@/components/request-state';
import { SearchInput } from '@/components/search-input';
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
  maxTestcases,
  testcaseNamePattern,
  type TestDataDraft,
  testDataEditRequest,
  type TestDataSide,
  type TestDataText,
  utf8Size,
} from '../lib/test-data-draft';
import { appendTestDataFiles } from '../lib/test-data-import';
import { ConfirmationDialog, formatBytes } from './problem-workbench-dialogs';
import { TestDataAddMenu } from './test-data-add-menu';
import { TestDataArchivePanel } from './test-data-archive-panel';
import { TestDataCasePicker } from './test-data-case-picker';
import { TestDataFileList } from './test-data-file-list';
import { TestDataFilePane } from './test-data-file-pane';

export type TestDataActivity = 'reading' | 'saving';

type TestDataPanelProps = {
  open: boolean;
  onActivityChange: (activity: TestDataActivity | undefined) => void;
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
type Confirmation = 'discard' | 'reload' | 'public-save';
const publicTestDataImpact =
  '变更生效后，判题将使用新测试数据。指纹变化时旧标定将过期，重新标定前学生无法提交。';

export function TestDataPanel({
  open,
  onActivityChange,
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
}: TestDataPanelProps) {
  const [zip, setZip] = useState<'select' | 'upload'>();
  const [reading, setReading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [side, setSide] = useState<TestDataSide>('input');
  const [filter, setFilter] = useState('');
  const [nameAction, setNameAction] = useState<'add' | DraftTestcase>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [archive, setArchive] = useState<{ file: File; baseDigest: string | null }>();
  const [saved, setSaved] = useState<{ digest: string; message: string }>();
  const status = saved && saved.digest === problem.testData?.digest ? saved.message : undefined;
  const [validationError, setValidationError] = useState<string>();
  const [draft, setDraft] = useState<TestDataDraft>();
  const nextKey = useRef(0);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const chooseZip = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const selectedTab = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<TextEditorHandle>(null);
  const [removed, setRemoved] = useState<{ item: DraftTestcase; position: number }>();
  const baseline = useMemo(() => createTestDataDraft(problem.testData), [problem.testData]);
  const current = draft ?? baseline;
  const testcases = current?.testcases ?? emptyCases;
  const selected = testcases.find((item) => item.key === selectedKey);
  const dirty = draft !== undefined;
  const scope = draft && describeTestDataChanges(draft);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const save = useMutation({
    gcTime: 0,
    mutationFn: (request: EditTestDataRequest) => editTestData(problem.id, request),
    onSuccess: async (updated, request) => {
      setSaved({
        digest: updated.digest,
        message:
          updated.digest === request.baseDigest
            ? '已保存。'
            : `已保存 ${updated.testcaseCount} 组测试数据。${
                request.baseDigest === null ? '' : '旧标定已过期，请重新标定。'
              }`,
      });
      await refresh();
      if (selected) setSelectedKey(`saved:${selected.name}`);
      setRemoved(undefined);
      setDraft(undefined);
      save.reset();
    },
  });
  const conflict =
    dirty &&
    (draft.baseDigest !== baseline?.baseDigest ||
      (save.error instanceof ApiError && save.error.code === 'TEST_DATA_CHANGED'));
  const activity = reading ? 'reading' : save.isPending ? 'saving' : undefined;
  const busy = isUploading || !!activity;
  useEffect(() => onActivityChange(activity), [activity, onActivityChange]);
  const canEdit = current !== undefined && !blockedReason && !busy;
  const canSave = canEdit && dirty && testcases.length > 0 && !conflict;
  const archiveBlockedReason = dirty ? '请先保存或放弃在线编辑的修改。' : blockedReason;
  const canImport = !archiveBlockedReason && !busy;
  const savedDigest = problem.testData?.digest ?? null;
  const archiveIsStale = archive !== undefined && archive.baseDigest !== savedDigest;
  const emptyOutputs = testcases.filter((item) => !item.source && !item.output?.text).length;
  const imported =
    zip === 'upload' && !!problem.testData && uploadedDigest === savedDigest && !isUploading;
  const allowGeneration = problem.visibility === 'PRIVATE' && problem.status === 'ACTIVE';
  const view = zip ? 'zip' : selected ? 'editor' : 'list';

  const lastView = useRef(view);
  useLayoutEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    if (!open) return;
    const target =
      view === 'zip'
        ? chooseZip.current
        : view === 'editor'
          ? selectedTab.current
          : addTrigger.current;
    (target && !target.disabled ? target : backButton.current)?.focus();
  }, [view, open]);

  async function importFiles(files: File[]) {
    if (!files.length || !canEdit || !current) return;
    setReading(true);
    setValidationError(undefined);
    try {
      const next = await appendTestDataFiles(current, files, nextKey.current);
      nextKey.current += next.testcases.length - current.testcases.length;
      setDraft(next);
      setSaved(undefined);
      setRemoved(undefined);
      setSelectedKey(undefined);
      setFilter('');
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : '文件读取失败，请重新选择。');
    } finally {
      setReading(false);
    }
  }

  function updateCases(update: (cases: DraftTestcase[]) => DraftTestcase[]) {
    setDraft((previous) => {
      const base = previous ?? baseline;
      if (!base) return undefined;
      const next = { ...base, testcases: update(base.testcases) };
      return isTestDataDraftDirty(next) ? next : undefined;
    });
    setRemoved(undefined);
    setSaved(undefined);
    setValidationError(undefined);
  }

  function remove(item: DraftTestcase) {
    const position = testcases.indexOf(item);
    updateCases((cases) => cases.filter((c) => c.key !== item.key));
    setRemoved({ item, position });
    if (selected) setSelectedKey((testcases[position + 1] ?? testcases[position - 1])?.key);
  }

  function startUpload(file: File, baseDigest: string | null) {
    setRemoved(undefined);
    setSaved(undefined);
    setValidationError(undefined);
    setZip('upload');
    onUpload(file, baseDigest);
  }

  function selectArchive(file: File) {
    if (!canImport) return;
    if (problem.testData || problem.visibility === 'PUBLIC')
      setArchive({ file, baseDigest: savedDigest });
    else startUpload(file, savedDigest);
  }

  function updateText(original: TestDataText, value: string) {
    if (!selected) return;
    updateCases((cases) =>
      cases.map((item) => {
        if (item.key !== selected.key) return item;
        const updated = { ...item };
        if (item.source && value === original.text) delete updated[side];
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
    setRemoved(undefined);
    setDraft(undefined);
    setValidationError(undefined);
    setSaved(undefined);
    save.reset();
  }

  function renameOrAdd(name: string) {
    if (!canEdit || !nameAction) return;
    if (nameAction !== 'add') {
      updateCases((cases) =>
        cases.map((item) => (item.key === nameAction.key ? { ...item, name } : item)),
      );
    } else {
      const key = `new:${nextKey.current++}`;
      updateCases((cases) => [...cases, { key, name }]);
      setSelectedKey(key);
      setSide('input');
      window.requestAnimationFrame(() => editorRef.current?.focus());
    }
    setFilter('');
    setNameAction(undefined);
  }

  const saveFromKeyboard = useEffectEvent(requestSave);
  useEffect(() => {
    if (!open || zip) return;
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.shiftKey ||
        event.isComposing ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 's'
      )
        return;
      event.preventDefault();
      if (
        event.repeat ||
        document.querySelector(
          '[role="dialog"][data-open], [role="alertdialog"][data-open], dialog[open]',
        )
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="menu"], [role="listbox"]')
      )
        return;
      saveFromKeyboard();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, zip]);

  return (
    <section aria-label="测试数据" hidden={!open} className="@container grid min-w-0 gap-4 pb-8">
      {open && (
        <>
          <header className="flex min-w-0 flex-wrap items-center gap-2">
            {(zip && !imported) || (!zip && selected) ? (
              <Button
                ref={backButton}
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (zip) setZip(undefined);
                  else setSelectedKey(undefined);
                }}
              >
                <ArrowLeft aria-hidden /> {zip && selected ? '返回文件编辑' : '返回文件列表'}
              </Button>
            ) : null}
            <h2 className={selected && !zip ? 'sr-only' : 'text-base font-semibold'}>
              {zip ? 'ZIP 导入' : '测试数据'}
            </h2>
            {!zip && current && (
              <span className="text-muted-foreground text-sm tabular-nums" hidden={!!selected}>
                {testcases.length} 组
              </span>
            )}
            {returnAction ? (
              <Button variant="ghost" disabled={busy} onClick={returnAction.onReturn}>
                <ArrowLeft aria-hidden />
                {returnAction.label}
              </Button>
            ) : null}
            {!zip && (
              <>
                {!selected && (testcases.length > 0 || filter) ? (
                  <SearchInput
                    aria-label="筛选测试点"
                    placeholder="筛选测试点"
                    containerClassName="ml-auto max-sm:order-last max-sm:w-full sm:w-52"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                ) : (
                  <span className="grow" />
                )}
                <TestDataAddMenu
                  trigger={addTrigger}
                  busy={busy}
                  canAppend={canEdit && testcases.length < maxTestcases}
                  canGenerate={allowGeneration && canImport}
                  reason={
                    archiveBlockedReason ??
                    (!allowGeneration ? '仅在用的私有题可生成数据。' : undefined)
                  }
                  hasData={!!problem.testData}
                  onAdd={() => setNameAction('add')}
                  onImport={(files) => void importFiles(files)}
                  onZip={() => setZip('select')}
                  onGenerate={onGenerate}
                />
              </>
            )}
          </header>
          {!zip ? (
            <>
              {reading && (
                <p role="status" className="text-muted-foreground text-sm">
                  正在读取测试点文件…
                </p>
              )}
              {!current ? (
                <RequestState
                  variant="error"
                  title="无法读取测试点清单"
                  action={
                    <Button variant="outline" onClick={() => void refresh()}>
                      重试
                    </Button>
                  }
                >
                  请刷新题目后重试。
                </RequestState>
              ) : selected ? (
                <div className="flex h-[max(18rem,calc(100dvh-24rem))] min-w-0 flex-col overflow-hidden rounded-xl border @2xl:grid @2xl:h-[max(23rem,calc(100dvh-20rem))] @2xl:grid-cols-[13rem_minmax(0,1fr)] @4xl:grid-cols-[15rem_minmax(0,1fr)]">
                  <TestDataCasePicker
                    testcases={testcases}
                    selectedKey={selected.key}
                    filter={filter}
                    canEdit={canEdit}
                    onFilterChange={setFilter}
                    onChoose={setSelectedKey}
                    onRename={() => setNameAction(selected)}
                    onRemove={() => remove(selected)}
                  />
                  <Tabs
                    value={side}
                    onValueChange={(value: unknown) => {
                      if (value === 'input' || value === 'output') setSide(value);
                    }}
                    className="min-h-0 min-w-0 flex-1"
                  >
                    <TestDataFilePane
                      editorRef={editorRef}
                      problemId={problem.id}
                      baseDigest={current.baseDigest}
                      testcase={selected}
                      side={side}
                      fileTabs={
                        <TabsList
                          aria-label="选择文件"
                          activateOnFocus
                          variant="line"
                          className="max-w-full min-w-0 shrink flex-nowrap justify-start gap-0 p-0"
                        >
                          {(['input', 'output'] as const).map((fileSide) => {
                            const extension = fileExtensions[fileSide];
                            const name = `${selected.name}.${extension}`;
                            return (
                              <TabsTrigger
                                key={fileSide}
                                ref={fileSide === side ? selectedTab : undefined}
                                value={fileSide}
                                aria-label={name}
                                title={name}
                                className="min-h-10 min-w-0 flex-none shrink justify-start rounded-none px-3 font-mono text-xs group-data-horizontal/tabs:after:bottom-0 focus-visible:outline-offset-[-2px] sm:text-sm"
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
                </div>
              ) : (
                <TestDataFileList
                  testcases={testcases}
                  filter={filter}
                  canEdit={canEdit}
                  onOpen={(item, fileSide) => {
                    setSelectedKey(item.key);
                    setSide(fileSide);
                  }}
                  onRename={setNameAction}
                  onRemove={remove}
                  onImport={(files) => void importFiles(files)}
                />
              )}
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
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
                      className="text-muted-foreground min-w-0 text-sm wrap-anywhere"
                    >
                      {blockedReason ??
                        status ??
                        (dirty
                          ? testcases.length
                            ? scope
                            : '至少保留一组测试点才能保存'
                          : problem.testData
                            ? formatBytes(problem.testData.totalBytes)
                            : '')}
                    </p>
                  )}
                </div>
                {emptyOutputs > 0 && (
                  <p className="min-w-0 text-xs text-amber-800 dark:text-amber-400">
                    有 {emptyOutputs} 组新测试点未填输出。留空会保存为空文件，不会自动生成答案。
                  </p>
                )}
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  {removed && canEdit && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        updateCases((cases) => cases.toSpliced(removed.position, 0, removed.item))
                      }
                    >
                      <RotateCcw aria-hidden />
                      撤销移除
                    </Button>
                  )}
                  {!dirty &&
                    !blockedReason &&
                    problem.testData &&
                    !busy &&
                    (!uploadedDigest || uploadedDigest === savedDigest || status) && (
                      <Button variant="outline" onClick={onCalibrate}>
                        开始标定
                      </Button>
                    )}
                  {dirty ? (
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setConfirmation('discard')}
                    >
                      {conflict ? '放弃草稿并刷新' : '放弃修改'}
                    </Button>
                  ) : null}
                  {dirty && (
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
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="min-w-0">
              {imported && (
                <div className="mb-5 flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setZip(undefined);
                      setSelectedKey(undefined);
                      setFilter('');
                    }}
                  >
                    查看测试点
                  </Button>
                  {!blockedReason && <Button onClick={onCalibrate}>开始标定</Button>}
                </div>
              )}
              <TestDataArchivePanel
                chooseRef={chooseZip}
                imported={imported}
                isPublic={problem.visibility === 'PUBLIC'}
                testData={problem.testData}
                blockedReason={archiveBlockedReason}
                isUploading={isUploading}
                uploadMessage={
                  zip !== 'upload'
                    ? undefined
                    : uploadedDigest && !imported
                      ? (uploadMessage ?? '') +
                        ' 当前显示的数据与本次导入结果不一致，请先刷新核对。'
                      : uploadMessage
                }
                onUpload={selectArchive}
                onCancelUpload={onCancelUpload}
              />
            </div>
          )}
          {nameAction ? (
            <TestcaseNameDialog
              initialName={nameAction === 'add' ? '' : nameAction.name}
              title={nameAction === 'add' ? '新增测试点' : '重命名测试点'}
              usedNames={testcases
                .filter((item) => nameAction === 'add' || item.key !== nameAction.key)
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
            title={problem.visibility === 'PUBLIC' ? '导入公开题目的测试数据' : '替换测试数据'}
            description={
              archiveIsStale
                ? '当前测试数据已更新。请取消并核对数据后重新选择 ZIP。'
                : (archiveBlockedReason ??
                  `将用 ${archive?.file.name ?? ''} 整份替换现有 ${problem.testData?.testcaseCount ?? 0} 组数据。${problem.visibility === 'PUBLIC' ? publicTestDataImpact : '内容变化时旧标定将过期。'}`)
            }
            confirmLabel="确认导入"
            confirmDisabled={!canImport || archiveIsStale}
            onConfirm={() => {
              if (archive && canImport && !archiveIsStale) {
                startUpload(archive.file, archive.baseDigest);
              }
            }}
          />
          <ConfirmationDialog
            confirmDisabled={confirmation === 'public-save' ? !canSave : busy}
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
              else {
                if (conflict || confirmation === 'reload') await refresh();
                resetDraft();
              }
            }}
          />
        </>
      )}
    </section>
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
