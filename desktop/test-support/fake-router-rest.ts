// Server HTTP palsu yang meniru REST RouterOS (hanya untuk tes). Mendengar di 127.0.0.1 pada port acak dan mencatat tiap
// permintaan (termasuk header `Authorization`) supaya tes dapat memeriksa apa yang dikirim klien.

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
  | 'reset-body';

export interface FakeRouterData {
  resource?: unknown;
  identity?: unknown;
  deviceMode?: unknown;
  /** Lama jawaban mode `slow` (ms); bawaan 5000. */
  slowMs?: number;
  /** Isi jawaban `/rest/system/script` (RouterOS memberi larik; tes boleh mengisi bentuk lain). */
  scripts?: unknown;
  /** Isi jawaban `/rest/interface/bridge` (bawaan `[]`). */
  bridges?: unknown;
  /** Isi jawaban `/rest/ip/address` (bawaan `[]`). */
  addresses?: unknown;
  /** Isi jawaban `/rest/ip/pool` (bawaan `[]`). */
  pools?: unknown;
  /** Isi jawaban `/rest/ip/dhcp-server` (bawaan `[]`). */
  dhcpServers?: unknown;
  /** Isi jawaban `/rest/ip/dhcp-server/network` (bawaan `[]`). */
  dhcpNetworks?: unknown;
  /** Isi jawaban `/rest/ip/firewall/nat` (bawaan `[]`). */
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
}

export interface FakeRouterRest {
  port: number;
  requests: FakeRouterRequest[];
  close(): Promise<void>;
}

/** Penundaan jawaban mode `slow`; jauh di atas batas waktu yang dipakai tes. */
const SLOW_MS = 5000;

const DEFAULT_RESOURCE = { version: '7.22.2 (stable)', 'board-name': 'RB850Gx2', uptime: '1d' };
const DEFAULT_IDENTITY = { name: 'Country Lock - 03' };
const DEFAULT_DEVICE_MODE = { mode: 'enterprise', fetch: 'true', flagged: 'false' };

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
    '/rest/interface/bridge': data.bridges ?? [],
    '/rest/ip/address': data.addresses ?? [],
    '/rest/ip/pool': data.pools ?? [],
    '/rest/ip/dhcp-server': data.dhcpServers ?? [],
    '/rest/ip/dhcp-server/network': data.dhcpNetworks ?? [],
    '/rest/ip/firewall/nat': data.nat ?? [],
  };

  const server = createServer((req, res) => {
    const path = req.url ?? '';
    const record: FakeRouterRequest = {
      method: req.method ?? '',
      path,
      authorization: req.headers.authorization,
      closed: false,
    };
    requests.push(record);
    res.on('close', () => {
      record.closed = true;
      record.closedAt = Date.now();
    });
    const mode = handler(path) ?? 'ok';
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    switch (mode) {
      case 'unauthorized':
        return json(401, { error: 401, message: 'Unauthorized' });
      case 'forbidden':
        return json(403, { error: 403, message: 'Forbidden' });
      case 'not-found':
        return json(404, { error: 404, message: 'Not Found' });
      case 'error':
        return json(500, { error: 500, message: 'Internal Server Error' });
      case 'redirect':
        // Tujuan di server yang sama: kalau klien mengikutinya, permintaan kedua terlihat di `requests`.
        res.writeHead(302, { location: '/rest/system/leak' });
        return res.end();
      case 'html':
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end('<html><body>bukan RouterOS</body></html>');
      case 'huge':
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ pad: 'x'.repeat(300 * 1024) }));
      case 'slow': {
        const timer = setTimeout(() => {
          timers.delete(timer);
          if (!res.destroyed) json(200, payloads[path] ?? {});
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
      default:
        if (path in payloads) return json(200, payloads[path]);
        return json(404, { error: 404, message: 'Not Found' });
    }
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
      });
    });
  });
}
