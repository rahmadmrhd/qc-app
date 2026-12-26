// Layanan router dengan klien REST NYATA terhadap server palsu (timer nyata): bundel berganti saat probe berjalan harus
// memutus permintaan lama dan mencegah permintaan lanjutan dengan kredensial lama; hasilnya tak pernah tampil.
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

async function until(condition: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error('syarat tak terpenuhi tepat waktu');
    await sleep(10);
  }
}

describe('layanan router + klien REST nyata', () => {
  test('bundel berganti saat probe berjalan: koneksi lama diputus dan tak ada permintaan lanjutan dari yang lama', async () => {
    let resourceCalls = 0;
    // Resource pertama (bundel lama) menjawab sesudah 1,5 dtk (< batas waktu 4 dtk): tanpa pembatalan, probe lama akan
    // melanjutkan dengan identity/device-mode/script. Sisanya menjawab seketika.
    const fake = await startFakeRouterRest(
      (path) => (path === '/rest/system/resource' && resourceCalls++ === 0 ? 'slow' : undefined),
      { slowMs: 1500 },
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
        files: [],
        number,
      }),
      networkReady: () => true,
      injecting: () => false,
      windowVisible: () => true,
      now: () => Date.now(),
      // Tes ini tak pernah mencapai `auth-failed` (server palsu tak memeriksa sandi sama sekali): stub trivial,
      // tak pernah benar-benar dipanggil.
      credentialStore: { get: () => null, set: () => undefined },
      rotateCredential: async () => 'rotation-failed',
      // C1 (perbaikan final putaran whole-branch, review akhir): `routerSyncOptionsOf: () => null` membuat
      // silent-write berhenti SEKETIKA, tanpa pernah memanggil ketiga dep di bawah (stub, tak pernah
      // dipanggil) -- tes ini menghitung PERSIS jumlah permintaan REST ke server palsu (`fake.requests`), yang
      // akan meleset bila silent-write sungguh mencoba menulis (server palsu ini juga tak memodelkan koleksi
      // `/rest/interface/bridge/port`).
      readAndDiff: async () => ({ ok: false, outcome: 'unavailable' }),
      writeMarker: async () => ({ ok: false, outcome: 'unavailable' }),
      readBridgePortBridges: async () => ({ ok: false, outcome: 'unavailable' }),
      routerSyncOptionsOf: () => null,
      acquireRouterWrite: () => true,
      releaseRouterWrite: () => undefined,
    });

    const first = service.check();
    await until(() => fake.requests.length === 1);
    expect(fake.requests[0]?.closed).toBe(false);

    hash = 'b'.repeat(64);
    number = 2;
    const changedAt = Date.now();
    service.bundleChanged();
    // koneksi probe lama diputus segera (bukan menunggu jawaban 1,5 dtk)
    await until(() => fake.requests[0]?.closed === true, 500);
    expect((fake.requests[0]?.closedAt ?? Infinity) - changedAt).toBeLessThan(500);
    await first;
    await until(() => !service.status().busy && service.status().verdict.kind === 'ok');

    // lewati waktu jawaban lama (1,5 dtk) untuk membuktikan tak ada permintaan lanjutan darinya
    await sleep(1700);
    const paths = fake.requests.map((r) => r.path);
    // lama: hanya resource (diputus). baru: resource + identity + device-mode + script + routerboard (fase 6,
    // rotasi interface: serial number untuk routerKey) + dhcp-server. Tak ada lanjutan dari yang lama.
    expect(paths.filter((p) => p === '/rest/system/resource')).toHaveLength(2);
    expect(paths.filter((p) => p === '/rest/system/identity')).toHaveLength(1);
    expect(paths.filter((p) => p === '/rest/system/device-mode')).toHaveLength(1);
    expect(paths.filter((p) => p === '/rest/system/script')).toHaveLength(1);
    expect(paths.filter((p) => p === '/rest/system/routerboard')).toHaveLength(1);
    expect(paths.filter((p) => p === '/rest/ip/dhcp-server')).toHaveLength(1);
    expect(fake.requests).toHaveLength(8);
    const status = service.status();
    expect(status.verdict.kind).toBe('ok');
    expect(JSON.stringify(status)).not.toContain(SENTINEL);
    service.stop();
  });
});
