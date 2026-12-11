// Server HTTP palsu yang meniru REST RouterOS (hanya untuk tes). Mendengar di 127.0.0.1 pada port acak dan mencatat tiap
// permintaan (termasuk header `Authorization`) supaya tes dapat memeriksa apa yang dikirim klien.
//
// Langkah 3 (terapkan, 2026-12-11): diperluas (BUKAN diduplikasi) untuk menangani `PUT`/`PATCH`/`DELETE` pada ENAM
// jalur koleksi (bridge/address/pool/dhcp-server/dhcp-server/network/NAT), di atas dukungan `GET` yang sudah ada sejak
// langkah 2. Empat jalur statis (`resource`/`identity`/`device-mode`/`script`) TETAP seperti semula untuk SEMUA metode
// -- tak ada logika tulis untuknya. Mode gagal paksa `handler(path)` tetap berjalan LEBIH DULU untuk metode apa pun
// (ortogonal terhadap metode, tak berubah).

import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Cara server menjawab sebuah jalur. */
export type FakeMode =
  | 'ok'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'redirect'
  | 'error'
  | 'html'
  | 'huge'
  | 'slow'
  /** Header 200 terkirim, badan menggantung (tak pernah selesai). */
  | 'stall-body'
  /** Header 200 terkirim, lalu soket diputus. */
  | 'reset-body'
  /** `400` dengan bentuk badan galat RouterOS LENGKAP (§5.2a: `error`/`message`/`detail`) -- dipakai menguji
   *  bahwa `detail` ikut terbawa ke pemanggil (perbaikan putaran review Task 4). Mode lain (`not-found` dkk.)
   *  SENGAJA tak diubah: bentuk badannya sudah ditentukan task brief dan dipakai tes lain. */
  | 'bad-request';

export interface FakeRouterData {
  resource?: unknown;
  identity?: unknown;
  deviceMode?: unknown;
  /** Lama jawaban mode `slow` (ms); bawaan 5000. */
  slowMs?: number;
  /** Isi jawaban `/rest/system/script` (RouterOS memberi larik; tes boleh mengisi bentuk lain). */
  scripts?: unknown;
  /** Isi awal koleksi `/rest/interface/bridge` (bawaan `[]`); larik -> dikloning, bukan larik -> diteruskan apa
   *  adanya (lihat `cloneSeed`; perbaikan putaran review Task 4, Minor #1). */
  bridges?: unknown;
  /** Isi awal koleksi `/rest/ip/address` (bawaan `[]`); larik -> dikloning, bukan larik -> diteruskan apa adanya. */
  addresses?: unknown;
  /** Isi awal koleksi `/rest/ip/pool` (bawaan `[]`); larik -> dikloning, bukan larik -> diteruskan apa adanya. */
  pools?: unknown;
  /** Isi awal koleksi `/rest/ip/dhcp-server` (bawaan `[]`); larik -> dikloning, bukan larik -> diteruskan apa adanya. */
  dhcpServers?: unknown;
  /** Isi awal koleksi `/rest/ip/dhcp-server/network` (bawaan `[]`); larik -> dikloning, bukan larik -> diteruskan
   *  apa adanya. */
  dhcpNetworks?: unknown;
  /** Isi awal koleksi `/rest/ip/firewall/nat` (bawaan `[]`); larik -> dikloning, bukan larik -> diteruskan apa adanya. */
  nat?: unknown;
}

export interface FakeRouterRequest {
  method: string;
  path: string;
  authorization: string | undefined;
  /** Koneksi/respons untuk permintaan ini sudah tertutup (selesai atau diputus klien). */
  closed: boolean;
  /** Waktu (`Date.now()`) penutupan; undefined selama belum tertutup. */
  closedAt?: number;
  /** Header `content-type` permintaan (langkah 3: `PUT`/`PATCH`); `undefined` bila tak ada badan. */
  contentType?: string;
  /** Badan JSON permintaan yang sudah diparse (langkah 3: `PUT`/`PATCH`); `undefined` bila tak ada badan atau gagal parse. */
  body?: unknown;
}

