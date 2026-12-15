import { createFileRoute } from '@tanstack/react-router';

import { Portal } from '@/app/shells/site/portal';

export const Route = createFileRoute('/_site')({
  component: Portal,
});
