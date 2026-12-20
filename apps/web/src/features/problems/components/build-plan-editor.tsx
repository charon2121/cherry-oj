import {
  Button,
  Checkbox,
  Disclosure,
  Input,
  Spinner,
  Tabs,
  TextArea,
  Typography,
} from '@heroui/react';
import { useRef, useState } from 'react';

import { CodeBlockEditor } from '@/components/editors/code-block-editor';
import { FormField } from '@/components/form-field';
import { SelectField } from '@/components/select-field';
import { editorSyntax } from '@/features/languages/language';
import type { AdminProblem, LanguagePlan } from '@/generated/api';
import { authoringLimits } from '@/generated/authoring-limits';

import type { AuthoringPlan as BuildPlan } from '../api/authoring-api';
import { useSavedReference } from '../hooks/use-saved-reference';
import {
  newBuildLanguage,
  type PlanIssue,
  readPlan,
  sampleBuildIssue,
  toolLabels,
  validateBuildPlan,
} from '../lib/build-plan';
import { AuthoringLimits } from './authoring-limits';
import { ConfirmationDialog } from './problem-workbench-dialogs';
import { SavedReference } from './saved-reference';

type Panel = 'tools' | 'cases' | 'languages' | 'json';
type Case = BuildPlan['cases'][number];

function replaceAt<T>(items: T[], index: number, value: T) {
  return items.map((item, i) => (i === index ? value : item));
}

type Props = {
  problem: AdminProblem;
  value: BuildPlan | string;
  dirty: boolean;
  disabled: boolean;
  transferBlocked: boolean;
  loading: boolean;
  onChange: (next: BuildPlan | string) => void;
  onReset: () => void;
  onBuild: (plan: BuildPlan) => void;
  onTransfer: () => void;
};

