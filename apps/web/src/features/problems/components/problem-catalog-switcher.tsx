import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

import { listProblems, problemKeys, type ProblemSearch } from '../api/problems-api';

export function ProblemCatalogSwitcher({
  catalog,
  slug,
  title,
  recent,
}: {
  recent: boolean;
  catalog: ProblemSearch;
  slug: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const page = useQuery({
    queryKey: problemKeys.publicList(catalog),
    queryFn: ({ signal }) => listProblems(catalog, signal),
    enabled: open,
  });
  const items = page.data?.items ?? [];

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        aria-label={`切换题目，当前题目 ${title}`}
        title={recent ? '切换到最近更新的题目' : '切换这页题目'}
        render={
          <Button
            variant="ghost"
            className="min-w-0 shrink justify-start gap-1 px-1.5 font-semibold"
          />
        }
      >
        <span className="min-w-0 truncate">{title}</span>
        <ChevronDown className="text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(22rem,58dvh)] w-80 w-auto max-w-(--available-width) max-w-[calc(100vw-1.5rem)] min-w-44"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>{recent ? '最近更新' : '这页题目'}</DropdownMenuLabel>
          {page.isPending ? (
            <DropdownMenuItem disabled>正在读取题目…</DropdownMenuItem>
          ) : page.isError ? (
            <>
              <DropdownMenuItem disabled>暂时无法读取题目</DropdownMenuItem>
              <DropdownMenuItem closeOnClick={false} onClick={() => void page.refetch()}>
                重新加载
              </DropdownMenuItem>
            </>
          ) : items.length === 0 ? (
            <DropdownMenuItem disabled>这页已没有题目</DropdownMenuItem>
          ) : (
            items.map((item) =>
              item.slug === slug ? (
                <DropdownMenuItem key={item.problemId} aria-current="page" disabled>
                  <span className="line-clamp-2 min-w-0 grow wrap-anywhere">{item.title}</span>
                  <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
                    当前
                    <Check aria-hidden="true" />
                  </span>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuLinkItem
                  key={item.problemId}
                  render={
                    <Link to="/problems/$slug" params={{ slug: item.slug }} search={{ catalog }} />
                  }
                >
                  <span className="line-clamp-2 min-w-0 wrap-anywhere">{item.title}</span>
                </DropdownMenuLinkItem>
              ),
            )
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
