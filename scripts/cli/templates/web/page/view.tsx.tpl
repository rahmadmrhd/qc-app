import { createFileRoute } from '@tanstack/react-router';
import { DetailList, ViewPage, ViewSection } from '@/components/page/view-page';
import { requirePermission } from '@/modules/auth/permissions';

// Rute detail (`$param`) wajib punya `crumb`. Ganti label tetap di bawah dengan nama record dari cache query
// (contoh: web/src/routes/_app/customer/$customerId.tsx).
export const Route = createFileRoute('/_app/{{module}}/{{page}}/${{param}}')({
  staticData: { crumb: '{{title}}' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, '{{permission}}', 'view'),
  component: {{pascal}}Page,
});

function {{pascal}}Page() {
  const { {{param}} } = Route.useParams();
  // Ganti dengan `useQuery(...)` dari queries.ts modul; tangani data yang tidak ditemukan seperti View lain.
  return (
    <ViewPage title="{{title}}">
      <ViewSection title="Identitas">
        <DetailList items={[{ label: 'Id', value: {{param}} }]} />
      </ViewSection>
    </ViewPage>
  );
}