export function BuildPlanEditor({
  problem,
  value,
  dirty,
  disabled,
  transferBlocked,
  loading,
  onChange,
  onReset,
  onBuild,
  onTransfer,
}: Props) {
  const [panel, setPanel] = useState<Panel>(typeof value === 'string' ? 'json' : 'tools');
  const [caseIndex, setCaseIndex] = useState(0);
  const [languageIndex, setLanguageIndex] = useState(0);
  const [wrongIndex, setWrongIndex] = useState(0);
  const [issues, setIssues] = useState<PlanIssue[]>([]);
  const [destination, setDestination] = useState<'build' | 'materials'>('build');
  const [activeField, setActiveField] = useState('');
  const issueList = useRef<HTMLDivElement>(null);
  const error = issues.find((item) => item.field === activeField) ?? issues[0];
  const [remove, setRemove] = useState<'case' | 'language' | 'wrong' | 'plan'>();
  const root = useRef<HTMLDivElement>(null);
  const raw = typeof value === 'string';
  const plan = raw ? undefined : value;
  const current = plan?.cases[caseIndex];
  const sample = problem.samples.find((item) => item.ordinal === current?.sampleOrdinal);
  const blockedSample = problem.samples.find(sampleBuildIssue);
  const prerequisite = !problem.samples.length
    ? '完整验题需要至少一组已保存样例。'
    : problem.samples.length > authoringLimits.buildCases
      ? `完整验题最多支持 ${authoringLimits.buildCases} 组样例。`
      : blockedSample
        ? '样例 ' +
          blockedSample.ordinal +
          ' ' +
          sampleBuildIssue(blockedSample) +
          '，无法用于完整验题。'
        : undefined;
  const language = plan?.languages[languageIndex];
  const saved = useSavedReference(
    problem,
    language?.languageId ?? '',
    !disabled && panel === 'languages' && language && !language.referenceSource
      ? (referenceSource) => changeLanguage({ ...language, referenceSource })
      : false,
  );
  const wrong = language?.wrongSolutions[wrongIndex];
  const nameOf = (id: string) =>
    problem.allowedLanguages.find((item) => item.id === id)?.displayName ?? id;
  const languageOptions =
    plan?.languages.map(({ languageId }) => ({ value: languageId, label: nameOf(languageId) })) ??
    [];
  const available = problem.allowedLanguages.filter(
    ({ id }) => !languageOptions.some((item) => item.value === id),
  );
  function update(next: BuildPlan | string) {
    if (issues.length)
      setIssues(typeof next === 'string' ? [] : validateBuildPlan(next, problem, destination));
    onChange(next);
  }
  function changeCase(next: Case) {
    if (plan) update({ ...plan, cases: replaceAt(plan.cases, caseIndex, next) });
  }
  function changeLanguage(next: LanguagePlan) {
    if (plan) update({ ...plan, languages: replaceAt(plan.languages, languageIndex, next) });
  }
  function selectLanguage(index: number) {
    setLanguageIndex(index);
    setWrongIndex(0);
  }
  function showError(issue: PlanIssue) {
    setActiveField(issue.field);
    if (issue.field === 'json') setIssues([issue]);
    const [group, index, , position] = issue.field.split('.');
    if (group === 'cases') {
      setPanel('cases');
      setCaseIndex(Number(index ?? 0));
    } else if (group === 'languages' || group === 'answerLanguageId') {
      setPanel('languages');
      setLanguageIndex(Number(index ?? 0));
      setWrongIndex(
        group === 'languages' && issue.field.includes('.wrongSolutions.')
          ? Number(position ?? 0)
          : 0,
      );
    } else setPanel(group === 'json' ? 'json' : 'tools');
    window.requestAnimationFrame(() => {
      const field = root.current?.querySelector<HTMLElement>(`[data-plan-field="${issue.field}"]`);
      const target =
        field?.querySelector<HTMLElement>(
          'input,textarea,[role="textbox"],[role="combobox"],button:not([aria-label])',
        ) ?? field;
      target?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: 'center' });
    });
  }
  function switchPanel(next: Panel) {
    if (raw && next !== 'json') {
      const result = readPlan(value);
      if (result.issue) {
        showError(result.issue);
        return;
      }
      update(result.data);
      setCaseIndex(0);
      selectLanguage(0);
    }
    setPanel(next);
  }
  function submit(destination: 'materials' | 'build') {
    if (saved.loading) return;
    const result = raw ? readPlan(value) : { data: value };
    if (result.issue) {
      showError(result.issue);
      return;
    }
    const findings = validateBuildPlan(result.data, problem, destination);
    setDestination(destination);
    setIssues(findings);
    const issue = findings[0];
    if (issue) {
      if (raw) {
        onChange(result.data);
      }
      showError(issue);
      return;
    }
    if (destination === 'materials') onTransfer();
    else onBuild(result.data);
  }
  function confirmRemove() {
    if (remove === 'plan') {
      setIssues([]);
      onReset();
      setPanel('tools');
      setCaseIndex(0);
      selectLanguage(0);
    } else if (plan && remove === 'case') {
      update({ ...plan, cases: plan.cases.filter((_, i) => i !== caseIndex) });
      setCaseIndex(0);
    } else if (plan && remove === 'language') {
      const languages = plan.languages.filter((_, i) => i !== languageIndex);
      update({
        ...plan,
        languages,
        answerLanguageId:
          plan.answerLanguageId === language?.languageId
            ? (languages[0]?.languageId ?? '')
            : plan.answerLanguageId,
      });
      selectLanguage(0);
    } else if (language && remove === 'wrong') {
      changeLanguage({
        ...language,
        wrongSolutions: language.wrongSolutions.filter((_, i) => i !== wrongIndex),
      });
      setWrongIndex(0);
    }
    setRemove(undefined);
    return Promise.resolve();
  }
  const casePath = `cases.${caseIndex}.`;
  const langPath = `languages.${languageIndex}.`;
  const wrongPath = langPath + `wrongSolutions.${wrongIndex}.`;
  return (
    <div ref={root} className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          variant="secondary"
          selectedKey={panel}
          onSelectionChange={(next: unknown) => {
            if (next === 'tools' || next === 'cases' || next === 'languages' || next === 'json')
              switchPanel(next);
          }}
          className="min-w-0"
        >
          <Tabs.ListContainer className="max-w-full shrink-0">
            <Tabs.List aria-label="构建计划编辑">
              <Tabs.Tab id="tools" className="w-auto">
                工具程序
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="cases" className="w-auto">
                测试点
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="languages" className="w-auto">
                语言与标程
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="json" className="w-auto">
                高级 JSON
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
        {dirty && (
          <Button variant="ghost" onPress={() => setRemove('plan')}>
            放弃本次计划
          </Button>
        )}
      </div>
      <Typography type="body-sm" color="muted">
        本次计划仅在当前页面保留。需要复用时，请保存到出题材料。
      </Typography>
      {prerequisite && (
        <p role="status" className="text-warning-soft-foreground text-sm">
          {prerequisite}请先调整题面，或从“准备测试数据”手填、导入 ZIP 或用标程生成答案。
        </p>
      )}
      {issues.length > 1 && (
        <div
          ref={issueList}
          tabIndex={-1}
          role="group"
          aria-label="构建计划问题"
          className="border-border grid max-h-40 min-w-0 grid-cols-1 justify-items-start overflow-y-auto rounded-md border p-1"
        >
          {issues.map((issue) => (
            <Button
              key={issue.field}
              variant="ghost"
              fullWidth
              size="sm"
              className="text-danger-soft-foreground h-auto justify-start py-1 text-left whitespace-normal"
              onPress={() => showError(issue)}
            >
              {issue.message}
            </Button>
          ))}
        </div>
      )}
      {panel === 'json' && (
        <div className="min-w-0" data-plan-field="json">
          <CodeBlockEditor
            mode="code"
            caption="JSON · 时间 ns / 内存 B"
            aria-label="本次构建计划 JSON"
            value={raw ? value : JSON.stringify(value, null, 2)}
            onChange={update}
            size="compact"
          />
        </div>
      )}
      {panel === 'tools' && plan && (
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <Disclosure>
            <Disclosure.Heading level={3}>
              <Button
                slot="trigger"
                variant="ghost"
                size="sm"
                className="text-start whitespace-normal"
              >
                工具程序要求 · C++ 完整程序
                <Disclosure.Indicator />
              </Button>
            </Disclosure.Heading>
            <Disclosure.Content>
              <Disclosure.Body>
                <Typography type="body-sm">
                  生成器读取各测试点参数并生成输入，校验器检查输入。标程计算答案，独立核对解复核答案。
                </Typography>
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
          {(Object.keys(toolLabels) as (keyof typeof toolLabels)[]).map((field) => (
            <div key={field} data-plan-field={field}>
              <CodeBlockEditor
                mode="code"
                size="compact"
                language="cpp"
                caption={toolLabels[field]}
                aria-label={toolLabels[field]}
                value={plan[field]}
                onChange={(source) => update({ ...plan, [field]: source })}
              />
            </div>
          ))}
        </div>
      )}
      {panel === 'cases' && plan && (
        <div className="grid min-w-0 grid-cols-1 gap-3" data-plan-field="cases" tabIndex={-1}>
          <div className="flex flex-wrap items-end gap-2">
            {current && (
              <SelectField
                className="min-w-0 basis-full sm:flex-1"
                label="编辑测试点"
                searchLabel="搜索测试点"
                value={String(caseIndex)}
                items={plan.cases.map((item, i) => ({
                  value: String(i),
                  label: `${i + 1} · ${item.name || '未命名'}`,
                }))}
                onValueChange={(index) => setCaseIndex(Number(index))}
              />
            )}
            <Button
              variant="outline"
              isDisabled={plan.cases.length >= authoringLimits.buildCases}
              onPress={() => {
                const cases = [...plan.cases, { name: '', generatorInput: '', oracle: true }];
                update({ ...plan, cases });
                setCaseIndex(cases.length - 1);
              }}
              size="lg"
            >
              添加测试点
            </Button>
            {current && (
              <Button variant="ghost" onPress={() => setRemove('case')} size="lg">
                删除测试点
              </Button>
            )}
          </div>
          <Typography type="body-sm" color="muted">
            最多 {authoringLimits.buildCases}{' '}
            个测试点。每组公开样例须各绑定一次，至少一个测试点使用独立核对解。
          </Typography>
          {current && (
            <>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField data-plan-field={casePath + 'name'} label="测试点名称" required>
                  <Input
                    value={current.name}
                    onChange={(e) => changeCase({ ...current, name: e.target.value })}
                  />
                </FormField>
                <div data-plan-field={casePath + 'sampleOrdinal'}>
                  <SelectField
                    label="关联样例"
                    searchLabel="搜索样例"
                    value={String(current.sampleOrdinal ?? 'none')}
                    items={[
                      { value: 'none', label: '不关联' },
                      ...problem.samples.map(({ ordinal }) => ({
                        value: String(ordinal),
                        label: `样例 ${ordinal}`,
                      })),
                    ]}
                    onValueChange={(id) => {
                      const next = { ...current };
                      if (id === 'none') delete next.sampleOrdinal;
                      else next.sampleOrdinal = Number(id);
                      changeCase(next);
                    }}
                  />
                </div>
              </div>
              {sample && (
                <Disclosure className="min-w-0">
                  <Disclosure.Heading level={3}>
                    <Button
                      slot="trigger"
                      variant="ghost"
                      size="sm"
                      className="text-start whitespace-normal"
                    >
                      查看样例 {sample.ordinal} 的原始输入和输出
                      <Disclosure.Indicator />
                    </Button>
                  </Disclosure.Heading>
                  <Disclosure.Content>
                    <Disclosure.Body>
                      <Typography type="body-sm" className="mb-2">
                        {current.expectedOutput === undefined
                          ? '未另填预期输出，将核对样例输出。'
                          : current.expectedOutput === sample.output
                            ? '预期输出与样例一致。'
                            : '预期输出与样例不同，请修正后再验题。'}
                      </Typography>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {[sample.input, sample.output].map((text, i) => (
                          <pre
                            key={i === 0 ? 'input' : 'output'}
                            className="bg-surface-secondary max-h-32 overflow-auto rounded-lg p-2"
                          >
                            {i === 0 ? '输入' : '输出'}
                            {'\n'}
                            {text || '（空）'}
                          </pre>
                        ))}
                      </div>
                    </Disclosure.Body>
                  </Disclosure.Content>
                </Disclosure>
              )}
              <FormField
                data-plan-field={casePath + 'generatorInput'}
                label="传给生成器的参数"
                description="生成器输出的内容才是测试输入，关联样例时必须与样例输入完全一致。"
              >
                <TextArea
                  value={current.generatorInput}
                  onChange={(e) => changeCase({ ...current, generatorInput: e.target.value })}
                />
              </FormField>
              <Checkbox
                data-plan-field={casePath + 'oracle'}
                isSelected={current.oracle}
                onChange={(next) => changeCase({ ...current, oracle: next })}
              >
                <Checkbox.Content className="gap-2 text-sm">
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  使用独立核对解
                </Checkbox.Content>
              </Checkbox>
              <FormField
                data-plan-field={casePath + 'expectedOutput'}
                label="预期输出"
                description="留空时使用关联样例或独立核对解。"
              >
                <TextArea
                  value={current.expectedOutput ?? ''}
                  onChange={(e) => {
                    const next = { ...current };
                    if (e.target.value === '') delete next.expectedOutput;
                    else next.expectedOutput = e.target.value;
                    changeCase(next);
                  }}
                />
              </FormField>
            </>
          )}
        </div>
      )}
      {panel === 'languages' && plan && language && (
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
            <div data-plan-field={langPath + 'languageId'}>
              <SelectField
                label="验题语言"
                searchLabel="搜索语言"
                searchKeys
                value={String(languageIndex)}
                items={languageOptions.map(({ label }, i) => ({ value: String(i), label }))}
                onValueChange={(id) => selectLanguage(Number(id))}
              />
            </div>
            <div data-plan-field="answerLanguageId">
              <SelectField
                label="生成答案的语言"
                searchLabel="搜索语言"
                searchKeys
                value={plan.answerLanguageId}
                items={languageOptions}
                onValueChange={(answerLanguageId) => update({ ...plan, answerLanguageId })}
              />
            </div>
            <SelectField
              label="添加验题语言"
              searchLabel="搜索语言"
              searchKeys
              placeholder={`最多 ${authoringLimits.buildLanguages} 门`}
              value=""
              disabled={
                !available.length || plan.languages.length >= authoringLimits.buildLanguages
              }
              items={available.map((item) => ({ value: item.id, label: item.displayName }))}
              onValueChange={(id) => {
                update({
                  ...plan,
                  languages: [...plan.languages, newBuildLanguage(id, plan.cases[0]?.name ?? '')],
                });
                selectLanguage(plan.languages.length);
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Typography type="body-sm" className="text-default-foreground">
              {nameOf(language.languageId)} ·{' '}
              {problem.codeMode === 'CORE' ? '填写函数或类' : '填写完整程序'} · 以下限制仅用于验题
            </Typography>
            {plan.languages.length > 1 && (
              <Button variant="ghost" onPress={() => setRemove('language')}>
                移除本次验题语言
              </Button>
            )}
          </div>
          <AuthoringLimits
            prefix={langPath}
            limits={language.limits}
            onChange={(limits) => changeLanguage({ ...language, limits })}
          />
          <SavedReference value={saved} />
          <div data-plan-field={langPath + 'referenceSource'}>
            <CodeBlockEditor
              key={language.languageId}
              mode="code"
              size="compact"
              language={editorSyntax(language.languageId)}
              caption="标准解答 · 本次验题"
              aria-label={nameOf(language.languageId) + ' 参考解法'}
              value={language.referenceSource}
              onChange={(referenceSource) => changeLanguage({ ...language, referenceSource })}
            />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <SelectField
              className="min-w-0 basis-full sm:flex-1"
              label="错误解法（每门语言至少一份）"
              searchLabel="搜索错误解法"
              value={String(wrongIndex)}
              items={language.wrongSolutions.map((_, i) => ({
                value: String(i),
                label: `错误解法 ${i + 1}`,
              }))}
              onValueChange={(index) => setWrongIndex(Number(index))}
            />
            <Button
              variant="outline"
              isDisabled={language.wrongSolutions.length >= authoringLimits.wrongSolutions}
              onPress={() => {
                changeLanguage({
                  ...language,
                  wrongSolutions: [
                    ...language.wrongSolutions,
                    { source: '', witnessCaseName: plan.cases[0]?.name ?? '' },
                  ],
                });
                setWrongIndex(language.wrongSolutions.length);
              }}
              size="lg"
            >
              添加错误解法
            </Button>
            {language.wrongSolutions.length > 1 && (
              <Button variant="ghost" onPress={() => setRemove('wrong')} size="lg">
                移除错误解法
              </Button>
            )}
          </div>
          {wrong && (
            <>
              <div data-plan-field={wrongPath + 'witnessCaseName'}>
                <SelectField
                  label="见证测试点"
                  searchLabel="搜索测试点"
                  description="选择能识别该错误解法的测试点。"
                  value={wrong.witnessCaseName}
                  items={Array.from(
                    new Set(plan.cases.map((item) => item.name).filter(Boolean)),
                    (name) => ({ value: name, label: name }),
                  )}
                  onValueChange={(witnessCaseName) =>
                    changeLanguage({
                      ...language,
                      wrongSolutions: replaceAt(language.wrongSolutions, wrongIndex, {
                        ...wrong,
                        witnessCaseName,
                      }),
                    })
                  }
                />
              </div>
              <div data-plan-field={wrongPath + 'source'}>
                <CodeBlockEditor
                  key={language.languageId + '-' + wrongIndex}
                  mode="code"
                  size="compact"
                  language={editorSyntax(language.languageId)}
                  caption="错误解法源码"
                  aria-label={nameOf(language.languageId) + ' 错误解法源码'}
                  value={wrong.source}
                  onChange={(source) =>
                    changeLanguage({
                      ...language,
                      wrongSolutions: replaceAt(language.wrongSolutions, wrongIndex, {
                        ...wrong,
                        source,
                      }),
                    })
                  }
                />
              </div>
            </>
          )}
        </div>
      )}
      <div className="bg-overlay border-border sticky bottom-0 z-10 grid min-w-0 grid-cols-1 gap-2 border-t py-3">
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-1">
            <p className="text-danger-soft-foreground text-sm" role="alert">
              {error.message}
            </p>
            {issues.length > 1 && (
              <Button
                variant="ghost"
                className="text-accent-soft-foreground"
                onPress={() => {
                  issueList.current?.focus({ preventScroll: true });
                  issueList.current?.scrollIntoView({ block: 'center' });
                }}
              >
                查看 {issues.length} 项问题
              </Button>
            )}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            isDisabled={transferBlocked || loading || !dirty || saved.loading}
            onPress={() => submit('materials')}
            size="lg"
          >
            转到出题材料
          </Button>
          <Button
            isDisabled={disabled || !!prerequisite || saved.loading}
            isPending={loading}
            onPress={() => submit('build')}
            size="lg"
          >
            {loading && <Spinner size="sm" color="current" />}
            生成并验题
          </Button>
        </div>
      </div>
      <ConfirmationDialog
        open={remove !== undefined}
        onOpenChange={(open) => {
          if (!open) setRemove(undefined);
        }}
        title={remove === 'plan' ? '放弃本次构建计划？' : '移除所选内容？'}
        description={
          remove === 'plan'
            ? '当前临时计划会恢复为题目模板，已保存的出题材料不受影响。'
            : '这项修改只影响本次计划。请重新核对关联的样例、见证点和答案语言。'
        }
        confirmLabel={remove === 'plan' ? '放弃计划' : '确认移除'}
        loading={false}
        onConfirm={confirmRemove}
      />
    </div>
  );
}
