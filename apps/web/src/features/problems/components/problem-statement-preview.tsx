import { Eye } from 'lucide-react';
import { useRef } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import type { AdminProblem } from '@/generated/api';

import { ProblemStatement } from './problem-statement';

export function ProblemStatementPreview({
  problem,
  variant = 'secondary',
}: {
  problem: AdminProblem;
  variant?: 'secondary' | 'ghost';
}) {
  const heading = useRef<HTMLHeadingElement>(null);

  return (
    <Dialog>
      <DialogTrigger render={<Button size="sm" variant={variant} className="w-fit" />}>
        <Eye aria-hidden="true" />
        预览题面
      </DialogTrigger>
      <DialogContent size="lg" initialFocus={heading} className="gap-0 p-0 sm:p-0">
        <DialogHeader className="border-border-soft border-b px-4 py-4 pr-14 sm:px-7 sm:pr-14">
          <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
            学生视角预览
          </DialogTitle>
          <DialogDescription>
            展示最近一次保存的题面与样例。保存编辑后可在这里查看更新。
          </DialogDescription>
        </DialogHeader>
        <ProblemStatement data={problem} inDialog />
      </DialogContent>
    </Dialog>
  );
}
