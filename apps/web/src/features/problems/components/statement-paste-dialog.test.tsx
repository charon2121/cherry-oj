import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { StatementPasteDialog } from './statement-paste-dialog';

async function openPaste(autosave: boolean) {
  const user = userEvent.setup();
  render(
    <StatementPasteDialog
      getValues={() => ({
        statementMarkdown: '已有正文',
        inputDescriptionMarkdown: '',
        outputDescriptionMarkdown: '',
        constraintsMarkdown: '',
        hintMarkdown: '',
        samples: [],
      })}
      autosave={autosave}
      onApply={vi.fn()}
    />,
  );
  await user.click(screen.getByRole('button', { name: '粘贴题面' }));
  const input = await screen.findByRole('textbox', { name: '题面文本或 Markdown' });
  expect(input).toHaveFocus();
  return { user, input };
}

test('paste only shows the autosave and whitespace notes when they apply to the preview', async () => {
  const { user, input } = await openPaste(true);
  expect(input).not.toHaveAttribute('placeholder');
  expect(screen.queryByText(/自动保存/)).not.toBeInTheDocument();
  await user.paste('## 样例输入\n5\n## 样例输出\n5');
  expect(screen.getByText(/自动保存私有草稿/)).toBeVisible();
  expect(screen.queryByText(/制表符/)).not.toBeInTheDocument();
  await user.paste('\t1');
  expect(screen.getByText(/制表符/)).toBeVisible();
  expect(screen.getByText('5⇥1')).toBeVisible();
});

test('pasting a public statement makes the overwrite and manual save explicit before applying', async () => {
  const { user } = await openPaste(false);
  await user.paste('## 题目描述\n新正文');
  expect(screen.getByText('保留已有内容')).toBeVisible();
  expect(screen.getByRole('button', { name: '填入题面' })).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: /题目正文/ }));
  expect(screen.getByText('将覆盖已有内容')).toBeVisible();
  expect(screen.getByText('手动保存后生效')).toBeVisible();
  expect(screen.getByRole('button', { name: '填入并覆盖 1 项' })).toBeEnabled();
});
