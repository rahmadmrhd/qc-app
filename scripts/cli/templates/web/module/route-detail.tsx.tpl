import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { PageContent } from '@/components/page/page-container';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { ApiError } from '@/lib/api/api-error';
import { can, requirePermission } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { {{pascal}}View } from '@/modules/{{kebab}}/components/{{kebab}}-view';
import { {{camel}}QueryOptions } from '@/modules/{{kebab}}/queries';

export const Route = createFileRoute('/_app/{{kebab}}/${{idParam}}/')({
  staticData: {
    crumb: ({ params, queryClient }) => ({
      label:
        queryClient.getQueryData({{camel}}QueryOptions(queryClient, params.{{idParam}} ?? '').queryKey)
          ?.name ?? 'Detail',
    }),
  },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, '{{permission}}', 'view'),
  // {{Label}} yang tidak ada atau tidak boleh dilihat ditangani halaman sebagai "tidak ditemukan".
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData({{camel}}QueryOptions(context.queryClient, params.{{idParam}}))
      .catch(() => undefined),
  component: {{pascal}}DetailPage,
});

function isMissing(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN');
}

function {{pascal}}DetailPage() {
  const { {{idParam}} } = Route.useParams();
  const stack = useStackNavigation();
  const queryClient = useQueryClient();
  const me = useMe();
  const query = useQuery({{camel}}QueryOptions(queryClient, {{idParam}}));
  if (query.isError && !isMissing(query.error)) throw query.error;
  if (query.isPending) {
    return (
      <PageContent>
        <p className="text-sm text-muted-foreground">Memuat…</p>
      </PageContent>
    );
  }
  return (
    <{{pascal}}View
      {{camel}}={query.data}
      canEdit={can(me, '{{permission}}', 'edit')}
      onBack={() => stack.pop({ to: '/{{kebab}}' })}
      onEdit={() =>
        void stack.push({ to: '/{{kebab}}/${{idParam}}/edit', params: { {{idParam}} } })
      }
    />
  );
}
