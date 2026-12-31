import { UPDATE_CHECK_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import { APP_BRIDGE_VERSION } from '@countrylock/bridge-contract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { isStandalone } from '@/app/pwa/install';
import { APP_CREATOR, loadServerInfo } from '@/app/shell/app-info';
import { CheckUpdate } from '@/app/shell/check-update';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getBridge, isDesktop } from '@/lib/platform';

interface AboutInfo {
  version: string;
  build: string;
  /** Versi aplikasi Windows; `null` di peramban atau aplikasi lama yang belum melaporkannya. */
  desktopVersion: string | null;
  server: string;
}

async function loadAbout(): Promise<AboutInfo> {
  const bridge = getBridge();
  const [info, desktopVersion, server] = await Promise.all([
    loadServerInfo(),
    bridge && bridge.version >= APP_BRIDGE_VERSION ? bridge.app.version().catch(() => null) : null,
    bridge
      ? bridge.auth.status().then(
          (status) => status.serverUrl,
          () => '',
        )
      : window.location.origin,
  ]);
  return { ...info, desktopVersion, server };
}

function platformLabel(): string {
  if (isDesktop()) return 'Aplikasi desktop (Windows)';
  return isStandalone(window) ? 'Aplikasi terpasang (PWA)' : 'Peramban';
}

/** Dialog "Tentang aplikasi" dari menu akun: nama, versi yang sedang berjalan di server, build, dan pembuatnya. */
export function AboutDialog({ onClose }: { onClose: () => void }) {
  const about = useQuery({ queryKey: ['about'], queryFn: loadAbout, retry: false, gcTime: 0 });
  const bridge = getBridge();
  const [locked, setLocked] = useState(false);
  const pending = about.isError ? 'Tidak dapat dimuat' : 'Memuat…';
  const rows: [string, string][] = [
    ['Nama', 'QC App'],
    ['Versi', about.data ? about.data.version || '—' : pending],
    ['Build', about.data ? about.data.build.slice(0, 7) || '—' : pending],
    ...(about.data?.desktopVersion
      ? ([['Versi aplikasi desktop', about.data.desktopVersion]] as [string, string][])
      : []),
    ...(about.data?.server ? ([['Server', about.data.server]] as [string, string][]) : []),
    ['Dibuka lewat', platformLabel()],
    ['Pembuat', APP_CREATOR],
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && !locked && onClose()}>
      <DialogContent aria-describedby={undefined} data-close-safe="" showCloseButton={!locked}>
        <DialogHeader>
          <div className="flex items-center gap-3">
            <img src="/favicon.svg" alt="" className="size-12 rounded-lg" />
            <div className="min-w-0">
              <DialogTitle>Tentang QC App</DialogTitle>
            </div>
          </div>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        {bridge && bridge.version >= UPDATE_CHECK_BRIDGE_VERSION ? (
          <CheckUpdate bridge={bridge} onLockChange={setLocked} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
