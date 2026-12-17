import { Button, Chip, cn, Typography } from '@heroui/react';
import { ArrowDown, ArrowRight, FlaskConical } from 'lucide-react';
import { type ReactNode, type Ref, useRef } from 'react';

import { CopyButton } from '@/components/copy-button';
import type { ProblemDetail, ProblemSummary } from '@/generated/api';

import { codeModeLabels } from '../lib/code-mode';
import { ConfiguredLanguages } from './configured-languages';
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

function focusStatementSection(heading: HTMLHeadingElement | null) {
  if (!heading) return;
  const pane = heading.closest('[role="tabpanel"]');
  if (pane instanceof HTMLElement && pane.scrollHeight > pane.clientHeight) {
    // 保持工作台导航原位，只滚动包含章节的题面面板。
    const margin = Number.parseFloat(getComputedStyle(heading).scrollMarginTop) || 0;
    const sectionTop = heading.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    pane.scrollTo({ top: pane.scrollTop + sectionTop - margin });
  } else {
    heading.scrollIntoView({ block: 'nearest' });
  }
  heading.focus({ preventScroll: true });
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
  const sectionLevel = inDialog ? 4 : 2;
  const inputHeading = useRef<HTMLHeadingElement>(null);
  const constraintsHeading = useRef<HTMLHeadingElement>(null);
  const sampleHeading = useRef<HTMLHeadingElement>(null);
  const hasInputOutput = Boolean(data.inputDescriptionMarkdown || data.outputDescriptionMarkdown);
  const hasSamples = data.samples.length > 0;

  return (
    <article
      className={cn(
        'text-default-foreground @container mx-auto w-full max-w-prose min-w-0 px-4 pt-5 pb-12 sm:px-8 sm:pt-8',
        className,
      )}
    >
      <header className="border-border border-b pb-4">
        <Typography
          type="h4"
          className="text-pretty wrap-anywhere"
          render={({ children, ...props }) =>
            // 作答页已有页面级 h1，预览抽屉中沿用 h3。
            inDialog ? (
              <h3 {...props}>{children}</h3>
            ) : (
              <p {...props} aria-hidden="true">
                {children}
              </p>
            )
          }
        >
          {data.title}
        </Typography>
        <ul
          aria-label="题目属性"
          className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5"
        >
          <li>
            <DifficultyBadge difficulty={data.difficulty} />
          </li>
          <li>
            <Chip size="sm" variant="secondary">
              {codeModeLabels[data.codeMode]}
            </Chip>
          </li>
          {data.tags.map((tag) => (
            <li key={tag} className="text-muted min-w-0 text-xs wrap-anywhere">
              {tag}
            </li>
          ))}
          {languages?.length ? (
            <li className="text-muted flex min-w-0 items-center gap-1.5 text-xs">
              <span className="shrink-0">配置语言</span>
              <ConfiguredLanguages languages={languages} />
            </li>
          ) : null}
        </ul>
        {!inDialog && (hasInputOutput || data.constraintsMarkdown || hasSamples) ? (
          <nav aria-label="题面章节" className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5">
            {hasInputOutput ? (
              <Button
                variant="ghost"
                size="sm"
                onPress={() => focusStatementSection(inputHeading.current)}
              >
                输入输出
              </Button>
            ) : null}
            {data.constraintsMarkdown ? (
              <Button
                variant="ghost"
                size="sm"
                onPress={() => focusStatementSection(constraintsHeading.current)}
              >
                数据范围
              </Button>
            ) : null}
            {hasSamples ? (
              <Button
                variant="secondary"
                size="sm"
                onPress={() => focusStatementSection(sampleHeading.current)}
              >
                查看样例 <ArrowDown aria-hidden="true" />
              </Button>
            ) : null}
          </nav>
        ) : null}
      </header>

      <SafeMarkdown className="mt-5" value={data.statementMarkdown} />
      <div className="border-border bg-surface-secondary divide-border mt-5 grid min-w-0 divide-y rounded-xl border @sm:grid-cols-2 @sm:divide-x @sm:divide-y-0">
        <StatementSection
          level={sectionLevel}
          title="输入说明"
          className="p-3.5 @md:p-4"
          headingRef={inDialog ? undefined : inputHeading}
        >
          <SafeMarkdown value={data.inputDescriptionMarkdown} />
        </StatementSection>
        <StatementSection level={sectionLevel} title="输出说明" className="p-3.5 @md:p-4">
          <SafeMarkdown value={data.outputDescriptionMarkdown} />
        </StatementSection>
      </div>
      {data.constraintsMarkdown ? (
        <StatementSection
          level={sectionLevel}
          title="数据范围"
          className="mt-6"
          headingRef={inDialog ? undefined : constraintsHeading}
        >
          <SafeMarkdown value={data.constraintsMarkdown} />
        </StatementSection>
      ) : null}
      <StatementSection
        level={sectionLevel}
        title="样例"
        className="border-border mt-7 border-t pt-5"
        headingRef={inDialog ? undefined : sampleHeading}
      >
        <div className="grid gap-3">
          {data.samples.map((sample) => (
            <section
              key={sample.ordinal}
              aria-label={`样例 ${sample.ordinal}`}
              className="border-border min-w-0 overflow-hidden rounded-xl border"
            >
              <div className="border-border flex min-h-9 items-center gap-2 border-b px-3">
                <FlaskConical className="text-muted size-3.5" aria-hidden="true" />
                <span className="text-foreground text-sm font-semibold tabular-nums">
                  样例 {sample.ordinal}
                </span>
                {onChooseSample && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    aria-label={'在测试区查看样例 ' + sample.ordinal}
                    onPress={() => onChooseSample(sample.ordinal)}
                  >
                    在测试区查看 <ArrowRight aria-hidden="true" />
                  </Button>
                )}
              </div>
              <div className="bg-surface-secondary divide-border grid min-w-0 divide-y @sm:grid-cols-2 @sm:divide-x @sm:divide-y-0">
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
                <div className="border-border space-y-1 border-t px-3 py-3">
                  <Typography type="body-xs" color="muted" weight="medium" className="min-w-0">
                    样例说明
                  </Typography>
                  <SafeMarkdown value={sample.explanationMarkdown} />
                </div>
              ) : null}
            </section>
          ))}
        </div>
      </StatementSection>
      {data.hintMarkdown ? (
        <StatementSection level={sectionLevel} title="提示" className="mt-7">
          <SafeMarkdown value={data.hintMarkdown} />
        </StatementSection>
      ) : null}
    </article>
  );
}

function StatementSection({
  level,
  title,
  children,
  className,
  headingRef,
}: {
  level: 2 | 4;
  title: string;
  children: ReactNode;
  className?: string;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
}) {
  const Heading = level === 2 ? 'h2' : 'h4';
  return (
    <section className={className}>
      <Typography
        type="body-sm"
        weight="semibold"
        render={({ children, ...props }) => (
          <Heading {...props} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
            {children}
          </Heading>
        )}
        className="focus-visible:outline-focus mb-2 w-fit scroll-mt-4 rounded-md focus-visible:outline-2"
      >
        {title}
      </Typography>
      {children}
    </section>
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
    <div className="min-w-0 px-3 pt-1.5 pb-3">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <span className="text-foreground/75 text-xs font-medium">{caption}</span>
        <CopyButton compact value={value} label={copyLabel} />
      </div>
      {value === '' ? (
        <Typography type="body-xs" color="muted" className="min-w-0 pt-0.5">
          空{caption}
        </Typography>
      ) : (
        <pre className="text-default-foreground overflow-x-auto pt-0.5 font-mono text-xs leading-relaxed">
          <code>{value}</code>
        </pre>
      )}
    </div>
  );
}
