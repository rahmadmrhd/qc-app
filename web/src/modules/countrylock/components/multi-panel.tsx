// Potongan mode Multi-Device untuk ruang kerja gaya editor (Task 9): `MultiForm` apa adanya untuk
// `ControlPanel.sections.target` (judul "Konfigurasi batch" dipasang pemanggil), tombol batch (Scan/Inject All/Stop
// Antrean/Cancel All) + pesan status untuk footer panel kontrol yang selalu terlihat, dan tabel perangkat
// (`workbench/multi-device-table.tsx`, kit `DataTable`) untuk `EditorArea.deviceTable`/`editorLeft`.
//
// Kredensial TIDAK lagi lewat `MultiCredentialPanel`/`multi.actions.addCredential`: proses utama berbagi
// SATU kolam kredensial untuk Multi dan Tunggal (Task 12, `credentialStore` yang sama disuntik ke `createMultiPorts`
// di `desktop/src/main/index.ts`, lihat komentar "Kolam kredensial tambahan: SATU untuk mesin Multi dan jalur
// Tunggal"), jadi pemanggil (halaman) memakai `CredentialSection`/`credentialQueue` yang SAMA dengan mode Tunggal;
// Tombol kunci pada baris perangkat membuka dialog kredensial lewat `onOpenCredentials(mac)`.
//
// Bulk Inject/Stop (§5.10, pola `rowAction` aplikasi lama) HANYA mengirim MAC yang statusnya memang menerima aksi
// itu (`inject`/`retry` untuk Inject, `cancel` untuk Stop): tanpa penyaringan ini, "pilih semua -> Inject" akan
// memanggil `injectDevice` ulang untuk perangkat yang sudah `success`, yang TIDAK dijaga mesin Multi untuk aksi
// manual per-perangkat (lihat CLAUDE.md, catatan `alreadyRegistered`). Perangkat yang tak lolos saringan dilewati
// diam-diam; jumlah pada toast `useBulkAction` mengikuti jumlah yang DIPILIH, bukan yang benar-benar diproses (sudah
// begitu pada kit `DataTable`, tidak diubah di sini).

import type { BundleDto, MultiDeviceDto } from '@countrylock/bridge-contract';
import type { DeviceStatus } from '@countrylock/multi/types';
import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { normalizeSerial } from '@shared/serials';
import { Radar } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RowAction, RowSelection } from '@/components/data-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { countryLabel, isIndonesia } from '../lib/device-records';
import type { MultiActions, UseMulti } from '../use-multi';
import type { UseMultiBrand } from '../use-multi-brand';
import { needsCredential } from '../use-multi-credential';
import { MultiForm } from './multi-form';
import { MultiDeviceTable, type MultiRow } from './workbench/multi-device-table';

const STATUS_LABEL: Record<DeviceStatus, string> = {
  waiting: 'Menunggu',
  pinging: 'Ping',
  fetching_info: 'Baca info',
  ready: 'Siap',
  queued: 'Antri',
  injecting: 'Inject',
  success: 'Selesai',
  failed: 'Gagal',
  disconnected: 'Terputus',
};

/**
 * Aksi inject pada satu baris: Inject (siap), Retry (gagal, atau menunggu dengan kredensial habis = coba kredensial
 * dari awal), Cancel (antri/sedang inject). Perangkat selesai tidak punya aksi inject. Dipakai JUGA untuk menyaring
 * bulk Inject/Stop (lihat komentar berkas) — satu definisi, bukan dua.
 */
export function rowAction(device: MultiDeviceDto): 'inject' | 'retry' | 'cancel' | null {
  switch (device.status) {
    case 'ready':
      return 'inject';
    case 'failed':
      return 'retry';
    case 'waiting':
      return device.credentialsExhausted ? 'retry' : null;
    case 'queued':
    case 'injecting':
      return 'cancel';
    default:
      return null;
  }
}

/** Catatan sesi (aplikasi lama): "belum tercatat di draft" (sinyal kehilangan data, diutamakan), lalu "sudah
 *  di-inject sesi ini" atau "serial sudah ada di draft". `null` bila tak ada yang berlaku. */
function statusNote(device: MultiDeviceDto, unrecorded: ReadonlySet<string>): string | null {
  if (unrecorded.has(device.mac)) return 'belum tercatat di draft';
  if (device.injectedThisSession) return 'sudah di-inject sesi ini';
  if (device.alreadyRegistered) return 'serial sudah ada di draft';
  return null;
}

const STATUS_TONE: Record<DeviceStatus, NonNullable<MultiRow['tone']>> = {
  waiting: 'secondary',
  pinging: 'secondary',
  fetching_info: 'secondary',
  ready: 'primary',
  queued: 'warning',
  injecting: 'info',
  success: 'success',
  failed: 'destructive',
  disconnected: 'secondary',
};

