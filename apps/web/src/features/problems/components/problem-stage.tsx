import { ArrowLeft } from 'lucide-react';
import type { ComponentProps } from 'react';

import { Button } from '@/components/ui/button';
import { DialogClose, DialogContent } from '@/components/ui/dialog';

// 同一时刻只有一个工作区接管焦点。返回和 Escape 共用各步骤的未保存检查。
export function ProblemStage({
  stage,
  title,
  children,
  ...props
}: Pick<ComponentProps<typeof DialogContent>, 'children' | 'initialFocus' | 'onKeyDown'> & {
  stage: 'data' | 'authoring' | 'calibration' | 'review';
  title: string;
}) {
  const number = stage === 'review' ? 6 : stage === 'calibration' ? 5 : 4;
  return (
    <DialogContent
      {...props}
      showCloseButton={false}
      className="task-view bg-background inset-0 flex h-dvh max-h-none w-full max-w-none translate-0 flex-col gap-0 overflow-hidden rounded-none p-0 ring-0 data-open:animate-none sm:max-w-none"
      data-stage={stage}
    >
      <div className="task-title">
        <DialogClose render={<Button variant="ghost" />}>
          <ArrowLeft aria-hidden="true" />
          返回题目
        </DialogClose>
        <strong title={title}>{title}</strong>
        <span>{number} / 6</span>
      </div>
      <div className="task-content">{children}</div>
    </DialogContent>
  );
}
