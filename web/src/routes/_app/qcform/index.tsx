import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { useUrlSyncedText } from '@/modules/access/lib/use-url-synced-text';
import { requirePermission } from '@/modules/auth/permissions';
import { QcFormsPage } from '@/modules/qcform/components/qc-forms-page';

const searchSchema = z.object({
  q: z.string().max(100).optional().catch(undefined),
  status: z.enum(['active', 'inactive', 'deleted']).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/qcform/')({
  validateSearch: (search: Record<string, unknown>) => searchSchema.parse(search),
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'qcform', 'view'),
  component: QcFormListRoute,
});

function QcFormListRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const stack = useStackNavigation();
  const [text, setText] = useUrlSyncedText(
    search.q ?? '',
    (value) =>
      void navigate({ search: (prev) => ({ ...prev, q: value || undefined }), replace: true }),
  );
  return (
    <QcFormsPage
      query={text}
      status={search.status ?? 'all'}
      onQueryChange={setText}
      onStatusChange={(next) =>
        void navigate({
          search: (prev) => ({ ...prev, status: next === 'all' ? undefined : next }),
          replace: true,
        })
      }
      onClearFilters={() => {
        setText('');
        void navigate({ search: {}, replace: true });
      }}
      onCreate={() => stack.push({ to: '/qcform/new' })}
      onEdit={(form) => stack.push({ to: '/qcform/$formId/edit', params: { formId: form.id } })}
    />
  );
}
