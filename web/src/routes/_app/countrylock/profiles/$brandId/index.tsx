import { createFileRoute } from '@tanstack/react-router';
import { requirePermission } from '@/modules/auth/permissions';
import { ProfileView } from '@/modules/countrylock-admin/components/profile-view';
import { filesQueryOptions } from '@/modules/countrylock-admin/queries';

export const Route = createFileRoute('/_app/countrylock/profiles/$brandId/')({
  staticData: { crumb: 'Profil' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'countrylock', 'edit'),
  loader: ({ context }) => context.queryClient.ensureQueryData(filesQueryOptions()),
  component: ProfileRoute,
});

function ProfileRoute() {
  const { brandId } = Route.useParams();
  return <ProfileView key={brandId} brandId={brandId} />;
}
