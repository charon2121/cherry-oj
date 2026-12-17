import { Button, Modal, Tabs, Typography } from '@heroui/react';
import { Eye } from 'lucide-react';
import { useState } from 'react';

import type { AdminProblem } from '@/generated/api';

import { ProblemStatement, type StatementContent } from './problem-statement';

function focusPreviewHeading(node: HTMLHeadingElement | null) {
  node?.focus({ preventScroll: true });
}

export function ProblemStatementPreview({
  problem,
  draft,
  variant = 'outline',
}: {
  problem: AdminProblem;
  draft: StatementContent | undefined;
  variant?: 'outline' | 'secondary';
}) {
  const [saved, setSaved] = useState(false);
  const showDraft = draft && !saved;
  return (
    <Modal
      onOpenChange={(open) => {
        if (open) setSaved(false);
      }}
    >
      <Button
        variant={variant}
        isIconOnly
        className="sm:w-32 sm:px-4"
        render={(props) => <button {...props} title={draft ? '预览本次修改' : '预览题面'} />}
      >
        <Eye aria-hidden="true" />
        <span className="max-sm:sr-only">{draft ? '预览本次修改' : '预览题面'}</span>
      </Button>
      <Modal.Backdrop>
        <Modal.Container size="lg">
          <Modal.Dialog className="flex min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl sm:p-0">
            <Modal.CloseTrigger aria-label="关闭" />
            <Modal.Header className="border-border shrink-0 border-b px-4 py-4 pr-14 sm:px-7 sm:pr-14">
              <Modal.Heading ref={focusPreviewHeading} tabIndex={-1} className="outline-none">
                题面预览
              </Modal.Heading>
              <Typography type="body-sm" color="muted">
                {showDraft ? '预览尚未保存的题面与样例。' : '展示最近一次保存的题面与样例。'}
              </Typography>
              {draft && (
                <Tabs
                  variant="secondary"
                  selectedKey={saved ? 'saved' : 'draft'}
                  onSelectionChange={(value) => setSaved(value === 'saved')}
                  className="min-w-0"
                >
                  <Tabs.ListContainer className="max-w-full shrink-0">
                    <Tabs.List aria-label="预览内容">
                      <Tabs.Tab id="draft" className="w-auto">
                        当前编辑
                        <Tabs.Indicator />
                      </Tabs.Tab>
                      <Tabs.Tab id="saved" className="w-auto">
                        {problem.visibility === 'PUBLIC' ? '线上已保存' : '最近保存'}
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              )}
            </Modal.Header>
            <Modal.Body className="text-foreground m-0 p-0">
              <ProblemStatement data={showDraft ? draft : problem} inDialog />
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