export interface FakeRouterRest {
  port: number;
  requests: FakeRouterRequest[];
  close(): Promise<void>;
  /**
   * Tes-saja (langkah 3): isi koleksi SAAT INI (termasuk tulisan yang sudah terjadi lewat `PUT`/`PATCH`/`DELETE`)
   * untuk salah satu dari enam jalur koleksi (mis. `/rest/ip/pool`). Jalur statis atau jalur tak dikenal -> `[]`.
   * Mengembalikan SALINAN larik (entri sendiri tak disalin) -- memodifikasi larik yang dikembalikan tak mengubah
   * keadaan server.
   */
  records(path: string): Record<string, unknown>[];
}

/** Penundaan jawaban mode `slow`; jauh di atas batas waktu yang dipakai tes. */
const SLOW_MS = 5000;

const DEFAULT_RESOURCE = { version: '7.22.2 (stable)', 'board-name': 'RB850Gx2', uptime: '1d' };
const DEFAULT_IDENTITY = { name: 'Country Lock - 03' };
const DEFAULT_DEVICE_MODE = { mode: 'enterprise', fetch: 'true', flagged: 'false' };

/** Enam jalur koleksi yang kini mendukung tulis, DIURUTKAN dari yang paling spesifik -- `/rest/ip/dhcp-server/network`
 *  WAJIB diperiksa SEBELUM `/rest/ip/dhcp-server`, kalau tidak jalur itu akan salah tercocok sebagai `/rest/ip/dhcp-server`
 *  ber-`.id` bernilai literal `"network"`. */
const COLLECTION_PATHS = [
  '/rest/ip/dhcp-server/network',
  '/rest/interface/bridge',
  '/rest/ip/address',
  '/rest/ip/pool',
  '/rest/ip/dhcp-server',
  '/rest/ip/firewall/nat',
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Perbaikan putaran review Task 4: SEBELUM perubahan ini, seed BUKAN larik (mis. objek) untuk salah satu dari enam
 * jalur koleksi akan dipaksa jadi `[]` -- perubahan perilaku nyata dari kode SEBELUM langkah ini (`data.bridges ??
 * []`), yang meneruskan APA ADANYA seed bukan-larik (hanya `null`/`undefined` yang didefaultkan ke `[]`). Di sini
 * aturan yang SAMA diikuti: larik -> `structuredClone` (isolasi dari fixture tes yang dipakai ulang antar tes);
 * bukan larik (dan bukan nullish) -> diteruskan APA ADANYA, sama seperti sebelumnya; `null`/`undefined` -> `[]`.
 */
function cloneSeed(seed: unknown): unknown {
  const value = seed ?? [];
  return Array.isArray(value) ? structuredClone(value) : value;
}

interface CollectionMatch {
  collectionPath: string;
  /** `null` = permintaan ke koleksi itu sendiri (tanpa segmen `.id`). */
  id: string | null;
}

/** Cocokkan `path` terhadap salah satu dari enam jalur koleksi; `null` bila tak satu pun cocok (jalur statis atau
 *  tak dikenal sama sekali). Segmen setelah jalur koleksi, bila ADA DAN tak memuat `/` lagi, adalah `.id`. */
function matchCollectionPath(path: string): CollectionMatch | null {
  for (const collectionPath of COLLECTION_PATHS) {
    if (path === collectionPath) return { collectionPath, id: null };
    const prefix = `${collectionPath}/`;
    if (path.startsWith(prefix)) {
      const rest = path.slice(prefix.length);
      if (rest.length > 0 && !rest.includes('/')) return { collectionPath, id: rest };
    }
  }
  return null;
}

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.concat(chunks)));
  });
}

