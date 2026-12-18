import { createFileRoute, Outlet } from '@tanstack/react-router';

export const Route = createFileRoute('/admin/languages')({
  validateSearch: (search): { q?: string } =>
    typeof search.q === 'string' && search.q ? { q: search.q.slice(0, 100) } : {},
  component: Outlet,
});
