import { Button, Dropdown, Header } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';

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
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const page = useQuery({
    queryKey: problemKeys.publicList(catalog),
    queryFn: ({ signal }) => listProblems(catalog, signal),
    enabled: open,
  });
  const items = page.data?.items ?? [];

  return (
    <Dropdown isOpen={open} onOpenChange={setOpen}>
      <Button
        variant="ghost"
        size="sm"
        className="min-w-0 shrink justify-start gap-1"
        aria-label={`切换题目，当前题目 ${title}`}
        aria-description={recent ? '切换到最近更新的题目' : '切换这页题目'}
      >
        <span className="min-w-0 truncate">{title}</span>
        <ChevronDown className="text-muted" aria-hidden="true" />
      </Button>
      <Dropdown.Popover
        placement="bottom start"
        className="max-h-[min(22rem,58dvh)] w-auto max-w-[min(22rem,calc(100vw-1.5rem))] min-w-44"
      >
        <Dropdown.Menu aria-label="切换题目">
          <Dropdown.Section>
            <Header>{recent ? '最近更新' : '这页题目'}</Header>
            {page.isPending ? (
              <Dropdown.Item isDisabled>正在读取题目…</Dropdown.Item>
            ) : page.isError ? (
              <>
                <Dropdown.Item isDisabled>暂时无法读取题目</Dropdown.Item>
                <Dropdown.Item shouldCloseOnSelect={false} onAction={() => void page.refetch()}>
                  重新加载
                </Dropdown.Item>
              </>
            ) : items.length === 0 ? (
              <Dropdown.Item isDisabled>这页已没有题目</Dropdown.Item>
            ) : (
              items.map((item) =>
                item.slug === slug ? (
                  <Dropdown.Item
                    id={item.problemId}
                    key={item.problemId}
                    textValue={item.title}
                    render={(props) =>
                      'href' in props ? (
                        <a {...props} aria-current="page">
                          {props.children}
                        </a>
                      ) : (
                        <div {...props} aria-current="page" />
                      )
                    }
                    isDisabled
                  >
                    <span className="line-clamp-2 min-w-0 grow wrap-anywhere">{item.title}</span>
                    <span className="text-muted flex shrink-0 items-center gap-1 text-xs">
                      当前
                      <Check aria-hidden="true" />
                    </span>
                  </Dropdown.Item>
                ) : (
                  <Dropdown.Item
                    id={item.problemId}
                    key={item.problemId}
                    textValue={item.title}
                    href={
                      router.buildLocation({
                        to: '/problems/$slug',
                        params: { slug: item.slug },
                        search: { catalog },
                      }).href
                    }
                  >
                    <span className="line-clamp-2 min-w-0 wrap-anywhere">{item.title}</span>
                  </Dropdown.Item>
                ),
              )
            )}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
