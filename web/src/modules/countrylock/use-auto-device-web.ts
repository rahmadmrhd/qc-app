// Membuka penampil web perangkat tanpa klik: saat ping pertama kali hijau (mode tunggal) dan setiap ping merah lalu hijau
// lagi (kedua mode; perangkat baru restart atau fisiknya berganti). Memakai `open`, bukan `reload`: tampilan dan sesinya
// baru, jadi halaman perangkat sebelumnya di IP yang sama tak terbawa.

import type { DeviceWebTarget } from '@countrylock/bridge-contract';
import { useEffect, useRef } from 'react';
import type { UseDeviceWeb } from './use-device-web';

/** Ping sering hijau lebih dulu daripada server web perangkat: halaman yang gagal dimuat dicoba lagi sesudah jeda ini. */
export const DEVICE_WEB_RETRY_MS = 3000;

export function useAutoDeviceWeb({
  device,
  target,
  epoch,
  reachable,
  blocked,
  onOpen,
}: {
  device: Pick<UseDeviceWeb, 'supported' | 'status' | 'open' | 'reload'>;
  target: DeviceWebTarget | null;
  /** Berubah saat proses utama menutup penampil sasaran yang sama (bundel baru, IP perangkat Multi berganti). */
  epoch: string | number | null;
  reachable: boolean;
  /** Inject berjalan pada perangkat itu: pembukaan ditunda sampai selesai, bukan dibuang. */
  blocked: boolean;
  onOpen(target: DeviceWebTarget): void;
}): void {
  const { supported, status, open, reload } = device;
  const id = target === null ? null : target.kind === 'single' ? target.brandId : target.mac;
  const kind = target?.kind ?? null;
  const targetKey = id === null ? null : `${kind}|${id}`;
  const key = targetKey === null ? null : `${targetKey}|${epoch}`;
  const lastKey = useRef<string | null>(null);
  const lastTarget = useRef<string | null>(null);
  const pending = useRef(false);
  const latest = useRef({ target, onOpen });
  latest.current = { target, onOpen };

  useEffect(() => {
    if (key !== lastKey.current) {
      lastKey.current = key;
      // Sasaran Multi dibuka oleh klik barisnya sendiri; hanya mode tunggal yang terbuka tanpa diminta.
      pending.current = kind === 'single' || targetKey === lastTarget.current;
      lastTarget.current = targetKey;
    }
    const { target: next, onOpen: opened } = latest.current;
    if (!supported || next === null) return;
    if (!reachable) {
      pending.current = true;
      return;
    }
    if (blocked || !pending.current) return;
    pending.current = false;
    opened(next);
    void open(next);
  }, [key, targetKey, kind, supported, reachable, blocked, open]);

  // `host` kosong = pembukaan ditolak proses utama (tak ada tampilan untuk dimuat ulang).
  const retry =
    key !== null && reachable && !blocked && status?.state === 'failed' && status.host !== null;
  useEffect(() => {
    if (!retry) return;
    const timer = setTimeout(reload, DEVICE_WEB_RETRY_MS);
    return () => clearTimeout(timer);
  }, [retry, reload]);
}
