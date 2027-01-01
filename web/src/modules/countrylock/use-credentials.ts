// Antrean kredensial tambahan untuk mode Tunggal (Task 13; jembatan v17, kanal `credentialList/Update/Remove/Add`
// Task 15): satu kolam bersama di proses utama, dipakai juga mode Multi. `bridge.credentials` SELALU ada di tipe
// `QcBridge`, tetapi jembatan nyata yang lebih lama dari Task 15 bisa baru punya `add/status/onChange` tanpa
// `list/update/remove` sama sekali: deteksi `supported` lewat keberadaan `list` (bukan nomor jembatan, Global
// Constraints rencana ruang kerja 2026-12-07), sama dengan cara `useBundle`/`useNetwork` memeriksa field progresif
// lain. Tanpa dukungan: `rows` kosong dan `add/update/remove` tidak memanggil apa pun (pemanggil memeriksa
// `supported` dulu, mis. `CredentialSection` Task 5 menampilkan `unsupportedNote`).
//
// Sandi dikirim APA ADANYA dari proses utama dan ditampilkan apa adanya di sini (keputusan pemilik produk
// 2026-12-07, membalik rancangan awal "sandi tak pernah keluar dari proses utama"): kolam ini hanya menyimpan
// kredensial router/perangkat Country Lock untuk operator tepercaya, bukan rahasia akun.

import { OCR_BRIDGE_VERSION } from '@countrylock/bridge-channels';
import type { CredentialListDto, QcBridge } from '@countrylock/bridge-contract';
import type { ScanEntry, ScanOutcome } from '@countrylock/credentials/pool';
import { useCallback, useEffect, useState } from 'react';

/** Pesan galat `update`/`remove` saat proses utama menjawab `false` (id tak ada ATAU sedang dipegang inject yang
 *  berjalan; jembatan tidak membedakan keduanya, lihat `countrylock/src/credentials/pool.ts`). */
export const CREDENTIAL_HELD_MESSAGE =
  'Tidak dapat menyimpan: kredensial ini sudah berubah atau sedang dipakai inject.';

export function supportsCredentialQueue(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    typeof bridge.credentials === 'object' &&
    bridge.credentials !== null &&
    typeof bridge.credentials.list === 'function'
  );
}

/** Jembatan v32 (`OCR_BRIDGE_VERSION`) memiliki `credentials.addScan` dan `attemptSession`. */
export function supportsOcrScan(bridge: QcBridge | null): bridge is QcBridge {
  return (
    bridge !== null &&
    bridge.version >= OCR_BRIDGE_VERSION &&
    typeof bridge.credentials === 'object' &&
    bridge.credentials !== null &&
    typeof bridge.credentials.addScan === 'function'
  );
}

export type CredentialRow = CredentialListDto;

export interface UseCredentials {
  supported: boolean;
  ocrSupported: boolean;
  /** Sandi APA ADANYA (A4 dibatalkan 2026-12-07); urut sama dengan `credentialList()`. */
  rows: readonly CredentialRow[];
  add(c: { username: string; password: string }): Promise<void>;
  addScan(entry: ScanEntry): Promise<ScanOutcome>;
  /** Menolak dengan `CREDENTIAL_HELD_MESSAGE` bila proses utama menjawab `false`. */
  update(id: number, c: { username: string; password: string }): Promise<void>;
  /** Menolak dengan `CREDENTIAL_HELD_MESSAGE` bila proses utama menjawab `false`. */
  remove(id: number): Promise<void>;
}

/**
 * Memuat daftar entri antrean kredensial dan berlangganan perubahannya (`onChange` tanpa muatan: setiap peristiwa
 * memicu `credentialList()` baru). Jembatan tanpa kanal Task 15 → `supported=false`, `rows` selalu kosong.
 */
export function useCredentials(bridge: QcBridge): UseCredentials {
  const supported = supportsCredentialQueue(bridge);
  const ocrSupported = supportsOcrScan(bridge);
  const [rows, setRows] = useState<readonly CredentialRow[]>([]);

  useEffect(() => {
    if (!supported) {
      setRows([]);
      return;
    }
    let cancelled = false;
    // Token naik tiap muat: balasan `list()` yang lebih lama (jaringan/IPC lambat) tidak menimpa yang lebih baru
    // bila dua `onChange` datang berturut-turut.
    let token = 0;
    const reload = (): void => {
      token += 1;
      const mine = token;
      void bridge.credentials
        .list()
        .then((next) => {
          if (!cancelled && mine === token) setRows(next);
        })
        .catch(() => undefined);
    };
    reload();
    const stop = bridge.credentials.onChange(reload);
    return () => {
      cancelled = true;
      stop();
    };
  }, [bridge, supported]);

  const add = useCallback(
    async (c: { username: string; password: string }) => {
      if (!supported) return;
      await bridge.credentials.add(c);
    },
    [bridge, supported],
  );

  const addScan = useCallback(
    async (entry: ScanEntry): Promise<ScanOutcome> => {
      if (!ocrSupported || typeof bridge.credentials.addScan !== 'function') return 'invalid';
      return bridge.credentials.addScan(entry);
    },
    [bridge, ocrSupported],
  );

  const update = useCallback(
    async (id: number, c: { username: string; password: string }) => {
      if (!supported) return;
      const ok = await bridge.credentials.update(id, c);
      if (!ok) throw new Error(CREDENTIAL_HELD_MESSAGE);
    },
    [bridge, supported],
  );

  const remove = useCallback(
    async (id: number) => {
      if (!supported) return;
      const ok = await bridge.credentials.remove(id);
      if (!ok) throw new Error(CREDENTIAL_HELD_MESSAGE);
    },
    [bridge, supported],
  );

  return { supported, ocrSupported, rows, add, addScan, update, remove };
}
