import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useFrozen } from '@/hooks/use-frozen';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { requirePermission } from '@/modules/auth/permissions';
import { {{pascal}}FormPage } from '@/modules/{{kebab}}/components/{{kebab}}-form-page';
import { {{camel}}QueryOptions } from '@/modules/{{kebab}}/queries';

export const Route = createFileRoute('/_app/{{kebab}}/${{idParam}}/edit')({
  staticData: {
    crumb: ({ params, queryClient }) => {
      const name = queryClient.getQueryData(
        {{camel}}QueryOptions(queryClient, params.{{idParam}} ?? '').queryKey,
      )?.name;
      return [{ label: name ?? 'Detail', to: '/{{kebab}}/${{idParam}}', params }, { label: 'Ubah' }];
    },
    pageWidth: 'narrow',
  },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, '{{permission}}', 'edit'),
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData({{camel}}QueryOptions(context.queryClient, params.{{idParam}})),
  component: Edit{{pascal}}Route,
});

function Edit{{pascal}}Route() {
  const { {{idParam}} } = Route.useParams();
  const stack = useStackNavigation();
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery({{camel}}QueryOptions(queryClient, {{idParam}}));
  // Dibekukan: muat ulang latar (tiap 30 dtk) tidak boleh mengganti nilai awal form yang sedang diisi.
  const {{camel}} = useFrozen(data);
  return (
    <{{pascal}}FormPage
      {{camel}}={{{camel}}}
      onDone={(id) => stack.pop({ to: '/{{kebab}}/${{idParam}}', params: { {{idParam}}: id } })}
      onCancel={() => stack.pop({ to: '/{{kebab}}/${{idParam}}', params: { {{idParam}} } })}
    />
  );
}
