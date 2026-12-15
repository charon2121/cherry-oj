import { ArrowLeft, X } from 'lucide-react';
import type { ComponentProps } from 'react';

import { Button } from '@/components/ui/button';
import { DialogClose, DialogContent } from '@/components/ui/dialog';

// 同一时刻只有一个工作区接管焦点。返回和 Escape 共用各步骤的未保存检查。
export function ProblemStage({
  stage,
  title,
  compact = false,
  children,
  ...props
}: Pick<ComponentProps<typeof DialogContent>, 'children' | 'initialFocus' | 'onKeyDown'> & {
  stage: 'data' | 'authoring' | 'calibration' | 'review';
  title: string;
  compact?: boolean;
}) {
  return (
    <DialogContent
      {...props}
      showCloseButton={false}
      className={
        compact
          ? 'flex min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-lg sm:p-0'
          : 'task-view bg-background inset-0 flex h-dvh max-h-none w-full max-w-none translate-0 flex-col gap-0 overflow-hidden rounded-none p-0 ring-0 data-open:animate-none sm:max-w-none'
      }
      data-stage={stage}
    >
      {compact ? (
        <DialogClose
          render={
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-2.5 right-3"
              aria-label="返回题目"
            />
          }
        >
          <X aria-hidden="true" />
        </DialogClose>
      ) : (
        <div className="task-title">
          <DialogClose render={<Button variant="ghost" />}>
            <ArrowLeft aria-hidden="true" />
            返回题目
          </DialogClose>
          <strong title={title}>{title}</strong>
        </div>
      )}
      <div className="task-content">{children}</div>
    </DialogContent>
  );
}
