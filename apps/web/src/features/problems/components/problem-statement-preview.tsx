import { Eye } from 'lucide-react';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { AdminProblem } from '@/generated/api';

import { ProblemStatement, type StatementContent } from './problem-statement';

export function ProblemStatementPreview({
  problem,
  draft,
  variant = 'secondary',
}: {
  problem: AdminProblem;
  draft: StatementContent | undefined;
  variant?: 'secondary' | 'ghost';
}) {
  const heading = useRef<HTMLHeadingElement>(null);

  const [saved, setSaved] = useState(false);
  const showDraft = draft && !saved;
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) setSaved(false);
      }}
    >
      <DialogTrigger render={<Button size="sm" variant={variant} className="w-fit" />}>
        <Eye aria-hidden="true" />
        {draft ? '预览本次修改' : '预览题面'}
      </DialogTrigger>
      <DialogContent
        size="lg"
        initialFocus={heading}
        className="flex min-w-0 flex-col gap-0 overflow-hidden p-0 sm:p-0"
      >
        <DialogHeader className="border-border-soft shrink-0 border-b px-4 py-4 pr-14 sm:px-7 sm:pr-14">
          <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
            学生视角预览
          </DialogTitle>
          <DialogDescription>
            {showDraft ? '预览尚未保存的题面与样例。' : '展示最近一次保存的题面与样例。'}
          </DialogDescription>
          {draft && (
            <Tabs
              value={saved ? 'saved' : 'draft'}
              onValueChange={(value) => setSaved(value === 'saved')}
            >
              <TabsList aria-label="预览内容">
                <TabsTrigger value="draft">当前编辑</TabsTrigger>
                <TabsTrigger value="saved">
                  {problem.visibility === 'PUBLIC' ? '线上已保存' : '最近保存'}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </DialogHeader>
        <div key={showDraft ? 'draft' : 'saved'} className="min-h-0 overflow-y-auto">
          <ProblemStatement data={showDraft ? draft : problem} inDialog />
        </div>
      </DialogContent>
    </Dialog>
  );
}
