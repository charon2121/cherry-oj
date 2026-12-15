import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import type { ProblemSummary } from '@/generated/api';

import { problemQuery, type ProblemSearch } from '../api/problems-api';

const Statement = lazy(async () => ({
  default: (await import('./problem-statement')).ProblemStatement,
}));

function PreviewBody({ slug }: { slug: string }) {
  const detail = useQuery(problemQuery(slug));
  const loading = (
    <p role="status" className="text-muted-foreground p-6">
      正在读取题面…
    </p>
  );
  if (detail.isPending) return loading;
  if (detail.isError)
    return (
      <div role="alert" className="grid justify-items-start gap-3 p-6">
        暂时无法读取题面
        <Button variant="outline" onClick={() => void detail.refetch()}>
          重试
        </Button>
      </div>
    );
  return (
    <Suspense fallback={loading}>
      <Statement data={detail.data} inDialog />
    </Suspense>
  );
}

export function CatalogPreview({
  problem,
  items,
  search,
}: {
  problem: ProblemSummary;
  items: readonly ProblemSummary[];
  search: ProblemSearch;
}) {
  const [slug, setSlug] = useState(problem.slug);
  const current = items.find((item) => item.slug === slug) ?? problem;
  const index = items.indexOf(current);
  const previous = items[index - 1];
  const next = items[index + 1];
  return (
    <Sheet
      onOpenChange={(open) => {
        if (open) setSlug(problem.slug);
      }}
    >
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            className="relative z-10 shrink-0 md:absolute md:top-1/2 md:right-3 md:-translate-y-1/2"
            aria-label={'预览题面 · ' + problem.title}
          />
        }
      >
        <Eye aria-hidden="true" />
        <span className="hidden md:inline">预览</span>
      </SheetTrigger>
      <SheetContent
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
        closeLabel="关闭题面预览"
      >
        <div className="flex min-h-14 items-center gap-2 border-b px-4 pr-14">
          <SheetTitle>题面预览</SheetTitle>
          <span className="text-muted-foreground ml-auto text-xs tabular-nums">
            {index + 1} / {items.length}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="预览上一题"
            disabled={!previous}
            onClick={() => previous && setSlug(previous.slug)}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="预览下一题"
            disabled={!next}
            onClick={() => next && setSlug(next.slug)}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        <div
          key={current.slug}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain wrap-anywhere"
        >
          <PreviewBody slug={current.slug} />
        </div>
        <div className="flex items-center justify-between gap-3 border-t p-4">
          <span aria-live="polite" className="text-muted-foreground min-w-0 truncate">
            {current.title}
          </span>
          <Link
            to="/problems/$slug"
            params={{ slug: current.slug }}
            search={{ catalog: search }}
            className={buttonVariants({ className: 'shrink-0' })}
          >
            进入作答
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  );
}
