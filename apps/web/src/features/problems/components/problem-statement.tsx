import { Button, cn, Popover, Typography, typographyVariants } from '@heroui/react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

import { CopyButton } from '@/components/copy-button';
import type { ProblemDetail, ProblemSummary } from '@/generated/api';

import { codeModeLabels } from '../lib/code-mode';
import { DifficultyBadge } from './difficulty-icon';
import { SafeMarkdown } from './safe-markdown';

export type StatementContent = Pick<
  ProblemDetail,
  | 'title'
  | 'difficulty'
  | 'codeMode'
  | 'tags'
  | 'statementMarkdown'
  | 'inputDescriptionMarkdown'
  | 'outputDescriptionMarkdown'
  | 'constraintsMarkdown'
  | 'hintMarkdown'
  | 'samples'
>;

const titleStyle = typographyVariants({ type: 'h4', weight: 'bold' }).base();
const sectionHeading = typographyVariants({ type: 'h5' }).base();

function StatementValues({
  label,
  count,
  children,
}: {
  label: '标签' | '配置语言';
  count: number;
  children: ReactNode;
}) {
  return (
    <li>
      <Popover>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`查看全部 ${count} ${label === '标签' ? '个' : '门'}${label}`}
        >
          <span className="text-muted text-xs tabular-nums">
            <span className="@max-xs/statement:hidden">
              {count} {label === '标签' ? '个' : '门'}
            </span>
            {label}
          </span>
          <ChevronDown aria-hidden className="text-muted" />
        </Button>
        <Popover.Content placement="bottom start" className="max-w-[min(20rem,90vw)]">
          <Popover.Dialog className="p-3">
            <Popover.Heading>{label}</Popover.Heading>
            <ul className="scrollbar mt-2 max-h-[50dvh] space-y-1 overflow-auto text-sm wrap-anywhere">
              {children}
            </ul>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    </li>
  );
}

export function ProblemStatement({
  data,
  languages,
  className,
  inDialog = false,
  onChooseSample,
}: {
  data: StatementContent;
  languages?: ProblemSummary['allowedLanguages'];
  className?: string;
  inDialog?: boolean;
  onChooseSample?: ((ordinal: number) => void) | undefined;
}) {
  // 作答页已有页面级 h1，预览抽屉中的题名则是正文的首个标题。
  const Title = inDialog ? 'h3' : 'p';
  const Heading = inDialog ? 'h4' : 'h2';

  return (
    <article
      className={cn(
        'text-surface-foreground @container/statement w-full min-w-0 space-y-6 px-4 pt-4 pb-12 sm:px-6 sm:pt-5',
        className,
      )}
    >
      <div data-statement-part="statementMarkdown" className="space-y-3 @md/statement:space-y-4">
        <header data-statement-part="title">
          <Title
            className={cn(titleStyle, 'text-pretty wrap-anywhere')}
            aria-hidden={!inDialog || undefined}
          >
            {data.title}
          </Title>
          <ul aria-label="题目属性" className="mt-1 flex min-w-0 flex-wrap items-center">
            <li className="mr-2 flex items-center">
              <DifficultyBadge difficulty={data.difficulty} />
            </li>
            <li className="text-muted mr-1 text-xs font-medium">{codeModeLabels[data.codeMode]}</li>
            {data.tags.length > 0 ? (
              <StatementValues label="标签" count={data.tags.length}>
                {data.tags.map((tag) => (
                  <li key={tag}>{tag}</li>
                ))}
              </StatementValues>
            ) : null}
            {languages?.length ? (
              <StatementValues label="配置语言" count={languages.length}>
                {languages.map((language) => (
                  <li key={language.id}>{language.displayName}</li>
                ))}
              </StatementValues>
            ) : null}
          </ul>
        </header>
        <SafeMarkdown value={data.statementMarkdown} />
      </div>

      <div className="space-y-4 @md/statement:space-y-5">
        <section data-statement-part="inputDescriptionMarkdown" className="space-y-1.5">
          <Heading className={sectionHeading}>输入说明</Heading>
          <SafeMarkdown value={data.inputDescriptionMarkdown} />
        </section>
        <section data-statement-part="outputDescriptionMarkdown" className="space-y-1.5">
          <Heading className={sectionHeading}>输出说明</Heading>
          <SafeMarkdown value={data.outputDescriptionMarkdown} />
        </section>
        {data.constraintsMarkdown ? (
          <section data-statement-part="constraintsMarkdown" className="space-y-1.5">
            <Heading className={sectionHeading}>数据范围</Heading>
            <SafeMarkdown value={data.constraintsMarkdown} />
          </section>
        ) : null}
      </div>

      {data.samples.map((sample) => (
        <section
          key={sample.ordinal}
          data-statement-part={'sample-' + sample.ordinal}
          aria-label={`样例 ${sample.ordinal}`}
          className="space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <Heading className={sectionHeading}>样例 {sample.ordinal}</Heading>
            {onChooseSample && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={'在测试区查看样例 ' + sample.ordinal}
                onPress={() => onChooseSample(sample.ordinal)}
              >
                在测试区查看 <ArrowRight aria-hidden="true" />
              </Button>
            )}
          </div>
          <div className="divide-separator border-separator divide-y rounded-xl border">
            <SampleBlock
              caption="输入"
              value={sample.input}
              copyLabel={`复制样例 ${sample.ordinal} 输入`}
            />
            <SampleBlock
              caption="输出"
              value={sample.output}
              copyLabel={`复制样例 ${sample.ordinal} 输出`}
            />
          </div>
          {sample.explanationMarkdown ? (
            <div role="note" aria-label="样例说明">
              <SafeMarkdown value={sample.explanationMarkdown} />
            </div>
          ) : null}
        </section>
      ))}
      {data.hintMarkdown ? (
        <section data-statement-part="hintMarkdown" className="space-y-2">
          <Heading className={sectionHeading}>提示</Heading>
          <SafeMarkdown value={data.hintMarkdown} />
        </section>
      ) : null}
    </article>
  );
}

function SampleBlock({
  caption,
  value,
  copyLabel,
}: {
  caption: '输入' | '输出';
  value: string;
  copyLabel: string;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 py-1.5 pr-1.5 pl-3 @md/statement:gap-5 @md/statement:pl-4">
      <span className="text-muted py-1.5 text-sm leading-5 font-medium">{caption}</span>
      {value === '' ? (
        <Typography type="body-xs" color="muted" className="py-1.5">
          空{caption}
        </Typography>
      ) : (
        <pre className="min-w-0 scrollbar-thin overflow-x-auto py-1.5 font-mono text-sm leading-5">
          <code>{value}</code>
        </pre>
      )}
      <CopyButton compact value={value} label={copyLabel} />
    </div>
  );
}
