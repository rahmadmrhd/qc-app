import { createFileRoute } from '@tanstack/react-router';
import { requirePermission } from '@/modules/auth/permissions';
import { ProfilesPage } from '@/modules/countrylock-admin/components/profiles-page';
import { filesQueryOptions } from '@/modules/countrylock-admin/queries';

export const Route = createFileRoute('/_app/countrylock/profiles/')({
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'countrylock', 'edit'),
  loader: ({ context }) => context.queryClient.ensureQueryData(filesQueryOptions()),
  component: ProfilesRoute,
});

function ProfilesRoute() {
  return <ProfilesPage />;
}
