import { createFileRoute } from '@tanstack/react-router';
import { requirePermission } from '@/modules/auth/permissions';
import { ProfileFormPage } from '@/modules/countrylock-admin/components/profile-form-page';
import { filesQueryOptions } from '@/modules/countrylock-admin/queries';

export const Route = createFileRoute('/_app/countrylock/profiles/$brandId/edit')({
  staticData: { crumb: 'Ubah', pageWidth: 'narrow' },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'countrylock', 'edit'),
  loader: ({ context }) => context.queryClient.ensureQueryData(filesQueryOptions()),
  component: EditProfileRoute,
});

function EditProfileRoute() {
  const { brandId } = Route.useParams();
  return <ProfileFormPage key={brandId} brandId={brandId} />;
}
