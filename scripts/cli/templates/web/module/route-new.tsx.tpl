import { createFileRoute } from '@tanstack/react-router';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { requirePermission } from '@/modules/auth/permissions';
import { {{pascal}}FormPage } from '@/modules/{{kebab}}/components/{{kebab}}-form-page';

export const Route = createFileRoute('/_app/{{kebab}}/new')({
  staticData: { crumb: 'Tambah', pageWidth: 'narrow' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, '{{permission}}', 'edit'),
  component: New{{pascal}}Route,
});

// Navigasi rute form HANYA lewat `useStackNavigation` (aturan navigasi ponsel; bukan `navigate` mentah).
function New{{pascal}}Route() {
  const stack = useStackNavigation();
  return (
    <{{pascal}}FormPage
      onDone={(id) => stack.replace({ to: '/{{kebab}}/${{idParam}}', params: { {{idParam}}: id } })}
      onCancel={() => stack.pop({ to: '/{{kebab}}' })}
    />
  );
}
