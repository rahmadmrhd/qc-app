// Galat BACA berkas bundel lokal selain "tidak ada", dan galat TULIS saat bundel dimuat (keputusan pemilik 2026-12-03):
// `DISK`, tanpa mengubah `state.json`, tanpa jatuh ke bundel lain, dan percobaan berikutnya memuat ulang. Galat disuntik di
// `node:fs` sehingga penyimpanan nyata yang diuji.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BundleStatus } from '@countrylock/bundle-types';
import type { ClManifest } from '@shared/countrylock-bundle';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { activateBundle, makeBundle } from '../../../test-support/make-bundle';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { BUNDLE_ERROR_MESSAGES, BundleError, createBundleSession } from './bundle-session';
import { BundleReadError, type BundleStore, createBundleStore } from './bundle-store';
import { createBundleSync } from './bundle-sync';

const fault = vi.hoisted(() => ({
  code: 'EBUSY',
  match: null as ((call: string, path: string) => boolean) | null,
}));

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const guard =
    (call: string, operation: (...args: never[]) => unknown) =>
    (...args: unknown[]) => {
      if (fault.match?.(call, String(args[0]).replaceAll('\\', '/'))) {
        throw Object.assign(new Error(`${fault.code}: disuntik tes`), { code: fault.code });
      }
      return (operation as (...a: unknown[]) => unknown)(...args);
    };
  return {
    ...real,
    readFileSync: guard('read', real.readFileSync),
    statSync: guard('stat', real.statSync),
    writeFileSync: guard('write', real.writeFileSync),
    renameSync: guard('rename', real.renameSync),
  };
});

const ROUTER_FILE = 'router/mikrotik/setup.rsc';

let dir: string;
let store: BundleStore;
beforeEach(() => {
  fault.match = null;
  fault.code = 'EBUSY';
  dir = mkdtempSync(join(tmpdir(), 'qc-bundle-read-'));
  store = createBundleStore(dir);
});
afterEach(() => {
  fault.match = null;
  removeTempDirSync(dir);
});

function bundle(number: number): ClManifest {
  return makeBundle(store, {
    number,
    settings: { network: { computerIp: `192.168.88.${number + 20}`, prefixLength: 24 } },
    routerFiles: { [ROUTER_FILE]: new TextEncoder().encode(`router ${number}`) },
  });
}

const shaOf = (manifest: ClManifest, role: 'settings' | 'script' | 'router'): string => {
  const file = manifest.files.find((entry) => entry.role === role);
  if (!file) throw new Error(`peran ${role} tidak ada`);
  return file.sha256;
};

/** Semua berkas penyimpanan beserta isinya (untuk memastikan tak ada yang dihapus atau diubah). */
function snapshotDisk(): Record<string, string> {
  const saved = fault.match;
  fault.match = null;
  const out: Record<string, string> = {};
  for (const sub of ['.', 'manifests', 'blobs']) {
    for (const entry of readdirSync(join(dir, sub), { withFileTypes: true })) {
      if (entry.isFile()) {
        out[`${sub}/${entry.name}`] = readFileSync(join(dir, sub, entry.name), 'base64');
      }
    }
  }
  fault.match = saved;
  return out;
}

/** Titik baca bundel `manifest`, masing-masing sebagai penyaring galat. */
function readPoints(manifest: ClManifest) {
  return {
    'state.json': (call: string, path: string) => call === 'read' && path.endsWith('/state.json'),
    manifest: (call: string, path: string) =>
      call === 'read' && path.endsWith(`/manifests/${manifest.number}.json`),
    'settings.json': (call: string, path: string) =>
      call === 'read' && path.endsWith(`/blobs/${shaOf(manifest, 'settings')}`),
    skrip: (call: string, path: string) =>
      call === 'read' && path.endsWith(`/blobs/${shaOf(manifest, 'script')}`),
    'stat berkas router': (call: string, path: string) =>
      call === 'stat' && path.endsWith(`/blobs/${shaOf(manifest, 'router')}`),
  };
}
const POINTS = ['state.json', 'manifest', 'settings.json', 'skrip', 'stat berkas router'] as const;

