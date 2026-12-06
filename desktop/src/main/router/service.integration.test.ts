// Layanan router dengan klien REST NYATA terhadap server palsu (timer nyata): bundel berganti saat probe berjalan harus
// menghentikan permintaan lama dan hasilnya tak pernah tampil.
import { afterEach, describe, expect, test } from 'vitest';
import { type FakeRouterRest, startFakeRouterRest } from '../../../test-support/fake-router-rest';
import { probeRouter } from './rest-client';
import { createRouterService } from './service';

const SENTINEL = `pw-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
let server: FakeRouterRest | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error('syarat tak terpenuhi tepat waktu');
    await sleep(10);
  }
}

describe('layanan router + klien REST nyata', () => {
  test('bundel berganti saat probe berjalan: permintaan lama berhenti dan hasil lama tak tampil', async () => {
    let calls = 0;
    // Permintaan resource pertama menggantung (bundel lama); sisanya menjawab normal.
    const fake = await startFakeRouterRest((path) =>
      path === '/rest/system/resource' && calls++ === 0 ? 'slow' : undefined,
    );
    server = fake;
    let hash = 'a'.repeat(64);
    let number = 1;
    const service = createRouterService({
      probe: (options) => probeRouter({ ...options, port: fake.port }),
      listen: async () => ({ listening: true, devices: [] }),
      bundle: () => ({
        routerIp: '127.0.0.1',
        username: 'admin',
        password: SENTINEL,
        routerHash: hash,
        number,
      }),
      networkReady: () => true,
      injecting: () => false,
      windowVisible: () => true,
      now: () => Date.now(),
    });

    const first = service.check();
    await until(() => fake.requests.length === 1);

    hash = 'b'.repeat(64);
    number = 2;
    service.bundleChanged();
    await first;
    await until(() => !service.status().busy && service.status().verdict.kind === 'ok');

    const paths = fake.requests.map((r) => r.path);
    // lama: hanya resource (diputus); baru: resource + identity + device-mode + script. Tak ada lanjutan dari yang lama.
    expect(paths.filter((p) => p === '/rest/system/resource')).toHaveLength(2);
    expect(paths.filter((p) => p === '/rest/system/identity')).toHaveLength(1);
    expect(paths.filter((p) => p === '/rest/system/script')).toHaveLength(1);
    await sleep(100);
    expect(fake.requests).toHaveLength(5);
    const status = service.status();
    expect(status.verdict.kind).toBe('ok');
    expect(JSON.stringify(status)).not.toContain(SENTINEL);
    service.stop();
  });
});