/**
 * Status yang ditampilkan; status mesin tidak diubah. Sesudah inject, "Selesai" hanya bila negara Indonesia terbaca
 * (juga saat perangkat muncul lagi sebagai "Siap" sesudah reboot); `success` bernegara lain masih perlu dicek.
 */
function shownStatus(device: MultiDeviceDto, injectedSerials: ReadonlySet<string>) {
  const { status } = device;
  const injected =
    status === 'success' ||
    (status === 'ready' &&
      (device.injectedThisSession || injectedSerials.has(normalizeSerial(device.serial))));
  if (!injected) return { label: STATUS_LABEL[status], tone: STATUS_TONE[status] };
  return isIndonesia(device.country)
    ? { label: 'Selesai', tone: 'success' as const }
    : status === 'success'
      ? { label: 'Perlu dicek ulang', tone: 'warning' as const }
      : { label: STATUS_LABEL[status], tone: STATUS_TONE[status] };
}

/** `MultiDeviceDto` (mesin) → `MultiRow` (tabel kit `DataTable`, Task 6): status sebagai SATU baris teks karena
 *  `MultiRow.status` hanya string, bukan lagi badge + catatan terpisah seperti aplikasi lama. */
export function multiRowOf(
  device: MultiDeviceDto,
  unrecorded: ReadonlySet<string>,
  /** Serial (ternormalisasi) yang di draft tercatat berhasil di-inject. */
  injectedSerials: ReadonlySet<string> = new Set(),
): MultiRow {
  const note = statusNote(device, unrecorded);
  const { label, tone } = shownStatus(device, injectedSerials);
  return {
    mac: device.mac,
    ip: device.ip,
    model: device.model,
    serial: device.serial,
    status: note ? `${label} · ${note}` : label,
    tone,
    busy: device.status === 'injecting',
    country: countryLabel(device.country),
    pingable: device.pingable,
    credentialsExhausted: device.credentialsExhausted,
  };
}

function rowActionsOf(
  device: MultiDeviceDto | undefined,
  actions: MultiActions,
  onFillCredential: (mac: string) => void,
  onTerminal?: (mac: string) => void,
): RowAction[] {
  if (!device) return [];
  const act = rowAction(device);
  const entries: RowAction[] = [];
  if (needsCredential(device)) {
    entries.push({
      id: 'credential',
      action: 'credential',
      label: `Isi kredensial ${device.mac}`,
      shortLabel: 'Isi kredensial',
      onSelect: () => onFillCredential(device.mac),
    });
  }
  if (act === 'inject' || act === 'retry') {
    entries.push({
      id: 'inject',
      action: 'resume',
      label: `${act === 'retry' ? 'Retry' : 'Inject'} ${device.mac}`,
      shortLabel: act === 'retry' ? 'Retry' : 'Inject',
      onSelect: () => actions.injectDevice(device.mac),
    });
  }
  if (act === 'cancel') {
    entries.push({
      id: 'cancel',
      action: 'cancel',
      label: `Cancel ${device.mac}`,
      onSelect: () => actions.cancelDevice(device.mac),
    });
  }
  if (onTerminal && device.ip !== '') {
    const reason =
      device.status === 'injecting'
        ? 'Perangkat sedang di-inject'
        : device.status === 'disconnected'
          ? 'Perangkat terputus'
          : null;
    entries.push({
      id: 'terminal',
      action: 'terminal',
      label: `Terminal ${device.mac}`,
      shortLabel: 'Terminal',
      disabled: reason !== null,
      ...(reason === null ? {} : { disabledReason: reason }),
      onSelect: () => onTerminal(device.mac),
    });
  }
  return entries;
}

/** Potongan siap-tempel yang dihasilkan `MultiPanel` untuk disusun pemanggil (`ControlPanel.sections.target`,
 *  footer panel kontrol, dan `EditorArea.deviceTable`/`editorLeft`); lihat komentar berkas. */
export interface MultiPanelParts {
  /** Isi `ControlPanel.sections.target` (`MultiForm` apa adanya; judul "Konfigurasi batch" milik pemanggil). */
  target: ReactNode;
  /** Isi footer panel kontrol: Auto Inject + Mulai/Hentikan (diisi `MultiForm`) dan pesan status. */
  footer: ReactNode;
  /** Scan/Inject All/Stop Antrean/Cancel All, di atas tabel perangkat. */
  toolbar: ReactNode;
  /** Tabel perangkat (`EditorArea.deviceTable`, dan `editorLeft` pada rentang `small`). */
  deviceTable: ReactNode;
  /** Ringkasan baris terpilih (`EditorArea.selected`); `undefined` bila belum ada yang dipilih. */
  selected: ReactNode | undefined;
}

