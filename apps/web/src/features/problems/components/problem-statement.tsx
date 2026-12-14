import { ArrowDown, FlaskConical } from 'lucide-react';
import { type ReactNode, type Ref, useRef } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyIconButton } from '@/components/ui/copy-button';
import { Heading, Text } from '@/components/ui/typography';
import type { ProblemDetail } from '@/generated/api';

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

const titleClasses =
  'text-foreground font-heading tracking-heading text-pretty text-2xl leading-tight @md:text-3xl';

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
  inDialog = false,
}: {
  data: StatementContent;
  inDialog?: boolean;
}) {
  const sectionLevel = inDialog ? 4 : 2;
  const inputHeading = useRef<HTMLHeadingElement>(null);
  const constraintsHeading = useRef<HTMLHeadingElement>(null);
  const sampleHeading = useRef<HTMLHeadingElement>(null);
  const hasInputOutput = Boolean(data.inputDescriptionMarkdown || data.outputDescriptionMarkdown);
  const hasSamples = data.samples.length > 0;

  return (
    <article className="text-fg-2 @container mx-auto w-full max-w-prose min-w-0 px-4 pt-5 pb-12 sm:px-8 sm:pt-8">
      <header className="border-border-soft border-b pb-4">
        {inDialog ? (
          <Heading level={3} className={titleClasses}>
            {data.title}
          </Heading>
        ) : (
          // 学生工作台模板已经为该标题提供了页面级 h1。
          <p aria-hidden="true" className={titleClasses}>
            {data.title}
          </p>
        )}
        <ul
          aria-label="题目属性"
          className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5"
        >
          <li>
            <DifficultyBadge difficulty={data.difficulty} />
          </li>
          <li>
            <Badge variant="neutral">{codeModeLabels[data.codeMode]}</Badge>
          </li>
          {data.tags.map((tag) => (
            <li key={tag} className="text-fg-meta min-w-0 text-xs wrap-anywhere">
              {tag}
            </li>
          ))}
        </ul>
        {!inDialog && (hasInputOutput || data.constraintsMarkdown || hasSamples) ? (
          <nav aria-label="题面章节" className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5">
            {hasInputOutput ? (
              <Button
                size="sm"
                variant="ghost"
                className="px-2"
                onClick={() => focusStatementSection(inputHeading.current)}
              >
                输入输出
              </Button>
            ) : null}
            {data.constraintsMarkdown ? (
              <Button
                size="sm"
                variant="ghost"
                className="px-2"
                onClick={() => focusStatementSection(constraintsHeading.current)}
              >
                数据范围
              </Button>
            ) : null}
            {hasSamples ? (
              <Button
                size="sm"
                variant="subtle"
                className="px-2.5"
                onClick={() => focusStatementSection(sampleHeading.current)}
              >
                查看样例 <ArrowDown className="size-3.5" aria-hidden="true" />
              </Button>
            ) : null}
          </nav>
        ) : null}
      </header>

      <SafeMarkdown className="mt-6" value={data.statementMarkdown} />
      <div className="border-border-soft bg-surface-subtle divide-border-soft rounded-card mt-6 grid min-w-0 divide-y border @sm:grid-cols-2 @sm:divide-x @sm:divide-y-0">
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
        className="border-border-soft mt-7 border-t pt-5"
        headingRef={inDialog ? undefined : sampleHeading}
      >
        <div className="grid gap-3">
          {data.samples.map((sample) => (
            <section
              key={sample.ordinal}
              aria-label={`样例 ${sample.ordinal}`}
              className="border-border-soft rounded-card min-w-0 overflow-hidden border"
            >
              <div className="border-border-soft flex min-h-9 items-center gap-2 border-b px-3">
                <FlaskConical className="text-fg-meta size-3.5" aria-hidden="true" />
                <span className="text-foreground font-heading text-sm tabular-nums">
                  样例 {sample.ordinal}
                </span>
              </div>
              <div className="bg-surface-subtle divide-border-soft grid min-w-0 divide-y @sm:grid-cols-2 @sm:divide-x @sm:divide-y-0">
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
                <div className="border-border-soft space-y-1 border-t px-3 py-3">
                  <Text size="xs" tone="meta" weight="medium">
                    样例说明
                  </Text>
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
  return (
    <section className={className}>
      <Heading
        ref={headingRef}
        level={level}
        size="base"
        tabIndex={headingRef ? -1 : undefined}
        className="focus-visible:outline-ring rounded-item mb-2 w-fit scroll-mt-4 leading-tight focus-visible:outline-1"
      >
        {title}
      </Heading>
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
      <div className="flex h-8 items-center justify-between gap-2">
        <span className="text-fg-meta text-xs font-medium">{caption}</span>
        <CopyIconButton value={value} label={copyLabel} />
      </div>
      {value === '' ? (
        <Text size="xs" tone="meta" className="pt-0.5">
          空{caption}
        </Text>
      ) : (
        <pre className="text-fg-2 overflow-x-auto pt-0.5 font-mono text-xs leading-relaxed">
          <code>{value}</code>
        </pre>
      )}
    </div>
  );
}
