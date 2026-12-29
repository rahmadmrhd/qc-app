// Jembatan v31: inject Tunggal yang masih berjalan di proses utama sesudah UI dimuat ulang, dan hasil yang belum sempat
// dicatat ke draft. Pasangan dari peristiwa Multi (`use-multi.ts`): pending, catat, baru ack.
import { SINGLE_EVENT_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { ActiveInject, QcBridge, SingleInjectEvent } from '@countrylock/bridge-contract';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { DraftRows } from './use-draft-rows';

export const supportsSingleEvents = (bridge: QcBridge): boolean =>
  bridge.version >= SINGLE_EVENT_BRIDGE_VERSION && bridge.inject.pending !== undefined;

/** `clientId` baris draft dari id inject: sama untuk pencatatan langsung dan yang diulang, jadi server menerimanya sekali. */
export const singleClientId = (injectId: string): string => `inj-evt-${injectId}`.slice(0, 100);

export interface SingleEventsOptions {
  bridge: QcBridge;
  draft: DraftRows;
  injecting: boolean;
  /** Id yang sedang ditangani `runInject` halaman ini: hasilnya dicatat di sana, bukan di sini. */
  liveIdRef: RefObject<string | null>;
  /** `true` = sudah tersimpan, peristiwanya boleh dibuang. */
  record(event: SingleInjectEvent): Promise<boolean>;
}

/** Mengembalikan inject yang dimulai sebelum tampilan ini ada (`null` = tidak ada). */
export function useSingleEvents({
  bridge,
  draft,
  injecting,
  liveIdRef,
  record,
}: SingleEventsOptions): ActiveInject | null {
  const supported = supportsSingleEvents(bridge);
  const [active, setActive] = useState<ActiveInject | null>(null);
  /** Keadaan proses utama sudah diketahui: sebelumnya hasil sementara inject yang berjalan bisa ikut tercatat. */
  const [known, setKnown] = useState(false);
  const recordRef = useRef(record);
  recordRef.current = record;
  const running = useRef(false);
  const again = useRef(false);

  useEffect(() => {
    if (!supported) return;
    let changed = false;
    const accept = (next: ActiveInject | null) => {
      setActive(next && next.id !== liveIdRef.current ? next : null);
      setKnown(true);
    };
    const off = bridge.inject.onActive?.((next) => {
      changed = true;
      accept(next);
    });
    void bridge.inject
      .active?.()
      .then((next) => {
        if (!changed) accept(next);
      })
      .catch(() => setKnown(true));
    return off;
  }, [bridge, supported, liveIdRef]);

  // Selama simpan gagal, baris di memori belum ada di disk: peristiwanya tidak boleh dibuang.
  const ready =
    supported &&
    known &&
    draft.status === 'ready' &&
    !draft.saveFailed &&
    !injecting &&
    active === null;
  const rowCount = draft.rows.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: jumlah baris memicu percobaan ulang
  useEffect(() => {
    if (!ready) return;
    again.current = true;
    if (running.current) return;
    running.current = true;
    void (async () => {
      while (again.current) {
        again.current = false;
        for (const event of (await bridge.inject.pending?.()) ?? []) {
          if (event.eventId === liveIdRef.current) continue;
          if (await recordRef.current(event)) await bridge.inject.ack?.([event.eventId]);
        }
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        running.current = false;
      });
  }, [bridge, ready, rowCount, liveIdRef]);

  return active;
}
