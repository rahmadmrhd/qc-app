import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type DeviceLogLine,
  type DeviceRecord,
  type DeviceRecords,
  type LogKind,
  loadRecords,
  patchRecord,
  recordKey,
  saveRecords,
} from './lib/device-records';

const SAVE_DELAY_MS = 500;

/** Perangkat yang sedang ditulis: kunci catatannya. */
export type DeviceRef = Pick<DeviceRecord, 'interface' | 'serial'>;

export interface UseDeviceRecords {
  records: DeviceRecords;
  update(ref: DeviceRef, change: (record: DeviceRecord) => Partial<DeviceRecord>): void;
  /** Menambah baris log ringkas. */
  note(ref: DeviceRef, text: string, kind?: LogKind): void;
  /** Interface baru diketahui sesudah perangkat terbaca: catatannya dipindah ke kunci yang benar. */
  rename(from: DeviceRef, to: DeviceRef): void;
}

export const logLine = (text: string, kind?: LogKind): DeviceLogLine => ({
  at: Date.now(),
  text,
  ...(kind ? { kind } : {}),
});

/** Pemilik catatan perangkat Mode Tunggal; tersimpan tertunda, dan seketika saat halaman ditinggalkan atau dimuat ulang. */
export function useDeviceRecords(): UseDeviceRecords {
  const [records, setRecords] = useState<DeviceRecords>(loadRecords);
  const latest = useRef(records);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    saveRecords(latest.current);
  }, []);

  const commit = useCallback(
    (next: DeviceRecords) => {
      latest.current = next;
      setRecords(next);
      timer.current ??= setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  const update = useCallback<UseDeviceRecords['update']>(
    (ref, change) => commit(patchRecord(latest.current, ref, Date.now(), change)),
    [commit],
  );
  const note = useCallback<UseDeviceRecords['note']>(
    (ref, text, kind) => update(ref, (record) => ({ log: [...record.log, logLine(text, kind)] })),
    [update],
  );
  const rename = useCallback<UseDeviceRecords['rename']>(
    (from, to) => {
      const key = recordKey(from.interface, from.serial);
      const old = latest.current.find((record) => record.key === key);
      if (!old) return;
      const rest = latest.current.filter((record) => record.key !== key);
      commit(
        patchRecord(rest, to, old.updatedAt, (record) => ({
          ...old,
          interface: to.interface,
          last: old.last ?? record.last,
          ssh: old.ssh.length > 0 ? old.ssh : record.ssh,
          log: [...record.log, ...old.log],
        })),
      );
    },
    [commit],
  );

  return { records, update, note, rename };
}
