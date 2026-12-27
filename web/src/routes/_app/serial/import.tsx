import { createFileRoute } from '@tanstack/react-router';
import { requirePermission } from '@/modules/auth/permissions';
import { SerialImportPage } from '@/modules/serial/components/import-page';

export const Route = createFileRoute('/_app/serial/import')({
  staticData: { crumb: 'Impor' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'serial', 'edit'),
  component: ImportSerialRoute,
});

function ImportSerialRoute() {
  return <SerialImportPage />;
}
