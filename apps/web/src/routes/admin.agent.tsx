import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { AgentPage } from '@/features/agent/components/agent-page';

export const Route = createFileRoute('/admin/agent')({
  validateSearch: z.object({ chat: z.string().uuid().optional().catch(undefined) }),
  component: AgentRoute,
});
function AgentRoute() {
  const { chat } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AgentPage
      chatId={chat}
      select={(id, replace = false) =>
        void navigate({ search: id ? { chat: id } : {}, replace, resetScroll: false })
      }
    />
  );
}
