import { Button, Disclosure, Typography } from '@heroui/react';

import { CopyButton } from '@/components/copy-button';

export const labels = new Map(
  Object.entries({
    codeMode: '代码模式',
    languageId: '语言',
    id: '编号',
    runId: '任务编号',
    objective: '目标',
    status: '状态',
    parentId: '上级任务',
    steps: '模型调用次数',
    inputTokens: '输入 Token',
    outputTokens: '输出 Token',
    createdAt: '创建时间',
    updatedAt: '更新时间',
    fingerprint: '驱动与评测条件摘要',
    verificationDigest: '验证程序与数据摘要',
    verificationRun: '验证报告编号',
    languageDigest: '语言配置指纹',
    effectiveLimits: '当前生效限制',
    problemId: '题目编号',
    actionId: '原操作编号',
    fields: '变更字段',
    jobId: '构建任务',
    rowVersion: '题目版本',
    attempt: '构建次数',
    testDataDigest: '数据指纹',
    configuration: '配置指纹',
    calibrationId: '限制记录',
    currentCount: '当前测试点',
    candidateCount: '候选测试点',
    verified: '独立验题',
    buildDigest: '构建内容指纹',
    mode: '操作模式',
    instruction: '任务',
    dueAt: '执行时间',
    source: '代码',
    text: '内容',
    expectedOutput: '期望输出',
    input: '输入',
    draft: '题目内容',
    request: '标定参数',
    slug: '题目标识',
    title: '题名',
    difficulty: '难度',
    statementMarkdown: '题目描述',
    inputDescriptionMarkdown: '输入说明',
    outputDescriptionMarkdown: '输出说明',
    constraintsMarkdown: '数据范围',
    hintMarkdown: '提示',
    tags: '标签',
    samples: '样例',
    starterCode: '初始代码',
    judgeTemplate: '评测驱动',
    limits: '运行限制',
    cases: '测试点',
    referenceSource: '标程',
    generatorSource: '生成器',
    validatorSource: '校验器',
    oracleSource: '独立解法',
    answerLanguageId: '答案语言',
    languages: '语言配置',
    targets: '目标语言',
    baseline: '确认版本',
    cpuNs: 'CPU 时间（ns）',
    clockNs: '墙钟时间（ns）',
    memoryBytes: '内存（字节）',
    kind: '限制类型',
  }),
);
export const modes = new Map(
  Object.entries({
    APPEND: '追加',
    REPLACE: '整套替换',
    UPDATE_OUTPUTS: '只更新同名测试点的输出',
    ANSWERS_ONLY: '只生成答案',
    GENERATE_CASES: '程序生成测试数据',
  }),
);

export function parseObject(value: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    return;
  }
}
function dataText(value: unknown) {
  if (value === null || value === undefined) return '未设置';
  if (typeof value === 'string' && value.trim()) return value;
  return JSON.stringify(value, null, 2);
}
export function Program({ title, source }: { title: string; source: string }) {
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex items-center justify-between">
        <Typography type="h6" className="min-w-0 wrap-anywhere">
          {title}
        </Typography>
        <CopyButton label={`复制${title}`} value={source} compact />
      </div>
      <pre
        aria-label={title + '源码'}
        className="bg-surface-secondary max-h-64 min-w-0 scrollbar-thin overflow-auto rounded-lg p-3 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap"
      >
        {source}
      </pre>
    </div>
  );
}

export function TextBlock({ text }: { text: string }) {
  return (
    <pre className="bg-default text-default-foreground min-w-0 overflow-auto rounded-xl p-3 text-sm leading-6 wrap-anywhere whitespace-pre-wrap">
      {text}
    </pre>
  );
}

export function DataVersions({ values }: { values: Record<string, unknown> }) {
  return (
    <Disclosure>
      <Disclosure.Heading>
        <Button slot="trigger" variant="ghost" className="w-full justify-between">
          {values.rowVersion === undefined ? '题目编号与数据指纹' : '题目版本与数据指纹'}
          <Disclosure.Indicator />
        </Button>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body>
          <Fields values={values} />
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}

export function Fields({
  values,
  build = false,
  nested = false,
}: {
  values: Record<string, unknown>;
  build?: boolean;
  nested?: boolean;
}) {
  return (
    <dl className="grid min-w-0 gap-3">
      {Object.entries(values).map(([name, value]) => {
        const group =
          name === 'baseline' && value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : !nested &&
                typeof value === 'string' &&
                (['draft', 'request'].includes(name) || (build && name === 'input'))
              ? parseObject(value)
              : undefined;
        const text =
          name === 'mode' && typeof value === 'string'
            ? (modes.get(value) ?? value)
            : name === 'verified' && typeof value === 'boolean'
              ? value
                ? '已通过'
                : '未验证'
              : dataText(value);
        return (
          <div key={name} className="grid min-w-0 gap-1">
            <dt className="text-muted text-sm wrap-anywhere">
              {build && name === 'input' ? '构建参数' : (labels.get(name) ?? name)}
            </dt>
            <dd className="min-w-0">
              {group ? (
                <div className="border-separator border-l-2 pl-3">
                  <Fields nested values={group} />
                </div>
              ) : text.includes('\n') || text.length > 100 ? (
                <TextBlock text={text} />
              ) : (
                <p className="text-sm wrap-anywhere whitespace-pre-wrap">{text}</p>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
