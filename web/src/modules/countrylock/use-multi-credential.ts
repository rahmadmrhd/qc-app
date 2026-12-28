// Dialog kredensial mode Multi (keputusan pemilik 2026-12-28): sama dengan Tunggal, sandi diuji dulu dan hanya yang
// berhasil masuk antrean. Satu dialog pada satu waktu untuk semua perangkat.

import type { MultiDeviceDto, QcBridge } from '@countrylock/bridge-contract';
import type { Brand } from '@countrylock/script-template';
import { useEffect, useRef, useState } from 'react';
import type { CredentialPrompt } from './use-country-lock';

/** Batas menunggu snapshot sesudah sandi berhasil, agar dialog berikutnya tidak berkedip. */
const SETTLE_MS = 5000;
const READING = new Set(['waiting', 'pinging', 'fetching_info']);

/** Perangkat yang belum terbaca: hanya di sini tombol kunci dan dialog berlaku. */
export const needsCredential = (device: MultiDeviceDto): boolean => READING.has(device.status);

interface Current {
  mac: string;
  ip: string;
  auto: boolean;
  reason: string;
  username: string;
  password: string;
}

export function useMultiCredential(p: {
  bridge: QcBridge | null;
  devices: readonly MultiDeviceDto[];
  /** Driver Merk batch; `null` = mode Multi tak aktif. */
  brand: Brand | null;
  username: string;
  /** Tak ada lapisan lain yang terbuka. Hanya untuk membuka sendiri. */
  canAutoOpen: boolean;
}) {
  const { bridge, devices, brand, username, canAutoOpen } = p;
  const [current, setCurrent] = useState<Current | null>(null);
  const [, setTick] = useState(0);
  const dismissed = useRef(new Set<string>());
  const settling = useRef<string | null>(null);
  const attempt = useRef(0);
  const testing = useRef(false);

  const keyOf = (d: MultiDeviceDto) => `${d.mac}|${d.ip}`;

  const ask = (d: MultiDeviceDto, auto: boolean) => {
    attempt.current += 1;
    testing.current = false;
    setCurrent({
      mac: d.mac,
      ip: d.ip,
      auto,
      reason: `Perangkat ${d.mac} (${d.ip}). Isi username dan password perangkat ini.`,
      username,
      password: '',
    });
  };

  useEffect(() => {
    // Keluar dari status habis = boleh ditanya lagi nanti.
    for (const d of devices) if (!d.credentialsExhausted) dismissed.current.delete(keyOf(d));
    if (current) {
      const d = devices.find((x) => x.mac === current.mac);
      const stale =
        !brand ||
        !d ||
        d.ip !== current.ip ||
        !needsCredential(d) ||
        (current.auto && !d.credentialsExhausted && !testing.current);
      if (stale) setCurrent(null);
      return;
    }
    if (settling.current !== null) {
      if (devices.some((d) => d.mac === settling.current && d.credentialsExhausted)) return;
      settling.current = null;
    }
    if (!brand || !canAutoOpen) return;
    const next = devices.find(
      (d) =>
        d.status === 'waiting' &&
        d.credentialsExhausted &&
        d.pingable &&
        !dismissed.current.has(keyOf(d)),
    );
    if (next) ask(next, true);
  });

  return {
    prompt: current
      ? ({
          key: current.mac,
          username: current.username,
          password: current.password,
          reason: current.reason,
        } satisfies CredentialPrompt)
      : null,
    open(mac: string) {
      const d = devices.find((x) => x.mac === mac);
      if (d) ask(d, false);
    },
    submit(nextUsername: string, password: string) {
      if (!bridge || !brand || !current || testing.current) return;
      testing.current = true;
      const id = attempt.current;
      const mac = current.mac;
      void bridge.credentials
        .tryDevice({ brand, host: current.ip, username: nextUsername, password })
        .catch(() => ({ ok: false as const, error: 'UNAVAILABLE' as const }))
        .then((result) => {
          // Sudah ditutup atau diganti perangkat lain: jangan dibuka lagi.
          if (attempt.current !== id) return;
          testing.current = false;
          if (result.ok) {
            settling.current = mac;
            setTimeout(() => {
              if (settling.current !== mac) return;
              settling.current = null;
              setTick((t) => t + 1);
            }, SETTLE_MS);
            setCurrent(null);
            return;
          }
          const reason =
            result.error === 'PERMISSION_DENIED'
              ? 'Login ditolak. Periksa username dan password.'
              : 'Perangkat tidak menjawab. Coba lagi.';
          setCurrent((c) =>
            c ? { ...c, username: nextUsername, password, reason: `${mac}: ${reason}` } : c,
          );
        });
    },
    /** Batal berlaku untuk semua yang sedang habis, agar dialog tidak muncul beruntun. */
    dismiss() {
      attempt.current += 1;
      testing.current = false;
      for (const d of devices) {
        if (d.credentialsExhausted || d.mac === current?.mac) dismissed.current.add(keyOf(d));
      }
      setCurrent(null);
    },
  };
}
