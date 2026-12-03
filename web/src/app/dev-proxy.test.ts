// @vitest-environment node
/// <reference types="node" />
// Proxy dev Vite harus meneruskan alamat peminta ASLI ke server (cap `DEV_PEER_HEADER`): tanpa itu semua permintaan
// terlihat datang dari loopback, sehingga `vite --host` membuka dev-login ke jaringan lokal. Diuji dengan Vite
// sungguhan memakai `server.proxy` dari `web/vite.config.ts`, bukan salinannya.
import { createServer as createHttpServer, type IncomingHttpHeaders, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { DEV_PEER_HEADER } from '@shared/dev-peer';
import { createServer, loadConfigFromFile, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { stampDevPeer } from './dev-proxy';

let seen: IncomingHttpHeaders = {};
const backend = createHttpServer((req, res) => {
  seen = req.headers;
  res.end('ok');
});
let dev: ViteDevServer;
let devPort = 0;
let backendPort = 0;
const previousTarget = process.env.SERVER_DEV_URL;

beforeAll(async () => {
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
  backendPort = (backend.address() as AddressInfo).port;
  process.env.SERVER_DEV_URL = `http://127.0.0.1:${backendPort}`;
  const loaded = await loadConfigFromFile(
    { command: 'serve', mode: 'development' },
    fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
  );
  dev = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('.', import.meta.url)),
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: {
      host: '127.0.0.1',
      port: 0,
      hmr: false,
      watch: null,
      proxy: loaded?.config.server?.proxy,
    },
  });
  await dev.listen();
  const address = dev.httpServer?.address() as AddressInfo;
  devPort = address.port;
}, 60_000);

afterAll(async () => {
  if (previousTarget === undefined) delete process.env.SERVER_DEV_URL;
  else process.env.SERVER_DEV_URL = previousTarget;
  await dev?.close();
  await new Promise((resolve) => backend.close(resolve));
});

function get(path: string, headers: Record<string, string> = {}): Promise<IncomingHttpHeaders> {
  seen = {};
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: devPort, path, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(seen));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('proxy dev Vite', () => {
  test.each(['/api/ping', '/auth/dev-login', '/sync'])(
    '%s membawa alamat peminta',
    async (path) => {
      const headers = await get(path);
      expect(headers[DEV_PEER_HEADER]).toBe('127.0.0.1');
      // `changeOrigin` dipertahankan: server dev tetap melihat Host miliknya sendiri.
      expect(headers.host).toBe(`127.0.0.1:${backendPort}`);
    },
  );

  test('cap kiriman klien ditimpa, juga pada permintaan ber-Expect', async () => {
    const variants: Record<string, string>[] = [{}, { expect: '100-continue' }];
    for (const extra of variants) {
      const headers = await get('/auth/dev-login', { ...extra, [DEV_PEER_HEADER]: '203.0.113.7' });
      expect(headers[DEV_PEER_HEADER]).toBe('127.0.0.1');
    }
  });
});

describe('stampDevPeer', () => {
  test('alamat perangkat lain diteruskan apa adanya dan menimpa cap palsu', () => {
    const req = {
      headers: { [DEV_PEER_HEADER]: '127.0.0.1' } as Record<string, string | string[] | undefined>,
      socket: { remoteAddress: '192.168.1.5' },
    };
    stampDevPeer(req);
    expect(req.headers[DEV_PEER_HEADER]).toBe('192.168.1.5');
  });

  test('alamat tak diketahui dicap "unknown" (server menolaknya)', () => {
    const req = {
      headers: {} as Record<string, string | string[] | undefined>,
      socket: { remoteAddress: undefined },
    };
    stampDevPeer(req);
    expect(req.headers[DEV_PEER_HEADER]).toBe('unknown');
  });
});
