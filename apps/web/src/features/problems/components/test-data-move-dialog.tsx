import { Button, FieldError, Form, Input, Label, Modal, TextField } from '@heroui/react';
import { useState } from 'react';

import type { DraftTestcase } from '../lib/test-data-draft';

function focusPosition(input: HTMLInputElement | null) {
  input?.focus({ preventScroll: true });
  input?.select();
}

export function TestDataMoveDialog({
  cases,
  items,
  onClose,
  onMove,
}: {
  cases: DraftTestcase[];
  items: DraftTestcase[];
  onClose: () => void;
  onMove: (position: number) => void;
}) {
  const first = cases.findIndex((item) => item.key === items[0]?.key);
  const contiguous = items.every((item, i) => cases[first + i]?.key === item.key);
  const [value, setValue] = useState(contiguous ? String(first + 1) : '');
  const max = cases.length - items.length + 1;
  const position = Number(value);
  const valid = /^\d+$/.test(value) && position >= 1 && position <= max;
  const canMove = valid && !(contiguous && position === first + 1);
  const batch = items.length > 1;

  return (
    <Modal.Backdrop
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Container size="sm">
        <Modal.Dialog className="gap-4 overflow-y-auto max-sm:p-4">
          <Modal.Header className="pr-7">
            <Modal.Heading>移动测试点</Modal.Heading>
            <p className="text-muted text-sm wrap-anywhere">
              {batch ? (
                `已选 ${items.length} 组，按当前判题顺序连续放置`
              ) : (
                <>
                  <span className="font-mono">{items[0]?.name}</span> · 当前第 {first + 1} 组
                </>
              )}
            </p>
          </Modal.Header>
          <Form
            validationBehavior="aria"
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (canMove) onMove(position);
            }}
          >
            <TextField
              fullWidth
              value={value}
              onChange={setValue}
              inputMode="numeric"
              isInvalid={!!value && !valid}
            >
              <div className="flex items-baseline justify-between gap-2">
                <Label>{batch ? '起始序号' : '目标序号'}</Label>
                <span className="text-muted text-sm tabular-nums">1 – {max}</span>
              </div>
              <Input ref={focusPosition} placeholder={`1 – ${max}`} />
              <FieldError>请输入 1 到 {max} 之间的整数。</FieldError>
            </TextField>
            <Modal.Footer>
              <Button slot="close" variant="outline" size="lg">
                取消
              </Button>
              <Button type="submit" size="lg" isDisabled={!canMove}>
                移动
              </Button>
            </Modal.Footer>
          </Form>
          <Modal.CloseTrigger aria-label="关闭" />
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
