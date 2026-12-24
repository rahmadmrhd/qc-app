import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ArrivalsPage } from '@/modules/arrival/components/arrivals-page';
import { arrivalsSearchSchema } from '@/modules/arrival/lib/list-filter';
import { requirePermission } from '@/modules/auth/permissions';

export const Route = createFileRoute('/_app/serial/barang-masuk/')({
  validateSearch: (search: Record<string, unknown>) => arrivalsSearchSchema.parse(search),
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'arrival', 'view'),
  component: ArrivalsRoute,
});

function ArrivalsRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <ArrivalsPage
      search={search}
      onSearchChange={(patch) =>
        void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })
      }
    />
  );
}
