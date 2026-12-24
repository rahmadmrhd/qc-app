import { createFileRoute } from '@tanstack/react-router';
import { ArrivalDetailView } from '@/modules/arrival/components/arrival-detail-view';
import { arrivalQueryOptions } from '@/modules/arrival/queries';
import { requirePermission } from '@/modules/auth/permissions';

export const Route = createFileRoute('/_app/serial/barang-masuk/$entryId/')({
  staticData: {
    crumb: ({ params, queryClient }) => ({
      label:
        queryClient.getQueryData(arrivalQueryOptions(params.entryId ?? '').queryKey)?.number ??
        'Detail',
    }),
  },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'arrival', 'view'),
  // Entry yang tak ada atau di luar hak baca ditangani halaman sebagai "tidak ditemukan".
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(arrivalQueryOptions(params.entryId)).catch(() => undefined),
  component: ArrivalDetailRoute,
});

function ArrivalDetailRoute() {
  const { entryId } = Route.useParams();
  return <ArrivalDetailView key={entryId} entryId={entryId} />;
}
