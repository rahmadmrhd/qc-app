import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { LINK_LOCAL_HOST, linkLocalFetch, parseIpv6Url } from './link-local-fetch';
import { fetchRouterJson, probeRouter, routerRequest, sendRouterRequest } from './rest-client';

/** `::1` ber-zone loopback: server tes; kebijakan "hanya fe80::/10" ada di `rest-client`, bukan di transport. */
const LOOPBACK = '::1%0';
const AUTH = 'Basic dXNlcjpyYWhhc2lh';

let servers: Server[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const s of servers) {
    s.closeAllConnections();
    await new Promise((done) => s.close(done));
  }
  servers = [];
});

async function start(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '::1', done));
  return `http://[${LOOPBACK}]:${(server.address() as AddressInfo).port}`;
}

const get = (base: string, timeoutMs = 2000, signal?: AbortSignal) =>
  fetchRouterJson(linkLocalFetch, base, '/x', AUTH, timeoutMs, signal);

describe('LINK_LOCAL_HOST', () => {
  test.each(['fe80::1%15', 'FE80::a:b%3', 'febf::1%1'])('menerima %s', (host) => {
    expect(LINK_LOCAL_HOST.test(host)).toBe(true);
  });
  test.each([
    'fe80::1',
    'fe80::1%eth0',
    'fe80::1%0',
    'fec0::1%3',
    '2001:db8::1%3',
    'fe80::1%15/x',
    'x fe80::1%15',
  ])('menolak %s', (host) => {
    expect(LINK_LOCAL_HOST.test(host)).toBe(false);
  });
});

describe('parseIpv6Url', () => {
  test('host ber-zone, port, dan jalur', () => {
    expect(parseIpv6Url('http://[fe80::1%15]:80/rest/file?.proplist=name')).toEqual({
      host: 'fe80::1%15',
      port: 80,
      path: '/rest/file?.proplist=name',
    });
  });
  test.each([
    'http://192.168.1.1:80/x',
    'http://[fe80::1]:80/x',
    'http://[fe80:::1%3]:80/x',
    'http://[fe80::1%15]/x',
    'http://[fe80::1%15]:0/x',
    'http://[fe80::1%15]:65536/x',
    'https://[fe80::1%15]:443/x',
  ])('menolak %s', (url) => {
    expect(parseIpv6Url(url)).toBeNull();
  });
  test('URL buruk ditolak linkLocalFetch', async () => {
    await expect(linkLocalFetch('http://contoh:80/x')).rejects.toThrow(TypeError);
  });
});

describe('linkLocalFetch', () => {
  test('mengirim metode, header, dan badan ber-Content-Length', async () => {
    let seen: unknown;
    const base = await start((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const { authorization, 'content-type': type, 'content-length': length } = req.headers;
        seen = { method: req.method, url: req.url, authorization, type, length, body };
        res.writeHead(201).end('{"ret":"*1"}');
      });
    });
    const result = await sendRouterRequest(
      linkLocalFetch,
      base,
      '/rest/y',
      'PUT',
      AUTH,
      2000,
      undefined,
      { name: 'é' },
    );
    expect(result).toEqual({ ok: true, status: 201, json: { ret: '*1' } });
    expect(seen).toEqual({
      method: 'PUT',
      url: '/rest/y',
      authorization: AUTH,
      type: 'application/json',
      length: '13',
      body: '{"name":"é"}',
    });
  });

  test('302 tidak diikuti', async () => {
    let hits = 0;
    const base = await start((_req, res) => {
      hits += 1;
      res.writeHead(302, { location: '/lain' }).end();
    });
    expect(await get(base)).toEqual({ ok: false, outcome: 'bad-response' });
    expect(hits).toBe(1);
  });

  test('204 berbadan null', async () => {
    const base = await start((_req, res) => {
      res.writeHead(204).end();
    });
    const response = await linkLocalFetch(`${base}/x`);
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  test('status di luar rentang Response menjadi galat, bukan uncaught', async () => {
    const base = await start((_req, res) => {
      res.writeHead(700).end();
    });
    await expect(linkLocalFetch(`${base}/x`)).rejects.toThrow();
  });

  test('badan lebih dari 256 KiB ditolak', async () => {
    const base = await start((_req, res) => {
      res.end(`"${'a'.repeat(300 * 1024)}"`);
    });
    expect(await get(base)).toEqual({ ok: false, outcome: 'bad-response' });
  });

  test('AbortSignal memutus sebelum header', async () => {
    const base = await start(() => undefined);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    expect(await get(base, 5000, controller.signal)).toEqual({ ok: false, outcome: 'cancelled' });
    expect(await get(base, 100)).toEqual({ ok: false, outcome: 'unreachable' });
  });

  test('AbortSignal memutus badan yang menggantung', async () => {
    const base = await start((_req, res) => {
      res.writeHead(200).write('{"a":');
    });
    expect(await get(base, 200)).toEqual({ ok: false, outcome: 'unavailable' });
  });
});

describe('rest-client lewat link-local', () => {
  const credentials = { username: 'admin', password: 'rahasia-uji' };

  test.each(['fe80::1', '2001:db8::1%3', 'fe80::1%eth0'])('%s = bad-address', async (host) => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await probeRouter({ host, ...credentials, fetchImpl })).toEqual({
      ok: false,
      outcome: 'unavailable',
      detail: 'bad-address',
    });
    expect(await routerRequest({ host, ...credentials, fetchImpl }, '/x')).toEqual({
      ok: false,
      outcome: 'unavailable',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('alamat berkurung siku untuk fetchImpl', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('', { status: 401 }));
    await probeRouter({ host: 'fe80::1%15', ...credentials, fetchImpl });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://[fe80::1%15]:80/rest/system/resource');
  });

  test('fetch global tidak dipakai untuk link-local', async () => {
    const globalFetch = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', globalFetch);
    await probeRouter({ host: 'fe80::1%99999', ...credentials, timeoutMs: 100 });
    expect(globalFetch).not.toHaveBeenCalled();
  });
});