function diskError(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BundleError);
    expect((error as BundleError).code).toBe('DISK');
    expect((error as BundleError).message).toBe(BUNDLE_ERROR_MESSAGES.DISK);
    return;
  }
  throw new Error('BundleError DISK diharapkan');
}

describe('createBundleStore: galat baca', () => {
  test.each(['EBUSY', 'EPERM', 'EACCES', 'EIO', 'EMFILE', 'ENOTDIR'])(
    '%s dilempar sebagai BundleReadError, bukan dianggap "tidak ada"',
    (code) => {
      const manifest = bundle(1);
      activateBundle(store, 1);
      const sha = shaOf(manifest, 'settings');
      fault.code = code;
      fault.match = () => true;
      for (const read of [
        () => store.readState(),
        () => store.readManifest(1),
        () => store.readBlob(sha),
        () => store.hasBlob(sha, 1),
        () => store.partSize(sha),
      ]) {
        expect(read).toThrow(BundleReadError);
      }
    },
  );

  test('ENOENT tetap berarti "tidak ada", dan isi yang rusak tetap diperlakukan kosong', () => {
    const sha = 'a'.repeat(64);
    expect(store.readState().active).toBeNull();
    expect(store.readManifest(7)).toBeNull();
    expect(store.readBlob(sha)).toBeNull();
    expect(store.hasBlob(sha, 1)).toBe(false);
    expect(store.partSize(sha)).toBe(0);
    writeFileSync(join(dir, 'state.json'), 'bukan json');
    expect(store.readState().active).toBeNull();
    bundle(1);
    writeFileSync(join(dir, 'manifests', '1.json'), '{}');
    expect(store.readManifest(1)).toBeNull();
  });
});

describe('createBundleSession: galat baca', () => {
  function twoBundles() {
    const previous = bundle(1);
    const active = bundle(2);
    store.writeState({ ...store.readState(), active: 2, previous: 1 });
    const changes: { corrupt: boolean; unreadable?: boolean }[] = [];
    const session = createBundleSession({
      store,
      isBusy: () => false,
      onChange: (change) => changes.push(change),
    });
    return { previous, active, session, changes };
  }

  test.each(POINTS)(
    'bundel aktif tak terbaca (%s) sementara sebelumnya sah: DISK, bukan bundel sebelumnya',
    (point) => {
      const { active, session, changes } = twoBundles();
      const before = snapshotDisk();
      fault.match = readPoints(active)[point];
      diskError(() => session.ensure());
      expect(session.refresh()).toBeNull();
      expect(session.peek()).toBeNull();
      expect(snapshotDisk()).toEqual(before);
      expect(changes.length).toBeGreaterThan(0);
      expect(changes.every((change) => change.unreadable === true && !change.corrupt)).toBe(true);

      // Percobaan berikutnya memuat bundel aktif yang sama.
      fault.match = null;
      changes.length = 0;
      expect(session.ensure().number).toBe(2);
      expect(snapshotDisk()).toEqual(before);
      expect(changes).toEqual([{ corrupt: false }]);
    },
  );

  test('bundel yang sudah di memori tidak dipakai bila state.json tak terbaca', () => {
    const { active, session } = twoBundles();
    expect(session.ensure().number).toBe(2);
    fault.match = readPoints(active)['state.json'];
    diskError(() => session.ensure());
    expect(session.peek()).toBeNull();
    fault.match = null;
    expect(session.ensure().number).toBe(2);
  });

  test.each(POINTS.filter((point) => point !== 'state.json'))(
    'bundel siap tak terbaca (%s): promosi tidak dicatat dan bundel lama tidak dipakai',
    (point) => {
      bundle(1);
      const ready = bundle(2);
      store.writeState({ ...store.readState(), active: 1, ready: 2 });
      const session = createBundleSession({ store, isBusy: () => false });
      const before = snapshotDisk();
      fault.match = readPoints(ready)[point];
      // Skrip fixture sama di kedua bundel: titik "skrip" juga menggagalkan bundel 1, yang memang tak boleh dipakai.
      diskError(() => session.ensure());
      expect(snapshotDisk()).toEqual(before);
      fault.match = null;
      expect(session.ensure().number).toBe(2);
      expect(store.readState()).toMatchObject({ active: 2, previous: 1, ready: null });
    },
  );

  test('bundel aktif terbukti rusak dan sebelumnya tak terbaca: DISK, tanpa penurunan', () => {
    const { previous, active, session } = twoBundles();
    writeFileSync(join(dir, 'blobs', shaOf(active, 'settings')), 'x');
    fault.match = readPoints(previous)['settings.json'];
    diskError(() => session.ensure());
    expect(store.readState()).toMatchObject({ active: 2, previous: 1 });
    expect(existsSync(join(dir, 'blobs', shaOf(previous, 'settings')))).toBe(true);
    fault.match = null;
    expect(session.ensure().number).toBe(1);
    expect(store.readState()).toMatchObject({ active: 1, previous: null });
  });
});

