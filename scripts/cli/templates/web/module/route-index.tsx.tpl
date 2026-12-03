import { useQuery } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { FilterBar } from '@/components/page/filter-bar';
import { ListPage } from '@/components/page/list-page';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { useUrlSyncedText } from '@/modules/access/lib/use-url-synced-text';
import { can, requirePermission } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { {{pascal}}Table } from '@/modules/{{kebab}}/components/{{kebab}}-table';
import { {{camel}}ListQueryOptions } from '@/modules/{{kebab}}/queries';

const searchSchema = z.object({ q: z.string().max(100).optional().catch(undefined) });

// Halaman index = tujuan butir menu (NAV_GROUPS): tanpa `crumb` dan tanpa `pageWidth`.
export const Route = createFileRoute('/_app/{{kebab}}/')({
  validateSearch: (search: Record<string, unknown>) => searchSchema.parse(search),
  beforeLoad: ({ context }) => requirePermission(context.queryClient, '{{permission}}', 'view'),
  loader: ({ context }) => context.queryClient.ensureQueryData({{camel}}ListQueryOptions()),
  component: {{pascal}}ListRoute,
});

function {{pascal}}ListRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const stack = useStackNavigation();
  const me = useMe();
  const canEdit = can(me, '{{permission}}', 'edit');
  const list = useQuery({{camel}}ListQueryOptions());
  const [text, setText] = useUrlSyncedText(
    search.q ?? '',
    (value) =>
      void navigate({ search: (prev) => ({ ...prev, q: value || undefined }), replace: true }),
  );
  const term = text.trim().toLowerCase();
  const visible = (list.data ?? []).filter(
    (row) => term === '' || row.name.toLowerCase().includes(term),
  );
  const filtered = term !== '';
  const countLabel =
    list.isSuccess && (visible.length > 0 || filtered) ? `${visible.length} {{label}}` : undefined;

  return (
    <ListPage
      title="{{Label}}"
      count={countLabel}
      createAction={
        canEdit
          ? { label: 'Tambah {{label}}', onClick: () => stack.push({ to: '/{{kebab}}/new' }) }
          : undefined
      }
      filters={
        <FilterBar
          search={{
            value: text,
            onChange: setText,
            placeholder: 'Cari nama {{label}}',
            label: 'Cari {{label}}',
          }}
        />
      }
    >
      <{{pascal}}Table
        rows={visible}
        filtered={filtered}
        onClearFilters={() => {
          setText('');
          void navigate({ search: {}, replace: true });
        }}
        isLoading={list.isPending}
        isError={list.isLoadingError}
        onRetry={() => void list.refetch()}
      />
    </ListPage>
  );
}
