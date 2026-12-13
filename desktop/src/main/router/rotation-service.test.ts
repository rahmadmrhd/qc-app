import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { BridgePortEntry } from '@countrylock/router';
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
      return { ok: true as const, interfaces: [] };
    },
    listBridgePorts: async () => {
      requests += 1;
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

function deps(rest: FakeRest, store: RotationStore, overrides: Partial<{ tryAcquire(): boolean; release(): void; computerPort(): Promise<string | null> }> = {}) {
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
    const result = await service.switchTo(HOST_OPTS, '192.168.88.1', 'BridgeAll', 'ether3');
    expect(result).toEqual({ ok: true, active: 'ether3' });
    expect(store.journal.get('192.168.88.1:BridgeAll')).toBeNull();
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
    const result = await service.switchTo(HOST_OPTS, '192.168.88.1', 'BridgeAll', 'ether3');
    expect(result).toEqual({ ok: true, active: 'ether3' });
    expect(store.journal.get('192.168.88.1:BridgeAll')).toBeNull();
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
    const result = await service.switchTo(HOST_OPTS, '192.168.88.1', 'BridgeAll', 'ether3');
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
    const first = service.switchTo(HOST_OPTS, '192.168.88.1', 'BridgeAll', 'ether3');
    const second = await service.switchTo(HOST_OPTS, '192.168.88.1', 'BridgeAll', 'ether4');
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
    const result = await service.switchTo(HOST_OPTS, '192.168.88.1', 'BridgeAll', 'ether3');
    expect(result.ok).toBe(false);
    expect(store.journal.get('192.168.88.1:BridgeAll')).toEqual({
      from: 'ether2',
      to: 'ether3',
      bridge: 'BridgeAll',
      startedAt: expect.any(String),
    });
    store.close();
  });
});

describe('createRotationService: status', () => {
  test('jurnal basi tersisa dari transaksi gagal sebelumnya dilaporkan sebagai drift', async () => {
    const store = openRotationStore(tmpFile());
    store.journal.set('192.168.88.1:BridgeAll', {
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
    const status = await service.status(HOST_OPTS, '192.168.88.1', 'BridgeAll');
    expect(status.journal).not.toBeNull();
    expect(status.drift).toBe('diverged');
    store.close();
  });

  test('jurnal yang router-nya sudah sampai di tujuan dibersihkan, bukan dilaporkan drift', async () => {
    const store = openRotationStore(tmpFile());
    store.journal.set('192.168.88.1:BridgeAll', {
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
    const status = await service.status(HOST_OPTS, '192.168.88.1', 'BridgeAll');
    expect(status.drift).toBe('none');
    expect(status.journal).toBeNull();
    expect(store.journal.get('192.168.88.1:BridgeAll')).toBeNull();
    store.close();
  });
});
