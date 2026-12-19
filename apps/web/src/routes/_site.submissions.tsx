import { typographyVariants } from '@heroui/react';
import { createFileRoute } from '@tanstack/react-router';

import { requireUser } from '@/features/auth/lib/route-guards';
import { personalHistorySearchSchema } from '@/features/submissions/submission-history-api';
import { SubmissionHistory } from '@/features/submissions/submission-history-panel';

export const Route = createFileRoute('/_site/submissions')({
  validateSearch: personalHistorySearchSchema,
  beforeLoad: ({ context, location }) => requireUser(context.queryClient, location.href),
  component: HistoryPage,
});

function HistoryPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <div className="mx-auto flex h-[calc(100dvh-3.5rem)] min-h-80 w-full max-w-7xl flex-col gap-3 px-2 py-3 sm:gap-5 sm:px-6 sm:py-6">
      <h1 className={typographyVariants({ type: 'h3' }).base({ className: 'px-2 sm:px-0' })}>
        提交记录
      </h1>
      <div className="bg-surface text-surface-foreground shadow-surface flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">
        <SubmissionHistory
          search={search}
          change={(patch, push) =>
            void navigate({
              search: (previous) => ({ ...previous, ...patch }),
              replace: !push,
              resetScroll: false,
            })
          }
        />
      </div>
    </div>
  );
}