export function startFakeRouterRest(
  handler: (path: string) => FakeMode | undefined = () => undefined,
  data: FakeRouterData = {},
): Promise<FakeRouterRest> {
  const requests: FakeRouterRequest[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const payloads: Record<string, unknown> = {
    '/rest/system/resource': data.resource ?? DEFAULT_RESOURCE,
    '/rest/system/identity': data.identity ?? DEFAULT_IDENTITY,
    '/rest/system/device-mode': data.deviceMode ?? DEFAULT_DEVICE_MODE,
    '/rest/system/script': data.scripts ?? [],
  };

  // Koleksi (langkah 3): larik DIKLONING supaya fixture tes yang dipakai ulang antar tes tak pernah termutasi
  // oleh tulisan server ini; seed BUKAN larik diteruskan apa adanya (lihat `cloneSeed`) -- nilainya `unknown`,
  // bukan `Record<string, unknown>[]`, karena bisa jadi bukan larik sama sekali.
  const collections: Record<string, unknown> = {
    '/rest/interface/bridge': cloneSeed(data.bridges),
    '/rest/ip/address': cloneSeed(data.addresses),
    '/rest/ip/pool': cloneSeed(data.pools),
    '/rest/ip/dhcp-server': cloneSeed(data.dhcpServers),
    '/rest/ip/dhcp-server/network': cloneSeed(data.dhcpNetworks),
    '/rest/ip/firewall/nat': cloneSeed(data.nat),
  };

  // Penghitung `.id` BARU, dibagi SEMUA koleksi dalam satu instance server (format `*<n>`, lihat task brief).
  let nextId = 1;

  function handleCollection(
    match: CollectionMatch,
    method: string,
    record: FakeRouterRequest,
    json: (status: number, body: unknown) => void,
    res: ServerResponse,
  ): void {
    const stored = collections[match.collectionPath];
    if (stored === undefined) {
      json(404, { error: 404, message: 'Not Found' });
      return;
    }
    // `GET` koleksi mengembalikan `stored` APA ADANYA tanpa syarat (larik atau bukan -- byte-for-byte perilaku
    // lama bila belum ada tulisan apa pun). Tulis dan permintaan ber-`.id` BUTUH larik untuk dicari/diubah; seed
    // bukan larik (kasus langka, tak dipakai tes mana pun hari ini) membuat keduanya gagal `404` dengan aman,
    // bukan melempar.
    const list = Array.isArray(stored) ? (stored as Record<string, unknown>[]) : null;
    const hasJsonBody = () => record.contentType?.toLowerCase().includes('application/json');

    if (match.id === null) {
      if (method === 'GET') {
        json(200, stored);
        return;
      }
      if (method === 'PUT') {
        if (list === null) {
          json(404, { error: 404, message: 'Not Found' });
          return;
        }
        if (!hasJsonBody()) {
          json(415, { error: 415, message: 'Unsupported Media Type' });
          return;
        }
        const bodyFields = isRecord(record.body) ? record.body : {};
        const id = `*${nextId++}`;
        const created: Record<string, unknown> = { ...bodyFields, '.id': id };
        list.push(created);
        res.writeHead(201, {
          'content-type': 'application/json',
          location: `${match.collectionPath}/${id}`,
        });
        res.end(JSON.stringify(created));
        return;
      }
      json(404, { error: 404, message: 'Not Found' });
      return;
    }

    // Permintaan ber-`.id`: butuh larik untuk dicari.
    if (list === null) {
      json(404, { error: 404, message: 'Not Found' });
      return;
    }
    const index = list.findIndex((entry) => entry['.id'] === match.id);
    if (method === 'GET') {
      if (index === -1) {
        json(404, { error: 404, message: 'Not Found' });
        return;
      }
      json(200, list[index]);
      return;
    }
    if (method === 'PATCH') {
      if (index === -1) {
        json(404, { error: 404, message: 'Not Found' });
        return;
      }
      if (!hasJsonBody()) {
        json(415, { error: 415, message: 'Unsupported Media Type' });
        return;
      }
      const existing = list[index];
      if (existing === undefined) {
        json(404, { error: 404, message: 'Not Found' });
        return;
      }
      const bodyFields = isRecord(record.body) ? record.body : {};
      const merged: Record<string, unknown> = {
        ...existing,
        ...bodyFields,
        '.id': existing['.id'],
      };
      list[index] = merged;
      json(200, merged);
      return;
    }
    if (method === 'DELETE') {
      if (index === -1) {
        json(404, { error: 404, message: 'Not Found' });
        return;
      }
      list.splice(index, 1);
      res.writeHead(204);
      res.end();
      return;
    }
    json(404, { error: 404, message: 'Not Found' });
  }

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url ?? '';
    const method = req.method ?? '';
    const record: FakeRouterRequest = {
      method,
      path,
      authorization: req.headers.authorization,
      closed: false,
    };
    requests.push(record);
    res.on('close', () => {
      record.closed = true;
      record.closedAt = Date.now();
    });

    // Badan permintaan SELALU dikuras (GET/DELETE tak pernah punya badan nyata, jadi ini tanpa biaya untuk semua
    // tes lama) SEBELUM menjawab apa pun -- koneksi `fetch` yang dipakai ulang antar permintaan di tes yang sama
    // (mis. `applyPlan` berurutan) akan rusak bila badan `PUT`/`PATCH` sebelumnya tak dikuras penuh.
    const rawBody = await readRequestBody(req);
    if (rawBody.length > 0) {
      const contentType = req.headers['content-type'];
      record.contentType = contentType;
      try {
        record.body = JSON.parse(rawBody.toString('utf8')) as unknown;
      } catch {
        record.body = undefined;
      }
    }

    const mode = handler(path) ?? 'ok';
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    switch (mode) {
      case 'unauthorized':
        json(401, { error: 401, message: 'Unauthorized' });
        return;
      case 'forbidden':
        json(403, { error: 403, message: 'Forbidden' });
        return;
      case 'not-found':
        json(404, { error: 404, message: 'Not Found' });
        return;
      case 'bad-request':
        json(400, { error: 400, message: 'Bad Request', detail: 'nilai field tidak valid' });
        return;
      case 'error':
        json(500, { error: 500, message: 'Internal Server Error' });
        return;
      case 'redirect':
        // Tujuan di server yang sama: kalau klien mengikutinya, permintaan kedua terlihat di `requests`.
        res.writeHead(302, { location: '/rest/system/leak' });
        res.end();
        return;
      case 'html':
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html><body>bukan RouterOS</body></html>');
        return;
      case 'huge':
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ pad: 'x'.repeat(300 * 1024) }));
        return;
      case 'slow': {
        const timer = setTimeout(() => {
          timers.delete(timer);
          // Perbaikan putaran review Task 4: SEJAK langkah ini, enam jalur koleksi hidup di `collections`, bukan
          // `payloads` lagi -- tanpa `collections[path]` di sini, mode lambat pada salah satu jalur koleksi diam-diam
          // kembali ke `{}` (regresi "purely additive" yang sama dengan temuan Minor #1). `collections[path]` dicek
          // LEBIH DULU supaya enam jalur koleksi tetap menjawab isi koleksinya yang sesungguhnya, bukan `{}`.
          if (!res.destroyed) json(200, collections[path] ?? payloads[path] ?? {});
        }, data.slowMs ?? SLOW_MS);
        timers.add(timer);
        return;
      }
      case 'stall-body':
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
        res.write('{"version":');
        return;
      case 'reset-body':
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
        res.write('{"version":');
        setTimeout(() => res.socket?.destroy(), 20);
        return;
      default: {
        const match = matchCollectionPath(path);
        if (match !== null) {
          handleCollection(match, method, record, json, res);
          return;
        }
        if (path in payloads) {
          json(200, payloads[path]);
          return;
        }
        json(404, { error: 404, message: 'Not Found' });
      }
    }
  }

  const server = createServer((req, res) => {
    void handleRequest(req, res);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        port,
        requests,
        close: () =>
          new Promise<void>((done) => {
            for (const timer of timers) clearTimeout(timer);
            timers.clear();
            server.close(() => done());
            server.closeAllConnections();
          }),
        records: (path: string) => {
          const stored = collections[path];
          return Array.isArray(stored) ? (stored as Record<string, unknown>[]).slice() : [];
        },
      });
    });
  });
}
