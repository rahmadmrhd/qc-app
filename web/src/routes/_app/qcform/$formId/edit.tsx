import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { useFrozen } from '@/hooks/use-frozen';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { requirePermission } from '@/modules/auth/permissions';
import { QcFormPage } from '@/modules/qcform/components/qc-form-page';
import { qcFormQueryOptions } from '@/modules/qcform/queries';

export const Route = createFileRoute('/_app/qcform/$formId/edit')({
  staticData: {
    crumb: ({ params, queryClient }) => {
      const name = queryClient.getQueryData(qcFormQueryOptions(params.formId ?? '').queryKey)?.name;
      return [{ label: name ?? 'Detail', to: '/qcform/$formId', params }, { label: 'Ubah' }];
    },
  },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'qcform', 'edit'),
  // Form terhapus tak dapat diubah (pulihkan dulu): arahkan ke View yang memuat banner Terhapus.
  loader: async ({ context, params }) => {
    const form = await context.queryClient.ensureQueryData(qcFormQueryOptions(params.formId));
    if (form.deleted) {
      throw redirect({ to: '/qcform/$formId', params: { formId: params.formId }, replace: true });
    }
    return form;
  },
  component: EditQcFormRoute,
});

function EditQcFormRoute() {
  const { formId } = Route.useParams();
  const stack = useStackNavigation();
  const { data } = useSuspenseQuery(qcFormQueryOptions(formId));
  // Versi saat halaman dibuka: muat ulang di latar tidak me-reset isian; versi usang ditolak server.
  const form = useFrozen(data);
  return (
    <QcFormPage
      form={form}
      onDone={(id) => stack.pop({ to: '/qcform/$formId', params: { formId: id } })}
      onCancel={() => stack.pop({ to: '/qcform/$formId', params: { formId } })}
    />
  );
}
