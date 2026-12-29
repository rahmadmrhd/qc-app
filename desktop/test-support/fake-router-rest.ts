// Server HTTP palsu yang meniru REST RouterOS (hanya untuk tes). Mendengar di 127.0.0.1 pada port acak dan mencatat tiap
// permintaan (termasuk header `Authorization`) supaya tes dapat memeriksa apa yang dikirim klien.
//
// Langkah 3 (terapkan, 2026-12-11): diperluas (BUKAN diduplikasi) untuk menangani `PUT`/`PATCH`/`DELETE` pada ENAM
// jalur koleksi (bridge/address/pool/dhcp-server/dhcp-server/network/NAT), di atas dukungan `GET` yang sudah ada sejak
// langkah 2. Mode gagal paksa `handler(path)` tetap berjalan LEBIH DULU untuk metode apa pun (ortogonal terhadap
// metode, tak berubah).
//
// Langkah 4 (penanda penuh, 2026-12-12): `/rest/system/script` (dulu jalur statis -- `GET` saja, tulis diam-diam
// diabaikan) kini jadi koleksi KEDELAPAN, agar `writeMarker` (`apply-client.ts`) dapat diuji lewat server ini
// seperti `writePool`/`findPoolByName`, bukan lewat `fetchImpl` palsu terpisah. `/rest/interface/bridge/port`
// (mode-detection, hanya-baca di sisi `apply-client.ts` -- tak pernah ditulis lewat server ini) juga koleksi baru,
// didaftarkan SEBELUM `/rest/interface/bridge` di `COLLECTION_PATHS` -- jebakan yang sama dengan
// `/rest/ip/dhcp-server/network` vs `/rest/ip/dhcp-server`: tanpa urutan ini, `/rest/interface/bridge/port` akan
// salah tercocok sebagai `/rest/interface/bridge` ber-`.id` bernilai literal `"port"`. Dua jalur statis sisanya
// (`resource`/`identity`/`device-mode`) TETAP seperti semula untuk SEMUA metode -- tak ada logika tulis untuknya.
//
// Fase 6 (rotasi interface Mode Tunggal, 2026-12-13): tiga koleksi baru -- `/rest/interface` (daftar interface
// fisik, `listInterfaces`), `/rest/interface/bridge/host` (deteksi port komputer, `listBridgeHosts`), dan
// `/rest/ip/arp` (`clearArp`). `/rest/interface/bridge/host` didaftarkan di `COLLECTION_PATHS` SEBELUM
// `/rest/interface/bridge` (sama alasan dengan `.../port`), dan `/rest/interface` (prefiks SEMUA jalur
// `/rest/interface/*` lain) didaftarkan PALING TERAKHIR di antara jalur ber-awalan `/rest/interface` agar tak
// salah tercocok sebagai induknya. Kegagalan DELETE spesifik (mis. menguji "berhenti pada entri pertama yang
// gagal") TIDAK butuh opsi data baru -- cukup lewat parameter `handler(path)` yang sudah ada, persis seperti
// pola `start(modes, data)` yang sudah dipakai `rest-client.test.ts`.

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
  /** `400` dengan bentuk badan galat RouterOS LENGKAP (§5.2a: `error`/`message`/`detail`) -- dipakai menguji bahwa
   *  `detail` ikut terbawa ke pemanggil. Mode lain (`not-found` dkk.) SENGAJA tak diubah: bentuk badannya sudah
   *  ditentukan task brief dan dipakai tes lain. */
  | 'bad-request';

