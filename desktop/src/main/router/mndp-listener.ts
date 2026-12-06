// Pendengar MNDP (MikroTik Neighbor Discovery, UDP 5678) untuk fase 5a: dipakai saat REST router tak terjangkau, untuk
// mencari router di jaringan. Tidak pernah melempar; soket SELALU ditutup (jendela habis, dibatalkan, atau galat bind).
// Jaringan lain (mis. LAN kantor) ikut terdengar karena MNDP tak membawa informasi interface penerima; pengelompokan dan
// penilaian ada di `countrylock/src/router`.

import { createSocket } from 'node:dgram';
import { groupMndpDevices, type MndpPacket, type MndpSearch, parseMndp } from '@countrylock/router';

export interface ListenMndpOptions {
  /** Lama jendela dengar (detik). */
  seconds: number;
  /** Pembatalan lebih awal: hasil sejauh itu dikembalikan. */
  signal?: AbortSignal;
  /** Bawaan 5678 (hanya diubah oleh tes). */
  port?: number;
  /** Bawaan `0.0.0.0`. */
  bind?: string;
}

/** Router menyiarkan tiap 30 detik per interface; 200 paket per jendela lebih dari cukup, selebihnya dibuang. */
const MAX_PACKETS = 200;
const DEFAULT_PORT = 5678;

/**
 * Mendengar MNDP selama `seconds`. `listening: false` bila soket tak dapat dibuka (port/alamat tak tersedia); dalam kasus itu
 * `devices` kosong. Dibatalkan sebelum mulai = tanpa membuka soket.
 */
export function listenMndp(options: ListenMndpOptions): Promise<MndpSearch> {
  const { signal } = options;
  const port = options.port ?? DEFAULT_PORT;
  const bind = options.bind ?? '0.0.0.0';
  const windowMs = Math.max(0, Number.isFinite(options.seconds) ? options.seconds * 1000 : 0);

  if (signal?.aborted) return Promise.resolve({ listening: true, devices: [] });

  return new Promise<MndpSearch>((resolve) => {
    const packets: MndpPacket[] = [];
    let received = 0;
    let bound = false;
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const socket = createSocket({ type: 'udp4', reuseAddr: true });

    const finish = (): void => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      try {
        socket.close();
      } catch {
        // Soket sudah tertutup.
      }
      resolve({ listening: bound, devices: bound ? groupMndpDevices(packets) : [] });
    };

    signal?.addEventListener('abort', finish, { once: true });
    socket.on('error', finish);
    socket.on('message', (message) => {
      received += 1;
      if (received > MAX_PACKETS) return;
      packets.push(parseMndp(new Uint8Array(message)));
    });
    socket.on('listening', () => {
      bound = true;
      if (finished) return;
      timer = setTimeout(finish, windowMs);
      timer.unref?.();
    });
    try {
      socket.bind(port, bind);
    } catch {
      finish();
    }
  });
}
