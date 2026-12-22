import { Button, Label, Modal, Radio, RadioGroup, Spinner, Typography } from '@heroui/react';
import { useMutation } from '@tanstack/react-query';
import { GitCompareArrows, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';

import type { AdminProblem } from '@/generated/api';
import { apiErrorMessage } from '@/lib/api/api-error-message';

import { getAdminProblem } from '../api/problems-api';
import {
  compareStatement,
  type StatementChoices,
  type StatementField,
} from '../lib/statement-merge';
import { sectionLabels } from '../lib/statement-sections';
import { difficultyLabel } from './difficulty-icon';
import {
  toFormValues,
  type useProblemWorkbenchSave,
  type WorkbenchValues,
} from './use-problem-workbench-save';

const labels: Record<StatementField, string> = {
  ...sectionLabels,
  title: '题目标题',
  difficulty: '难度',
  tags: '标签',
  samples: '全部样例',
};

function describeField(values: WorkbenchValues, field: StatementField) {
  if (field === 'difficulty') return difficultyLabel(values.difficulty);
  if (field === 'tags') return values.tags.join('、');
  if (field === 'samples')
    return values.samples
      .map((s, i) =>
        [
          '样例 ' + (i + 1),
          '输入 ' + JSON.stringify(s.input),
          '输出 ' + JSON.stringify(s.output),
          '解释 ' + JSON.stringify(s.explanationMarkdown),
        ].join('\n'),
      )
      .join('\n\n');
  return values[field] ?? '（未设置）';
}

type Comparison = ReturnType<typeof useProblemWorkbenchSave>['comparison'];

export function StatementConflictDialog(props: Comparison) {
  // 比较和取消都不改变编辑基线。对比期间若有更新，需要重新读取再选择。
  const read = useMutation({
    gcTime: 0,
    networkMode: 'always',
    mutationFn: () => getAdminProblem(props.problem.id),
  });
  return (
    <Modal onOpenChange={(open) => (open ? read.mutate() : read.reset())}>
      <Button variant="secondary">
        <GitCompareArrows aria-hidden />
        对比修改
      </Button>
      <Modal.Backdrop>
        <Modal.Container size="lg">
          <Modal.Dialog className="gap-4 max-sm:p-4 sm:max-w-3xl">
            <Modal.CloseTrigger aria-label="关闭" />
            <Modal.Header className="pr-7">
              <Modal.Heading>
                {props.languagesDirty ? '核对最新版本' : '对比题面修改'}
              </Modal.Heading>
            </Modal.Header>
            {read.data && read.data.rowVersion >= props.latestKnownVersion ? (
              <ComparisonFields {...props} latest={read.data} />
            ) : read.isError || read.data ? (
              <Modal.Body className="grid justify-items-start gap-3">
                <p role="alert">
                  {read.isError
                    ? apiErrorMessage(read.error, '无法读取最新题面，本地内容仍保留。')
                    : '题目又有更新，请重新读取后核对。本地内容仍保留。'}
                </p>
                <Button variant="outline" onPress={() => read.mutate()}>
                  <RotateCcw aria-hidden />
                  重新读取
                </Button>
              </Modal.Body>
            ) : (
              <Modal.Body>
                <Spinner size="sm" aria-label="正在读取最新题面" />
              </Modal.Body>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

function ComparisonFields({
  base,
  local,
  problem,
  latest,
  languagesDirty,
  onApply,
}: Comparison & { latest: AdminProblem }) {
  const remote = useMemo(() => toFormValues(latest), [latest]);
  const differences = useMemo(() => compareStatement(base, local, remote), [base, local, remote]);
  const [choices, setChoices] = useState<StatementChoices>({});
  const keepLocal = new Set<StatementField>();
  let unresolved = 0;
  let discard = 0;
  let overwrite = 0;
  for (const { field, preferred, localChanged } of differences) {
    const choice = choices[field] ?? preferred;
    if (!choice) unresolved++;
    else if (choice === 'local') {
      keepLocal.add(field);
      if (preferred !== 'local') overwrite++;
    } else if (localChanged) discard++;
  }

  const blocked =
    latest.status !== 'ACTIVE'
      ? '题目已归档，无法合并。请保留本地副本。'
      : languagesDirty &&
          JSON.stringify(latest.allowedLanguages) !== JSON.stringify(problem.allowedLanguages)
        ? '语言配置也有冲突。请先复制本地代码，恢复语言配置后再合并题面。'
        : undefined;
  const autosave = latest.visibility === 'PRIVATE';
  return (
    <>
      <Modal.Body className="grid min-w-0 gap-5">
        {blocked && (
          <p role="alert" className="text-warning-soft-foreground text-sm">
            {blocked}
          </p>
        )}
        {!blocked && !differences.length && (
          <Typography type="body-sm">
            {languagesDirty ? '服务端的题面和语言配置未变。' : '题面内容一致，可以同步到最新版本。'}
          </Typography>
        )}
        {differences.map(({ field, preferred }) => (
          <RadioGroup
            key={field}
            aria-label={labels[field]}
            className="grid min-w-0 gap-2 sm:grid-cols-2"
            value={choices[field] ?? preferred ?? ''}
            isDisabled={!!blocked}
            onChange={(choice) => {
              if (choice === 'local' || choice === 'remote')
                setChoices((current) => ({ ...current, [field]: choice }));
            }}
          >
            <Label className="col-span-full flex items-center gap-2 font-medium">
              {labels[field]}
              {!preferred && !choices[field] && (
                <span className="text-warning-soft-foreground text-sm font-normal">
                  两边都修改了，请选择
                </span>
              )}
            </Label>
            {(['local', 'remote'] as const).map((side) => (
              <Radio
                key={side}
                value={side}
                className="border-border data-selected:border-accent data-selected:bg-accent-soft hover:border-foreground/30 rounded-field min-w-0 border transition-colors"
              >
                <Radio.Content className="grid min-w-0 flex-1 cursor-pointer grid-cols-[auto_minmax(0,1fr)] content-start items-center gap-2 p-3">
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <Label>{side === 'local' ? '保留本地' : '使用服务端'}</Label>
                  <span className="col-span-full max-h-44 min-w-0 overflow-auto text-sm font-normal [overflow-wrap:anywhere] whitespace-pre-wrap">
                    {describeField(side === 'local' ? local : remote, field) || '（空）'}
                  </span>
                </Radio.Content>
              </Radio>
            ))}
          </RadioGroup>
        ))}
      </Modal.Body>
      <Modal.Footer className="flex flex-wrap items-center gap-2">
        {!blocked && !unresolved && (keepLocal.size > 0 || languagesDirty) && (
          <p className="text-muted w-full text-sm" role="status">
            {overwrite > 0 && '保存将覆盖 ' + overwrite + ' 项服务端修改。'}
            {languagesDirty && '将保留本地语言草稿。'}
            {autosave ? '同步后按私有题自动保存。' : '同步后需手动保存，修改才会生效。'}
          </p>
        )}
        <Button slot="close" variant="outline">
          取消
        </Button>
        <Button
          slot="close"
          isDisabled={!!blocked || !!unresolved}
          variant={discard ? 'danger' : 'primary'}
          onPress={() => onApply(latest, keepLocal)}
        >
          {discard
            ? '放弃 ' + discard + ' 项本地修改并应用'
            : keepLocal.size
              ? '合并到题面'
              : '同步最新版本'}
        </Button>
      </Modal.Footer>
    </>
  );
}
