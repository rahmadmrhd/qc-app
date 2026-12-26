// `fetch` minimum untuk REST router di IPv6 link-local: `fetch`/`URL` Node menolak zone ID (`%15`), `node:http` tidak.
// Pengalihan tak pernah diikuti. Galat tak pernah memuat URL atau header (sandi ada di `Authorization`).

import { request } from 'node:http';
import { isIPv6 } from 'node:net';
import { Readable } from 'node:stream';

/** `fe80::/10` ber-zone angka (indeks antarmuka). */
export const LINK_LOCAL_HOST = /^fe[89ab][0-9a-f]:[0-9a-f:]*%[1-9]\d{0,9}$/i;

const URL_PATTERN = /^http:\/\/\[([0-9a-f:.]+%\d{1,10})\]:(\d{1,5})(\/.*)?$/i;

export function parseIpv6Url(url: string): { host: string; port: number; path: string } | null {
  const match = URL_PATTERN.exec(url);
  if (match === null) return null;
  const [, host = '', digits, path = '/'] = match;
  const port = Number(digits);
  // Bentuk rusak (mis. `fe80:::1`) akan dianggap nama host oleh `node:http` lalu di-resolve lewat DNS.
  return isIPv6(host) && port >= 1 && port <= 65535 ? { host, port, path } : null;
}

const NULL_BODY_STATUS = new Set([204, 205, 304]);

/** Hanya URL string dan badan string: itu saja yang dikirim `rest-client`. */
export const linkLocalFetch = ((input: string | URL | Request, init: RequestInit = {}) =>
  new Promise<Response>((resolve, reject) => {
    const target = typeof input === 'string' ? parseIpv6Url(input) : null;
    if (target === null) {
      reject(new TypeError('Alamat link-local tidak sah'));
      return;
    }
    const body = typeof init.body === 'string' ? init.body : undefined;
    const headers = Object.fromEntries(new Headers(init.headers));
    if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body));
    const req = request({
      ...target,
      method: init.method ?? 'GET',
      headers,
      // Tanpa keep-alive: soket basi tak diulang `node:http`, sehingga tulis bisa gagal palsu.
      agent: false,
      // Memutus permintaan, juga badan respons yang masih mengalir.
      signal: init.signal ?? undefined,
    });
    req.on('error', reject);
    req.on('response', (res) => {
      try {
        const status = res.statusCode ?? 0;
        if (NULL_BODY_STATUS.has(status)) {
          res.resume();
          resolve(new Response(null, { status }));
        } else {
          resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status }));
        }
      } catch (error) {
        // Status aneh dari perangkat: lemparan di callback ini menjadi uncaught exception.
        req.destroy();
        reject(error);
      }
    });
    req.end(body);
  })) as typeof fetch;
