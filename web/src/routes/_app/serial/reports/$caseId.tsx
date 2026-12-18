import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { requireAnyPermission } from '@/modules/auth/permissions';
import { CaseDetailPage } from '@/modules/serial/components/case-detail-page';
import { serialReportDetailQueryOptions } from '@/modules/serial/queries';

const caseDetailSearchSchema = z.object({
  highlight: z.string().max(100).optional().catch(undefined),
});

export const Route = createFileRoute('/_app/serial/reports/$caseId')({
  validateSearch: (search: Record<string, unknown>) => caseDetailSearchSchema.parse(search),
  staticData: {
    crumb: ({ params, queryClient }) => ({
      label:
        queryClient.getQueryData(serialReportDetailQueryOptions(params.caseId ?? '').queryKey)
          ?.number ?? 'Detail',
    }),
  },
  beforeLoad: ({ context }) =>
    requireAnyPermission(context.queryClient, [
      { module: 'serial', level: 'view' },
      { module: 'serialservice', level: 'view' },
    ]),
  // Laporan yang tak ada, terhapus, atau di luar hak baca ditangani halaman sebagai "tidak ditemukan".
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData(serialReportDetailQueryOptions(params.caseId))
      .catch(() => undefined),
  component: CaseDetailRoute,
});

function CaseDetailRoute() {
  const { caseId } = Route.useParams();
  const { highlight } = Route.useSearch();
  const stack = useStackNavigation();
  return (
    <CaseDetailPage
      key={caseId}
      caseId={caseId}
      highlightSerialId={highlight}
      onRedirectToReport={(reportId, hl) =>
        stack.replace({
          to: '/serial/reports/$caseId',
          params: { caseId: reportId },
          ...(hl ? { search: { highlight: hl } } : {}),
        })
      }
      onBack={() => stack.pop({ to: '/serial/reports' })}
    />
  );
}
