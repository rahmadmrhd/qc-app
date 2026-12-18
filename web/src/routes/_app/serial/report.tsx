import { createFileRoute, useBlocker } from '@tanstack/react-router';
import { useRef } from 'react';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { leaveBlocker } from '@/lib/leave-blocker';
import { requirePermission } from '@/modules/auth/permissions';
import { ReportPage } from '@/modules/serial/components/report-page';

export const Route = createFileRoute('/_app/serial/report')({
  staticData: { crumb: 'Lapor Rusak', locationAware: true },
  beforeLoad: ({ context }) => requirePermission(context.queryClient, 'serial', 'edit'),
  component: ReportRoute,
});

const LEAVE_MESSAGE =
  'Masih ada unit atau catatan Lapor Rusak yang belum dikirim. Tetap keluar dari halaman ini?';

function ReportRoute() {
  const stack = useStackNavigation();
  const dirty = useRef(false);

  useBlocker({
    shouldBlockFn: leaveBlocker(() => dirty.current && !window.confirm(LEAVE_MESSAGE)),
    enableBeforeUnload: () => dirty.current,
  });

  return (
    <ReportPage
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
