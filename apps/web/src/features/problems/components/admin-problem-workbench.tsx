import { Toolbar as KeyboardToolbar } from '@base-ui/react/toolbar';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FlaskConical,
  Globe,
  Lock,
  MoreHorizontal,
  RotateCcw,
  Save,
  Server,
  Trash2,
} from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';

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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ObjectPath } from '@/features/admin-navigation/object-path';
import type { AdminProblem, ProblemDifficulty, PublishCheckItem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';
import { cn } from '@/lib/utils';

import type { AuthoringPlan, AuthoringProposal } from '../api/authoring-api';
import { archiveProblem, deleteProblem, getAdminProblem, problemKeys } from '../api/problems-api';
import { useProblemCalibration } from '../hooks/use-problem-calibration';
import { useProblemPublication } from '../hooks/use-problem-publication';
import { useTestDataUpload } from '../hooks/use-test-data-upload';
import { useWorkbenchMedia } from '../hooks/use-workbench-media';
import { useWorkbenchSection } from '../hooks/use-workbench-section';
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
import { ProblemPackageExportLink } from './problem-package-export-link';
import { focusSampleInput, ProblemSampleList } from './problem-sample-list';
import { ProblemStatementPreview } from './problem-statement-preview';
import { ProblemTagProperty } from './problem-tag-property';
import {
  CalibrationDialog,
  ConfirmationDialog,
  formatBytes,
  PublishDialog,
} from './problem-workbench-dialogs';
import { PropertyButton } from './property-button';
import { StatementPasteDialog } from './statement-paste-dialog';
import { TestDataDialog } from './test-data-dialog';
import { useProblemWorkbenchSave } from './use-problem-workbench-save';
import { WorkbenchKeyboardHelp } from './workbench-keyboard-help';

/** 工作台上可以直接链接打开的对话框。 */
export type ProblemWorkbenchPanel = 'test-data' | 'calibration' | 'publish' | 'authoring';

const difficulties: ReadonlyArray<ProblemDifficulty> = ['UNRATED', 'EASY', 'MEDIUM', 'HARD'];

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
      <div className="mx-auto max-w-7xl p-5">
        <div className="mx-auto max-w-2xl py-8">
          <RequestState
            variant="loading"
            size="page"
            title="正在恢复题目工作台…"
            progressLabel="正在恢复题目工作台…"
          >
            {null}
          </RequestState>
        </div>
      </div>
    );
  }

  if (problem.isError) {
    return (
      <div className="mx-auto max-w-7xl p-5">
        <div className="mx-auto max-w-2xl py-8">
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

// 前三步共享文档与撤销历史。数据、标定和发布通过 URL 切换，保留编辑会话。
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
  const wide = useWorkbenchMedia('(min-width: 1024px)');
  const { toolbarRef, section: visibleSection } = useWorkbenchSection(
    wide,
    titleId,
    samplesId,
    languagesId,
  );
  const publicationFocus = useRef<HTMLElement | null>(null);
  const [confirming, setConfirming] = useState<'archive' | 'delete'>();
  const [driverStatus, setDriverStatus] = useState<string>();
  const [hasBuildDraft, setHasPlanDraft] = useState(false);
  const [answerDraft, setAnswerDraft] = useState<AnswerDraft>();
  const [editedPlan, setPlan] = useState<AuthoringPlan | string>();
  const [authoringView, setAuthoringView] = useState<AuthoringView>('jobs');
  const hasPlanDraft = hasBuildDraft || !!answerDraft;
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
  );
  const check = getEffectivePublishCheck(publication.check, draftIssues);
  const passedChecks = check?.checks.filter((item) => item.passed).length ?? 0;
  const totalChecks = check?.checks.length ?? 0;

  const upload = useTestDataUpload(problem.id, refresh);
  const activePlan =
    panel === 'calibration' && typeof editedPlan === 'string'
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
  const incompleteContent = draftIssues.missingFields.length;
  const incompleteSamples = !draftIssues.hasSamples || draftIssues.emptySampleOrdinals.length > 0;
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
  const targetKind = calibration.kindFor(calibrationTarget.id);
  const canCalibrate =
    !publication.checkError &&
    Boolean(check) &&
    (Boolean(calibrationCandidates?.length) ||
      (!check?.languages &&
        !incompleteLanguages &&
        !nodeUnavailable &&
        check?.checks.some((item) => item.code === 'LANGUAGE' && item.passed)));
  const firstIncompleteSection =
    !editable || isPublic
      ? undefined
      : incompleteContent > 0
        ? titleId
        : incompleteSamples
          ? samplesId
          : incompleteLanguages
            ? languagesId
            : !problem.testData
              ? dataId
              : !calibrationReady && canCalibrate
                ? calibrationId
                : publishId;
  function goToSection(id: string) {
    if (editable && !isPublic) {
      if (id === titleId && incompleteContent) {
        resolveCheck('CONTENT');
        return;
      }
      if (id === samplesId && incompleteSamples) {
        resolveCheck('SAMPLES');
        return;
      }
    }
    goToField(document.getElementById(id));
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
    } else goToSection(id);
  }
  const steps = [
    {
      label: '题面',
      id: titleId,
      done: incompleteContent === 0,
      status: incompleteContent ? `缺 ${incompleteContent} 项` : '已填写',
      next: `填写${publishContentLabels[draftIssues.missingFields[0] ?? 'statementMarkdown']}`,
    },
    {
      label: '样例',
      id: samplesId,
      done: !incompleteSamples,
      status: !draftIssues.hasSamples
        ? '未添加'
        : incompleteSamples
          ? '待填写'
          : `${formValues.samples.length} 组`,
      next: draftIssues.hasSamples ? '完善样例' : '填写第一组样例',
    },
    {
      label: '语言',
      id: languagesId,
      done: !incompleteLanguages && !driverStatus,
      status:
        driverStatus ??
        (incompleteLanguages ? '缺语言配置' : `${problem.allowedLanguages.length} 门`),
      next: '补全语言配置',
    },
    {
      label: '测试数据',
      id: dataId,
      done: !!problem.testData,
      name: problem.testData ? '管理测试数据' : '准备测试数据',
      status: problem.testData ? `${problem.testData.testcaseCount} 组` : '待准备',
      next: '选择数据来源',
    },
    {
      label: '标定',
      id: calibrationId,
      done: !!problem.testData && calibrationReady && !publication.checkError,
      name: calibrationLabel,
      status: calibrationStatus,
      next: calibration.isRunning ? '查看进度' : '运行标程标定',
    },
    {
      label: isPublic ? '公开设置' : '公开检查',
      id: publishId,
      done: isPublic,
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
      next: readyToPublish
        ? '确认公开'
        : publication.checkError
          ? '重试检查'
          : check?.ready
            ? '查看保存要求'
            : '查看检查结果',
    },
  ];
  const nextStep = steps.find((step) => step.id === firstIncompleteSection);

  function addSample() {
    const editorId = allocateSampleEditorId();
    form.setFieldValue('samples', (current) => [
      ...current,
      { editorId, input: '', output: '', explanationMarkdown: '' },
    ]);
    markChanged();
    focusSampleInput(samplesId, editorId);
  }

  const markdownField = (name: StatementKey, placeholder: string) => {
    const primary = name === 'statementMarkdown';
    const required = name !== 'constraintsMarkdown' && name !== 'hintMarkdown';
    const label = sectionLabels[name];
    const id = primary ? statementId : ids + '-' + name;
    return (
      <form.Field name={name}>
        {(field) => (
          <div className="grid min-w-0 content-start gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold tracking-tight">{label}</h3>
              {editable && (
                <p className="text-muted-foreground min-w-0 text-xs">
                  {required ? '必填' : '选填'}
                </p>
              )}
              {primary && editable && (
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
            <RichMarkdownEditor
              id={id}
              aria-label={label}
              required={required}
              formatting={primary}
              placeholder={placeholder}
              className={cn(
                primary
                  ? '[&_.tiptap]:min-h-32'
                  : required
                    ? '[&_.tiptap]:min-h-20'
                    : '[&_.tiptap]:min-h-14',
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

  return (
    <div className="flex min-h-full min-w-0 flex-col">
      <div ref={toolbarRef} className="studio-bar">
        <ObjectPath name={title || problem.title} />
        <div className="flex shrink-0 items-center gap-1.5">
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
              title={sampleBlockReason ?? saveLabel}
              aria-keyshortcuts="Meta+S Control+S"
              disabled={!hasUnsavedEdits || titleMissing || !!sampleBlockReason || isSaving}
              loading={isSaving}
              onClick={() => void form.handleSubmit()}
            >
              <Save aria-hidden="true" />
              {/* 窄屏顶栏放不下文字（导航、品牌、保存、更多、主题、账号），只留图标；名字仍给读屏。 */}
              <span className="max-sm:sr-only">{saveLabel}</span>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button aria-label="更多操作" title="更多操作" variant="ghost" size="icon-lg">
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-auto max-w-(--available-width) min-w-44">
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

      <div className="studio">
        <div className="studio-rail">
          <div className="studio-index">
            <nav aria-label="工作台分区">
              <KeyboardToolbar.Root
                aria-label="出题步骤"
                orientation={wide ? 'vertical' : 'horizontal'}
                className="studio-steps"
                onKeyDownCapture={(event) => {
                  if (!wide || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
                  const position = buttons.findIndex((item) => item === event.target);
                  if (position < 0) return;
                  event.preventDefault();
                  event.stopPropagation();
                  buttons[
                    (position + buttons.length + (event.key === 'ArrowLeft' ? -1 : 1)) %
                      buttons.length
                  ]?.focus();
                }}
              >
                {steps.map((step, index) => (
                  <KeyboardToolbar.Button
                    key={step.id}
                    render={
                      <Button
                        variant="ghost"
                        className="group/step text-muted-foreground hover:text-foreground aria-[current]:bg-accent aria-[current]:text-foreground h-auto min-w-0 justify-start gap-1 border-0 px-1 py-1 text-left text-xs font-normal whitespace-normal aria-[current]:font-semibold lg:gap-3 lg:px-2.5 lg:py-2 lg:text-sm forced-colors:aria-[current]:outline"
                      />
                    }
                    aria-label={step.name ?? step.label}
                    aria-current={
                      wide
                        ? step.id === visibleSection
                          ? 'location'
                          : undefined
                        : step === nextStep
                          ? 'step'
                          : undefined
                    }
                    aria-describedby={`${step.id}-status`}
                    aria-haspopup={step.name ? 'dialog' : undefined}
                    data-done={step.done || undefined}
                    onClick={() => goToStep(step.id)}
                  >
                    <span aria-hidden="true">
                      {step.done ? <Check aria-hidden="true" /> : index + 1}
                    </span>
                    <span>
                      {step.label}
                      <small
                        className="text-muted-foreground group-hover/step:text-foreground/75 group-aria-[current]/step:text-foreground/75 block text-xs font-normal wrap-anywhere"
                        id={`${step.id}-status`}
                      >
                        {step.status}
                      </small>
                    </span>
                  </KeyboardToolbar.Button>
                ))}
              </KeyboardToolbar.Root>
            </nav>
          </div>
          {nextStep && (
            <div className="next-step">
              <h2>下一步</h2>
              <Button
                className="w-full justify-between"
                onClick={
                  nextStep.id === samplesId && !draftIssues.hasSamples
                    ? addSample
                    : () => goToStep(nextStep.id)
                }
                size="lg"
              >
                {nextStep.next}
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          )}
          <aside aria-label="题目设置" className="studio-info">
            <section aria-label="判题准备" className="min-w-0">
              {isPublic && publication.justPublished && (
                <p role="status" className="wrap-anywhere text-emerald-700 dark:text-emerald-400">
                  已公开 · {problem.title}
                </p>
              )}
              <section aria-label="隐藏测试数据">
                <h2 className="text-sm font-semibold tracking-tight">判题准备</h2>
                <p>
                  {problem.testData
                    ? `测试数据 ${problem.testData.testcaseCount} 组 · ${formatBytes(problem.testData.totalBytes)}`
                    : '暂无隐藏测试点'}
                </p>
                {!problem.testData && editable && (
                  <p>上传成对的输入与答案，或提供输入，用标程生成答案。</p>
                )}
                <p>{!problem.testData ? '标定 · 等待测试数据' : `标定 · ${calibrationStatus}`}</p>
                {problem.testData &&
                  canCalibrate &&
                  !calibrationReady &&
                  !calibration.isRunning &&
                  problem.allowedLanguages.length > 1 &&
                  !calibration.limitsContext.loading && (
                    <p>
                      {calibrationTarget.displayName} ·{' '}
                      {targetKind === 'BASE'
                        ? '基础标定可供其他语言推导限制'
                        : '覆盖标定只影响这门语言'}
                      。标定语言可单独切换。
                    </p>
                  )}
                {editable &&
                  problem.testData &&
                  !canCalibrate &&
                  !publication.checkError &&
                  (nodeUnavailable ||
                    check?.checks.some(
                      (item) => item.code === 'LANGUAGE' && !item.passed && !incompleteLanguages,
                    )) && (
                    <PropertyButton
                      icon={<Server aria-hidden="true" />}
                      onClick={() => resolveCheck('ONLINE_JUDGE_NODE')}
                    >
                      查看判题节点
                    </PropertyButton>
                  )}
              </section>
              <PropertyButton
                icon={<FlaskConical aria-hidden="true" />}
                aria-haspopup="dialog"
                onClick={() => openPanel('authoring')}
              >
                自动出题{hasPlanDraft || hasMaterialDraft ? ' · 未保存' : ''}
              </PropertyButton>
            </section>
            <section className="min-w-0">
              <h2 className="text-sm font-semibold tracking-tight">题目属性</h2>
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
                                className="-ml-2 h-8 min-w-0 justify-start gap-1.5 px-2"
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
                </PropertyRow>
                {!wide && (
                  <PropertyRow label="可见性">
                    {editable ? (
                      <Button
                        aria-haspopup="dialog"
                        variant="ghost"
                        className="-ml-2 h-8 justify-start gap-1.5 px-2"
                        onClick={() => openPanel('publish')}
                      >
                        {isPublic ? <Globe aria-hidden="true" /> : <Lock aria-hidden="true" />}
                        {isPublic ? '已公开' : '私有'}
                        <ChevronRight className="text-muted-foreground" aria-hidden="true" />
                      </Button>
                    ) : isPublic ? (
                      '已公开'
                    ) : (
                      '私有'
                    )}
                  </PropertyRow>
                )}
                <PropertyRow label="代码模式">{codeModeLabels[problem.codeMode]}</PropertyRow>
                {!wide && (
                  <PropertyRow label="语言">
                    {editable ? (
                      <Button
                        aria-label={`配置语言，当前 ${languageNames}`}
                        variant="ghost"
                        className="-ml-2 h-auto min-h-8 max-w-full justify-start gap-1.5 px-2 py-1.5 text-left whitespace-normal"
                        onClick={() => goToField(document.getElementById(languagesId))}
                      >
                        <span className="min-w-0 wrap-anywhere">{languageNames}</span>
                        <ChevronRight className="text-muted-foreground" aria-hidden="true" />
                      </Button>
                    ) : (
                      languageNames
                    )}
                  </PropertyRow>
                )}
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
            </section>
          </aside>
        </div>{' '}
        <form
          noValidate
          className="studio-paper"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <div className="mx-auto max-w-[52rem] min-w-0">
            <h1 className="sr-only">{title || '题目工作台'}</h1>
            <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2">
              <div className="mr-auto flex min-h-8 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                <Badge variant={isPublic && editable ? 'success' : 'secondary'}>
                  <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
                  {!editable ? '已归档' : isPublic ? '已公开' : '私有草稿'}
                </Badge>
                <p className="text-muted-foreground min-w-0 font-mono text-xs wrap-anywhere">
                  {problem.slug}
                </p>
              </div>
              <ProblemPackageExportLink
                problemId={problem.id}
                title={problem.title}
                hasUnsavedContent={hasUnsavedContent}
                className="lg:text-muted-foreground lg:border-transparent lg:bg-transparent lg:shadow-none"
              />
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {isPublic && editable && (
                  <Link
                    to="/problems/$slug"
                    params={{ slug: problem.slug }}
                    target="_blank"
                    rel="noopener"
                    className={
                      'text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline [&_svg]:size-4'
                    }
                  >
                    查看学生端
                  </Link>
                )}
                <WorkbenchKeyboardHelp editable={editable} />
                <ProblemStatementPreview problem={problem} draft={previewDraft} variant="ghost" />
              </div>
            </div>
            {sampleBlockReason && (
              <p role="alert" className="mb-2 text-sm text-amber-800 dark:text-amber-400">
                {sampleBlockReason}
              </p>
            )}
            {editable && isPublic && hasUnsavedEdits && !sampleBlockReason && (
              <p
                role="status"
                className="mb-2 text-xs text-amber-800 sm:hidden dark:text-amber-400"
              >
                顶栏操作 · {saveLabel}
              </p>
            )}
            <form.Field name="title">
              {(field) => (
                <div className="grid min-w-0 gap-2">
                  <div className="flex items-center gap-2">
                    <Label htmlFor={titleId}>题目标题</Label>
                    {editable && <p className="text-muted-foreground min-w-0 text-xs">必填</p>}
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
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        document.getElementById(statementId)?.focus();
                      }
                    }}
                    className="field-sizing-content min-h-9 resize-none py-2 text-lg leading-tight font-semibold"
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
            {!editable || isPublic ? (
              <p className="text-muted-foreground mt-1 min-w-0 text-xs">
                {!editable ? '这道题已归档，当前为只读状态' : '这道题已公开，保存会立即对学生生效'}
              </p>
            ) : null}

            {saveError !== null ? (
              <div className="bg-destructive/10 mt-6 grid gap-2 rounded-md p-4" role="alert">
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
              <div className="bg-destructive/10 mt-6 grid gap-2 rounded-md p-4" role="alert">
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
                    : '语言草稿仍保留在此页面。'}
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

            <section aria-label="题面" className="mt-4 grid min-w-0 gap-5">
              <h2 className="sr-only">题面</h2>
              {markdownField('statementMarkdown', '描述已知条件、要解决的问题和需要求出的结果…')}
              <div className="grid min-w-0 items-start gap-5 sm:grid-cols-2">
                {markdownField(
                  'inputDescriptionMarkdown',
                  problem.codeMode === 'CORE'
                    ? '说明函数参数的含义和输入格式'
                    : '逐行说明输入的内容和分隔方式',
                )}
                {markdownField(
                  'outputDescriptionMarkdown',
                  problem.codeMode === 'CORE'
                    ? '说明返回值或需要修改的参数'
                    : '说明输出内容、顺序和精度要求',
                )}
                {markdownField('constraintsMarkdown', '例如 1 ≤ n ≤ 100 000')}
                {markdownField('hintMarkdown', '补充思路或容易遗漏的边界情况')}
              </div>
            </section>

            <EditorSection
              id={samplesId}
              title="样例"
              marker={editable ? '至少一组，随题面展示' : '随题面展示'}
            >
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
            </EditorSection>

            <ProblemLanguagesEditor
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
        </form>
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
        onReturn={previousTool === 'test-data' ? returnToPreviousTool : undefined}
        onOpenChange={(open) => openPanel(open ? 'authoring' : undefined)}
        problem={problem}
        check={publication.check}
        blockedReason={unsavedReason}
        refresh={refresh}
        onPlanDirty={setHasPlanDraft}
        onMaterialsDirty={setHasMaterialDraft}
        onAdopt={adoptProposal}
        onCalibrate={(id) => openLanguageCalibration(id ?? calibrationTarget.id)}
      />
      <CalibrationDialog
        problem={problem}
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
        codeMode={problem.codeMode}
        languageId={calibration.language.id}
        languageName={calibration.language.displayName}
        referenceSource={calibration.referenceSource}
        answerSource={answerDraft?.sources[calibration.language.id]}
        planSource={planSource}
        hasReferenceSource={calibration.hasReferenceSource}
        onReferenceSourceChange={calibration.setReferenceSource}
        editable={editable}
        blockedReason={calibration.blockedReason(unsavedReason)}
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
        problem={problem}
        check={check}
        draftIssues={draftIssues}
        codeMode={problem.codeMode}
        languages={problem.allowedLanguages}
        checkPending={publication.isChecking}
        checkFetching={publication.isRefreshingCheck}
        checkError={publication.checkError}
        onRecheck={publication.refreshCheck}
        previewAction={<ProblemStatementPreview problem={problem} draft={previewDraft} />}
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

function EditorSection({
  id,
  title,
  children,
  marker,
}: {
  id: string;
  title: string;
  children: ReactNode;
  marker: string;
}) {
  const headingId = useId();
  return (
    <section
      id={id}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="border-border mt-6 grid min-w-0 gap-3 border-t pt-5 outline-none"
    >
      <div className="flex items-center gap-2">
        <h2 id={headingId} className="text-base font-semibold tracking-tight">
          {title}
        </h2>
        <p className="text-muted-foreground min-w-0 text-xs">{marker}</p>
      </div>
      {children}
    </section>
  );
}

function PropertyGroup({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="border-border grid justify-items-start gap-1 border-t pt-3"
    >
      <h2 id={headingId} className="text-muted-foreground text-xs font-medium">
        {title}
      </h2>
      {children}
    </section>
  );
}

function PropertyRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="col-span-full grid min-h-8 min-w-0 grid-cols-subgrid items-center text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-secondary-foreground min-w-0 wrap-anywhere">{children}</dd>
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
        'text-muted-foreground min-w-0 text-sm',
        'max-sm:text-xs',
        !autosave && !isError && 'max-sm:sr-only',
        isError && 'text-destructive',
      )}
    >
      {content}
    </p>
  );
}
