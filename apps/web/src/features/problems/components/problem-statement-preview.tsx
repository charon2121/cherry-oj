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
  variant = 'outline',
}: {
  problem: AdminProblem;
  draft: StatementContent | undefined;
  variant?: 'outline' | 'default';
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
      <DialogTrigger
        render={
          <Button
            variant={variant}
            className="w-fit max-sm:size-8 max-sm:px-0"
            title={draft ? '预览本次修改' : '预览题面'}
          />
        }
      >
        <Eye aria-hidden="true" />
        <span className="max-sm:sr-only">{draft ? '预览本次修改' : '预览题面'}</span>
      </DialogTrigger>
      <DialogContent
        initialFocus={heading}
        className="flex min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl sm:p-0"
      >
        <DialogHeader className="border-border shrink-0 border-b px-4 py-4 pr-14 sm:px-7 sm:pr-14">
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
              className="min-w-0"
            >
              <TabsList
                aria-label="预览内容"
                variant="line"
                className="h-auto w-full min-w-0 flex-wrap justify-start border-b"
              >
                <TabsTrigger value="draft" className="min-h-9 flex-none px-3">
                  当前编辑
                </TabsTrigger>
                <TabsTrigger value="saved" className="min-h-9 flex-none px-3">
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