/**
 * Fungsi murni berbasis React (TANPA hook di dalamnya — tidak dipanggil lewat JSX `<MultiPanel/>`, melainkan sebagai
 * fungsi biasa `MultiPanel({...})` yang hasilnya disusun pemanggil, karena potongannya menuju tiga bagian ruang
 * kerja yang terpisah secara layout (Task 5 panel kontrol, Task 6 editor). Semua keadaan mesin berasal dari
 * `multi.snapshot`; berkas ini hanya menyusun markup dan mengirim perintah.
 */
export function MultiPanel({
  bundle,
  catalog,
  multi,
  merk,
  injectBlocker,
  startHeld,
  selectedMac,
  onSelectRow,
  selection,
  onOpenCredentials,
  injectedSerials,
  actionSlot,
  onActionSlot,
  onTerminal,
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
  /** MAC baris yang sedang ditampilkan di penampil; `null` = belum ada yang dipilih. */
  selectedMac: string | null;
  onSelectRow(mac: string): void;
  selection: RowSelection;
  /** Membuka bagian "Kredensial" di panel kontrol (tombol inline "Isi kredensial…" pada baris ditolak). */
  onOpenCredentials(mac: string): void;
  injectedSerials?: ReadonlySet<string>;
  /** Elemen footer tempat `MultiForm` menaruh Auto Inject dan Mulai (keadaannya tetap milik form). */
  actionSlot: HTMLElement | null;
  onActionSlot(element: HTMLElement | null): void;
  /** Membuka terminal perangkat; tiada di jembatan lama. */
  onTerminal?: (mac: string) => void;
}): MultiPanelParts {
  const { snapshot, actions } = multi;
  const running = snapshot?.running === true;
  const devices = snapshot?.devices ?? [];
  const byMac = new Map(devices.map((device) => [device.mac, device] as const));
  const heldReason = running ? (snapshot?.blockedReason ?? null) : injectBlocker;

  const target = (
    <MultiForm
      bundle={bundle}
      catalog={catalog}
      multi={multi}
      merk={merk}
      startHeld={startHeld}
      actionSlot={actionSlot}
    />
  );

  const toolbar = (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        color="primary"
        disabled={!running}
        onClick={actions.scan}
      >
        <Radar />
        Scan
      </Button>
      <Button type="button" size="sm" disabled={!running} onClick={actions.injectAll}>
        Inject All
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        color="primary"
        disabled={!running}
        onClick={actions.stopQueue}
      >
        Stop Antrean
      </Button>
      <Button
        type="button"
        size="sm"
        variant="soft"
        color="destructive"
        disabled={!running}
        onClick={actions.cancelAll}
      >
        Cancel All
      </Button>
    </>
  );

  const footer = (
    <div className="space-y-2">
      <div ref={onActionSlot} />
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
    </div>
  );

  const rows: MultiRow[] = devices.map((device) =>
    multiRowOf(device, multi.unrecorded, injectedSerials),
  );
  const deviceTable = (
    <MultiDeviceTable
      rows={rows}
      selectedMac={selectedMac}
      onSelectRow={onSelectRow}
      selection={selection}
      onBulk={{
        // Hanya MAC yang statusnya menerima aksi itu (lihat komentar berkas); mesin tidak menjaga ini sendiri untuk
        // aksi manual per-perangkat. Tanpa `remove`: mesin Multi tidak punya aksi hapus manual (lease DHCP berakhir
        // = baris hilang otomatis), jadi tombol "Hapus" di bar massal TIDAK ditawarkan (Task 6, `remove` opsional).
        inject: (macs) => {
          for (const mac of macs) {
            const device = byMac.get(mac);
            const act = device ? rowAction(device) : null;
            if (act === 'inject' || act === 'retry') actions.injectDevice(mac);
          }
        },
        stop: (macs) => {
          for (const mac of macs) {
            const device = byMac.get(mac);
            if (device && rowAction(device) === 'cancel') actions.cancelDevice(mac);
          }
        },
      }}
      rowActions={(row) => rowActionsOf(byMac.get(row.mac), actions, onOpenCredentials, onTerminal)}
    />
  );

  const selectedDevice = selectedMac !== null ? byMac.get(selectedMac) : undefined;
  const selected = selectedDevice
    ? `${selectedDevice.mac} · ${selectedDevice.ip === '' ? '—' : selectedDevice.ip} · ${STATUS_LABEL[selectedDevice.status]}`
    : undefined;

  return { target, footer, toolbar, deviceTable, selected };
}
