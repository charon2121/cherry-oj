import { Toolbar as KeyboardToolbar } from '@base-ui/react/toolbar';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CircleDot,
  Copy,
  FileArchive,
  FileText,
  FlaskConical,
  Gauge,
  Globe,
  ListChecks,
  Lock,
  MoreHorizontal,
  RotateCcw,
  Save,
  Server,
  Terminal,
  Trash2,
} from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';

import { AsyncState } from '@/components/ui/async-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { HeaderActions, usePageCrumb } from '@/components/ui/header-slot';
import { IconButton } from '@/components/ui/icon-button';
import { Container, Section } from '@/components/ui/layout';
import { RichMarkdownEditor } from '@/components/ui/rich-markdown-editor';
import { SelectField } from '@/components/ui/select';
import { Heading, Text } from '@/components/ui/typography';
import type { AdminProblem, ProblemDifficulty, PublishCheckItem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

import type { AuthoringProposal } from '../api/authoring-api';
import { archiveProblem, deleteProblem, getAdminProblem, problemKeys } from '../api/problems-api';
import { useProblemCalibration } from '../hooks/use-problem-calibration';
import { useProblemPublication } from '../hooks/use-problem-publication';
import { useTestDataUpload } from '../hooks/use-test-data-upload';
import { codeModeLabels } from '../lib/code-mode';
import {
  getDraftPublishIssues,
  getEffectivePublishCheck,
  getPublishCheckLanguage,
  getPublishCheckStatus,
  hasLocalLanguageIssue,
  type PublishContentField,
} from '../lib/publish-check-status';
import { DifficultyIcon, difficultyLabel } from './difficulty-icon';
import { ProblemAuthoringDialog } from './problem-authoring-dialog';
import { ProblemLanguagesEditor } from './problem-languages-editor';
import { ProblemPackageExportLink } from './problem-package-export-link';
import { ProblemSampleList } from './problem-sample-list';
import { ProblemStatementPreview } from './problem-statement-preview';
import { ProblemTagProperty } from './problem-tag-property';
import {
  CalibrationDialog,
  ConfirmationDialog,
  formatBytes,
  PublishDialog,
} from './problem-workbench-dialogs';
import { PropertyButton } from './property-button';
import { TestDataDialog } from './test-data-dialog';
import { useProblemWorkbenchSave } from './use-problem-workbench-save';
import { WorkbenchKeyboardHelp } from './workbench-keyboard-help';

/** 工作台上可以直接链接打开的对话框。 */
export type ProblemWorkbenchPanel = 'test-data' | 'calibration' | 'publish' | 'authoring';

type MarkdownFieldName =
  'inputDescriptionMarkdown' | 'outputDescriptionMarkdown' | 'constraintsMarkdown' | 'hintMarkdown';

const difficulties: ReadonlyArray<ProblemDifficulty> = ['UNRATED', 'EASY', 'MEDIUM', 'HARD'];
const readinessActions = new Map<PublishCheckItem['code'], string>([
  ['CONTENT', '补全题面'],
  ['SAMPLES', '补充样例'],
  ['LANGUAGE', '配置语言'],
]);

function focusSection(target: HTMLElement) {
  if (!target.isConnected) return;
  target.focus({ preventScroll: true });
  const scrollTarget =
    target.closest('[data-slot="rich-markdown-editor"], [data-slot="code-block-editor"]') ?? target;
  scrollTarget.scrollIntoView({ block: 'start' });
}

export function AdminProblemWorkbench({
  problemId,
  panel,
  onPanelChange,
}: {
  problemId: string;
  panel: ProblemWorkbenchPanel | undefined;
  onPanelChange: (panel: ProblemWorkbenchPanel | undefined) => void;
}) {
  const problem = useQuery({
    queryKey: problemKeys.adminProblem(problemId),
    queryFn: ({ signal }) => getAdminProblem(problemId, signal),
  });

  if (problem.isPending) {
    return (
      <Container>
        <Section>
          <AsyncState
            variant="loading"
            size="page"
            title="正在恢复题目工作台…"
            progressLabel="正在恢复题目工作台…"
          >
            {null}
          </AsyncState>
        </Section>
      </Container>
    );
  }

  if (problem.isError) {
    return (
      <Container>
        <Section>
          <AsyncState
            variant="error"
            size="page"
            title="工作台无法加载"
            action={
              <Button variant="secondary" onClick={() => void problem.refetch()}>
                <RotateCcw aria-hidden="true" />
                重新加载
              </Button>
            }
          >
            {apiErrorMessage(problem.error, '没有覆盖本地数据，请检查权限或链接。')}
          </AsyncState>
        </Section>
      </Container>
    );
  }

  return (
    <WorkbenchEditor
      key={problem.data.id}
      problem={problem.data}
      panel={panel}
      onPanelChange={onPanelChange}
    />
  );
}

// 题目编辑工作台：左侧文档卡片承载标题、题面、输入输出说明、样例与多语言起始代码，
// 右侧常驻属性卡片提供难度、可见性、标签与判题准备入口（测试数据、自动出题、标定、公开检查）。
//
// 保存策略：私有题目停止输入后自动保存；已公开题目的修改会立即对学生生效，因此改为手动保存（或 ⌘S）确认。
function WorkbenchEditor({
  problem,
  panel,
  onPanelChange,
}: {
  problem: AdminProblem;
  panel: ProblemWorkbenchPanel | undefined;
  onPanelChange: (panel: ProblemWorkbenchPanel | undefined) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { list } = useSearch({ from: '/admin/problems/$problemId' });
  const ids = useId();
  const titleId = `${ids}-title`;
  const statementId = `${ids}-statement`;
  const samplesId = `${ids}-samples`;
  const languagesId = `${ids}-languages`;
  const preparationId = `${ids}-preparation`;
  const publicationFocus = useRef<HTMLElement | null>(null);
  const [confirming, setConfirming] = useState<'archive' | 'delete'>();
  const [hasMaterialDraft, setHasMaterialDraft] = useState(false);
  const [hasTestDataDraft, setHasTestDataDraft] = useState(false);
  const [toolTrail, setToolTrail] = useState<ProblemWorkbenchPanel[]>([]);
  const previousTool = toolTrail.at(-1);

  function openPanel(next: ProblemWorkbenchPanel | undefined) {
    setToolTrail([]);
    onPanelChange(next);
  }

  function openPrerequisite(next: ProblemWorkbenchPanel) {
    if (panel) setToolTrail((trail) => [...trail, panel]);
    onPanelChange(next);
  }

  function returnToPreviousTool() {
    if (!previousTool) return;
    setToolTrail((trail) => trail.slice(0, -1));
    onPanelChange(previousTool);
  }
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: problemKeys.admin }),
      queryClient.invalidateQueries({ queryKey: problemKeys.detail(problem.slug) }),
      queryClient.invalidateQueries({ queryKey: problemKeys.readyLanguages(problem.slug) }),
    ]);
  };

  const publication = useProblemPublication(problem.id, problem.rowVersion, refresh);
  const { nodeUnavailable, calibrationReady } = publication;
  const calibration = useProblemCalibration(problem, publication.check, refresh);
  const {
    form,
    formValues,
    title,
    titleMissing,
    editable,
    isPublic,
    autosave,
    hasUnsavedEdits,
    hasUnsavedContent,
    unsavedReason,
    isSaving,
    saveError,
    conflict,
    languageSaveFailure,
    onLanguageSaveSettled,
    lastSavedAt,
    languageEditor,
    blockLanguageSave,
    setLanguagesDirty,
    setLanguageSaving,
    blocker,
    allocateSampleEditorId,
    markChanged,
    reloadLatest,
    copyLocalDraft,
  } = useProblemWorkbenchSave(
    problem,
    calibration.hasReferenceSource,
    hasTestDataDraft || hasMaterialDraft,
  );
  const draftIssues = getDraftPublishIssues(formValues);
  const check = getEffectivePublishCheck(publication.check, draftIssues);
  const passedChecks = check?.checks.filter((item) => item.passed).length ?? 0;
  const totalChecks = check?.checks.length ?? 0;
  usePageCrumb(title || problem.title);

  const upload = useTestDataUpload(problem.id, refresh);

  const adoptProposal = (proposal: AuthoringProposal) => {
    form.setFieldValue('title', proposal.title);
    form.setFieldValue('statementMarkdown', proposal.statementMarkdown);
    form.setFieldValue('inputDescriptionMarkdown', proposal.inputDescriptionMarkdown);
    form.setFieldValue('outputDescriptionMarkdown', proposal.outputDescriptionMarkdown);
    form.setFieldValue('constraintsMarkdown', proposal.constraintsMarkdown);
    form.setFieldValue(
      'samples',
      proposal.samples.map((sample) => ({
        editorId: allocateSampleEditorId(),
        input: sample.input,
        output: sample.output,
        intentionallyEmpty: false,
        explanationMarkdown: sample.explanationMarkdown ?? '',
      })),
    );
    languageEditor.current?.stage(proposal.languages);
    markChanged();
  };

  const archive = useMutation({
    mutationFn: () => archiveProblem(problem.id, problem.rowVersion),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => deleteProblem(problem.id, problem.rowVersion),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: problemKeys.admin });
      await navigate({ to: '/admin/problems', search: { page: 1, q: '', status: 'ALL' } });
    },
  });

  const goToField = (target: HTMLElement | null) => {
    if (panel === 'publish') {
      publicationFocus.current = target;
      openPanel(undefined);
    } else if (target) {
      focusSection(target);
    }
  };

  const contentFieldIds: Record<PublishContentField, string> = {
    title: titleId,
    statementMarkdown: statementId,
    inputDescriptionMarkdown: `${ids}-inputDescriptionMarkdown`,
    outputDescriptionMarkdown: `${ids}-outputDescriptionMarkdown`,
  };

  const resolveCheck = (code: PublishCheckItem['code'], target?: PublishContentField | number) => {
    if (code === 'TEST_DATA') openPrerequisite('test-data');
    else if (code === 'CALIBRATION') openPrerequisite('calibration');
    else if (code === 'ONLINE_JUDGE_NODE')
      void navigate({ to: '/admin', search: { problemId: problem.id, list } });
    else if (code === 'SAMPLES') {
      const ordinal = typeof target === 'number' ? target : draftIssues.emptySampleOrdinals[0];
      const sample = ordinal === undefined ? undefined : formValues.samples[ordinal - 1];
      const field = sample
        ? document
            .getElementById(`${samplesId}-${sample.editorId}`)
            ?.querySelector<HTMLElement>('[role="textbox"]')
        : document.getElementById(`${samplesId}-add`);
      goToField(field ?? document.getElementById(samplesId));
    } else if (code === 'LANGUAGE') goToField(document.getElementById(languagesId));
    else if (code === 'CONTENT') {
      const field = typeof target === 'string' ? target : draftIssues.missingFields[0];
      if (field) goToField(document.getElementById(contentFieldIds[field]));
    }
  };

  const readyToPublish = check?.ready && !publication.checkError && !unsavedReason;
  const languageNames = problem.allowedLanguages.map((item) => item.displayName).join(' / ');
  const waitsForTestData =
    check?.checks.some((item) => item.code === 'TEST_DATA' && !item.passed) ?? false;
  const hasLanguageIssue =
    check !== undefined &&
    hasLocalLanguageIssue(
      problem.codeMode,
      getPublishCheckLanguage(check, problem.allowedLanguages),
    );
  const nextCheck =
    editable && !isPublic && !publication.checkError
      ? check?.checks.find(
          (item) =>
            readinessActions.has(item.code) &&
            (item.code !== 'CONTENT' || draftIssues.missingFields.length > 0) &&
            (item.code !== 'LANGUAGE' || !nodeUnavailable || hasLanguageIssue) &&
            getPublishCheckStatus(item, waitsForTestData, hasLanguageIssue) === 'failed',
        )
      : undefined;
  const publishControl = (
    <Button
      aria-haspopup="dialog"
      size="sm"
      variant={readyToPublish && !isPublic ? 'primary' : 'secondary'}
      className="w-fit tabular-nums"
      aria-busy={publication.isChecking}
      onClick={() => openPanel('publish')}
    >
      {readyToPublish ? <CircleDot aria-hidden="true" /> : <CircleDashed aria-hidden="true" />}
      {publication.checkError
        ? '公开检查失败'
        : isPublic
          ? '公开设置'
          : !check
            ? '公开检查'
            : readyToPublish
              ? '可以公开'
              : check.ready && editable
                ? '公开前先保存'
                : `公开检查 ${passedChecks} / ${totalChecks}`}
    </Button>
  );
  const sections = [
    { label: '题面', id: titleId, icon: FileText },
    { label: '样例', id: samplesId, icon: ListChecks },
    { label: '语言', id: languagesId, icon: Terminal },
    { label: '判题准备', id: preparationId, icon: Gauge },
  ];

  const markdownField = (name: MarkdownFieldName, label: string, placeholder: string) => (
    <form.Field name={name}>
      {(field) => (
        <EditorSection title={label}>
          <RichMarkdownEditor
            id={`${ids}-${name}`}
            aria-label={label}
            placeholder={placeholder}
            className="scroll-mt-44 md:scroll-mt-20"
            value={field.state.value}
            disabled={!editable}
            onChange={(value) => {
              field.handleChange(value);
              markChanged();
            }}
          />
        </EditorSection>
      )}
    </form.Field>
  );

  return (
    <div className="flex min-h-full min-w-0 flex-col">
      <HeaderActions>
        <SaveStatus
          autosave={autosave}
          isDirty={hasUnsavedEdits}
          isSaving={isSaving}
          isError={saveError !== null || languageSaveFailure !== null}
          titleMissing={titleMissing}
          lastSavedAt={lastSavedAt}
        />
        {autosave || !editable ? null : (
          <Button
            size="sm"
            disabled={!hasUnsavedEdits || titleMissing || isSaving}
            loading={isSaving}
            onClick={() => void form.handleSubmit()}
          >
            <Save aria-hidden="true" />
            {/* 窄屏顶栏放不下文字（导航、品牌、保存、更多、主题、账号），只留图标；名字仍给读屏。 */}
            <span className="max-sm:sr-only">保存</span>
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <IconButton label="更多操作">
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            }
          />
          <DropdownMenuContent>
            <DropdownMenuItem
              disabled={hasUnsavedContent || !editable || isPublic}
              onClick={() => setConfirming('archive')}
            >
              <Archive aria-hidden="true" />
              归档题目
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="danger"
              disabled={hasUnsavedContent || problem.publishedAt !== null}
              onClick={() => setConfirming('delete')}
            >
              <Trash2 aria-hidden="true" />
              删除题目
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </HeaderActions>

      <div className="border-border-soft bg-background sticky top-[var(--layout-header)] z-20 border-b md:top-0">
        <div className="px-gutter-phone sm:px-gutter-tablet lg:px-gutter-desktop mx-auto flex w-full max-w-[76rem] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <nav aria-label="工作台分区">
            <KeyboardToolbar.Root
              aria-label="定位编辑区"
              className="flex min-w-0 flex-wrap items-center gap-0.5"
            >
              {sections.map(({ label, id, icon: Icon }) => (
                <KeyboardToolbar.Button
                  key={id}
                  render={<Button type="button" variant="ghost" size="sm" className="px-2" />}
                  onClick={() => goToField(document.getElementById(id))}
                >
                  <Icon aria-hidden="true" className="max-sm:hidden" />
                  {label}
                </KeyboardToolbar.Button>
              ))}
            </KeyboardToolbar.Root>
          </nav>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            <WorkbenchKeyboardHelp editable={editable} />
            <ProblemStatementPreview problem={problem} variant="ghost" />
            {publishControl}
          </div>
        </div>
      </div>

      <div className="px-gutter-phone sm:px-gutter-tablet lg:px-gutter-desktop mx-auto w-full max-w-[76rem] min-w-0 flex-1 py-4 sm:py-6 lg:grid lg:grid-cols-[minmax(0,1fr)_18.5rem] lg:items-start lg:gap-6">
        <form
          className="border-border-soft bg-panel shadow-subtle rounded-card min-w-0 border p-4 pb-12 sm:p-8 xl:p-10"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <div className="mx-auto max-w-[44rem] min-w-0">
            <h1 className="sr-only">{title || '题目工作台'}</h1>
            <div className="mb-3 flex min-w-0 items-start justify-between gap-2">
              <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                <Badge variant={isPublic && editable ? 'success' : 'neutral'} dot>
                  {!editable ? '已归档' : isPublic ? '已公开' : '私有草稿'}
                </Badge>
                <Text size="xs" tone="meta" className="font-mono wrap-anywhere">
                  {problem.slug}
                </Text>
              </div>
              <ProblemPackageExportLink
                problemId={problem.id}
                title={problem.title}
                hasUnsavedContent={hasUnsavedContent}
              />
            </div>
            <form.Field name="title">
              {(field) => (
                <textarea
                  id={titleId}
                  aria-label="题目标题"
                  rows={1}
                  value={field.state.value}
                  readOnly={!editable}
                  placeholder="题目标题"
                  onChange={(event) => {
                    // 标题是一行：粘贴进来的换行折成空格。
                    field.handleChange(event.target.value.replace(/\s*\n\s*/g, ' '));
                    markChanged();
                  }}
                  onKeyDown={(event) => {
                    // 在标题里按 Enter 直接将焦点移入正文。
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      document.getElementById(statementId)?.focus();
                    }
                  }}
                  className="text-foreground leading-heading font-heading tracking-heading placeholder:text-muted-foreground block field-sizing-content w-full resize-none scroll-mt-44 bg-transparent py-1 text-2xl outline-none sm:text-3xl md:scroll-mt-20"
                />
              )}
            </form.Field>
            {titleMissing && editable ? (
              <Text className="text-danger mt-1" size="sm" role="alert">
                标题不能为空，填写之前修改不会保存。
              </Text>
            ) : null}
            {!editable || isPublic ? (
              <Text size="xs" tone="meta" className="mt-1">
                {!editable ? '这道题已归档，当前为只读状态' : '这道题已公开，保存会立即对学生生效'}
              </Text>
            ) : null}

            {saveError !== null ? (
              <div className="bg-danger-soft rounded-item mt-6 grid gap-2 p-4" role="alert">
                <Text weight="medium">
                  {conflict ? '服务端已有更新，本地内容仍保留' : '保存失败'}
                </Text>
                <Text className="text-danger" size="sm">
                  {conflict
                    ? '先复制本地内容，再加载服务端最新版本并手动合并；不会自动覆盖。'
                    : apiErrorMessage(saveError, '请检查内容后重试。')}
                </Text>
                <div className="flex flex-wrap gap-2">
                  {conflict ? (
                    <Button variant="secondary" size="sm" onClick={() => void copyLocalDraft()}>
                      <Copy aria-hidden="true" />
                      复制本地内容
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => void form.handleSubmit()}>
                      <RotateCcw aria-hidden="true" />
                      重试保存
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" onClick={() => void reloadLatest()}>
                    加载服务端最新版本
                  </Button>
                </div>
              </div>
            ) : null}

            {languageSaveFailure ? (
              <div className="bg-danger-soft rounded-item mt-6 grid gap-2 p-4" role="alert">
                <Text weight="medium">
                  {languageSaveFailure.statementSaved
                    ? isPublic
                      ? '题面已保存并生效，语言配置保存失败'
                      : '题面已保存，语言配置保存失败'
                    : '语言配置保存失败'}
                </Text>
                <Text className="text-danger" size="sm">
                  {languageSaveFailure.conflict
                    ? '服务端版本已更新，语言草稿仍保留。请核对最新版本后再保存。'
                    : '语言草稿仍保留在此页面。'}
                </Text>
                {languageSaveFailure.conflict ? null : (
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={blockLanguageSave || isSaving}
                      onClick={() => void form.handleSubmit()}
                    >
                      <RotateCcw aria-hidden="true" />
                      重试保存语言
                    </Button>
                  </div>
                )}
              </div>
            ) : null}

            <section aria-label="题面" className="border-border-soft mt-6 min-w-0 border-t pt-5">
              <Heading size="base" className="mb-2">
                题面
              </Heading>
              <form.Field name="statementMarkdown">
                {(field) => (
                  <RichMarkdownEditor
                    id={statementId}
                    aria-label="题目正文"
                    placeholder="编写题目正文"
                    className="scroll-mt-44 md:scroll-mt-20 [&_.tiptap]:min-h-12"
                    value={field.state.value}
                    disabled={!editable}
                    onChange={(value) => {
                      field.handleChange(value);
                      markChanged();
                    }}
                  />
                )}
              </form.Field>
              {markdownField('inputDescriptionMarkdown', '输入说明', '描述输入格式')}
              {markdownField('outputDescriptionMarkdown', '输出说明', '描述输出格式')}
              <div className="grid min-w-0 gap-x-7 xl:grid-cols-2">
                {markdownField('constraintsMarkdown', '数据范围', '填写数据范围')}
                {markdownField('hintMarkdown', '提示', '添加解题提示')}
              </div>
            </section>

            <EditorSection id={samplesId} title="样例">
              <form.Field name="samples">
                {(field) => (
                  <ProblemSampleList
                    value={field.state.value}
                    allocateEditorId={allocateSampleEditorId}
                    idPrefix={samplesId}
                    disabled={!editable}
                    onChange={(update) => {
                      field.handleChange(update);
                      markChanged();
                    }}
                  />
                )}
              </form.Field>
            </EditorSection>

            <ProblemLanguagesEditor
              sectionId={languagesId}
              problem={problem}
              blocked={blockLanguageSave}
              onDirtyChange={setLanguagesDirty}
              saveRef={languageEditor}
              onSavingChange={setLanguageSaving}
              onSaveSettled={onLanguageSaveSettled}
              onCalibrate={(id) => {
                calibration.selectLanguage(id);
                openPanel('calibration');
              }}
              validatedCalibrations={calibration.validated}
            />
          </div>
        </form>

        <aside
          aria-label="题目设置"
          className="mt-4 grid min-w-0 gap-4 lg:sticky lg:top-20 lg:mt-0"
        >
          <Card padding="sm" className="shadow-none">
            <Heading size="sm">题目属性</Heading>
            <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5">
              <PropertyRow label="难度">
                <form.Field name="difficulty">
                  {(field) =>
                    editable ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="sm"
                              className="-ml-2 h-8 min-w-0 justify-start gap-1.5 px-2"
                              aria-label={`难度：${difficultyLabel(field.state.value)}`}
                            />
                          }
                        >
                          <DifficultyIcon difficulty={field.state.value} />
                          {difficultyLabel(field.state.value)}
                          <ChevronDown className="text-fg-meta" aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="min-w-48">
                          {difficulties.map((value) => (
                            <DropdownMenuItem
                              key={value}
                              onClick={() => {
                                field.handleChange(value);
                                markChanged();
                              }}
                            >
                              <DifficultyIcon difficulty={value} />
                              <span className="flex-1">{difficultyLabel(value)}</span>
                              {value === field.state.value ? (
                                <Check className="text-fg-2" aria-hidden="true" />
                              ) : null}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      difficultyLabel(field.state.value)
                    )
                  }
                </form.Field>
              </PropertyRow>
              <PropertyRow label="可见性">
                {editable ? (
                  <Button
                    aria-haspopup="dialog"
                    size="sm"
                    variant="ghost"
                    className="-ml-2 h-8 justify-start gap-1.5 px-2"
                    onClick={() => openPanel('publish')}
                  >
                    {isPublic ? <Globe aria-hidden="true" /> : <Lock aria-hidden="true" />}
                    {isPublic ? '已公开' : '私有'}
                    <ChevronRight className="text-fg-meta" aria-hidden="true" />
                  </Button>
                ) : isPublic ? (
                  '已公开'
                ) : (
                  '私有'
                )}
              </PropertyRow>
              <PropertyRow label="代码模式">{codeModeLabels[problem.codeMode]}</PropertyRow>
              <PropertyRow label="语言">
                {editable ? (
                  <Button
                    aria-label={`配置语言，当前 ${languageNames}`}
                    variant="ghost"
                    size="sm"
                    className="-ml-2 h-auto min-h-8 max-w-full justify-start gap-1.5 px-2 py-1.5 text-left whitespace-normal"
                    onClick={() => goToField(document.getElementById(languagesId))}
                  >
                    <span className="min-w-0 wrap-anywhere">{languageNames}</span>
                    <ChevronRight className="text-fg-meta" aria-hidden="true" />
                  </Button>
                ) : (
                  languageNames
                )}
              </PropertyRow>
            </dl>

            <PropertyGroup title="标签">
              <form.Field name="tags">
                {(field) => (
                  <ProblemTagProperty
                    value={field.state.value}
                    disabled={!editable}
                    onChange={(value) => {
                      field.handleChange(value);
                      markChanged();
                    }}
                  />
                )}
              </form.Field>
            </PropertyGroup>
          </Card>

          <Card
            id={preparationId}
            role="region"
            aria-label="判题准备"
            tabIndex={-1}
            padding="sm"
            className="focus-visible:outline-ring row-start-1 scroll-mt-44 shadow-none focus-visible:outline-1 md:scroll-mt-20"
          >
            <Heading size="base">判题准备</Heading>
            {nextCheck ? (
              <div className="bg-surface-subtle rounded-item flex min-w-0 flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5">
                <Text size="xs" tone="meta" className="pl-1">
                  建议下一步
                </Text>
                <Button size="sm" variant="secondary" onClick={() => resolveCheck(nextCheck.code)}>
                  {readinessActions.get(nextCheck.code)}
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            ) : null}
            <div className="border-border-soft grid min-w-0 gap-1 border-b pb-2">
              <PropertyButton
                icon={<FileArchive aria-hidden="true" />}
                aria-haspopup="dialog"
                className="justify-start"
                onClick={() => openPanel('test-data')}
              >
                {problem.testData
                  ? `测试数据 ${problem.testData.testcaseCount} 组 · ${formatBytes(problem.testData.totalBytes)}`
                  : '准备测试数据'}
              </PropertyButton>
              {problem.testData ? (
                <PropertyButton
                  aria-haspopup="dialog"
                  icon={
                    <Gauge
                      className={calibrationReady ? 'text-success' : undefined}
                      aria-hidden="true"
                    />
                  }
                  onClick={() => openPanel('calibration')}
                >
                  {calibration.isRunning
                    ? '正在标定…'
                    : calibrationReady
                      ? '已标定 · 重新标定'
                      : '开始标定'}
                </PropertyButton>
              ) : (
                <Text size="sm" tone="meta" className="flex items-center gap-2 px-2.5 py-1">
                  <Gauge className="size-4 shrink-0" aria-hidden="true" />
                  标定 · 等待测试数据
                </Text>
              )}
              <Text size="sm" tone="meta" className="flex items-start gap-2 px-1.5 py-1">
                <Server className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {!problem.testData
                    ? '准备测试数据后检查判题节点'
                    : publication.checkError
                      ? '判题节点状态未确认'
                      : nodeUnavailable
                        ? nodeUnavailable.message
                        : check
                          ? '判题节点在线'
                          : '正在检查判题节点…'}
                </span>
              </Text>
            </div>
            <PropertyButton
              icon={<FlaskConical aria-hidden="true" />}
              aria-haspopup="dialog"
              className="justify-start"
              onClick={() => openPanel('authoring')}
            >
              自动出题
            </PropertyButton>
          </Card>
        </aside>
      </div>

      <TestDataDialog
        open={panel === 'test-data'}
        onOpenChange={(open) => openPanel(open ? 'test-data' : undefined)}
        returnAction={
          panel === 'test-data' && previousTool
            ? {
                label: previousTool === 'calibration' ? '返回标定' : '返回公开检查',
                onReturn: returnToPreviousTool,
              }
            : undefined
        }
        problem={problem}
        blockedReason={unsavedReason}
        refresh={refresh}
        onDirtyChange={setHasTestDataDraft}
        isUploading={upload.isUploading}
        uploadMessage={upload.uploadMessage}
        onUpload={upload.startUpload}
        onCancelUpload={upload.cancelUpload}
      />
      <ProblemAuthoringDialog
        open={panel === 'authoring'}
        onOpenChange={(open) => openPanel(open ? 'authoring' : undefined)}
        problem={problem}
        check={publication.check}
        blockedReason={unsavedReason}
        refresh={refresh}
        onMaterialsDirty={setHasMaterialDraft}
        onAdopt={adoptProposal}
        onCalibrate={() => openPanel('calibration')}
      />
      <CalibrationDialog
        open={panel === 'calibration'}
        onOpenChange={(open) => openPanel(open ? 'calibration' : undefined)}
        hasTestData={Boolean(problem.testData)}
        configuration={
          <div className="grid min-w-0 grid-cols-2 gap-2 sm:w-fit">
            <SelectField
              label="标定语言"
              value={calibration.language.id}
              disabled={calibration.isRunning}
              items={problem.allowedLanguages.map((item) => ({
                value: item.id,
                label: item.displayName,
              }))}
              onValueChange={calibration.selectLanguage}
            />
            <SelectField
              label="标定方式"
              value={calibration.kind}
              disabled={calibration.isRunning}
              items={[
                { value: 'BASE', label: '基础标定' },
                { value: 'OVERRIDE', label: '覆盖标定' },
              ]}
              onValueChange={(kind) => {
                if (kind === 'BASE' || kind === 'OVERRIDE') calibration.setKind(kind);
              }}
            />
          </div>
        }
        limits={calibration.limits}
        limitsContext={calibration.limitsContext}
        onLimitsChange={calibration.setLimits}
        referenceLabel={calibration.referenceLabel}
        languageId={calibration.language.id}
        languageName={calibration.language.displayName}
        referenceSource={calibration.referenceSource}
        hasReferenceSource={calibration.hasReferenceSource}
        onReferenceSourceChange={calibration.setReferenceSource}
        editable={editable}
        blockedReason={calibration.blockedReason(unsavedReason)}
        onOpenTestData={() => openPrerequisite('test-data')}
        onReturnToCheck={
          panel === 'calibration' && previousTool === 'publish' ? returnToPreviousTool : undefined
        }
        running={calibration.isRunning}
        resultMessage={calibration.resultMessage}
        errorMessage={calibration.errorMessage}
        onRun={calibration.run}
      />
      <PublishDialog
        open={panel === 'publish'}
        onOpenChange={(open) => openPanel(open ? 'publish' : undefined)}
        onCloseComplete={() => {
          const target = publicationFocus.current;
          publicationFocus.current = null;
          if (target === null) return;
          // 先让对话框完成焦点归还，再把键盘焦点和视口移到编辑区。
          window.requestAnimationFrame(() => focusSection(target));
        }}
        check={check}
        draftIssues={draftIssues}
        codeMode={problem.codeMode}
        languages={problem.allowedLanguages}
        checkPending={publication.isChecking}
        checkFetching={publication.isRefreshingCheck}
        checkError={publication.checkError}
        onRecheck={publication.refreshCheck}
        previewAction={<ProblemStatementPreview problem={problem} />}
        isPublic={isPublic}
        blockedReason={unsavedReason}
        acting={publication.isChangingVisibility}
        actionError={publication.actionError}
        onPublish={() => publication.publish(() => openPanel(undefined))}
        onUnpublish={() => publication.unpublish(() => openPanel(undefined))}
        onResolve={resolveCheck}
      />
      <ConfirmationDialog
        open={confirming === 'archive'}
        onOpenChange={(open) => setConfirming(open ? 'archive' : undefined)}
        title={`归档题目 ${problem.slug}`}
        description="归档会让整道题退出正常管理流程，之后不能再修改。已公开的题目要先取消公开。"
        confirmLabel="归档题目"
        loading={archive.isPending}
        onConfirm={() => archive.mutateAsync().then(() => undefined)}
      />
      <ConfirmationDialog
        open={confirming === 'delete'}
        onOpenChange={(open) => setConfirming(open ? 'delete' : undefined)}
        title={`删除题目 ${problem.slug}`}
        description="这个动作不可恢复，题面、样例和测试数据一并删除。只有从未公开过的题目允许删除，公开过的只能归档。"
        confirmLabel="永久删除题目"
        loading={remove.isPending}
        onConfirm={() => remove.mutateAsync().then(() => undefined)}
      />

      <Dialog open={blocker.status === 'blocked'}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>离开前确认未提交内容</DialogTitle>
            <DialogDescription>
              {hasUnsavedEdits ? '题目修改尚未保存。' : ''}
              {calibration.hasReferenceSource ? '参考程序只在当前页面内存中，离开后会丢失。' : ''}
              {hasTestDataDraft ? '测试数据的修改尚未保存。' : ''}
              {hasMaterialDraft ? '出题材料的修改尚未保存。' : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => blocker.reset?.()}>
              留在工作台
            </Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()}>
              放弃并离开
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// 文档编辑区内的分节标题。
function EditorSection({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      id={id}
      tabIndex={id === undefined ? undefined : -1}
      aria-labelledby={headingId}
      className={cn(
        'mt-4 grid min-w-0 scroll-mt-44 gap-1.5 sm:mt-5 md:scroll-mt-20',
        id && 'border-border-soft mt-6 border-t pt-5 outline-none sm:mt-8',
      )}
    >
      <Heading id={headingId} size={id ? 'base' : 'md'} level={id ? 2 : 3}>
        {title}
      </Heading>
      {children}
    </section>
  );
}

function PropertyGroup({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="border-border-soft grid justify-items-start gap-1 border-t pt-3"
    >
      <h2 id={headingId} className="text-fg-meta font-body text-cap">
        {title}
      </h2>
      {children}
    </section>
  );
}

function PropertyRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="col-span-full grid min-h-8 min-w-0 grid-cols-subgrid items-center text-sm">
      <dt className="text-fg-meta">{label}</dt>
      <dd className="text-fg-2 min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

function SaveStatus({
  autosave,
  isDirty,
  isSaving,
  isError,
  titleMissing,
  lastSavedAt,
}: {
  autosave: boolean;
  isDirty: boolean;
  isSaving: boolean;
  isError: boolean;
  titleMissing: boolean;
  lastSavedAt: Date | undefined;
}) {
  let content = '';
  if (isSaving) content = '正在保存…';
  else if (isError) content = '保存失败';
  else if (isDirty && titleMissing) content = '标题为空，暂未保存';
  else if (isDirty) content = autosave ? '正在保存…' : '有未保存修改';
  else if (lastSavedAt) {
    content = `已保存 ${lastSavedAt.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  } else if (autosave) content = '自动保存';
  return (
    <Text
      className={cn('max-sm:sr-only', isError && 'text-danger')}
      size="sm"
      tone="meta"
      role="status"
      aria-live="polite"
    >
      {content}
    </Text>
  );
}
