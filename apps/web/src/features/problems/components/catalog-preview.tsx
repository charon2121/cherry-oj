import { Button, buttonVariants, Drawer, Typography } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';

import type { ProblemSummary } from '@/generated/api';

import { problemQuery, type ProblemSearch } from '../api/problems-api';

const Statement = lazy(async () => ({
  default: (await import('./problem-statement')).ProblemStatement,
}));

function PreviewBody({ slug }: { slug: string }) {
  const detail = useQuery(problemQuery(slug));
  const loading = (
    <Typography type="body-sm" color="muted" role="status" className="p-6">
      正在读取题面…
    </Typography>
  );
  if (detail.isPending) return loading;
  if (detail.isError)
    return (
      <div role="alert" className="grid justify-items-start gap-3 p-6">
        暂时无法读取题面
        <Button variant="outline" onPress={() => void detail.refetch()}>
          重试
        </Button>
      </div>
    );
  return (
    <Suspense fallback={loading}>
      <Statement data={detail.data} languages={detail.data.allowedLanguages} inDialog />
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
    <Drawer
      onOpenChange={(open) => {
        if (open) setSlug(problem.slug);
      }}
    >
      <Button
        variant="ghost"
        size="sm"
        className="relative z-10 shrink-0 md:absolute md:top-1/2 md:right-3 md:-translate-y-1/2"
        aria-label={'预览题面 · ' + problem.title}
      >
        <Eye aria-hidden="true" />
        <span className="hidden md:inline">预览</span>
      </Button>
      <Drawer.Backdrop>
        <Drawer.Content placement="right">
          <Drawer.Dialog className="w-full max-w-full gap-0 p-0 sm:w-[min(100vw,40rem)]">
            <Drawer.CloseTrigger aria-label="关闭题面预览" />
            <div className="flex min-h-14 items-center gap-2 border-b px-4 pr-14">
              <Drawer.Heading>题面预览</Drawer.Heading>
              <span className="text-muted ml-auto text-xs tabular-nums">
                {index + 1} / {items.length}
              </span>
              <Button
                variant="ghost"
                isIconOnly
                size="sm"
                aria-label="预览上一题"
                isDisabled={!previous}
                onPress={() => previous && setSlug(previous.slug)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                isIconOnly
                size="sm"
                aria-label="预览下一题"
                isDisabled={!next}
                onPress={() => next && setSlug(next.slug)}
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
              <span aria-live="polite" className="text-muted min-w-0 truncate">
                {current.title}
              </span>
              <Link
                to="/problems/$slug"
                params={{ slug: current.slug }}
                search={{ catalog: search }}
                className={buttonVariants({ className: 'shrink-0' })}
              >
                打开题目
                <ArrowRight aria-hidden="true" />
              </Link>
            </div>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}
