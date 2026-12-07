import { Link, useLocation, useMatch } from '@tanstack/react-router';
import { Fragment } from 'react';

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { useHeaderSlot } from '@/components/ui/header-slot';
import {
  type AdminProblemSearch,
  defaultAdminProblemSearch,
} from '@/features/problems/lib/admin-problem-search';

import { adminBreadcrumbsFor, type AdminNavigationLeaf } from './admin-navigation-model';

// 面包屑替代此前写死的「管理中心」：那四个字在任何页面都一样，等于没有信息。
// 层级从导航模型推出，改分组名时两处同时生效（见 adminBreadcrumbsFor）。
function SectionLink({
  label,
  to,
  problemList,
}: {
  label: string;
  to: AdminNavigationLeaf['to'];
  problemList: AdminProblemSearch | undefined;
}) {
  if (to === '/admin/problems') {
    return (
      <Link to={to} search={problemList ?? defaultAdminProblemSearch}>
        {label}
      </Link>
    );
  }
  if (to === '/admin/users')
    return (
      <Link to={to} search={{ page: 1 }}>
        {label}
      </Link>
    );
  return <Link to={to}>{label}</Link>;
}

function AdminBreadcrumbs({ className }: { className?: string }) {
  const { pathname } = useLocation();
  const problemList = useMatch({
    from: '/admin/problems/$problemId',
    shouldThrow: false,
    select: (match) => match.search.list,
  });
  const pageCrumb = useHeaderSlot()?.pageCrumb ?? null;
  const trail = adminBreadcrumbsFor(pathname, pageCrumb);

  return (
    <Breadcrumb className={className}>
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="shrink-0">
          {trail.length === 0 ? (
            <BreadcrumbPage className="font-heading">管理中心</BreadcrumbPage>
          ) : (
            <BreadcrumbLink render={<Link to="/admin">管理中心</Link>} />
          )}
        </BreadcrumbItem>
        {trail.map((crumb, index) => (
          // 分隔符本身是 <li>，与面包屑项并列，不能嵌进项里。
          <Fragment key={crumb.label}>
            <BreadcrumbSeparator />
            <BreadcrumbItem className={index === trail.length - 1 ? 'min-w-0' : 'shrink-0'}>
              {index === trail.length - 1 ? (
                <BreadcrumbPage className="font-heading truncate">{crumb.label}</BreadcrumbPage>
              ) : crumb.to !== undefined ? (
                <BreadcrumbLink
                  render={
                    <SectionLink label={crumb.label} to={crumb.to} problemList={problemList} />
                  }
                />
              ) : (
                // 中间层是分组，没有自己的落地页，因此不做成链接——
                // 可点却点不到任何地方比不可点更糟。
                <span>{crumb.label}</span>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export { AdminBreadcrumbs };