export interface FakeRouterData {
  resource?: unknown;
  identity?: unknown;
  deviceMode?: unknown;
  /** Isi awal jalur statis `/rest/system/routerboard` (keputusan pemilik 2026-12-14: `routerKey` memakai serial
   *  number routerboard, bukan `identity::board`, karena unik per unit fisik sedangkan `identity` bisa diganti
   *  admin dan `board` cuma nama model -- dua router baru-dari-pabrik model sama bisa berbagi keduanya). CHR/non-
   *  RouterBoard mengembalikan `serial-number: ''` (bawaan di sini TETAP serial terisi; set `{ 'serial-number':
   *  '' }` untuk menguji kasus CHR). */
  routerboard?: unknown;
  /** Lama jawaban mode `slow` (ms); bawaan 5000. */
  slowMs?: number;
  /** Isi awal koleksi `/rest/system/script` (RouterOS memberi larik; tes boleh mengisi bentuk lain -- larik ->
   *  dikloning, bukan larik -> diteruskan apa adanya, lihat `cloneSeed`; sejak langkah 4 koleksi NYATA: `PUT`
   *  menambah entri baru, `PATCH .id` mengubah `source`-nya, sama seperti koleksi tulis lain dari langkah 3). */
  scripts?: unknown;
  /** Isi awal koleksi `/rest/interface/bridge/port` (bawaan `[]`); langkah 4, hanya-baca di sisi
   *  `apply-client.ts` (`readBridgePortBridges`) -- larik -> dikloning, bukan larik -> diteruskan apa adanya. */
  bridgePorts?: unknown;
  /** Isi awal koleksi `/rest/interface` (bawaan `[]`); fase 6 (rotasi interface), dipakai `listInterfaces` --
   *  larik -> dikloning, bukan larik -> diteruskan apa adanya. */
  interfaces?: unknown;
  /** Isi awal koleksi `/rest/interface/bridge/host` (bawaan `[]`); fase 6, dipakai `listBridgeHosts` (deteksi
   *  port komputer, G3) -- larik -> dikloning, bukan larik -> diteruskan apa adanya. */
  bridgeHosts?: unknown;
  /** Isi awal koleksi `/rest/ip/arp` (bawaan `[]`); fase 6, dipakai `clearArp` -- larik -> dikloning, bukan
   *  larik -> diteruskan apa adanya. */
  arp?: unknown;
  /** Isi awal koleksi `/rest/ip/neighbor` (bawaan `[]`). */
  neighbors?: unknown;
  /** Isi awal koleksi `/rest/interface/bridge` (bawaan `[]`); larik -> dikloning, bukan larik -> diteruskan apa
   *  adanya (lihat `cloneSeed`). */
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
  /** Isi awal koleksi `/rest/ip/firewall/filter`, `/rest/ip/dhcp-client`, dan `/rest/user` (bawaan `[]`). */
  filters?: unknown;
  dhcpClients?: unknown;
  users?: unknown;
  /** Koleksi `/rest/interface/vlan`, `/rest/ip/route`, `/rest/ppp/secret`, dan `/rest/system/scheduler` (bawaan `[]`). */
  vlans?: unknown;
  routes?: unknown;
  pppSecrets?: unknown;
  schedulers?: unknown;
  /** Dipanggil untuk tiap `POST /rest/execute`. */
  onExecute?: (body: unknown) => void;
  /** Daftar `/rest/file` (dibaca tiap permintaan); bawaan `[]`. */
  files?: () => unknown;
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
   * Tes-saja (langkah 3, diperluas langkah 4): isi koleksi SAAT INI (termasuk tulisan yang sudah terjadi lewat
   * `PUT`/`PATCH`/`DELETE`) untuk salah satu dari delapan jalur koleksi (mis. `/rest/ip/pool`). Jalur statis atau
   * jalur tak dikenal -> `[]`.
   * Mengembalikan SALINAN larik (entri sendiri tak disalin) -- memodifikasi larik yang dikembalikan tak mengubah
   * keadaan server.
   */
  records(path: string): Record<string, unknown>[];
  /** Menambah entri ke satu koleksi, seperti script yang berjalan di router. */
  add(path: string, entry: Record<string, unknown>): void;
}

/** Penundaan jawaban mode `slow`; jauh di atas batas waktu yang dipakai tes. */
const SLOW_MS = 5000;

const DEFAULT_RESOURCE = { version: '7.22.2 (stable)', 'board-name': 'RB850Gx2', uptime: '1d' };
const DEFAULT_IDENTITY = { name: 'Country Lock - 03' };
const DEFAULT_DEVICE_MODE = { mode: 'enterprise', fetch: 'true', flagged: 'false' };
const DEFAULT_ROUTERBOARD = {
  routerboard: true,
  model: 'RB850Gx2',
  'serial-number': 'AB1234567890',
};

/** Sebelas jalur koleksi, DIURUTKAN dari yang paling spesifik -- `/rest/ip/dhcp-server/network` WAJIB diperiksa
 *  SEBELUM `/rest/ip/dhcp-server`, dan `/rest/interface/bridge/port`/`/rest/interface/bridge/host` (langkah
 *  4/fase 6) WAJIB diperiksa SEBELUM `/rest/interface/bridge`, yang pada gilirannya WAJIB diperiksa SEBELUM
 *  `/rest/interface` (fase 6, baru) -- kalau tidak jalur itu akan salah tercocok sebagai koleksi induknya
 *  ber-`.id` bernilai literal `"network"`/`"port"`/`"host"`/`"bridge"`. `/rest/ip/arp` (fase 6, baru) dan
 *  `/rest/system/script` (langkah 4) tak bertabrakan prefiks dengan jalur lain, posisinya bebas. */
