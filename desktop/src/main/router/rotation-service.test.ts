import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BridgePortEntry } from '@countrylock/router';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { createRotationService } from './rotation-service';
import { openRotationStore, type RotationStore } from './rotation-store';

let dir: string;
let fileCounter = 0;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-rotation-service-'));
  fileCounter = 0;
});
afterEach(() => {
  removeTempDirSync(dir);
});

/** Berkas sementara BARU per panggilan (beberapa tes membuka lebih dari satu store). */
function tmpFile(): string {
  fileCounter += 1;
  return join(dir, `rotation-${fileCounter}.db`);
}

interface FakeRotationRestOptions {
  ports?: BridgePortEntry[];
  failRemove?: boolean;
  failAdd?: boolean;
  failClearArp?: boolean;
  failListBridgePorts?: boolean;
}

/** Test double LOKAL untuk `RotationServiceDeps.rest` (keenam fungsi task 2) -- menyimpan daftar `ports` di
 *  memori dan menghitung panggilan `add`/`remove`/total, tanpa HTTP sungguhan. */
function createFakeRotationRest(opts: FakeRotationRestOptions = {}) {
  let ports: BridgePortEntry[] = opts.ports ? [...opts.ports] : [];
  let nextId = 100;
  let addCalls = 0;
  let removeCalls = 0;
  let requests = 0;
  return {
    listInterfaces: async () => {
      requests += 1;
      return {
        ok: true as const,
        interfaces: ['ether1', 'ether2', 'ether3', 'ether4', 'ether5'].map((name) => ({
          name,
          running: true,
          mac: '',
          type: 'ether',
          bridge: null,
        })),
      };
    },
    listBridgePorts: async () => {
      requests += 1;
      if (opts.failListBridgePorts) return { ok: false as const, outcome: 'unreachable' as const };
      return { ok: true as const, ports: ports.map((p) => ({ ...p })) };
    },
    addBridgePort: async (_options: unknown, input: { bridge: string; interface: string }) => {
      requests += 1;
      addCalls += 1;
      if (opts.failAdd) return { ok: false as const, outcome: 'unreachable' as const };
      ports.push({ id: `*${nextId++}`, bridge: input.bridge, interface: input.interface });
      return { ok: true as const };
    },
    removeBridgePort: async (_options: unknown, id: string) => {
      requests += 1;
      removeCalls += 1;
      if (opts.failRemove) return { ok: false as const, outcome: 'unreachable' as const };
      ports = ports.filter((p) => p.id !== id);
      return { ok: true as const };
    },
    clearArp: async () => {
      requests += 1;
      if (opts.failClearArp) return { ok: false as const, outcome: 'unreachable' as const };
      return { ok: true as const };
    },
    listBridgeHosts: async () => {
      requests += 1;
      return { ok: true as const, hosts: [] };
    },
    addCount: () => addCalls,
    removeCount: () => removeCalls,
    requestCount: () => requests,
  };
}

/** Sama dengan `createFakeRotationRest`, tetapi `addBridgePort` MENUNGGU `release()` dipanggil sebelum
 *  melanjutkan -- dipakai menguji gerbang sibuk (A3) pada transaksi yang SUNGGUH tumpang tindih. */
function createSlowFakeRotationRest(opts: FakeRotationRestOptions = {}) {
  const base = createFakeRotationRest(opts);
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    ...base,
    addBridgePort: async (options: unknown, input: { bridge: string; interface: string }) => {
      await gate;
      return base.addBridgePort(options, input);
    },
    release: () => release?.(),
  };
}

type FakeRest = ReturnType<typeof createFakeRotationRest>;

function deps(
  rest: FakeRest,
  store: RotationStore,
  overrides: Partial<{
    tryAcquire(): boolean;
    release(): void;
    computerPort(): Promise<string | null>;
  }> = {},
) {
  return {
    rest,
    store,
    tryAcquire: overrides.tryAcquire ?? (() => true),
    release: overrides.release ?? vi.fn(),
    computerPort: overrides.computerPort ?? (async () => 'ether5'),
  };
}

