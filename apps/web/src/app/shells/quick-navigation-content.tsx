import {
  Autocomplete,
  Button,
  Header,
  InputGroup,
  Kbd,
  ListBox,
  Modal,
  TextField,
  Typography,
} from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { type LinkOptions, useMatch, useRouter } from '@tanstack/react-router';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  ClipboardCheck,
  FileArchive,
  Gauge,
  House,
  LayoutDashboard,
  type LucideIcon,
  Search,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { siteNavigationItems } from '@/app/shells/site/site-navigation';
import {
  adminNavigationEntries,
  isAdminNavigationGroup,
} from '@/features/admin-navigation/admin-navigation-model';
import { sessionQueryOptions } from '@/features/auth/api/session-query';
import { listAdminProblems, listProblems, problemKeys } from '@/features/problems/api/problems-api';
import {
  adminProblemListLink,
  defaultAdminProblemSearch,
} from '@/features/problems/lib/admin-problem-search';
import {
  defaultProblemCatalogSearch,
  problemCatalogRowAnchor,
} from '@/features/problems/lib/problem-catalog-search';

export type Scope = 'site' | 'admin';
type Destination = {
  id: string;
  title: string;
  description?: string | undefined;
  icon: LucideIcon;
  link: LinkOptions;
};

const problemTools = [
  { panel: 'test-data', title: '打开测试数据', icon: FileArchive },
  { panel: 'calibration', title: '打开标定', icon: Gauge },
  { panel: 'publish', title: '打开公开检查', icon: ClipboardCheck },
] as const;

