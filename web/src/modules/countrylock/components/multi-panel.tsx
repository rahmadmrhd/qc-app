import type { BundleDto } from '@countrylock/bridge-contract';
import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { Radar } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { UseMulti } from '../use-multi';
import type { UseMultiBrand } from '../use-multi-brand';
import { MultiCredentialPanel } from './multi-credential-panel';
import { type DeviceFilter, filterDevices, MultiDeviceTable } from './multi-device-table';
import { MultiForm } from './multi-form';

const BADGES: { filter: DeviceFilter; label: string; tone: string }[] = [
  { filter: 'waiting', label: 'Menunggu', tone: 'border-border' },
  { filter: 'queued', label: 'Antri', tone: 'border-warning-text/35' },
  { filter: 'injecting', label: 'Inject', tone: 'border-info-text/35' },
  { filter: 'success', label: 'Selesai', tone: 'border-success-text/35' },
  { filter: 'failed', label: 'Gagal', tone: 'border-destructive-text/35' },
];

/**
 * Panel mode Multi-Device: form batch, tombol aksi massal, kredensial tambahan, lencana ringkasan, dan tabel perangkat.
 * Semua keadaan mesin berasal dari snapshot proses utama (`multi.snapshot`); panel ini hanya menampilkan dan mengirim perintah.
 */
export function MultiPanel({
  bundle,
  catalog,
  multi,
  merk,
  injectBlocker,
  startHeld,
  onViewDevice,
  children,
}: {
  bundle: BundleDto;
  catalog: DesktopCatalogDto | null;
  multi: UseMulti;
  /** Merk batch Multi; dipegang halaman agar bertahan saat panel dilepas. */
  merk: UseMultiBrand;
  /** Alasan inject ditahan (unduhan bundel, draft penuh/rusak), untuk ditampilkan sebelum batch dimulai. */
  injectBlocker: string | null;
  /** Memulai batch ikut dikunci (bundel sedang diunduh); alasannya ada di `injectBlocker`. */
  startHeld: boolean;
  /** Membuka halaman web satu perangkat di penampil (jembatan v16); tanpa ini tombol "Lihat" tak tampil. */
  onViewDevice?: (mac: string) => void;
  /**
   * Penyusun tata letak (ruang kerja dua kolom): menerima `controls` (form dan aksi massal) dan `monitoring` (daftar
   * perangkat) terpisah, lalu halaman menempatkannya. Tanpa ini keduanya dirender berurutan.
   */
  children?: (parts: { controls: ReactNode; monitoring: ReactNode }) => ReactNode;
}) {
  const { snapshot, actions } = multi;
  const running = snapshot?.running === true;
  const [filter, setFilter] = useState<DeviceFilter | null>(null);

  const devices = snapshot?.devices ?? [];
  const counts = snapshot?.counts;
  const shown = filterDevices(devices, filter);
  const heldReason = running ? (snapshot?.blockedReason ?? null) : injectBlocker;

  const controls = (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>Multi-Device (Ubiquiti)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <MultiForm
          bundle={bundle}
          catalog={catalog}
          multi={multi}
          merk={merk}
          startHeld={startHeld}
        />

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            color="primary"
            disabled={!running}
            onClick={actions.scan}
          >
            <Radar />
            Scan
          </Button>
          <Button type="button" disabled={!running} onClick={actions.injectAll}>
            Inject All
          </Button>
          <Button
            type="button"
            variant="outline"
            color="primary"
            disabled={!running}
            onClick={actions.stopQueue}
          >
            Stop Antrean
          </Button>
          <Button
            type="button"
            variant="soft"
            color="destructive"
            disabled={!running}
            onClick={actions.cancelAll}
          >
            Cancel All
          </Button>
        </div>

        {snapshot?.message ? (
          <p role="status" className="text-sm">
            {snapshot.message}
          </p>
        ) : null}
        {heldReason !== null ? (
          <p role="status" className="text-sm text-warning-text">
            Inject ditahan: {heldReason}
          </p>
        ) : null}
        {running && snapshot?.queueStopped ? (
          <p role="status" className="text-sm text-warning-text">
            Antrean sedang berhenti: tekan Inject All atau nyalakan Auto Inject untuk melanjutkan.
            Perangkat yang dibatalkan hanya diulang lewat Retry atau Inject All.
          </p>
        ) : null}
        {multi.error ? (
          <Alert color="destructive" icon={false}>
            <AlertDescription>{multi.error}</AlertDescription>
          </Alert>
        ) : null}

        <MultiCredentialPanel
          count={snapshot?.credentialCount ?? 0}
          onAdd={actions.addCredential}
        />
      </CardContent>
    </Card>
  );

  const monitoring = (
    <section
      aria-label="Daftar perangkat Multi"
      className="space-y-3 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Perangkat Multi</h2>
        <span className="text-sm text-muted-foreground">
          {devices.length} perangkat ({counts?.active ?? 0} aktif)
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {BADGES.map(({ filter: key, label, tone }) => {
          const active = filter === key;
          return (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={active ? 'solid' : 'outline'}
              color="primary"
              aria-pressed={active}
              className={cn(!active && tone)}
              onClick={() => setFilter(active ? null : key)}
            >
              {label} {counts?.[key] ?? 0}
            </Button>
          );
        })}
      </div>
      <MultiDeviceTable
        devices={shown}
        unrecorded={multi.unrecorded}
        actions={{
          onInject: actions.injectDevice,
          onCancel: actions.cancelDevice,
          onOpenWeb: actions.openWeb,
          onView: onViewDevice,
        }}
      />
    </section>
  );

  if (children) return <>{children({ controls, monitoring })}</>;
  return (
    <>
      {controls}
      {monitoring}
    </>
  );
}
