import { cn, Typography } from '@heroui/react';
import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';

import { markdownProseClasses } from '@/components/editors/markdown-prose';

// 题面编辑、预览和作答共用排版。
export const SafeMarkdown = memo(function SafeMarkdown({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  return (
    <Typography.Prose className={cn(markdownProseClasses, className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
        {value}
      </ReactMarkdown>
    </Typography.Prose>
  );
});
