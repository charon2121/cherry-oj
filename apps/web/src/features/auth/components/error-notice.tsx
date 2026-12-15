import { useEffect, useRef } from 'react';

import { StatusAlert } from '@/components/status-alert';

type ErrorNoticeProps = { message: string | undefined };

export function ErrorNotice({ message }: ErrorNoticeProps) {
  const contentRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (message !== undefined) {
      contentRef.current?.closest<HTMLElement>('[role="alert"]')?.focus();
    }
  }, [message]);

  if (message === undefined) return null;

  return (
    <StatusAlert
      live="assertive"
      tabIndex={-1}
      title={<span ref={contentRef}>{message}</span>}
      variant="danger"
    >
      {null}
    </StatusAlert>
  );
}