export function QuickNavigationContent({
  scope,
  onChoose,
}: {
  scope: Scope;
  onChoose: () => void;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);

  const [query, setQuery] = useState('');
  const [requested, setRequested] = useState('');
  const [composing, setComposing] = useState(false);
  const term = query.trim();
  const session = useQuery(sessionQueryOptions());
  const user = session.data?.authenticated && !session.isError ? session.data.user : undefined;
  const admin = user?.role === 'ADMIN' && user.status === 'ACTIVE' && !user.passwordChangeRequired;
  const adminProblem = useMatch({ from: '/admin/problems/$problemId', shouldThrow: false });
  const siteProblem = useMatch({ from: '/_site/problems/$slug', shouldThrow: false });

  useEffect(() => {
    if (composing || !term) return;
    const timer = window.setTimeout(() => setRequested(term), 180);
    return () => window.clearTimeout(timer);
  }, [composing, term]);

  const searching = !composing && term.length > 0 && term === requested;
  const activeQuery = searching ? requested : '';
  const publicSearch = { ...defaultProblemCatalogSearch, q: activeQuery, size: 8 };
  const publicResults = useQuery({
    queryKey: problemKeys.publicList(publicSearch),
    queryFn: ({ signal }) => listProblems(publicSearch, signal),
    enabled: scope === 'site' && searching,
  });
  const adminResults = useQuery({
    queryKey: [...problemKeys.admin, 'quick-navigation', user?.id, activeQuery],
    queryFn: ({ signal }) => listAdminProblems(activeQuery, 'ALL', 1, signal),
    enabled: scope === 'admin' && admin && searching,
    gcTime: 0,
  });
  const allowedSearch = scope === 'site' || admin;
  const problemResults = scope === 'admin' ? adminResults : publicResults;

  const context: Destination[] = [];
  if (scope === 'admin' && admin && adminProblem) {
    const { params, search } = adminProblem;
    for (const { panel, title, icon } of problemTools) {
      context.push({
        id: panel,
        title,
        icon,
        link: {
          to: '/admin/problems/$problemId',
          params,
          search: { ...search, panel },
          replace: true,
          resetScroll: false,
        },
      });
    }
  } else if (siteProblem) {
    context.push({
      id: 'back-to-catalog',
      title: '返回题库',
      icon: ArrowLeft,
      link: {
        to: '/problems',
        search: siteProblem.search.catalog ?? defaultProblemCatalogSearch,
        hash: problemCatalogRowAnchor(siteProblem.params.slug),
      },
    });
  }

  const pages: Destination[] = [];
  if (scope === 'admin') {
    if (admin) {
      for (const entry of adminNavigationEntries) {
        for (const leaf of isAdminNavigationGroup(entry) ? entry.children : [entry]) {
          pages.push({
            id: `admin-${leaf.id}`,
            title: leaf.to === '/admin/problems' ? '题目管理' : leaf.label,
            icon: leaf.icon ?? LayoutDashboard,
            link:
              leaf.to === '/admin/problems'
                ? adminProblemListLink(adminProblem)
                : { to: leaf.to, search: {} },
          });
        }
      }
    }
    pages.push({
      id: 'site-catalog',
      title: '用户端题库',
      icon: BookOpen,
      link: { to: '/problems', search: defaultProblemCatalogSearch },
    });
  } else {
    for (const item of siteNavigationItems) {
      if (siteProblem && item.id === 'problems') continue;
      pages.push({
        id: `site-${item.id}`,
        title: item.label,
        icon: item.id === 'home' ? House : BookOpen,
        link: {
          to: item.to,
          search: item.id === 'problems' ? defaultProblemCatalogSearch : {},
        },
      });
    }
    if (admin)
      pages.push({
        id: 'manage',
        title: '管理后台',
        icon: LayoutDashboard,
        link: { to: '/admin' },
      });
  }

  const found: Destination[] = [];
  if (searching && allowedSearch && !problemResults.isError) {
    if (scope === 'admin' && adminResults.data) {
      const list = { ...defaultAdminProblemSearch, q: requested };
      for (const item of adminResults.data.items.slice(0, 8)) {
        const status =
          item.status === 'ARCHIVED' ? '已归档' : item.visibility === 'PRIVATE' ? '私有' : '公开';
        found.push({
          id: item.id,
          title: item.title,
          description: `${item.slug} · ${status}`,
          icon: BookOpen,
          link: {
            to: '/admin/problems/$problemId',
            params: { problemId: item.id },
            search: { list },
          },
        });
      }
      if (adminResults.data.pagination.totalElements > found.length) {
        found.push({
          id: 'more-results',
          title: '查看全部匹配题目',
          icon: Search,
          link: { to: '/admin/problems', search: list },
        });
      }
    } else if (scope === 'site' && publicResults.data) {
      for (const item of publicResults.data.items) {
        found.push({
          id: item.problemId,
          title: item.title,
          description: item.slug,
          icon: BookOpen,
          link: {
            to: '/problems/$slug',
            params: { slug: item.slug },
            search: { catalog: publicSearch },
          },
        });
      }
      if (publicResults.data.pagination.hasMore) {
        found.push({
          id: 'more-results',
          title: '查看全部匹配题目',
          icon: Search,
          link: { to: '/problems', search: { ...defaultProblemCatalogSearch, q: requested } },
        });
      }
    }
  }

  const keyword = term.toLowerCase();
  const matches = (item: Destination) => item.title.toLowerCase().includes(keyword);
  const groups = [
    { label: '当前题目', items: context.filter(matches) },
    { label: '页面', items: pages.filter(matches) },
    { label: '匹配的题目', items: found },
  ].filter((group) => group.items.length > 0);
  const loading =
    allowedSearch && !composing && term !== '' && (!searching || problemResults.isPending);
  const failed = allowedSearch && searching && problemResults.isError;
  const empty = allowedSearch && searching && !loading && !failed && groups.length === 0;
  const noPermission = scope === 'admin' && !admin;

  return (
    <>
      <Autocomplete.Filter inputValue={query} onInputChange={setQuery}>
        <TextField
          aria-label="搜索题目或页面"
          maxLength={100}
          fullWidth
          className="shrink-0 px-1 pb-3"
        >
          <InputGroup fullWidth variant="secondary">
            <InputGroup.Prefix>
              <Search className="text-muted size-4" aria-hidden />
            </InputGroup.Prefix>
            <InputGroup.Input
              ref={input}
              role="combobox"
              aria-expanded="true"
              placeholder="搜索题目或页面…"
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
            />
          </InputGroup>
        </TextField>
        <Modal.Body className="min-h-0 overscroll-contain">
          <ListBox aria-label="可跳转项目" selectionMode="none" onAction={onChoose}>
            {groups.map((group) => (
              <ListBox.Section key={group.label} id={group.label}>
                <Header>{group.label}</Header>
                {group.items.map((item) => (
                  <ListBox.Item
                    key={item.id}
                    id={item.id}
                    textValue={item.title}
                    href={router.buildLocation(item.link).href}
                    routerOptions={item.link}
                    className="gap-2"
                  >
                    <item.icon className="text-muted size-4" aria-hidden />
                    <span className="min-w-0 flex-1 leading-snug wrap-anywhere">
                      {item.title}
                      {item.description && (
                        <span className="text-muted block font-mono text-xs break-all">
                          {item.description}
                        </span>
                      )}
                    </span>
                    <ArrowUpRight className="text-muted size-3.5" aria-hidden />
                  </ListBox.Item>
                ))}
              </ListBox.Section>
            ))}
          </ListBox>
          {loading ? (
            <Typography type="body-sm" color="muted" className="px-2 py-3" role="status">
              正在搜索题目…
            </Typography>
          ) : null}
          {failed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2">
              <Typography type="body-sm" role="alert">
                题目搜索暂时不可用。
              </Typography>
              <Button size="sm" variant="ghost" onPress={() => void problemResults.refetch()}>
                重试搜索
              </Button>
            </div>
          ) : null}
          {empty ? (
            <Typography type="body-sm" color="muted" className="px-2 py-3" role="status">
              没有匹配的题目或页面。
            </Typography>
          ) : null}
          {noPermission ? (
            <Typography type="body-sm" color="muted" className="px-2 py-3" role="status">
              管理权限暂时无法确认。
            </Typography>
          ) : null}
        </Modal.Body>
      </Autocomplete.Filter>
      <Modal.Footer className="border-separator text-muted mt-3 justify-start gap-x-2 gap-y-1 border-t pt-3 text-xs sm:gap-x-3">
        <span>
          <Kbd className="font-mono">↑↓</Kbd> 选择
        </span>
        <span>
          <Kbd className="font-mono">Enter</Kbd> 打开
        </span>
        <span>
          <Kbd className="font-mono">Esc</Kbd> 关闭
        </span>
      </Modal.Footer>
    </>
  );
}