const stateJson = (): string => readFileSync(join(dir, 'state.json'), 'utf8');
const stateWrite = (call: string, path: string) =>
  call === 'write' && path.endsWith('/state.json.tmp');
const stateRename = (call: string, path: string) =>
  call === 'rename' && path.endsWith('/state.json.tmp');

describe('createBundleStore: galat tulis', () => {
  test.each([
    ['ENOSPC', stateWrite],
    ['EPERM', stateRename],
  ])('writeState gagal (%s) dilempar sebagai BundleReadError', (code, match) => {
    fault.code = code;
    fault.match = match;
    expect(() => store.writeState(store.readState())).toThrow(BundleReadError);
  });

  test('removeBlob gagal dilempar sebagai BundleReadError', () => {
    bundle(1);
    const sha = 'c'.repeat(64);
    // Folder di tempat blob: membuangnya (tanpa opsi rekursif) gagal.
    mkdirSync(join(dir, 'blobs', sha));
    expect(() => store.removeBlob(sha)).toThrow(BundleReadError);
  });
});

describe('createBundleSession: galat tulis saat bundel dimuat', () => {
  function session() {
    const changes: { corrupt: boolean; unreadable?: boolean }[] = [];
    return {
      changes,
      session: createBundleSession({
        store,
        isBusy: () => false,
        onChange: (change) => changes.push(change),
      }),
    };
  }

  test.each([
    ['ENOSPC', stateWrite],
    ['EPERM', stateRename],
  ])(
    'promosi tak dapat ditulis (%s): DISK, state tetap, bundel lama tidak dipakai',
    (code, match) => {
      bundle(1);
      bundle(2);
      store.writeState({ ...store.readState(), active: 1, ready: 2 });
      const run = session();
      const before = stateJson();
      fault.code = code;
      fault.match = match;
      diskError(() => run.session.ensure());
      expect(run.session.refresh()).toBeNull();
      expect(stateJson()).toBe(before);
      expect(run.changes.length).toBeGreaterThan(0);
      expect(run.changes.every((change) => change.unreadable === true && !change.corrupt)).toBe(
        true,
      );
      fault.match = null;
      expect(run.session.ensure().number).toBe(2);
      expect(store.readState()).toMatchObject({ active: 2, previous: 1, ready: null });
    },
  );

  test('pemulihan ke bundel sebelumnya tak dapat ditulis (ENOSPC): DISK, state tetap, sebelumnya tidak dipakai', () => {
    bundle(1);
    const active = bundle(2);
    store.writeState({ ...store.readState(), active: 2, previous: 1 });
    writeFileSync(join(dir, 'blobs', shaOf(active, 'settings')), 'x');
    const run = session();
    const before = stateJson();
    fault.code = 'ENOSPC';
    fault.match = stateWrite;
    diskError(() => run.session.ensure());
    expect(run.session.refresh()).toBeNull();
    expect(stateJson()).toBe(before);
    expect(run.changes.every((change) => change.unreadable === true)).toBe(true);
    fault.match = null;
    expect(run.session.ensure().number).toBe(1);
    expect(store.readState()).toMatchObject({ active: 1, previous: null });
  });

  test('blob rusak yang tak dapat dibuang = DISK, tanpa jatuh ke bundel sebelumnya', () => {
    bundle(1);
    const active = bundle(2);
    store.writeState({ ...store.readState(), active: 2, previous: 1 });
    const blob = join(dir, 'blobs', shaOf(active, 'router'));
    unlinkSync(blob);
    // Folder di tempat berkas router: ia bukan blob utuh, dan membuangnya gagal.
    mkdirSync(blob);
    const run = session();
    diskError(() => run.session.ensure());
    expect(store.readState()).toMatchObject({ active: 2, previous: 1 });
    expect(existsSync(blob)).toBe(true);
    rmdirSync(blob);
    expect(run.session.ensure().number).toBe(1);
  });

  test('state.json yang mendadak tak terbaca di tengah ensure tak pernah lolos sebagai galat mentah', () => {
    store.writeState({ ...store.readState(), active: 7, previous: 8 });
    for (let from = 1; from <= 8; from += 1) {
      let reads = 0;
      fault.match = (call, path) => {
        if (call !== 'read' || !path.endsWith('/state.json')) return false;
        reads += 1;
        return reads >= from;
      };
      let caught: unknown;
      try {
        session().session.ensure();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BundleError);
    }
  });
});