const HOST_OPTS = { host: '192.168.88.1', username: 'admin', password: '' };

describe('createRotationService: switchTo', () => {
  test('target yang bukan port ethernet fisik di router ditolak tanpa menulis apa pun', async () => {
    const fakeRest = createFakeRotationRest({
      ports: [{ id: '*2', bridge: 'BridgeAll', interface: 'ether5' }],
    });
    const store = openRotationStore(tmpFile());
    const service = createRotationService(deps(fakeRest, store));
    const result = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether9');
    expect(result).toEqual({ ok: false, outcome: 'verify-failed' });
    expect(fakeRest.addCount()).toBe(0);
    expect(fakeRest.removeCount()).toBe(0);
    expect(store.journal.get('sn:AB1234567890\u001fBridgeAll')).toBeNull();
    store.close();
  });

  test('target sudah aktif membersihkan jurnal basi dari rotasi gagal sebelumnya', async () => {
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether3' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
      ],
    });
    const store = openRotationStore(tmpFile());
    const key = 'sn:AB1234567890\u001fBridgeAll';
    store.journal.set(key, {
      from: 'ether2',
      to: 'ether4',
      bridge: 'BridgeAll',
      startedAt: '2026-12-17T00:00:00.000Z',
    });
    const service = createRotationService(deps(fakeRest, store));
    const result = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    expect(result).toEqual({ ok: true, active: 'ether3' });
    expect(fakeRest.addCount()).toBe(0);
    expect(store.journal.get(key)).toBeNull();
    store.close();
  });

  test('transaksi sukses menulis jurnal lalu menghapusnya setelah verifikasi', async () => {
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
      ],
    });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const result = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    expect(result).toEqual({ ok: true, active: 'ether3' });
    expect(store.journal.get('sn:AB1234567890\u001fBridgeAll')).toBeNull();
    expect(d.release).toHaveBeenCalledTimes(1);
    store.close();
  });

  test('target SUDAH aktif -> sukses seketika TANPA menulis jurnal dan TANPA memanggil addBridgePort/removeBridgePort', async () => {
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether3' }, // target SUDAH aktif
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
      ],
    });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const result = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    expect(result).toEqual({ ok: true, active: 'ether3' });
    expect(store.journal.get('sn:AB1234567890\u001fBridgeAll')).toBeNull();
    expect(fakeRest.addCount()).toBe(0);
    expect(fakeRest.removeCount()).toBe(0);
    expect(d.release).toHaveBeenCalledTimes(1);
    store.close();
  });

  test('target SAMA DENGAN port komputer -> DITOLAK verify-failed, tanpa menulis jurnal dan tanpa memanggil addBridgePort/removeBridgePort (C-1, review akhir)', async () => {
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether3' },
        { id: '*3', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
      ],
    });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store); // computerPort mock = 'ether5'
    const service = createRotationService(d);
    const result = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether5');
    expect(result).toEqual({ ok: false, outcome: 'verify-failed' });
    expect(store.journal.get('sn:AB1234567890\u001fBridgeAll')).toBeNull();
    expect(fakeRest.addCount()).toBe(0);
    expect(fakeRest.removeCount()).toBe(0);
    expect(d.release).toHaveBeenCalledTimes(1);
    store.close();
  });

  test('tryAcquire false -> busy tanpa menyentuh REST', async () => {
    const fakeRest = createFakeRotationRest({ ports: [] });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store, { tryAcquire: () => false });
    const service = createRotationService(d);
    const result = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    expect(result).toEqual({ ok: false, outcome: 'busy' });
    expect(fakeRest.requestCount()).toBe(0);
    expect(d.release).not.toHaveBeenCalled();
    store.close();
  });

  test('panggilan kedua selagi transaksi pertama berjalan ditolak busy', async () => {
    const fakeRest = createSlowFakeRotationRest({ ports: [] });
    const store = openRotationStore(tmpFile());
    let acquired = false;
    const d = deps(fakeRest, store, {
      tryAcquire: () => {
        if (acquired) return false;
        acquired = true;
        return true;
      },
      release: () => {
        acquired = false;
      },
    });
    const service = createRotationService(d);
    const first = service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    const second = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether4');
    expect(second).toEqual({ ok: false, outcome: 'busy' });
    fakeRest.release();
    await first;
    store.close();
  });

  test('gagal di tengah (remove gagal) menyisakan jurnal', async () => {
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
      ],
      failRemove: true,
    });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const result = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    expect(result.ok).toBe(false);
    expect(store.journal.get('sn:AB1234567890\u001fBridgeAll')).toEqual({
      from: 'ether2',
      to: 'ether3',
      bridge: 'BridgeAll',
      startedAt: expect.any(String),
    });
    store.close();
  });

  test('gagal clearArp TAPI add/remove sukses -> tetap SUKSES (best-effort, I-6 review akhir: port sudah berpindah, clearArp cuma bersih-bersih cache ARP, verifikasi di akhir yang menentukan hasil)', async () => {
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
      ],
      failClearArp: true,
    });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const result = await service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    expect(result).toEqual({ ok: true, active: 'ether3' });
    expect(store.journal.get('sn:AB1234567890\u001fBridgeAll')).toBeNull();
    store.close();
  });
});

