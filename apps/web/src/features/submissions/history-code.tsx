import { Button, Chip, Tooltip, Typography } from '@heroui/react';
import { ArrowRightToLine, FileCode2, FileDiff } from 'lucide-react';
import { useId } from 'react';

import { CopyButton } from '@/components/copy-button';
import { TextEditor } from '@/components/editors/text-editor';
import { editorSyntax, sourceFileName } from '@/features/languages/language';
import type { PublicProblemLanguage, SubmissionSourceData } from '@/generated/api';

type HistoryCodeProps = {
  code: SubmissionSourceData;
  codeMode?: 'ACM' | 'CORE' | undefined;
  hint?: string | undefined;
  onCompare?: (() => void) | undefined;
  onLoad?: (() => void) | undefined;
  switchTo?: PublicProblemLanguage | undefined;
  isDisabled?: boolean | undefined;
};

export function HistoryCode({
  code,
  codeMode,
  hint,
  onCompare,
  onLoad,
  switchTo,
  isDisabled = false,
}: HistoryCodeProps) {
  const heading = useId();
  const hintId = useId();
  const loadLabel = switchTo ? `切换到 ${switchTo.displayName}` : '载入编辑器';
  return (
    <section
      aria-labelledby={heading}
      className="border-separator @container/history-code min-w-0 overflow-hidden rounded-xl border"
    >
      <header className="bg-surface-secondary text-surface-secondary-foreground border-separator flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-2 py-1.5 @sm/history-code:px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileCode2 aria-hidden className="text-muted size-4 @max-xs/history-code:hidden" />
          <Typography
            id={heading}
            type="body-sm"
            weight="medium"
            className="@max-xs/history-code:sr-only"
            render={({ children, ...props }) => <h2 {...props}>{children}</h2>}
          >
            历史代码
          </Typography>
          <Chip size="sm" variant="tertiary">
            只读
          </Chip>
          {codeMode ? (
            <span className="text-muted hidden font-mono text-xs @xl/history-code:block">
              {sourceFileName(code.languageId, codeMode)}
            </span>
          ) : null}
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-1">
          <CopyButton compact value={code.source} label="复制历史代码" />
          {onCompare && !switchTo ? (
            <Tooltip delay={500} closeDelay={0}>
              <Button
                size="sm"
                variant="ghost"
                aria-label="对比当前代码"
                onPress={onCompare}
                isDisabled={isDisabled}
              >
                <FileDiff aria-hidden />
                对比
              </Button>
              <Tooltip.Content>对比当前代码</Tooltip.Content>
            </Tooltip>
          ) : null}
          {onLoad ? (
            <Button
              size="sm"
              variant="outline"
              aria-label={loadLabel}
              {...(hint ? { 'aria-describedby': hintId } : {})}
              isDisabled={isDisabled}
              onPress={onLoad}
              className="min-w-0"
            >
              <ArrowRightToLine aria-hidden className="@max-sm/history-code:hidden" />
              <span className="truncate">
                {switchTo ? (
                  loadLabel
                ) : (
                  <>
                    载入<span className="@max-xs/history-code:hidden">编辑器</span>
                  </>
                )}
              </span>
            </Button>
          ) : null}
        </div>
      </header>
      {hint ? (
        <Typography id={hintId} type="body-sm" color="muted" className="px-3 pt-2">
          {hint}
        </Typography>
      ) : null}
      <TextEditor
        value={code.source}
        onChange={() => undefined}
        readOnly
        wrap={false}
        language={editorSyntax(code.languageId)}
        size="auto"
        className="focus-within:inset-ring-focus rounded-none border-0 focus-within:ring-0 focus-within:inset-ring-2"
        aria-label="历史提交代码"
      />
    </section>
  );
}
