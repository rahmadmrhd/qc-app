import { SERIAL_REPORT_LIMITS } from '@shared/serials';
import { createFileRoute, useBlocker } from '@tanstack/react-router';
import { useRef } from 'react';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { leaveBlocker } from '@/lib/leave-blocker';
import { requirePermission } from '@/modules/auth/permissions';
import { ReportPage } from '@/modules/serial/components/report-page';

export const Route = createFileRoute('/_app/serial/report')({
  validateSearch: (search: Record<string, unknown>): { ids?: string[] } => {
    const ids = Array.isArray(search.ids)
      ? [...new Set(search.ids.filter((id): id is string => typeof id === 'string'))].slice(
          0,
          SERIAL_REPORT_LIMITS.unitsMax,
        )
      : [];
    return ids.length > 0 ? { ids } : {};
  },
  staticData: { crumb: 'Lapor Rusak', locationAware: true },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'serial', 'edit'),
  component: ReportRoute,
});

const LEAVE_MESSAGE =
  'Masih ada unit atau catatan Lapor Rusak yang belum dikirim. Tetap keluar dari halaman ini?';

function ReportRoute() {
  const stack = useStackNavigation();
  const { ids } = Route.useSearch();
  const dirty = useRef(false);

  useBlocker({
    shouldBlockFn: leaveBlocker(() => dirty.current && !window.confirm(LEAVE_MESSAGE)),
    enableBeforeUnload: () => dirty.current,
  });

  return (
    <ReportPage
      {...(ids ? { prefillIds: ids } : {})}
      onCancel={() => stack.pop({ to: '/serial' })}
      onDirtyChange={(next) => {
        dirty.current = next;
      }}
      onOpenReport={(reportId, highlight) =>
        stack.replace({
          to: '/serial/reports/$caseId',
          params: { caseId: reportId },
          ...(highlight ? { search: { highlight } } : {}),
        })
      }
      onOpenSerial={(id, caseId) =>
        caseId
          ? stack.replace({ to: '/serial/reports/$caseId', params: { caseId } })
          : stack.replace({ to: '/serial/$serialId', params: { serialId: id } })
      }
    />
  );
}
