import type { MultiSnapshot } from '@countrylock/multi/snapshot';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { safeErrorMessage } from './lib/safe-text';

const MULTI_TOAST = 'country-lock-multi';

/** Satu toast untuk seluruh batch (bukan satu per perangkat), ditambah satu toast tiap perangkat yang gagal. */
export function useMultiToasts(snapshot: MultiSnapshot | null): void {
  const statuses = useRef(new Map<string, string>());
  const batch = useRef({ success: 0, failed: 0, dismissed: false, active: false });

  useEffect(() => {
    if (!snapshot) return;
    const current = batch.current;
    for (const device of snapshot.devices) {
      const before = statuses.current.get(device.mac);
      statuses.current.set(device.mac, device.status);
      if (before !== 'injecting' || device.status === before) continue;
      if (device.status === 'success') current.success += 1;
      if (device.status === 'failed') {
        current.failed += 1;
        toast.error(`Inject gagal: ${device.serial ? `SN ${device.serial}` : device.ip}`, {
          description: device.message,
          duration: 10_000,
          closeButton: true,
        });
      }
    }
    const { injecting, queued } = snapshot.counts;
    if (injecting > 0) {
      current.active = true;
      if (current.dismissed) return;
      toast.loading('Proses inject Multi', {
        id: MULTI_TOAST,
        description: `${injecting} berjalan, ${queued} antre`,
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
        onDismiss: () => {
          current.dismissed = true;
        },
      });
      return;
    }
    // Jeda antar perangkat dalam antrean belum berarti batch selesai.
    if (!current.active || queued > 0) return;
    batch.current = { success: 0, failed: 0, dismissed: false, active: false };
    toast.info('Inject Multi selesai', {
      id: MULTI_TOAST,
      description: `${current.success} berhasil, ${current.failed} gagal`,
      duration: 5_000,
      closeButton: true,
    });
  }, [snapshot]);
}

/** Halaman ditinggalkan: tak ada lagi yang memperbarui toast tanpa batas waktu itu. */
export function useDismissMultiToast(): void {
  useEffect(() => () => void toast.dismiss(MULTI_TOAST), []);
}

/** Galat yang tak ditangani siapa pun selama halaman terbuka: operator diberi tahu, bukan dibiarkan tanpa tanda. */
export function useUnknownProblemToast(): void {
  useEffect(() => {
    const report = (cause: unknown) => {
      // Peringatan peramban yang tidak berdampak (tata letak berubah selagi diukur).
      if (cause instanceof Error && cause.message.includes('ResizeObserver')) return;
      toast.error('Terjadi masalah yang tidak diketahui', {
        id: 'country-lock-unknown',
        description: safeErrorMessage(cause, []),
        duration: 10_000,
        closeButton: true,
      });
    };
    const onError = (event: ErrorEvent) => {
      if (event.message.includes('ResizeObserver')) return;
      report(event.error);
    };
    const onRejection = (event: PromiseRejectionEvent) => report(event.reason);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);
}
