// Pendengar MNDP (MikroTik Neighbor Discovery, UDP 5678) untuk fase 5a: dipakai saat REST router tak terjangkau, untuk
// mencari router di jaringan. Tidak pernah melempar; soket SELALU ditutup (jendela habis, dibatalkan, atau galat bind).
// Jaringan lain (mis. LAN kantor) ikut terdengar karena MNDP tak membawa informasi interface penerima; pengelompokan dan
// penilaian ada di `countrylock/src/router`.

import { createSocket } from 'node:dgram';
import { groupMndpDevices, type MndpPacket, type MndpSearch, parseMndp } from '@countrylock/router';
import { type BlankCandidate, blankCandidates } from '@countrylock/router/mndp';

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

interface CollectOptions extends Omit<ListenMndpOptions, 'bind'> {
  bind: string;
  accept(packet: MndpPacket, sender: string): boolean;
  /** Permintaan penemuan yang dikirim sekali begitu soket terikat (4 byte nol). */
  request?: { address: string; port: number };
}

/** Mengumpulkan paket yang diterima `accept` selama `seconds`; `listening: false` = soket tak dapat dibuka. */
function collect(options: CollectOptions): Promise<{ listening: boolean; packets: MndpPacket[] }> {
  const { signal, bind, accept, request } = options;
  const port = options.port ?? DEFAULT_PORT;
  const maxPackets = options.maxPackets ?? MAX_PACKETS;
  const ceiling = maxPackets * RECEIVE_CEILING_FACTOR;
  const windowMs = Math.max(0, Number.isFinite(options.seconds) ? options.seconds * 1000 : 0);

  if (signal?.aborted) return Promise.resolve({ listening: true, packets: [] });

  return new Promise((resolve) => {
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
      resolve({ listening: bound, packets: bound ? packets : [] });
    };

    signal?.addEventListener('abort', finish, { once: true });
    socket.on('error', finish);
    socket.on('message', (message, remote) => {
      received += 1;
      if (received > ceiling || packets.length >= maxPackets) {
        options.onMessage?.(received);
        return;
      }
      const packet = parseMndp(new Uint8Array(message));
      if (accept(packet, remote.address)) packets.push(packet);
      options.onMessage?.(received);
    });
    socket.on('listening', () => {
      bound = true;
      if (finished) return;
      if (request) {
        try {
          socket.setBroadcast(true);
          // Galat kirim diabaikan: router juga menyiarkan sendiri.
          socket.send(Buffer.alloc(4), request.port, request.address, () => {});
        } catch {
          // Sama: tetap mendengar.
        }
      }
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

/**
 * Mendengar MNDP selama `seconds`. `listening: false` bila soket tak dapat dibuka (port/alamat tak tersedia); dalam kasus itu
 * `devices` kosong. Dibatalkan sebelum mulai = tanpa membuka soket.
 */
export async function listenMndp(options: ListenMndpOptions): Promise<MndpSearch> {
  const { listening, packets } = await collect({
    ...options,
    bind: options.bind ?? '0.0.0.0',
    // Router asli mengirim dari alamat yang sama dengan IPv4 di TLV-nya; yang berbeda (disiarkan/dipalsukan pihak lain,
    // atau lewat NAT) dibuang dan tidak dihitung ke batas paket. Tanpa IPv4 = port router belum beralamat.
    accept: (packet, sender) => packet.ipv4 === undefined || packet.ipv4 === sender,
  });
  return { listening, devices: groupMndpDevices(packets) };
}

/** Router menjawab permintaan seketika; sisanya untuk siaran berkala yang kebetulan masuk. */
const DISCOVER_SECONDS = 6;

/**
 * Jalur setup router kosong: meminta penemuan lewat adapter `bindAddress` lalu mendengar. Beda dari `listenMndp`, paket
 * tanpa IPv4 (dikirim dari `0.0.0.0`) diterima. `null` = soket tak dapat dibuka.
 */
export async function discoverBlank(options: {
  bindAddress: string;
  routerIp: string;
  seconds?: number;
  port?: number;
  signal?: AbortSignal;
  /** Bawaan siaran ke `port`; hanya diubah oleh tes supaya tak menyentuh jaringan nyata. */
  target?: { address: string; port: number };
}): Promise<BlankCandidate[] | null> {
  const { bindAddress, routerIp, port = DEFAULT_PORT, signal } = options;
  const { listening, packets } = await collect({
    seconds: options.seconds ?? DISCOVER_SECONDS,
    port,
    signal,
    bind: bindAddress,
    request: options.target ?? { address: '255.255.255.255', port },
    accept: (packet, sender) => packet.ipv4 === undefined || packet.ipv4 === sender,
  });
  return listening ? blankCandidates(packets, routerIp) : null;
}