const COLLECTION_PATHS = [
  '/rest/ip/dhcp-server/network',
  '/rest/interface/bridge/port',
  '/rest/interface/bridge/host',
  '/rest/interface/bridge',
  '/rest/interface/vlan',
  '/rest/interface/pppoe-client',
  '/rest/interface/pppoe-server/server',
  '/rest/interface',
  '/rest/ip/route',
  '/rest/ppp/secret',
  '/rest/system/scheduler',
  '/rest/ip/address',
  '/rest/ip/pool',
  '/rest/ip/dhcp-server',
  '/rest/ip/firewall/nat',
  '/rest/ip/firewall/filter',
  '/rest/ip/dhcp-client',
  '/rest/user',
  '/rest/ip/arp',
  '/rest/ip/neighbor',
  '/rest/system/script',
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Mengikuti aturan yang sudah berlaku pada jalur statis (`data.resource ?? DEFAULT_RESOURCE` dkk., di bawah):
 * larik -> `structuredClone` (isolasi dari fixture tes yang dipakai ulang antar tes); bukan larik (dan bukan
 * nullish) -> diteruskan APA ADANYA, agar seed objek-bukan-larik untuk salah satu dari delapan jalur koleksi tak
 * diam-diam berubah jadi `[]`; `null`/`undefined` -> `[]`.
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

/** Cocokkan `path` terhadap salah satu dari delapan jalur koleksi; `null` bila tak satu pun cocok (jalur statis
 *  atau tak dikenal sama sekali). Segmen setelah jalur koleksi, bila ADA DAN tak memuat `/` lagi, adalah `.id`. */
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

  // `Map`: kuncinya bisa berasal dari URL permintaan, jadi jangan objek biasa (CodeQL js/remote-property-injection).
  const payloads = new Map<string, unknown>(
    Object.entries({
      '/rest/system/resource': data.resource ?? DEFAULT_RESOURCE,
      '/rest/system/identity': data.identity ?? DEFAULT_IDENTITY,
      '/rest/system/device-mode': data.deviceMode ?? DEFAULT_DEVICE_MODE,
      '/rest/system/routerboard': data.routerboard ?? DEFAULT_ROUTERBOARD,
    }),
  );

  // Koleksi (langkah 3, diperluas langkah 4 dengan bridge/port dan script): larik DIKLONING supaya fixture tes
  // yang dipakai ulang antar tes tak pernah termutasi oleh tulisan server ini; seed BUKAN larik diteruskan apa
  // adanya (lihat `cloneSeed`) -- nilainya `unknown`, bukan `Record<string, unknown>[]`, karena bisa jadi bukan
  // larik sama sekali.
  const collections: Record<string, unknown> = {
    '/rest/interface/bridge/port': cloneSeed(data.bridgePorts),
    '/rest/interface/bridge/host': cloneSeed(data.bridgeHosts),
    '/rest/interface/bridge': cloneSeed(data.bridges),
    '/rest/interface': cloneSeed(data.interfaces),
    '/rest/ip/address': cloneSeed(data.addresses),
    '/rest/ip/pool': cloneSeed(data.pools),
    '/rest/ip/dhcp-server': cloneSeed(data.dhcpServers),
    '/rest/ip/dhcp-server/network': cloneSeed(data.dhcpNetworks),
    '/rest/ip/firewall/nat': cloneSeed(data.nat),
    '/rest/ip/firewall/filter': cloneSeed(data.filters),
    '/rest/ip/dhcp-client': cloneSeed(data.dhcpClients),
    '/rest/user': cloneSeed(data.users),
    '/rest/ip/arp': cloneSeed(data.arp),
    '/rest/ip/neighbor': cloneSeed(data.neighbors),
    '/rest/system/script': cloneSeed(data.scripts),
    '/rest/interface/vlan': cloneSeed(data.vlans),
    '/rest/interface/pppoe-client': cloneSeed(undefined),
    '/rest/interface/pppoe-server/server': cloneSeed(undefined),
    '/rest/ip/route': cloneSeed(data.routes),
    '/rest/ppp/secret': cloneSeed(data.pppSecrets),
    '/rest/system/scheduler': cloneSeed(data.schedulers),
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
    if (path.startsWith('/rest/file?')) payloads.set(path, data.files?.() ?? []);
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
          // Enam jalur koleksi hidup di `collections`, bukan `payloads` -- `collections[path]` dicek LEBIH DULU
          // supaya mode lambat pada salah satu jalur koleksi tetap menjawab isi koleksinya yang sesungguhnya,
          // bukan diam-diam jatuh ke `{}` (hanya jalur STATIS, yang memang hidup di `payloads`, memakai itu).
          if (!res.destroyed) json(200, collections[path] ?? payloads.get(path) ?? {});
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
        if (path === '/rest/execute' && method === 'POST') {
          data.onExecute?.(record.body);
          json(200, { ret: '*126' });
          return;
        }
        const match = matchCollectionPath(path);
        if (match !== null) {
          handleCollection(match, method, record, json, res);
          return;
        }
        if (payloads.has(path)) {
          json(200, payloads.get(path));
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
        add: (path, entry) => {
          (collections[path] as Record<string, unknown>[]).push({
            '.id': `*${nextId++}`,
            ...entry,
          });
        },
        records: (path: string) => {
          const stored = collections[path];
          return Array.isArray(stored) ? (stored as Record<string, unknown>[]).slice() : [];
        },
      });
    });
  });
}
