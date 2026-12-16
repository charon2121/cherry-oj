import { Toolbar as KeyboardToolbar } from '@base-ui/react/toolbar';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  Archive,
  ArrowDown,
  Check,
  ChevronDown,
  CodeXml,
  Columns2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  FlaskConical,
  Gauge,
  Keyboard,
  ListChecks,
  Lock,
  MoreHorizontal,
  RotateCcw,
  Save,
  Server,
  Trash2,
} from 'lucide-react';
import { type ReactNode, useDeferredValue, useId, useRef, useState } from 'react';

import { RichMarkdownEditor } from '@/components/editors/rich-markdown-editor';
import { RequestState } from '@/components/request-state';
import { SelectField } from '@/components/select-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import { ObjectPath } from '@/features/admin-navigation/object-path';
import type { AdminProblem, ProblemDifficulty, PublishCheckItem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

import type { AuthoringPlan, AuthoringProposal } from '../api/authoring-api';
import { packageUrl } from '../api/problem-package-api';
import { archiveProblem, deleteProblem, getAdminProblem, problemKeys } from '../api/problems-api';
import { useProblemCalibration } from '../hooks/use-problem-calibration';
import { useProblemPublication } from '../hooks/use-problem-publication';
import { useTestDataUpload } from '../hooks/use-test-data-upload';
import { useWorkbenchMedia } from '../hooks/use-workbench-media';
import {
  moveBetweenFields,
  useWorkbenchStage,
  type WorkbenchStage,
} from '../hooks/use-workbench-stage';
import type { AnswerDraft } from '../lib/answer-plan';
import { readPlan } from '../lib/build-plan';
import { codeModeLabels } from '../lib/code-mode';
import { problemTitleLimit } from '../lib/problem-identity';
import {
  getEffectivePublishCheck,
  hasLocalLanguageIssue,
  type PublishContentField,
  publishContentLabels,
} from '../lib/publish-check-status';
import { sectionLabels, type StatementKey } from '../lib/statement-sections';
import { DifficultyIcon, difficultyLabel } from './difficulty-icon';
import { type AuthoringView, ProblemAuthoringDialog } from './problem-authoring-dialog';
import { ProblemLanguagesEditor } from './problem-languages-editor';
import { focusSampleInput, ProblemSampleList } from './problem-sample-list';
import { ProblemStatement } from './problem-statement';
import { ProblemStatementPreview } from './problem-statement-preview';
import { ProblemTagProperty } from './problem-tag-property';
import { CalibrationPanel, ConfirmationDialog, PublishPanel } from './problem-workbench-dialogs';
import { StatementPasteDialog } from './statement-paste-dialog';
import { type TestDataActivity, TestDataPanel } from './test-data-panel';
import { useProblemWorkbenchSave } from './use-problem-workbench-save';
import { WorkbenchKeyboardHelp } from './workbench-keyboard-help';

/** 基础信息是默认分区，自动出题是可从任一分区打开的独立工具。 */
export type ProblemWorkbenchPanel = Exclude<WorkbenchStage, 'basics'> | 'authoring';

const difficulties: ReadonlyArray<ProblemDifficulty> = ['UNRATED', 'EASY', 'MEDIUM', 'HARD'];
const testDataStatus = {
  uploading: { hint: '上传中', reason: '正在上传并检查 ZIP，请稍候。' },
  reading: { hint: '读取中', reason: '正在读取测试点文件，请稍候。' },
  saving: { hint: '保存中', reason: '正在保存测试数据，请稍候。' },
  dirty: { hint: '未保存', reason: '测试数据尚未保存，请先保存或放弃修改。' },
};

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
      <div className="py-13">
        <RequestState
          variant="loading"
          size="page"
          title="正在恢复题目工作台…"
          progressLabel="正在恢复题目工作台…"
        >
          {null}
        </RequestState>
      </div>
    );
  }

  if (problem.isError) {
    return (
      <div className="py-13">
        <RequestState
          variant="error"
          size="page"
          title="工作台无法加载"
          action={
            <Button variant="outline" onClick={() => void problem.refetch()} size="lg">
              <RotateCcw aria-hidden="true" />
              重新加载
            </Button>
          }
        >
          {apiErrorMessage(problem.error, '没有覆盖本地数据，请检查权限或链接。')}
        </RequestState>
      </div>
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

// 基础信息、语言配置分开编辑，共用一次保存会话。数据、标定和发布通过 URL 切换。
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
  const dataId = `${ids}-data`;
  const calibrationId = `${ids}-calibration`;
  const publishId = `${ids}-publish`;
  const wide = useWorkbenchMedia('(min-width: 1152px)');
  const more = useRef<HTMLButtonElement>(null);
  const statementError = useRef<HTMLDivElement>(null);
  const languageError = useRef<HTMLDivElement>(null);
  const focusEmptyStatement =
    useWorkbenchMedia('(pointer: fine)') &&
    !panel &&
    problem.visibility === 'PRIVATE' &&
    !problem.statementMarkdown?.trim();
  const [keyboardHelp, setKeyboardHelp] = useState(false);
  const [toolTrail, setToolTrail] = useState<ProblemWorkbenchPanel[]>([]);
  const previousTool = toolTrail.at(-1);
  const activePanel = panel === 'authoring' ? previousTool : panel;
  const stage = activePanel && activePanel !== 'authoring' ? activePanel : 'basics';
  const basic = stage === 'basics';
  const configuring = stage === 'languages';
  const { formRef, openStage, locateField, rememberEditor } = useWorkbenchStage(
    stage,
    languagesId,
    openPanel,
  );
  const [livePreview, setLivePreview] = useState(false);
  const split = wide && livePreview && basic;
  const [confirming, setConfirming] = useState<'archive' | 'delete'>();
  const [driverStatus, setDriverStatus] = useState<string>();
  const [hasBuildDraft, setHasPlanDraft] = useState(false);
  const [answerDraft, setAnswerDraft] = useState<AnswerDraft>();
  const [editedPlan, setPlan] = useState<AuthoringPlan | string>();
  const [authoringView, setAuthoringView] = useState<AuthoringView>('jobs');
  const hasPlanDraft = hasBuildDraft || !!answerDraft;
  const [hasMaterialDraft, setHasMaterialDraft] = useState(false);
  const [hasTestDataDraft, setHasTestDataDraft] = useState(false);
  const [dataActivity, setDataActivity] = useState<TestDataActivity>();

  function openPanel(next: ProblemWorkbenchPanel | undefined) {
    setToolTrail([]);
    onPanelChange(next);
  }

  function openPrerequisite(next: ProblemWorkbenchPanel) {
    if (panel && panel !== next) setToolTrail((trail) => [...trail, panel]);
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
    previewDraft,
    saveLabel,
    title,
    titleMissing,
    draftIssues,
    sampleBlockReason,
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
    setComposing,
    composing,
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
    hasTestDataDraft || hasMaterialDraft || hasPlanDraft,
    basic || configuring,
  );
  const check = getEffectivePublishCheck(publication.check, draftIssues);
  const passedChecks = check?.checks.filter((item) => item.passed).length ?? 0;
  const totalChecks = check?.checks.length ?? 0;

  const upload = useTestDataUpload(problem.id, refresh);
  const dataState = upload.isUploading
    ? 'uploading'
    : (dataActivity ?? (hasTestDataDraft ? 'dirty' : undefined));
  const dataBlock = dataState && testDataStatus[dataState];
  const dependencyBlock = unsavedReason ?? dataBlock?.reason;
  const activePlan =
    stage === 'calibration' && typeof editedPlan === 'string'
      ? readPlan(editedPlan).data
      : typeof editedPlan === 'string'
        ? undefined
        : editedPlan;
  const planSource = activePlan?.languages.find(
    (item) => item.languageId === calibration.language.id,
  )?.referenceSource;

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
      await navigate({ to: '/admin/problems', search: list ?? { page: 1, q: '', status: 'ALL' } });
    },
  });

  const goToField = (target: HTMLElement | null) => {
    if (target) locateField(target);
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

  const readyToPublish = check?.ready && !publication.checkError && !dependencyBlock;
  const incompleteContent = draftIssues.missingFields.length;
  const incompleteSamples = !draftIssues.hasSamples || draftIssues.emptySampleOrdinals.length > 0;
  const missingBasics = [
    ...draftIssues.missingFields.map((field) => publishContentLabels[field]),
    ...(!draftIssues.hasSamples
      ? ['样例']
      : draftIssues.emptySampleOrdinals.map((n) => `样例 ${n}`)),
  ];
  const missingCount = `缺 ${missingBasics.length} 项`;
  const incompleteLanguages = problem.allowedLanguages.every((language) =>
    hasLocalLanguageIssue(problem.codeMode, language),
  );
  const calibrationCandidates = publication.checkError
    ? undefined
    : check?.languages?.filter(({ checks }) =>
        checks.every((item) => (item.code === 'CALIBRATION' ? !item.passed : item.passed)),
      );
  const calibrationTarget =
    problem.allowedLanguages.find(
      ({ id }) =>
        id === calibration.language.id &&
        calibrationCandidates?.some(({ languageId }) => languageId === id),
    ) ??
    problem.allowedLanguages.find(({ id }) => id === calibrationCandidates?.[0]?.languageId) ??
    calibration.language;
  const canCalibrate =
    !publication.checkError &&
    Boolean(check) &&
    (Boolean(calibrationCandidates?.length) ||
      (!check?.languages &&
        !incompleteLanguages &&
        !nodeUnavailable &&
        check?.checks.some((item) => item.code === 'LANGUAGE' && item.passed)));

  function goToSamples() {
    if (editable && incompleteSamples) resolveCheck('SAMPLES');
    else goToField(document.getElementById(samplesId));
  }

  function openLanguageCalibration(id: string) {
    calibration.selectLanguage(
      problem.allowedLanguages.some((language) => language.id === id) ? id : calibrationTarget.id,
    );
    if (toolTrail.includes('publish')) {
      setToolTrail(['publish']);
      onPanelChange('calibration');
    } else openPanel('calibration');
  }
  const publishLabel = publication.checkError
    ? '公开检查失败'
    : isPublic
      ? '公开设置'
      : readyToPublish
        ? '可以公开'
        : check?.ready && editable
          ? '公开前先保存'
          : '公开检查';
  const showCheckCount = publishLabel === '公开检查' && Boolean(check);
  const calibrationLabel = calibration.isRunning
    ? '查看标定进度'
    : calibrationReady
      ? '重新标定'
      : canCalibrate && problem.testData && problem.allowedLanguages.length > 1
        ? `标定 ${calibrationTarget.displayName}`
        : '开始标定';
  const calibrationStatus = !problem.testData
    ? '等待数据'
    : calibration.isRunning
      ? '正在标定…'
      : publication.checkError
        ? '状态未确认'
        : !check
          ? '检查中'
          : calibrationReady
            ? '已标定'
            : nodeUnavailable && !canCalibrate
              ? '节点离线'
              : incompleteLanguages
                ? '待配置语言'
                : canCalibrate
                  ? '待标定'
                  : '待检查';
  function goToStep(id: string) {
    if (id === dataId) openPanel('test-data');
    else if (id === publishId) openPanel('publish');
    else if (id === calibrationId) {
      if (!calibrationReady && canCalibrate && problem.testData)
        openLanguageCalibration(calibrationTarget.id);
      else openPanel('calibration');
    } else if (id === languagesId) {
      openStage('languages', configuring ? document.getElementById(languagesId) : undefined);
    } else if (!basic) {
      openStage('basics');
    } else if (editable && incompleteContent) {
      resolveCheck('CONTENT');
    } else if (editable && incompleteSamples) {
      resolveCheck('SAMPLES');
    } else goToField(document.getElementById(titleId));
  }
  function nextStep() {
    if (!editable || isPublic) return;
    if (incompleteContent) return { id: titleId, hint: missingCount };
    if (incompleteSamples)
      return { id: titleId, hint: draftIssues.hasSamples ? '补样例' : '缺样例' };
    if (incompleteLanguages) return { id: languagesId, hint: '待配置' };
    if (dataBlock) return;
    if (!problem.testData) return { id: dataId, hint: '待准备' };
    if (calibration.isRunning) return { id: calibrationId, hint: '标定中' };
    if (!calibrationReady && canCalibrate) return { id: calibrationId, hint: '待标定' };
    if (publication.checkError) return { id: publishId, hint: '待重试' };
    if (readyToPublish) return { id: publishId, hint: '可公开' };
    if (showCheckCount) return { id: publishId, hint: `${passedChecks}/${totalChecks}` };
  }
  const next = nextStep();
  const currentStep = {
    basics: titleId,
    languages: languagesId,
    'test-data': dataId,
    calibration: calibrationId,
    publish: publishId,
  }[stage];
  const steps = [
    {
      icon: FileText,
      label: '基础信息',
      short: '基础',
      id: titleId,
      status: missingBasics.length ? `${missingCount} · ${missingBasics.join('、')}` : '已填写',
    },
    {
      icon: CodeXml,
      label: '语言配置',
      short: '语言',
      id: languagesId,
      status:
        driverStatus ??
        (incompleteLanguages ? '缺语言配置' : `${problem.allowedLanguages.length} 门`),
    },
    {
      icon: Database,
      label: '测试数据',
      short: '数据',
      id: dataId,
      name: problem.testData ? '管理测试数据' : '准备测试数据',
      status:
        dataBlock?.reason ?? (problem.testData ? `${problem.testData.testcaseCount} 组` : '待准备'),
    },
    {
      icon: Gauge,
      label: '标定',
      id: calibrationId,
      name: calibrationLabel,
      status: calibrationStatus,
    },
    {
      icon: ListChecks,
      label: isPublic ? '公开设置' : '公开检查',
      short: isPublic ? '设置' : '公开',
      id: publishId,
      name: showCheckCount ? `${publishLabel} ${passedChecks} / ${totalChecks}` : publishLabel,
      status: publication.checkError
        ? '检查失败'
        : showCheckCount
          ? `通过 ${passedChecks} / ${totalChecks}`
          : !check
            ? '检查中'
            : isPublic
              ? '已公开'
              : publishLabel,
    },
  ];

  const deferredStatement = useDeferredValue(split ? (previewDraft ?? problem) : problem);
  function addSample() {
    const editorId = allocateSampleEditorId();
    form.setFieldValue('samples', (current) => [
      ...current,
      { editorId, input: '', output: '', explanationMarkdown: '' },
    ]);
    markChanged();
    focusSampleInput(samplesId, editorId);
    return editorId;
  }

  const markdownField = (name: StatementKey, placeholder: string) => {
    const primary = name === 'statementMarkdown';
    const required = name !== 'constraintsMarkdown' && name !== 'hintMarkdown';
    const label = sectionLabels[name];
    const id = primary ? statementId : ids + '-' + name;
    const heading = (
      <h3 className="text-sm font-medium">
        {label}
        {editable && required && (
          <span aria-hidden="true" className="text-muted-foreground ml-1">
            *
          </span>
        )}
      </h3>
    );
    function renderToolbar(controls: ReactNode) {
      return (
        <div className="bg-muted/50 flex min-h-11 flex-wrap items-center gap-x-1 rounded-t-[inherit] border-b py-1 pr-1 pl-3 @md:gap-x-3 @md:pr-2 @md:pl-4">
          {heading}
          {controls && <span aria-hidden className="bg-border mx-0.5 h-4 w-px @md:mx-0" />}
          {controls}
          {editable && (
            <div className="ml-auto">
              <StatementPasteDialog
                values={formValues}
                autosave={autosave}
                onApply={(parts, samples) => {
                  for (const part of parts) form.setFieldValue(part.field, part.text);
                  if (samples.length) {
                    const added = samples.map((sample) => ({
                      ...sample,
                      editorId: allocateSampleEditorId(),
                    }));
                    form.setFieldValue('samples', (current) => [...current, ...added]);
                  }
                  markChanged();
                }}
              />
            </div>
          )}
        </div>
      );
    }

    return (
      <form.Field name={name}>
        {(field) => (
          <div className={primary ? 'min-w-0' : 'grid min-w-0 grid-rows-[auto_1fr] gap-2'}>
            {!primary && heading}
            <RichMarkdownEditor
              id={id}
              aria-label={label}
              required={required}
              {...(primary ? { renderToolbar } : {})}
              initialFocus={primary && focusEmptyStatement}
              placeholder={placeholder}
              className={cn(
                'hover:not-focus-within:border-foreground/35 focus-within:border-foreground/75 transition-colors focus-within:ring-0 motion-reduce:transition-none [&_.tiptap]:px-3.5 [&_.tiptap]:py-3',
                primary
                  ? 'shadow-xs [&_.tiptap]:min-h-32 [&_.tiptap]:px-4 [&_.tiptap]:py-3.5'
                  : 'bg-muted/20 focus-within:bg-background [&_.tiptap]:h-full [&_.tiptap]:min-h-16 [&>div]:h-full',
              )}
              value={field.state.value}
              disabled={!editable}
              onChange={(value) => {
                field.handleChange(value);
                markChanged();
              }}
            />
          </div>
        )}
      </form.Field>
    );
  };

  const navigation = (
    <nav aria-label="工作台分区" className="studio-index">
      <KeyboardToolbar.Root
        aria-label="出题步骤"
        orientation="horizontal"
        className="studio-steps"
        onKeyDownCapture={(event) => {
          const keys = ['ArrowUp', 'ArrowDown'];
          if (!keys.includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
          const position = buttons.findIndex((item) => item === event.target);
          if (position < 0) return;
          event.preventDefault();
          event.stopPropagation();
          buttons[
            (position + buttons.length + (event.key === keys[0] ? -1 : 1)) % buttons.length
          ]?.focus();
        }}
      >
        {steps.map((step) => {
          const hint =
            step.id === dataId && dataBlock ? dataBlock.hint : step.id === next?.id && next.hint;
          return (
            <KeyboardToolbar.Button
              key={step.id}
              render={
                <Button
                  variant="ghost"
                  className={cn(
                    'text-muted-foreground hover:text-foreground aria-[current]:text-foreground relative h-9 min-w-0 gap-1.5 rounded-md border-0 px-0 text-sm font-medium transition-colors focus-visible:ring-inset aria-[current]:font-semibold @xl:px-1.5 @4xl:gap-2 @4xl:px-3',
                    (next || dataBlock) && '@max-xl:flex-col @max-xl:justify-start @max-xl:gap-0',
                  )}
                />
              }
              aria-label={step.name ?? step.label}
              aria-current={step.id === currentStep ? 'location' : undefined}
              aria-describedby={step.id + '-status'}
              title={step.label + ' · ' + step.status}
              onClick={() => goToStep(step.id)}
            >
              <step.icon className="hidden size-4 @3xl:block" aria-hidden />
              <span className="hidden @md:inline">{step.label}</span>
              <span className="@md:hidden">{step.short ?? step.label}</span>
              {hint && (
                <Badge
                  aria-hidden
                  variant={step.id === dataId && dataState === 'dirty' ? 'warning' : 'secondary'}
                  className="rounded-md px-1.5 tabular-nums @max-xl:h-4 @max-xl:border-0 @max-xl:px-0.5 @max-md:tracking-tight"
                >
                  {hint}
                </Badge>
              )}
              <span id={step.id + '-status'} hidden>
                {step.status}
              </span>
            </KeyboardToolbar.Button>
          );
        })}
      </KeyboardToolbar.Root>
      <Button
        variant="ghost"
        className="text-secondary-foreground size-8 shrink-0 px-0 text-[0.8125rem] @2xl:w-auto @2xl:px-2"
        title="自动出题"
        aria-haspopup="dialog"
        onClick={() => openPrerequisite('authoring')}
      >
        <FlaskConical aria-hidden="true" />
        <span className="sr-only @2xl:not-sr-only">
          自动出题{hasPlanDraft || hasMaterialDraft ? ' · 未保存' : ''}
        </span>
      </Button>
      {editable &&
        stage !== 'publish' &&
        problem.testData &&
        !canCalibrate &&
        !publication.checkError &&
        (nodeUnavailable ||
          check?.checks.some(
            (item) => item.code === 'LANGUAGE' && !item.passed && !incompleteLanguages,
          )) && (
          <Button
            variant="ghost"
            className="size-8 shrink-0 px-0 text-amber-800 dark:text-amber-400"
            title="查看判题节点"
            onClick={() => resolveCheck('ONLINE_JUDGE_NODE')}
          >
            <Server aria-hidden="true" />
            <span className="sr-only">查看判题节点</span>
          </Button>
        )}
    </nav>
  );

  return (
    <div className="flex min-h-full min-w-0 flex-col">
      <div className="studio-header @container">
        <div className="studio-bar">
          <ObjectPath name={problem.slug} />
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {isPublic && editable ? (
              <Link
                to="/problems/$slug"
                params={{ slug: problem.slug }}
                target="_blank"
                rel="noopener"
                aria-label="查看学生端"
                title="查看学生端"
                className="text-muted-foreground hover:text-foreground flex min-h-8 items-center gap-1 px-1 text-xs"
              >
                <ExternalLink aria-hidden className="size-3.5" />
                <span className="hidden sm:inline">已公开</span>
              </Link>
            ) : (
              <span className="text-muted-foreground mr-1 flex shrink-0 items-center gap-1.5 text-xs sm:mr-2 sm:border-r sm:pr-3 max-sm:[&_svg]:hidden">
                {editable ? (
                  <Lock aria-hidden className="size-3.5" />
                ) : (
                  <Archive aria-hidden className="size-3.5" />
                )}
                {editable ? '私有' : '已归档'}
              </span>
            )}
            {(basic || configuring || hasUnsavedEdits || isSaving) && (
              <SaveStatus
                autosave={autosave}
                isDirty={hasUnsavedEdits}
                isSaving={isSaving}
                onErrorClick={
                  saveError || languageSaveFailure
                    ? () => {
                        const problemAlert = statementError.current ?? languageError.current;
                        problemAlert?.focus({ preventScroll: true });
                        problemAlert?.scrollIntoView({ block: 'center' });
                      }
                    : undefined
                }
                titleMissing={titleMissing}
                lastSavedAt={lastSavedAt}
              />
            )}
            {autosave || !editable || (!basic && !configuring && !hasUnsavedEdits) ? null : (
              <Button
                title={sampleBlockReason ?? saveLabel}
                aria-keyshortcuts={basic || configuring ? 'Meta+S Control+S' : undefined}
                disabled={!hasUnsavedEdits || titleMissing || !!sampleBlockReason || isSaving}
                loading={isSaving}
                onClick={() => void form.handleSubmit()}
              >
                <Save aria-hidden="true" />
                {/* 窄屏顶栏放不下文字（导航、品牌、保存、更多、主题、账号），只留图标；名字仍给读屏。 */}
                <span className="max-sm:sr-only">{saveLabel}</span>
              </Button>
            )}

            {wide && basic && (
              <Button
                size="icon"
                variant="ghost"
                aria-label={livePreview ? '关闭分屏' : '边写边看'}
                title={livePreview ? '关闭分屏' : '边写边看'}
                aria-pressed={livePreview}
                onClick={() => setLivePreview(!livePreview)}
              >
                <Columns2 aria-hidden />
              </Button>
            )}
            <ProblemStatementPreview
              problem={problem}
              draft={previewDraft}
              variant={autosave ? 'default' : 'outline'}
            />
            <DropdownMenu>
              <DropdownMenuTrigger
                ref={more}
                render={
                  <Button aria-label="更多操作" title="更多操作" variant="ghost" size="icon-lg">
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                }
              />
              <DropdownMenuContent
                align="end"
                className="w-auto max-w-(--available-width) min-w-44"
              >
                <DropdownMenuLinkItem
                  href={packageUrl(problem.id)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Download aria-hidden="true" />
                  {hasUnsavedContent ? '导出已保存题包' : '导出题包'}
                </DropdownMenuLinkItem>
                <DropdownMenuItem onClick={() => setKeyboardHelp(true)}>
                  <Keyboard aria-hidden="true" />
                  工作台快捷键
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={hasUnsavedContent || !editable || isPublic}
                  onClick={() => setConfirming('archive')}
                >
                  <Archive aria-hidden="true" />
                  归档题目
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  disabled={hasUnsavedContent || problem.publishedAt !== null}
                  onClick={() => setConfirming('delete')}
                >
                  <Trash2 aria-hidden="true" />
                  删除题目
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {navigation}
      </div>
      <WorkbenchKeyboardHelp
        editable={editable}
        open={keyboardHelp}
        setOpen={setKeyboardHelp}
        trigger={more}
      />
      <div className="studio" data-preview={split || undefined}>
        <form
          ref={formRef}
          noValidate
          onCompositionStartCapture={() => setComposing(true)}
          onCompositionEndCapture={() => setComposing(false)}
          onBlurCapture={() => setComposing(false)}
          onKeyDownCapture={editable && basic ? moveBetweenFields : undefined}
          onFocusCapture={(event) => rememberEditor(event.target)}
          className={cn('studio-paper', !basic && !configuring && 'pb-3')}
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <div className="@container min-w-0">
            <h1
              className={
                !basic
                  ? 'mb-2 py-1 text-2xl leading-tight font-semibold tracking-tight wrap-anywhere md:text-[1.75rem]'
                  : 'sr-only'
              }
            >
              {title || '题目工作台'}
            </h1>
            {sampleBlockReason && (
              <p role="alert" className="mb-2 text-sm text-amber-800 dark:text-amber-400">
                {sampleBlockReason}
                {!basic && (
                  <Button variant="link" className="h-auto py-0" onClick={goToSamples}>
                    返回样例
                  </Button>
                )}
              </p>
            )}
            {!basic && titleMissing && editable && (
              <Button
                variant="link"
                className="text-destructive h-auto p-0"
                onClick={() => goToField(document.getElementById(titleId))}
              >
                返回基础信息填写标题
              </Button>
            )}
            <div data-basic-fields hidden={!basic}>
              <form.Field name="title">
                {(field) => (
                  <div className="grid min-w-0 gap-2">
                    <div className="contents">
                      {editable && field.state.value.length >= problemTitleLimit - 50 && (
                        <span className="text-muted-foreground ml-auto text-xs">
                          {field.state.value.length} / {problemTitleLimit}
                        </span>
                      )}
                    </div>
                    <Textarea
                      maxLength={problemTitleLimit}
                      required={editable}
                      aria-invalid={titleMissing}
                      aria-describedby={titleMissing && editable ? `${titleId}-error` : undefined}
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
                        if (
                          event.key === 'Enter' &&
                          !event.nativeEvent.isComposing &&
                          event.nativeEvent.keyCode !== 229
                        ) {
                          event.preventDefault();
                          document.getElementById(statementId)?.focus();
                        }
                      }}
                      className="hover:not-focus-visible:read-write:border-input focus-visible:border-foreground field-sizing-content min-h-10 resize-none rounded-none border-0 border-b border-transparent bg-transparent px-0 py-1 text-2xl leading-tight font-semibold tracking-tight shadow-none focus-visible:ring-0 md:text-[1.75rem] dark:bg-transparent"
                    />
                  </div>
                )}
              </form.Field>
              {titleMissing && editable ? (
                <p
                  id={`${titleId}-error`}
                  role="alert"
                  className="text-destructive mt-1 min-w-0 text-sm"
                >
                  标题不能为空，填写之前修改不会保存。
                </p>
              ) : null}

              <div
                role="group"
                aria-label="题目属性"
                className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm"
              >
                <span className="text-secondary-foreground bg-muted inline-flex min-h-6 items-center rounded-md px-2 text-xs font-medium">
                  <span className="sr-only">代码模式</span>
                  {codeModeLabels[problem.codeMode]}
                </span>
                <form.Field name="difficulty">
                  {(field) =>
                    editable ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              className="h-8 min-w-0 justify-start gap-1.5 px-1.5 text-[0.8125rem]"
                              aria-label={`难度：${difficultyLabel(field.state.value)}`}
                            />
                          }
                        >
                          <DifficultyIcon difficulty={field.state.value} />
                          {difficultyLabel(field.state.value)}
                          <ChevronDown className="text-muted-foreground" aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="start"
                          className="w-auto max-w-(--available-width) min-w-44 min-w-48"
                        >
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
                                <Check className="text-secondary-foreground" aria-hidden="true" />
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
                <form.Field name="tags">
                  {(field) => (
                    <div className="order-last w-full min-w-0 @md:order-none @md:w-auto @md:flex-1">
                      <ProblemTagProperty
                        value={field.state.value}
                        disabled={!editable}
                        onChange={(value) => {
                          field.handleChange(value);
                          markChanged();
                        }}
                      />
                    </div>
                  )}
                </form.Field>
                <Button
                  variant="ghost"
                  className="text-secondary-foreground ml-auto gap-1.5 px-2 text-[0.8125rem] font-normal"
                  aria-label="样例"
                  aria-describedby={samplesId + '-status'}
                  onClick={goToSamples}
                >
                  <span className="tabular-nums">{formValues.samples.length} 组样例</span>
                  <ArrowDown aria-hidden className="text-muted-foreground size-3.5" />
                </Button>
                <span className="sr-only" id={samplesId + '-status'}>
                  {!draftIssues.hasSamples
                    ? '未添加'
                    : incompleteSamples
                      ? '待填写'
                      : formValues.samples.length + ' 组'}
                </span>
              </div>
            </div>
            {!editable && (
              <p className="text-muted-foreground mt-2 text-xs">这道题已归档，当前为只读状态</p>
            )}
            {isPublic && editable && (
              <p
                role="status"
                className={cn(
                  'mt-2 text-xs',
                  hasUnsavedEdits ? 'text-amber-800 dark:text-amber-400' : 'text-muted-foreground',
                )}
              >
                这道题已公开，保存会立即对学生生效
              </p>
            )}
            {isPublic && publication.justPublished && !hasUnsavedEdits && (
              <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-400">
                已公开 · {problem.title}
              </p>
            )}
            {saveError !== null ? (
              <div
                ref={statementError}
                tabIndex={-1}
                className="bg-destructive/10 mt-6 grid gap-2 rounded-md p-4"
                role="alert"
              >
                <p className="min-w-0 text-sm font-medium">
                  {conflict ? '服务端已有更新，本地内容仍保留' : '保存失败'}
                </p>
                <p className="text-destructive min-w-0 text-sm">
                  {conflict
                    ? '先复制本地内容，再加载服务端最新版本并手动合并；不会自动覆盖。'
                    : apiErrorMessage(saveError, '请检查内容后重试。')}
                </p>
                <div className="flex flex-wrap gap-2">
                  {conflict ? (
                    <Button variant="outline" onClick={() => void copyLocalDraft()}>
                      <Copy aria-hidden="true" />
                      复制本地内容
                    </Button>
                  ) : (
                    <Button variant="outline" onClick={() => void form.handleSubmit()}>
                      <RotateCcw aria-hidden="true" />
                      重试保存
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => void reloadLatest()}>
                    加载服务端最新版本
                  </Button>
                </div>
              </div>
            ) : null}

            {languageSaveFailure ? (
              <div
                ref={languageError}
                tabIndex={-1}
                className="bg-destructive/10 mt-6 grid gap-2 rounded-md p-4"
                role="alert"
              >
                <p className="min-w-0 text-sm font-medium">
                  {languageSaveFailure.statementSaved
                    ? isPublic
                      ? '题面已保存并生效，语言配置保存失败'
                      : '题面已保存，语言配置保存失败'
                    : '语言配置保存失败'}
                </p>
                <p className="text-destructive min-w-0 text-sm">
                  {languageSaveFailure.conflict
                    ? '服务端版本已更新，语言草稿仍保留。请核对最新版本后再保存。'
                    : apiErrorMessage(languageSaveFailure.error, '语言草稿仍保留在此页面。')}
                </p>
                {languageSaveFailure.conflict ? null : (
                  <div>
                    <Button
                      variant="outline"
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

            <div data-basic-fields hidden={!basic}>
              <section aria-label="题面" className="mt-5 grid min-w-0 gap-5 @md:mt-6">
                <h2 className="sr-only">题面</h2>
                {markdownField('statementMarkdown', '输入题目内容…')}
                <div className="grid min-w-0 gap-x-5 gap-y-4 @md:grid-cols-2">
                  {markdownField(
                    'inputDescriptionMarkdown',
                    problem.codeMode === 'CORE' ? '说明函数参数的含义和输入格式' : '输入格式',
                  )}
                  {markdownField(
                    'outputDescriptionMarkdown',
                    problem.codeMode === 'CORE' ? '说明返回值或需要修改的参数' : '输出格式',
                  )}
                  {markdownField('constraintsMarkdown', '例如 1 ≤ n ≤ 100 000')}
                  {markdownField('hintMarkdown', '选填')}
                </div>
              </section>

              <section
                id={samplesId}
                aria-label="样例"
                tabIndex={-1}
                className="mt-6 grid min-w-0 gap-3 border-t pt-5 outline-none"
              >
                <h2
                  className={
                    editable || draftIssues.hasSamples ? 'sr-only' : 'text-base font-semibold'
                  }
                >
                  样例
                </h2>
                {sampleBlockReason && !draftIssues.hasSamples && (
                  <p className="text-sm text-amber-800 dark:text-amber-400">{sampleBlockReason}</p>
                )}
                <form.Field name="samples">
                  {(field) => (
                    <ProblemSampleList
                      value={field.state.value}
                      allocateEditorId={allocateSampleEditorId}
                      onAdd={addSample}
                      idPrefix={samplesId}
                      disabled={!editable}
                      onChange={(update) => {
                        field.handleChange(update);
                        markChanged();
                      }}
                    />
                  )}
                </form.Field>
              </section>
            </div>
            <div hidden={!configuring}>
              <ProblemLanguagesEditor
                active={configuring}
                composing={composing}
                sectionId={languagesId}
                problem={problem}
                blocked={blockLanguageSave}
                onDirtyChange={setLanguagesDirty}
                saveRef={languageEditor}
                onSavingChange={setLanguageSaving}
                onSaveSettled={onLanguageSaveSettled}
                onCalibrate={openLanguageCalibration}
                onDriverStatus={setDriverStatus}
                onPrepareTestData={() => openPanel('test-data')}
                validatedCalibrations={calibration.validated}
              />
            </div>
          </div>
        </form>

        {split && (
          <aside aria-label="学生视图" className="studio-preview">
            <ProblemStatement
              data={deferredStatement}
              inDialog
              className="max-w-none px-0 sm:px-0"
            />
          </aside>
        )}
      </div>

      <TestDataPanel
        open={stage === 'test-data'}
        onActivityChange={setDataActivity}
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
        uploadedDigest={upload.uploadedDigest}
        onGenerate={(next) => {
          setAuthoringView(next);
          openPrerequisite('authoring');
        }}
        onCalibrate={() =>
          previousTool === 'calibration'
            ? returnToPreviousTool()
            : openLanguageCalibration(calibrationTarget.id)
        }
      />
      <ProblemAuthoringDialog
        open={panel === 'authoring'}
        view={authoringView}
        setView={setAuthoringView}
        answerDraft={answerDraft}
        setAnswerDraft={setAnswerDraft}
        editedPlan={editedPlan}
        setPlan={setPlan}
        fromTestData={previousTool === 'test-data'}
        onOpenChange={(open) => {
          if (open) return;
          if (previousTool) returnToPreviousTool();
          else openPanel(undefined);
        }}
        problem={problem}
        check={publication.check}
        blockedReason={dependencyBlock}
        refresh={refresh}
        onPlanDirty={setHasPlanDraft}
        onMaterialsDirty={setHasMaterialDraft}
        onAdopt={adoptProposal}
        onCalibrate={(id) => openLanguageCalibration(id ?? calibrationTarget.id)}
      />
      {stage === 'calibration' && (
        <CalibrationPanel
          problem={problem}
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
          codeMode={problem.codeMode}
          languageId={calibration.language.id}
          languageName={calibration.language.displayName}
          referenceSource={calibration.referenceSource}
          answerSource={answerDraft?.sources[calibration.language.id]}
          planSource={planSource}
          hasReferenceSource={calibration.hasReferenceSource}
          onReferenceSourceChange={calibration.setReferenceSource}
          editable={editable}
          blockedReason={
            problem.testData ? calibration.blockedReason(dependencyBlock) : dependencyBlock
          }
          onOpenTestData={() => openPrerequisite('test-data')}
          onReturnToCheck={
            panel === 'calibration' && previousTool === 'publish' ? returnToPreviousTool : undefined
          }
          onReview={() => openPanel('publish')}
          running={calibration.isRunning}
          resultMessage={calibration.resultMessage}
          errorMessage={calibration.errorMessage}
          onRun={calibration.run}
        />
      )}
      {stage === 'publish' && (
        <PublishPanel
          problem={problem}
          check={check}
          draftIssues={draftIssues}
          codeMode={problem.codeMode}
          languages={problem.allowedLanguages}
          checkPending={publication.isChecking}
          checkFetching={publication.isRefreshingCheck}
          checkError={publication.checkError}
          onRecheck={publication.refreshCheck}
          isPublic={isPublic}
          blockedReason={dependencyBlock}
          acting={publication.isChangingVisibility}
          actionError={publication.actionError}
          onPublish={() => publication.publish(() => openPanel(undefined))}
          onUnpublish={() => publication.unpublish(() => openPanel(undefined))}
          onResolve={resolveCheck}
        />
      )}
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

      <Dialog
        open={blocker.status === 'blocked'}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.();
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>离开前确认未提交内容</DialogTitle>
            <DialogDescription>
              {hasUnsavedEdits ? '题目修改尚未保存。' : ''}
              {calibration.hasReferenceSource ? '参考程序只在当前页面内存中，离开后会丢失。' : ''}
              {hasTestDataDraft ? '测试数据的修改尚未保存。' : ''}
              {hasBuildDraft ? '本次构建计划仅保留在当前工作台，离开后会丢失。' : ''}
              {answerDraft ? '生成答案的输入和标程仅保留在当前工作台，离开后会丢失。' : ''}
              {hasMaterialDraft ? '出题材料的修改尚未保存。' : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => blocker.reset?.()} size="lg">
              留在工作台
            </Button>
            <Button variant="destructive" onClick={() => blocker.proceed?.()} size="lg">
              放弃并离开
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SaveStatus({
  autosave,
  isDirty,
  isSaving,
  onErrorClick,
  titleMissing,
  lastSavedAt,
}: {
  autosave: boolean;
  isDirty: boolean;
  isSaving: boolean;
  onErrorClick: (() => void) | undefined;
  titleMissing: boolean;
  lastSavedAt: Date | undefined;
}) {
  let content: ReactNode = '';
  if (isSaving) content = '正在保存…';
  else if (onErrorClick)
    content = (
      <Button
        type="button"
        variant="link"
        className="text-destructive h-auto p-0 text-xs underline"
        onClick={onErrorClick}
      >
        保存失败
      </Button>
    );
  else if (isDirty && titleMissing) content = '标题为空，暂未保存';
  else if (isDirty) content = autosave ? '等待自动保存' : '有未保存修改';
  else if (lastSavedAt) {
    content = `已保存 ${lastSavedAt.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  } else if (autosave) content = '自动保存';
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        'text-muted-foreground min-w-0 text-xs tabular-nums',
        'max-sm:max-w-20 sm:mr-2',
        !autosave && !onErrorClick && 'max-sm:sr-only',
      )}
    >
      {content}
    </p>
  );
}
