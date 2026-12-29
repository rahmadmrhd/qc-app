// Status bar Country Lock di halaman lain (keputusan pemilik 2026-12-30): tampil hanya selagi ada perangkat atau proses.
// Hanya membaca keadaan yang diterbitkan runtime; di peramban runtime tak pernah ada, jadi tak pernah tampil.
import { Link, useRouterState } from '@tanstack/react-router';
import { cn } from 'cn';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PROGRESS_LABELS } from '@/modules/countrylock/components/workbench/result-panel';
import { countryLabel } from '@/modules/countrylock/lib/device-records';
import { useCountryLockRuntime } from '@/modules/countrylock/lib/runtime-store';
import type { CountryLockCore } from '@/modules/countrylock/use-country-lock-core';

/** Baris log terakhir yang ditampilkan di panel. */
const LOG_LINES = 5;

interface Item {
  label: string;
  value: string;
  /** Keterangan tambahan saat disorot. */
  hint: string;
  warn?: true;
}

interface View {
  items: Item[];
  log: string[];
  devices: { key: string; text: string }[];
  held: string | null;
}

function viewOf({ lock, multi, multiRunning }: CountryLockCore): View | null {
  const snapshot = multi.snapshot;
  if (snapshot && (multiRunning || snapshot.counts.injecting > 0)) {
    const { counts } = snapshot;
    const held = multiRunning ? snapshot.blockedReason : lock.injectBlocker;
    const total = `${snapshot.devices.length} perangkat (${counts.active} aktif)`;
    return {
      items: [
        { label: 'Aktif', value: String(counts.injecting), hint: total },
        { label: 'Antre', value: String(counts.queued), hint: `Menunggu: ${counts.waiting}` },
        { label: 'Selesai', value: String(counts.success), hint: total },
        { label: 'Gagal', value: String(counts.failed), hint: total },
      ],
      log: [],
      devices: snapshot.devices
        .filter((device) => device.status !== 'disconnected')
        .map((device) => ({
          key: device.mac,
          text: [device.serial || device.ip, device.message].filter(Boolean).join(' · '),
        })),
      held,
    };
  }
  const { state, device, progress, tipe } = lock;
  if (!state.injecting && !lock.deviceConnected) return null;
  const serial = device?.info?.serial || device?.serial || '';
  const port = lock.routerRotation.status?.activePort || device?.interface || '';
  const stage = progress?.running ? PROGRESS_LABELS[progress.stage as 'connecting'] : null;
  const rows: Item[] = [
    { label: 'Interface', value: port, hint: 'Port router jump yang aktif' },
    { label: 'SN', value: serial, hint: device?.info?.model ?? '' },
    { label: 'IP', value: device?.address ?? '', hint: 'Alamat perangkat' },
    {
      label: 'Negara',
      value: countryLabel(device?.info?.country ?? ''),
      hint: 'Terbaca dari perangkat',
    },
    { label: 'Tipe', value: tipe?.name ?? '', hint: 'Tipe yang dipilih' },
    { label: 'Progres', value: stage ?? '', hint: 'Tahap inject' },
  ];
  return {
    items: rows.filter((item) => item.value !== ''),
    log: (device?.log ?? []).slice(-LOG_LINES).map((line) => line.text),
    devices: [],
    held: state.injecting ? null : lock.injectBlocker,
  };
}

function Panel({ view }: { view: View }) {
  return (
    // `data-close-safe`: bukan isian, jadi tak menahan penutupan jendela.
    <PopoverContent
      data-close-safe=""
      side="top"
      align="start"
      className="max-h-[60dvh] w-80 overflow-y-auto"
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {view.items.map((item) => (
          <div key={item.label} className="contents">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className="break-words">{item.value}</dd>
          </div>
        ))}
      </dl>
      {view.held ? <p className="text-warning-text">Tertahan: {view.held}</p> : null}
      {view.devices.length > 0 ? (
        <ul aria-label="Perangkat" className="flex flex-col gap-1">
          {view.devices.map((device) => (
            <li key={device.key} className="break-words">
              {device.text}
            </li>
          ))}
        </ul>
      ) : null}
      {view.log.length > 0 ? (
        <ul aria-label="Log" className="flex flex-col gap-1 text-muted-foreground text-xs">
          {view.log.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: log tak punya id dan hanya bertambah
            <li key={index} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      <Button asChild size="sm" color="primary" variant="solid">
        <Link to="/country-lock">Buka Country Lock</Link>
      </Button>
    </PopoverContent>
  );
}

/** Tingginya diukur ke `--status-bar-h` (bar aksi bawah, FAB, dan spanduk bergeser) dan ikut `useViewportFit`. */
function Bar({ view, className }: { view: View; className?: string | undefined }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = ref.current;
    const root = document.documentElement;
    if (!node) return;
    const measure = () => root.style.setProperty('--status-bar-h', `${node.offsetHeight}px`);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--status-bar-h');
    };
  }, []);
  const items: Item[] = view.held
    ? [...view.items, { label: 'Tertahan', value: view.held, hint: view.held, warn: true }]
    : view.items;
  return (
    <section
      ref={ref}
      data-app-banner=""
      aria-label="Status Country Lock"
      className={cn(
        'sticky bottom-0 z-30 flex items-center gap-1 overflow-x-auto border-t bg-card px-2 py-1 text-xs',
        className,
      )}
    >
      {items.map((item) => (
        <Popover key={item.label}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button size="sm" variant="ghost" color="secondary" className="shrink-0 gap-1">
                  <span className="text-muted-foreground">{item.label}</span>
                  <span className={cn('max-w-48 truncate', item.warn && 'text-warning-text')}>
                    {item.value}
                  </span>
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent side="top">{item.hint || item.value}</TooltipContent>
          </Tooltip>
          <Panel view={view} />
        </Popover>
      ))}
    </section>
  );
}

export function CountryLockStatusBar({ className }: { className?: string }) {
  const core = useCountryLockRuntime();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Halaman Country Lock sudah menampilkannya sendiri.
  const view = core && pathname !== '/country-lock' ? viewOf(core) : null;
  return view && view.items.length > 0 ? <Bar view={view} className={className} /> : null;
}
