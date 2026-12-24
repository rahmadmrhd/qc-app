import type { ArrivalSerialCheckDto } from '@shared/contract';
import { normalizeSerial } from '@shared/serials';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/** Satu pasangan yang dicek: nomor serial dan Item (tipe) yang dipilih untuk baris itu. */
export interface ArrivalSerialCheckTarget {
  serial: string;
  itemId: string;
}

const DEBOUNCE_MS = 300;
const BATCH_MAX = 100;

const keyOf = (serial: string, itemId: string): string => `${itemId}\u0000${serial}`;

/**
 * Hasil gerbang tipe Barang Masuk (`arrivals.checkSerials`) untuk daftar `{ serial, itemId }`, siap dipakai form
 * Catat Serial/Gudang. Debounce 300 ms, hasil di-cache per (serial ternormalisasi, itemId) selama komponen hidup,
 * hanya pasangan yang belum pernah dicek yang dikirim (maks. 100 per permintaan). Galat jaringan membiarkan pasangan itu "belum dicek"
 * (gerbang sebenarnya tetap ditegakkan server saat simpan).
 */
export function useArrivalSerialCheck(targets: readonly ArrivalSerialCheckTarget[]): {
  /** Pesan penolakan siap tampil untuk pasangan ini, atau `null` bila lolos/belum dicek. */
  messageOf: (serial: string, itemId: string) => string | null;
  /** `true` selama masih ada pasangan yang belum selesai dicek. */
  pending: boolean;
  /** `true` bila pasangan ini sudah selesai dicek (hasil ada) atau percobaannya gagal (galat jaringan tak memblokir). */
  settled: (serial: string, itemId: string) => boolean;
} {
  const cache = useRef(new Map<string, string | null>());
  const inFlight = useRef(new Set<string>());
  const failed = useRef(new Set<string>());
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const signature = targets
    .map((target) => keyOf(normalizeSerial(target.serial), target.itemId.trim()))
    .join('\u0001');

  // biome-ignore lint/correctness/useExhaustiveDependencies: `signature` mewakili isi `targets`
  useEffect(() => {
    const wanted = new Map<string, ArrivalSerialCheckTarget>();
    for (const target of targets) {
      const serial = normalizeSerial(target.serial);
      const itemId = target.itemId.trim();
      if (serial === '' || itemId === '') continue;
      const key = keyOf(serial, itemId);
      if (cache.current.has(key) || inFlight.current.has(key)) continue;
      failed.current.delete(key);
      wanted.set(key, { serial, itemId });
    }
    if (wanted.size === 0) {
      setPending(inFlight.current.size > 0);
      return;
    }
    setPending(true);
    const timer = setTimeout(async () => {
      const entries = [...wanted];
      for (const [key] of entries) inFlight.current.add(key);
      try {
        for (let start = 0; start < entries.length; start += BATCH_MAX) {
          const slice = entries.slice(start, start + BATCH_MAX);
          let results: ArrivalSerialCheckDto[];
          try {
            results = await api('arrivals.checkSerials', {
              items: slice.map(([, target]) => target),
            });
          } catch {
            for (const [key] of slice) failed.current.add(key);
            continue;
          }
          for (const [index, [key]] of slice.entries()) {
            const result = results[index];
            if (result)
              cache.current.set(key, result.ok ? null : (result.message ?? 'Tipe tidak cocok'));
            else failed.current.add(key);
          }
        }
      } finally {
        for (const [key] of entries) inFlight.current.delete(key);
        if (mounted.current) {
          setPending(inFlight.current.size > 0);
          setVersion((v) => v + 1);
        }
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [signature]);

  void version;
  return {
    messageOf: (serial, itemId) =>
      cache.current.get(keyOf(normalizeSerial(serial), itemId.trim())) ?? null,
    pending,
    settled: (serial, itemId) => {
      const key = keyOf(normalizeSerial(serial), itemId.trim());
      return cache.current.has(key) || failed.current.has(key);
    },
  };
}
