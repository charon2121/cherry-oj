import { Button, Typography } from '@heroui/react';
import type { Meta, StoryObj } from '@storybook/tanstack-react';
import { type ReactNode, useEffect, useState } from 'react';

import { ThemeProvider, useTheme } from '@/lib/theme';
import type { ThemeId } from '@/lib/theme/preferences';
import { resolveTheme } from '@/lib/theme/theme-runtime';

import { CodeEditor } from './code-editor';

const sample =
  '#include <iostream>\nusing namespace std;\n\nint main() {\n    long long a, b;\n    cin >> a >> b;\n    cout << a + b << "\\n";\n    return 0;\n}\n';

function StoryTheme({ themeId, children }: Readonly<{ themeId: ThemeId; children: ReactNode }>) {
  const { setTheme } = useTheme();
  useEffect(() => {
    setTheme(themeId);
  }, [setTheme, themeId]);
  return children;
}

const meta = {
  title: 'UI/CodeEditor',
  component: CodeEditor,
  args: { value: sample, onChange: () => undefined, 'aria-label': 'C++ 代码编辑器' },
  decorators: [
    (Story, context) => (
      <ThemeProvider>
        <StoryTheme themeId={resolveTheme(context.globals['theme'])}>
          <div className="flex max-w-4xl flex-col gap-3 p-6">
            <Story />
          </div>
        </StoryTheme>
      </ThemeProvider>
    ),
  ],
} satisfies Meta<typeof CodeEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

function ControlledEditor({ readOnly = false }: Readonly<{ readOnly?: boolean }>) {
  const [value, setValue] = useState(sample);
  return (
    <>
      <Typography
        type="body-sm"
        weight="medium"
        render={({ children, ...props }) => <h2 {...props}>{children}</h2>}
      >
        C++ 代码
      </Typography>
      <CodeEditor
        value={value}
        onChange={setValue}
        readOnly={readOnly}
        syntax="cpp"
        className="h-96"
      />
      <Button variant="outline" onPress={() => setValue(sample)} size="lg">
        恢复示例代码
      </Button>
    </>
  );
}

export const Default: Story = { render: () => <ControlledEditor /> };
export const ReadOnly: Story = { render: () => <ControlledEditor readOnly /> };
