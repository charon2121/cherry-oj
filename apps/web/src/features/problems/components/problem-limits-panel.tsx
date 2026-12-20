import {
  Button,
  FieldError,
  Form,
  InputGroup,
  Label,
  Spinner,
  TextField,
  typographyVariants,
} from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Play, Plus } from 'lucide-react';
import { type ReactNode, type RefObject, useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { SelectField } from '@/components/select-field';
import {
  adminLanguageKeys,
  listLanguageSettings,
} from '@/features/admin-languages/api/admin-languages-api';
import {
  canBeLimitBase,
  editorSyntax,
  languageName as displayName,
} from '@/features/languages/language';
import type { AdminProblem } from '@/generated/api';
import { referenceSizeError } from '@/lib/source-size';

import type { useProblemCalibration } from '../hooks/use-problem-calibration';
import { useSavedReference } from '../hooks/use-saved-reference';
import { limitFields, limitSummary } from '../lib/problem-language-limits';
import { LanguageList } from './problem-language-choices';
import {
  CalibrationMeasurements,
  ConfirmationDialog,
  EffectiveLimits,
} from './problem-workbench-dialogs';
import { SavedReference } from './saved-reference';

type Limits = ReturnType<typeof useProblemCalibration>;
type Props = {
  problem: AdminProblem;
  readyCount: number | undefined;
  calibration: Limits;
  triggerRef: RefObject<HTMLButtonElement | null>;
  editable: boolean;
  dataNotice: ReactNode;
  limitIssue: string | undefined;
  blockedReason: string | undefined;
  planSource: string | undefined;
  answerSource: string | undefined;
  onRevoke: ((id: string) => void) | undefined;
  onAddLanguages: (ids: string[]) => void;
  onConfigure: () => void;
  onOpenTestData: () => void;
};

function AddLanguages({ problem, onAddLanguages }: Pick<Props, 'problem' | 'onAddLanguages'>) {
  const catalog = useQuery({
    queryKey: adminLanguageKeys.all,
    queryFn: ({ signal }) => listLanguageSettings(signal),
  });
  if (catalog.isError)
    return (
      <Button variant="ghost" size="sm" onPress={() => void catalog.refetch()}>
        重试加载作答语言
      </Button>
    );
  const choices = catalog.data
    ?.filter(({ id }) => !problem.allowedLanguages.some((item) => item.id === id))
    .map(({ id, displayName }) => ({ id, displayName, label: '', tone: '', disabled: false }));
  if (!choices?.length || problem.allowedLanguages.length >= 32) return null;
  return (
    <LanguageList
      choices={choices}
      label="可添加语言"
      capacity={32 - problem.allowedLanguages.length}
      onChoose={onAddLanguages}
    >
      <Button variant="outline" size="sm">
        <Plus aria-hidden />
        添加语言
      </Button>
    </LanguageList>
  );
}

function BenchmarkSource({
  problem,
  calibration,
  editable,
  planSource,
  answerSource,
}: Pick<Props, 'problem' | 'calibration' | 'editable' | 'planSource' | 'answerSource'>) {
  const {
    isRunning: running,
    referenceSource,
    setReferenceSource: onReferenceSourceChange,
    language: { id: languageId, displayName: languageName },
  } = calibration;
  const saved = useSavedReference(
    problem,
    languageId,
    editable && !running && !referenceSource ? onReferenceSourceChange : false,
  );
  const { codeMode } = problem;
  const referenceLabel = codeMode === 'CORE' ? '参考核心代码' : '参考程序';
  return (
    <section aria-label="标定用正确解法" className="grid min-w-0 gap-3">
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        <h3
          className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base({
            class: 'mr-auto',
          })}
        >
          标定用正确解法
        </h3>
        {editable && !running && !referenceSource && answerSource?.trim() && (
          <Button variant="outline" size="sm" onPress={() => onReferenceSourceChange(answerSource)}>
            载入生成答案页的标程草稿
          </Button>
        )}
        {editable &&
          !running &&
          !referenceSource &&
          planSource?.trim() &&
          planSource !== answerSource && (
            <Button variant="outline" size="sm" onPress={() => onReferenceSourceChange(planSource)}>
              载入验题计划标程
            </Button>
          )}
        <SavedReference value={saved} />
      </div>
      <CodeBlockEditor
        key={languageId}
        mode="code"
        caption={codeMode === 'CORE' ? '函数或类 · 仅本次使用' : '完整程序 · 仅本次使用'}
        language={editorSyntax(languageId)}
        size="compact"
        value={referenceSource}
        readOnly={!editable || running}
        aria-label={`${languageName} ${referenceLabel}编辑器`}
        onChange={onReferenceSourceChange}
      />
    </section>
  );
}