describe('createRotationService: status', () => {
  test('status.switching = true selama transaksi switchTo (routerKey, bridgeName) yang SAMA berjalan, kembali false setelah selesai (Minor, review akhir: field DTO selalu false, tak pernah sinkron dengan transaksi nyata)', async () => {
    const fakeRest = createSlowFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
      ],
    });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const pending = service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    await vi.waitFor(async () => {
      const mid = await service.status(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
      expect(mid.switching).toBe(true);
    });
    fakeRest.release();
    await pending;
    const after = await service.status(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
    expect(after.switching).toBe(false);
    store.close();
  });

  test('status.switching untuk (routerKey, bridgeName) LAIN tetap false selama transaksi di pasangan lain berjalan (Minor, review akhir: tak boleh bocor lintas router/bridge)', async () => {
    const fakeRest = createSlowFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
      ],
    });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const pending = service.switchTo(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll', 'ether3');
    await vi.waitFor(async () => {
      const mid = await service.status(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
      expect(mid.switching).toBe(true);
    });
    const other = await service.status(HOST_OPTS, '192.168.88.2', 'BridgeAll');
    expect(other.switching).toBe(false);
    fakeRest.release();
    await pending;
    store.close();
  });

  test('jurnal basi tersisa dari transaksi gagal sebelumnya dilaporkan sebagai drift', async () => {
    const store = openRotationStore(tmpFile());
    store.journal.set('sn:AB1234567890\u001fBridgeAll', {
      from: 'ether2',
      to: 'ether3',
      bridge: 'BridgeAll',
      startedAt: '2026-12-13T00:00:00.000Z',
    });
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
      ],
    });
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const status = await service.status(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
    expect(status.journal).not.toBeNull();
    expect(status.drift).toBe('diverged');
    store.close();
  });

  test('jurnal yang router-nya sudah sampai di tujuan dibersihkan, bukan dilaporkan drift', async () => {
    const store = openRotationStore(tmpFile());
    store.journal.set('sn:AB1234567890\u001fBridgeAll', {
      from: 'ether2',
      to: 'ether3',
      bridge: 'BridgeAll',
      startedAt: '2026-12-13T00:00:00.000Z',
    });
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether3' }, // SUDAH di 'ether3' (tujuan jurnal)
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
      ],
    });
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const status = await service.status(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
    expect(status.drift).toBe('none');
    expect(status.journal).toBeNull();
    expect(store.journal.get('sn:AB1234567890\u001fBridgeAll')).toBeNull();
    store.close();
  });

  test('computerPort null (belum terdeteksi) -> drift none, BUKAN diverged/half palsu (I-5, review akhir: tanpa tahu port komputer, detectDrift menghitung port komputer sebagai port perangkat dan melaporkan drift yang tidak nyata)', async () => {
    const store = openRotationStore(tmpFile());
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether3' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer SEBENARNYA, tapi belum terdeteksi
      ],
    });
    const d = deps(fakeRest, store, { computerPort: async () => null });
    const service = createRotationService(d);
    const status = await service.status(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
    expect(status.drift).toBe('none');
    expect(status.activePort).toBeNull();
    store.close();
  });

  test('listBridgePorts gagal (router tak terjangkau) -> drift none (status tidak diketahui), BUKAN diverged palsu, jurnal tetap apa adanya (I-5, review akhir)', async () => {
    const store = openRotationStore(tmpFile());
    store.journal.set('sn:AB1234567890\u001fBridgeAll', {
      from: 'ether2',
      to: 'ether3',
      bridge: 'BridgeAll',
      startedAt: '2026-12-13T00:00:00.000Z',
    });
    const fakeRest = createFakeRotationRest({ ports: [], failListBridgePorts: true });
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const status = await service.status(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
    expect(status.drift).toBe('none');
    expect(status.activePort).toBeNull();
    expect(status.journal).not.toBeNull(); // jurnal TIDAK dibuang begitu saja saat gagal baca
    store.close();
  });

  test('setengah jadi (add tujuan sukses, remove lama gagal) -> status drift "half", bukan "diverged" (I-8, review akhir: celah test Review Focus 2/G7 -- dua port non-komputer aktif sekaligus)', async () => {
    const fakeRest = createFakeRotationRest({
      ports: [
        { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
        { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
      ],
      failRemove: true,
    });
    const store = openRotationStore(tmpFile());
    const d = deps(fakeRest, store);
    const service = createRotationService(d);
    const switchResult = await service.switchTo(
      HOST_OPTS,
      'sn:AB1234567890',
      'BridgeAll',
      'ether3',
    );
    expect(switchResult.ok).toBe(false); // add('ether3') sukses, remove('ether2') gagal -> dua port aktif
    const status = await service.status(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
    expect(status.drift).toBe('half');
    expect(status.journal).not.toBeNull();
    store.close();
  });
});

describe('createRotationService: candidates', () => {
  test('dua pasangan (routerKey, bridgeName) BERBEDA yang jika digabung dengan separator ":" menghasilkan string sama PERSIS, tetap TIDAK saling menimpa kandidat (Minor, review akhir: collision storeKey -- routerKey cadangan "ib:<identity>::<board>" masih memuat ":" untuk router tanpa serial number)', async () => {
    const store = openRotationStore(tmpFile());
    const service = createRotationService(
      deps(createFakeRotationRest(), store, { computerPort: async () => null }),
    );
    // 'ib:a:b' + ':' + 'c' === 'ib:a' + ':' + 'b:c' === 'ib:a:b:c' jika separator cuma ':' -- dua pasangan beda, kunci sama.
    service.setCandidates('ib:a:b', 'c', ['ether2']);
    const other = await service.candidates(HOST_OPTS, 'ib:a', 'b:c');
    expect(other.selected).toEqual([]); // TIDAK bocor dari pasangan ('ib:a:b', 'c')
    store.close();
  });

  test('port komputer SAAT INI dibuang dari hasil selected walau tersimpan sebagai kandidat (C-1, review akhir: operator bisa pindah kabel PC ke port yang dulu dicentang sebagai kandidat)', async () => {
    const store = openRotationStore(tmpFile());
    const service = createRotationService(
      deps(createFakeRotationRest(), store, { computerPort: async () => 'ether5' }),
    );
    service.setCandidates('sn:AB1234567890', 'BridgeAll', ['ether2', 'ether3', 'ether5']);
    const result = await service.candidates(HOST_OPTS, 'sn:AB1234567890', 'BridgeAll');
    expect(result.selected).toEqual(['ether2', 'ether3']);
    store.close();
  });
});
