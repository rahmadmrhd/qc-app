import { createFileRoute } from '@tanstack/react-router';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { requirePermission } from '@/modules/auth/permissions';
import { QcFormPage } from '@/modules/qcform/components/qc-form-page';

export const Route = createFileRoute('/_app/qcform/new')({
  staticData: { crumb: 'Tambah' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'qcform', 'edit'),
  component: NewQcFormRoute,
});

function NewQcFormRoute() {
  const stack = useStackNavigation();
  return (
    <QcFormPage
      onDone={(id) => stack.replace({ to: '/qcform/$formId', params: { formId: id } })}
      onCancel={() => stack.pop({ to: '/qcform' })}
    />
  );
}