const fields = [
  { key: 'cpuMs', label: 'CPU 时间', unit: 'ms' },
  { key: 'memoryMib', label: '内存', unit: 'MiB' },
  { key: 'clockMs', label: '墙钟时间', unit: 'ms' },
] as const;

export function ProblemLimitsPanel(props: Props) {
  const {
    problem,
    calibration,
    triggerRef,
    editable,
    blockedReason,
    dataNotice,
    limitIssue,
    onOpenTestData,
    onConfigure,
    onRevoke,
  } = props;
  const {
    language,
    kind,
    limits,
    languageLimits,
    isRunning,
    benchmark,
    baseLanguage,
    currentLimit,
  } = calibration;
  const [confirmation, setConfirmation] = useState<string>();
  const form = useRef<HTMLFormElement>(null);
  const base = kind === 'BASE';
  const baseChoices = problem.allowedLanguages.filter(({ id }) => canBeLimitBase(id));
  const choices = base
    ? baseChoices
    : problem.allowedLanguages.filter(({ id }) => id !== calibration.baseId || id === language.id);
  const changingBase =
    base &&
    ((!!calibration.baseRecordId && calibration.baseId !== language.id) ||
      currentLimit?.limitSource === 'OVERRIDE');
  const isPublic = problem.visibility === 'PUBLIC';
  const { previous, override } = calibration;
  const hasCurrent = !!currentLimit?.limitSource;
  const reviewValues = language.displayName + ' · ' + limitSummary(limits);
  const showingPrevious = previous && !calibration.draft;
  const submitted = benchmark ? !!calibration.resultMessage : calibration.unchanged;
  const impact = [
    changingBase ? '将改用' + language.displayName + '作为基准，重新推导其他语言的限制。' : '',
    base && currentLimit?.limitSource === 'OVERRIDE' ? '这门语言的单独设置会被替换。' : '',
    isPublic ? '保存后立即影响公开题的新提交，历史提交不变。' : '',
  ].join('');
  const reason = calibration.blockedReason(blockedReason);
  const sourceIssue = benchmark
    ? referenceSizeError(problem.codeMode, calibration.referenceSource)
    : undefined;
  const disabled = !editable || isRunning || !currentLimit || calibration.stale || !!dataNotice;
  const cannotSubmit =
    disabled ||
    !!reason ||
    !!sourceIssue ||
    !calibration.values ||
    (benchmark && !calibration.referenceSource.trim());
  const version = JSON.stringify([
    language.id,
    kind,
    problem.testData?.digest,
    currentLimit?.calibrationId,
    calibration.baseRecordId,
    previous,
    isPublic,
    benchmark,
    limits,
  ]);
  const success = benchmark ? !!calibration.resultMessage : calibration.saved;
  const error = benchmark ? (sourceIssue ?? calibration.errorMessage) : calibration.saveError;
  const referenceLabel = problem.codeMode === 'CORE' ? '参考核心代码' : '参考程序';
  const action = benchmark ? '运行' + referenceLabel + '标定' : base ? '保存限制' : '保存覆盖';
  function submit() {
    if (cannotSubmit || submitted || confirmation) return;
    if (impact) {
      setConfirmation(version);
      if (changingBase) calibration.retry();
    } else calibration.run();
  }
  function focusForm() {
    window.requestAnimationFrame(() => {
      form.current?.scrollIntoView({ block: 'start' });
      triggerRef.current?.focus({ preventScroll: true });
    });
  }
  function editLanguage(id: string) {
    const oldBase = languageLimits?.some(
      (row) => row.languageId === id && row.previous?.kind === 'BASE',
    );
    calibration.selectLanguage(
      id,
      id === calibration.baseId || (oldBase && canBeLimitBase(id)) ? 'BASE' : 'OVERRIDE',
    );
    focusForm();
  }
  return (
    <section
      onKeyDownCapture={(event) => {
        if (
          event.target instanceof Element &&
          form.current?.contains(event.target) &&
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === 's' &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && !benchmark) submit();
        }
      }}
      aria-label="运行限制"
      className="studio-panel grid min-w-0 gap-5 pb-8"
    >
      {dataNotice}
      {!problem.testData && !dataNotice && (
        <div className="bg-surface shadow-surface flex flex-wrap items-center gap-3 rounded-xl p-5">
          <h2 className="mr-auto text-sm font-medium">添加测试数据后即可设置运行限制</h2>
          <Button onPress={onOpenTestData}>去准备测试数据</Button>
        </div>
      )}
      {problem.testData && !calibration.readingLimits && !currentLimit ? (
        <div role="alert" className="flex items-center gap-3 text-sm">
          无法读取当前生效限制。
          <Button variant="outline" onPress={calibration.retry}>
            重试
          </Button>
        </div>
      ) : (
        <Form
          ref={form}
          aria-busy={calibration.readingLimits}
          validationBehavior="aria"
          className="bg-surface text-surface-foreground shadow-surface @container/limits grid min-w-0 scroll-mt-[calc(var(--studio-header-height)+1rem)] gap-4 rounded-xl p-4 sm:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={typographyVariants({ type: 'h6' }).base({ class: 'mr-auto' })}>
              {base ? '基准限制' : '单独设置'}
            </h2>
            {currentLimit && !base && baseChoices.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                isDisabled={isRunning}
                onPress={() => calibration.selectLanguage(baseLanguage.id, 'BASE')}
              >
                返回基准
              </Button>
            )}
            {currentLimit && editable && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                isDisabled={isRunning}
                onPress={() => calibration.switchMode(!benchmark)}
              >
                {benchmark ? <ArrowLeft aria-hidden /> : <Play aria-hidden />}
                {benchmark ? '手动设置' : '用标程标定'}
              </Button>
            )}
          </div>
          <div className="grid min-w-0 gap-1 text-sm tabular-nums" aria-live="polite">
            {hasCurrent && (
              <p className="text-balance wrap-anywhere">
                <span className="text-muted">当前生效 · </span>
                {language.displayName} · {limitSummary(limitFields(currentLimit))}
              </p>
            )}
            {calibration.readingLimits ? (
              <span className="text-muted flex items-center gap-2">
                <Spinner size="sm" color="current" />
                正在读取运行限制…
              </span>
            ) : previous ? (
              <p className="text-warning-soft-foreground text-balance wrap-anywhere">
                {showingPrevious ? '已填入上次' : '上次'}
                {previous.kind === 'BASE' ? '基准' : '单独设置'}
                {previous.method === 'BENCHMARK' ? '（标程标定）' : '（手动）'}
                {showingPrevious ? '' : ' · ' + limitSummary(limitFields(previous))}
                {' · 已失效'}
              </p>
            ) : (
              !hasCurrent && !calibration.draft && <p className="text-muted">初始建议 · 尚未生效</p>
            )}
          </div>
          <div className="grid min-w-0 items-start gap-3 @xs/limits:grid-cols-2 @2xl/limits:grid-cols-4">
            <SelectField
              label={base ? '基准语言' : '覆盖语言'}
              triggerRef={triggerRef}
              searchKeys
              searchLabel="搜索语言"
              value={language.id}
              items={choices.map(({ id, displayName }) => ({ value: id, label: displayName }))}
              disabled={!currentLimit || isRunning || !editable}
              onValueChange={(id) => calibration.selectLanguage(id, kind)}
            />
            {fields.map(({ key, label, unit }) => (
              <TextField
                key={key}
                className="min-w-0"
                fullWidth
                inputMode="decimal"
                isDisabled={disabled}
                value={calibration.readingLimits && !calibration.draft ? '' : limits[key]}
                onChange={(value) => calibration.setLimits({ ...limits, [key]: value })}
                isInvalid={!!calibration.errors[key]}
                validationBehavior="aria"
              >
                <Label>{label}</Label>
                <InputGroup>
                  <InputGroup.Input
                    className="tabular-nums"
                    maxLength={32}
                    placeholder={key === 'clockMs' && !calibration.readingLimits ? '自动' : ''}
                  />
                  <InputGroup.Suffix className="text-muted">{unit}</InputGroup.Suffix>
                </InputGroup>
                <FieldError>{calibration.errors[key]}</FieldError>
              </TextField>
            ))}
          </div>
          {currentLimit && benchmark && <BenchmarkSource {...props} />}
          {currentLimit && benchmark && calibration.result && (
            <CalibrationMeasurements result={calibration.result} />
          )}
          {currentLimit && reason && !dataNotice && (
            <p role="status" className="text-muted text-sm">
              {reason}
            </p>
          )}
          {hasCurrent &&
            limitIssue &&
            !dataNotice &&
            !calibration.draft &&
            !calibration.stale &&
            !error &&
            !success && (
              <p role="status" className="text-warning-soft-foreground text-sm">
                {limitIssue}
              </p>
            )}
          {calibration.stale ? (
            <p role="alert" className="text-warning-soft-foreground text-sm">
              {error ?? '测试数据或限制已更新，草稿未生效。请重新载入最新值。'}
            </p>
          ) : (
            error && (
              <p role="alert" className="text-danger-soft-foreground text-sm">
                {error}
              </p>
            )
          )}
          {currentLimit && editable && (!submitted || success) && (
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              {success && !dataNotice ? (
                <span
                  role="status"
                  className="text-success-soft-foreground mr-auto flex items-center gap-2 text-sm"
                >
                  <Check className="size-4 shrink-0" aria-hidden />
                  {benchmark ? calibration.resultMessage : '运行限制已保存'}
                </span>
              ) : (
                base &&
                problem.allowedLanguages.length > 1 &&
                !previous &&
                !reason &&
                !dataNotice && (
                  <span className="text-muted mr-auto text-sm">
                    其他语言自动推导，单独设置优先。
                  </span>
                )
              )}
              {calibration.draft && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  isDisabled={isRunning}
                  onPress={() => {
                    if (calibration.draft) calibration.discard(calibration.draft);
                  }}
                >
                  {calibration.stale ? '放弃草稿并重新载入' : '放弃草稿'}
                </Button>
              )}
              {!submitted && (
                <Button
                  type="submit"
                  variant={cannotSubmit ? 'outline' : 'primary'}
                  isDisabled={cannotSubmit}
                  isPending={isRunning && !calibration.override.pending}
                >
                  {isRunning && !calibration.override.pending ? (
                    <>
                      <Spinner size="sm" color="current" />
                      {benchmark ? '正在标定…' : '正在保存…'}
                    </>
                  ) : (
                    action
                  )}
                </Button>
              )}
            </div>
          )}
        </Form>
      )}
      {calibration.drafts
        .filter((item) => item !== calibration.draft || !currentLimit)
        .map((item) => (
          <div
            key={item.languageId + item.kind}
            className="flex flex-wrap items-center gap-2 text-sm"
          >
            {displayName(problem, item.languageId)} · {item.kind === 'BASE' ? '基准' : '单独设置'}
            草稿
            {problem.allowedLanguages.some(({ id }) => id === item.languageId) && (
              <Button
                size="sm"
                variant="outline"
                isDisabled={isRunning}
                onPress={() => {
                  calibration.selectLanguage(item.languageId, item.kind);
                  focusForm();
                }}
              >
                继续编辑
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              isDisabled={isRunning}
              onPress={() => calibration.discard(item)}
            >
              放弃草稿
            </Button>
          </div>
        ))}
      {problem.testData && languageLimits && (
        <section className="min-w-0 px-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <h2
              className={typographyVariants({ type: 'body-sm', weight: 'semibold' }).base({
                class: 'mr-auto',
              })}
            >
              已配置 {problem.allowedLanguages.length} 门
              {props.readyCount !== undefined && ` · 可作答 ${props.readyCount} 门`}
            </h2>
            {editable && !blockedReason && !isRunning && problem.codeMode === 'ACM' && (
              <AddLanguages {...props} />
            )}
            {editable && (
              <Button variant="ghost" size="sm" onPress={onConfigure}>
                管理语言
              </Button>
            )}
          </div>
          <EffectiveLimits
            revoked={override.revoked}
            limits={languageLimits}
            languages={problem.allowedLanguages}
            onEdit={editable && !isRunning ? editLanguage : undefined}
            onRevoke={onRevoke}
          />
        </section>
      )}
      {confirmation && (
        <ConfirmationDialog
          open
          title={changingBase ? '更换基准语言？' : '更新公开题的运行限制？'}
          description={
            version === confirmation
              ? reviewValues + '。' + impact
              : '限制已变化，请关闭并核对最新值。'
          }
          confirmLabel={action}
          confirmDisabled={cannotSubmit || calibration.fetching || version !== confirmation}
          onOpenChange={(open) => {
            if (!open) setConfirmation(undefined);
          }}
          onConfirm={calibration.run}
        />
      )}
    </section>
  );
}