describe('createBundleSync: galat baca', () => {
  const TOKEN = 't'.repeat(40);

  function setup(manifest: ClManifest, options: { notModified?: boolean } = {}) {
    const calls: string[] = [];
    const statuses: BundleStatus[] = [];
    let limited = false;
    const sync = createBundleSync({
      serverUrl: () => 'https://qc.test',
      token: TOKEN,
      appVersion: '0.1.0',
      store,
      minIntervalMs: 0,
      onStatus: (status) => statuses.push(status),
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input);
        calls.push(url);
        if (limited) return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
        if (url.endsWith('/manifest')) {
          return options.notModified
            ? new Response(null, { status: 304 })
            : new Response(JSON.stringify(manifest), { status: 200, headers: { etag: '"e2"' } });
        }
        return new Response(null, { status: 404 });
      }) as typeof fetch,
    });
    return {
      sync,
      calls,
      statuses,
      limit: () => {
        limited = true;
      },
    };
  }

  function active(): ClManifest {
    const manifest = bundle(1);
    store.writeState({ ...store.readState(), active: 1, etag: 'e1' });
    return manifest;
  }

  test.each(POINTS)(
    'jawaban 304 dan %s tak terbaca = DISK tanpa unduh atau tulis',
    async (point) => {
      const manifest = active();
      const { sync, calls } = setup(manifest, { notModified: true });
      const before = snapshotDisk();
      // 304 hanya memeriksa keberadaan blob: titik baca isi diganti `stat` blob yang sama.
      const stat = (role: 'settings' | 'script') => (call: string, path: string) =>
        call === 'stat' && path.endsWith(`/blobs/${shaOf(manifest, role)}`);
      fault.match =
        point === 'settings.json'
          ? stat('settings')
          : point === 'skrip'
            ? stat('script')
            : readPoints(manifest)[point];
      expect(await sync.refresh()).toMatchObject({ state: 'error', error: 'DISK' });
      expect(calls.filter((url) => url.includes('/files/'))).toEqual([]);
      expect(snapshotDisk()).toEqual(before);
      fault.match = null;
      expect(await sync.refresh()).toMatchObject({ state: 'ok', activeNumber: 1 });
    },
  );

  test.each(['settings.json', 'skrip'] as const)(
    'bundel baru yang %s-nya tak terbaca saat verifikasi = DISK, bukan CORRUPT, dan tak ditandai siap',
    async (point) => {
      active();
      const next = bundle(2);
      const { sync } = setup(next);
      const before = snapshotDisk();
      fault.match = readPoints(next)[point];
      expect(await sync.refresh()).toMatchObject({ state: 'error', error: 'DISK' });
      expect(snapshotDisk()).toEqual(before);
      fault.match = null;
      expect(await sync.refresh()).toMatchObject({ state: 'ok', readyNumber: 2 });
    },
  );

  test('ukuran .part tak terbaca saat mengunduh = DISK', async () => {
    active();
    const built = bundle(2);
    const missing = {
      path: 'router/baru.rsc',
      role: 'router' as const,
      sha256: 'b'.repeat(64),
      size: 3,
    };
    const { sync } = setup({ ...built, files: [...built.files, missing] });
    fault.match = (call, path) => call === 'stat' && path.endsWith('.part');
    expect(await sync.refresh()).toMatchObject({ state: 'error', error: 'DISK' });
  });

  test('state.json tak terbaca saat aplikasi dibuka: tidak melempar, berstatus DISK, lalu pulih', async () => {
    const manifest = active();
    fault.match = readPoints(manifest)['state.json'];
    const { sync, statuses } = setup(manifest, { notModified: true });
    expect(sync.status()).toMatchObject({ state: 'error', error: 'DISK', activeNumber: null });
    expect(await sync.refresh()).toMatchObject({ state: 'error', error: 'DISK' });
    expect(() => sync.sessionChanged({ corrupt: false, unreadable: true })).not.toThrow();
    expect(statuses.at(-1)).toMatchObject({ error: 'DISK' });
    fault.match = null;
    expect(await sync.refresh()).toMatchObject({ state: 'ok', activeNumber: 1 });
  });

  test('laporan sesi tak terbaca: DISK tanpa tanda rusak, dibersihkan saat muat berikutnya berhasil', () => {
    const { sync } = setup(active());
    sync.sessionChanged({ corrupt: false, unreadable: true });
    expect(sync.status()).toMatchObject({ state: 'error', error: 'DISK', activeNumber: 1 });
    expect(sync.status().damaged).toBeUndefined();
    sync.sessionChanged({ corrupt: false });
    expect(sync.status()).toMatchObject({ state: 'idle', error: null });
  });

  test('promosi gagal ditulis: status sinkron menjadi DISK, lalu bersih saat berhasil', () => {
    const { sync } = setup(active());
    bundle(2);
    store.writeState({ ...store.readState(), ready: 2 });
    const session = createBundleSession({
      store,
      isBusy: () => false,
      onChange: (change) => sync.sessionChanged(change),
    });
    fault.code = 'ENOSPC';
    fault.match = stateWrite;
    expect(session.refresh()).toBeNull();
    expect(sync.status()).toMatchObject({ state: 'error', error: 'DISK', activeNumber: 1 });
    expect(sync.status().damaged).toBeUndefined();
    fault.match = null;
    expect(session.refresh()?.number).toBe(2);
    expect(sync.status()).toMatchObject({ error: null, activeNumber: 2 });
  });

  test('blob rusak yang tak dapat dibuang saat verifikasi sinkron = DISK, bukan CORRUPT', async () => {
    active();
    const next = bundle(2);
    const sha = shaOf(next, 'settings');
    const file = next.files.find((entry) => entry.sha256 === sha);
    writeFileSync(join(dir, 'blobs', sha), 'x'.repeat(file?.size ?? 0));
    const real = store;
    store = {
      ...real,
      removeBlob() {
        throw new BundleReadError();
      },
    };
    const { sync } = setup(next);
    expect(await sync.refresh()).toMatchObject({ state: 'error', error: 'DISK' });
    expect(real.readState().ready).toBeNull();
  });

  test('selama ditahan 429, pulihnya baca mengembalikan status tunggu', async () => {
    const run = setup(active());
    run.limit();
    expect(await run.sync.refresh()).toMatchObject({ error: 'RATE_LIMITED' });
    run.sync.sessionChanged({ corrupt: false, unreadable: true });
    expect(run.sync.status().error).toBe('DISK');
    run.sync.sessionChanged({ corrupt: false });
    expect(run.sync.status()).toMatchObject({ state: 'error', error: 'RATE_LIMITED' });
    expect(run.sync.status().retryAfterSeconds).toBeGreaterThan(0);
  });
});
