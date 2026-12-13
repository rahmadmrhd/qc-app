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
  /** Batas paket yang diproses; bawaan 200 (hanya diubah oleh tes). */
  maxPackets?: number;
  /** Titik pengamatan tes: soket sudah terikat dan mendengar (tidak dipakai kode produksi). */
  onListening?: () => void;
  /** Titik pengamatan tes: satu pesan diterima, dengan jumlah pesan sejauh ini (tidak dipakai kode produksi). */
  onMessage?: (received: number) => void;
}

/** Router menyiarkan tiap 30 detik per interface; 200 paket per jendela lebih dari cukup, selebihnya dibuang. */
const MAX_PACKETS = 200;
/**
 * Batas keras datagram yang diperiksa, kelipatan `maxPackets`: banjir datagram (paket 64 KB dari host mana pun di segmen)
 * tak boleh menambah kerja pengurai tanpa batas selama jendela dengar. Setelah itu datagram dibuang tanpa dibaca.
 */
const RECEIVE_CEILING_FACTOR = 10;
const DEFAULT_PORT = 5678;

/**
 * Mendengar MNDP selama `seconds`. `listening: false` bila soket tak dapat dibuka (port/alamat tak tersedia); dalam kasus itu
 * `devices` kosong. Dibatalkan sebelum mulai = tanpa membuka soket.
 */
export function listenMndp(options: ListenMndpOptions): Promise<MndpSearch> {
  const { signal } = options;
  const port = options.port ?? DEFAULT_PORT;
  const bind = options.bind ?? '0.0.0.0';
  const maxPackets = options.maxPackets ?? MAX_PACKETS;
  const ceiling = maxPackets * RECEIVE_CEILING_FACTOR;
  const windowMs = Math.max(0, Number.isFinite(options.seconds) ? options.seconds * 1000 : 0);

  if (signal?.aborted) return Promise.resolve({ listening: true, devices: [] });

  return new Promise<MndpSearch>((resolve) => {
    const packets: MndpPacket[] = [];
    let received = 0;
    let kept = 0;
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
    socket.on('message', (message, remote) => {
      received += 1;
      if (received > ceiling || kept >= maxPackets) {
        options.onMessage?.(received);
        return;
      }
      const packet = parseMndp(new Uint8Array(message));
      // Router asli mengirim dari alamat yang sama dengan IPv4 di TLV-nya; yang berbeda (disiarkan/dipalsukan pihak lain,
      // atau lewat NAT) dibuang dan tidak dihitung ke batas paket.
      if (packet.ipv4 !== undefined && packet.ipv4 === remote.address && kept < maxPackets) {
        kept += 1;
        packets.push(packet);
      }
      options.onMessage?.(received);
    });
    socket.on('listening', () => {
      bound = true;
      if (finished) return;
      options.onListening?.();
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
