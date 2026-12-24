import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  activateBundle,
  MIKROTIK_BRAND_ID,
  MIKROTIK_SCRIPT_PATH,
  makeBundle,
  UBIQUITI_BRAND_ID,
} from '../../../test-support/make-bundle';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import {
  BUNDLE_ERROR_MESSAGES,
  BundleError,
  createBundleSession,
  toBundleDto,
} from './bundle-session';
import { type BundleStore, createBundleStore } from './bundle-store';

let dir: string;
let store: BundleStore;
let busy: boolean;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-bundle-session-'));
  store = createBundleStore(dir);
  busy = false;
});
afterEach(() => {
  removeTempDirSync(dir);
});

const session = () => createBundleSession({ store, isBusy: () => busy });

function expectBundleError(run: () => unknown, code: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BundleError);
    expect(error).toBeInstanceOf(Error);
    expect((error as BundleError).code).toBe(code);
    return;
  }
  throw new Error('BundleError diharapkan');
}

/** Merusak isi blob tanpa mengubah ukuran (byte pertama dibalik). */
function corrupt(sha256: string): void {
  const path = join(dir, 'blobs', sha256);
  const bytes = readFileSync(path);
  bytes[0] = (bytes[0] ?? 0) ^ 0xff;
  writeFileSync(path, bytes);
}

const fileSha = (manifest: ReturnType<typeof makeBundle>, path: string): string => {
  const file = manifest.files.find((entry) => entry.path === path);
  if (!file) throw new Error(`berkas ${path} tidak ada`);
  return file.sha256;
};

describe('createBundleSession', () => {
  test('tanpa state: peek null dan ensure melempar NO_BUNDLE', () => {
    const s = session();
    expect(s.peek()).toBeNull();
    expect(s.refresh()).toBeNull();
    expectBundleError(() => s.ensure(), 'NO_BUNDLE');
  });

  test('bundel sah: pengaturan terurai, skrip sama persis dengan byte tertulis (BOM, CRLF, non-ASCII)', () => {
    const text = '﻿# skrip\r\n:put "ä€ 日本"\r\n/ip address print\r\n';
    const manifest = makeBundle(store, {
      scripts: { [MIKROTIK_SCRIPT_PATH]: text },
      firmwares: [
        { brandId: MIKROTIK_BRAND_ID, code: 'AC', label: 'AC', scriptPath: MIKROTIK_SCRIPT_PATH },
      ],
    });
    activateBundle(store, 1);
    const bundle = session().ensure();
    expect(bundle.number).toBe(1);
    expect(bundle.manifest).toEqual(manifest);
    expect(bundle.settings.schema).toBe(3);
    expect(bundle.settings.profiles.map((p) => p.driver)).toEqual(['mikrotik', 'ubiquiti']);
    expect(bundle.firmwares).toEqual(manifest.firmwares);
    expect(bundle.scripts.get(MIKROTIK_SCRIPT_PATH)).toBe(text);
  });

  test('bawaan make-bundle memuat dua skrip fixture dan dua profil', () => {
    makeBundle(store);
    activateBundle(store, 1);
    const bundle = session().ensure();
    expect(bundle.scripts.size).toBe(2);
    expect(bundle.scripts.get('MIKROTIK/mikrotik-ac.txt')).toContain('{');
    expect(bundle.settings.profiles.map((p) => p.brandId)).toEqual([
      MIKROTIK_BRAND_ID,
      UBIQUITI_BRAND_ID,
    ]);
  });

  test('toBundleDto mengosongkan sandi router dan menghitung berkas router', () => {
    makeBundle(store, {
      routerFiles: { 'os/a.cfg': Uint8Array.from([1, 2]), 'os/b.npk': Uint8Array.from([3]) },
    });
    activateBundle(store, 1);
    const bundle = session().ensure();
    expect(bundle.settings.router.password).toBe('router-secret');
    const dto = toBundleDto(bundle);
    expect(dto.settings.router.password).toBe('');
    expect(dto.settings.router.ip).toBe(bundle.settings.router.ip);
    expect(dto.number).toBe(1);
    expect(dto.routerFileCount).toBe(2);
    expect(dto.computerHash).toBe(bundle.manifest.computerHash);
    expect(JSON.stringify(dto)).not.toContain('router-secret');
    // bundel asli tak terubah
    expect(bundle.settings.router.password).toBe('router-secret');
  });

  test('bundel dimuat sekali per nomor (cache)', () => {
    makeBundle(store);
    activateBundle(store, 1);
    const s = session();
    expect(s.ensure()).toBe(s.ensure());
    expect(s.peek()).toBe(s.ensure());
  });

  test('ready dipromosikan saat tak sibuk dan DITAHAN saat isBusy true', () => {
    makeBundle(store, { number: 1, scripts: { [MIKROTIK_SCRIPT_PATH]: 'satu' } });
    makeBundle(store, { number: 2, scripts: { [MIKROTIK_SCRIPT_PATH]: 'dua' } });
    store.writeState({ active: 1, previous: null, ready: 2, etag: '2-x', syncedAt: null });
    const s = session();

    busy = true;
    expect(s.ensure().number).toBe(1);
    expect(s.refresh()?.number).toBe(1);
    expect(store.readState()).toMatchObject({ active: 1, previous: null, ready: 2 });

    busy = false;
    const next = s.ensure();
    expect(next.number).toBe(2);
    expect(next.scripts.get(MIKROTIK_SCRIPT_PATH)).toBe('dua');
    expect(store.readState()).toMatchObject({ active: 2, previous: 1, ready: null, etag: '2-x' });
  });

  describe('bundel yang siap selama inject atau batch menunggu keputusan pengguna', () => {
    const waiting = () => {
      makeBundle(store, { number: 1 });
      makeBundle(store, { number: 2 });
      store.writeState({ active: 1, previous: null, ready: 2, etag: null, syncedAt: null });
      const s = createBundleSession({ store, isBusy: () => busy, isInjecting: () => busy });
      busy = true;
      s.holdReady({ ready: 2, downloading: false });
      return s;
    };

    test('sesudah inject selesai tetap bundel lama sampai apply()', () => {
      const s = waiting();
      expect(s.apply()?.number).toBe(1);
      busy = false;
      expect(s.refresh()?.number).toBe(1);
      expect(s.ensure().number).toBe(1);
      expect(s.apply()?.number).toBe(2);
      expect(store.readState()).toMatchObject({ active: 2, previous: 1, ready: null });
    });

    test('bundel lebih baru yang datang saat senggang ikut menunggu; apply() memakai yang terbaru', () => {
      const s = waiting();
      busy = false;
      makeBundle(store, { number: 3 });
      store.writeState({ ...store.readState(), ready: 3 });
      s.holdReady({ ready: 3, downloading: false });
      expect(s.refresh()?.number).toBe(1);
      expect(s.apply()?.number).toBe(3);
    });

    test('unduhan mulai saat batch dan selesai sesudahnya: tetap menunggu apply()', () => {
      makeBundle(store, { number: 1 });
      store.writeState({ active: 1, previous: null, ready: null, etag: null, syncedAt: null });
      const s = createBundleSession({ store, isBusy: () => busy, isInjecting: () => busy });
      busy = true;
      s.holdReady({ ready: null, downloading: true });
      busy = false;
      s.holdReady({ ready: null, downloading: true });
      makeBundle(store, { number: 2 });
      store.writeState({ ...store.readState(), ready: 2 });
      s.holdReady({ ready: 2, downloading: false });
      expect(s.refresh()?.number).toBe(1);
      expect(s.apply()?.number).toBe(2);
    });

    test('bundel yang menunggu ditarik admin: bundel berikutnya saat senggang langsung dipakai', () => {
      const s = waiting();
      busy = false;
      store.writeState({ ...store.readState(), ready: null });
      s.holdReady({ ready: null, downloading: false });
      makeBundle(store, { number: 3 });
      store.writeState({ ...store.readState(), ready: 3 });
      s.holdReady({ ready: 3, downloading: false });
      expect(s.refresh()?.number).toBe(3);
    });

    test('aplikasi dibuka kembali (sesi baru): langsung dipakai', () => {
      waiting();
      busy = false;
      expect(session().ensure().number).toBe(2);
    });

    test('bundel aktif tak dapat dimuat: bundel yang menunggu dipakai tanpa apply()', () => {
      const s = waiting();
      busy = false;
      store.writeState({ ...store.readState(), active: 9 });
      expect(s.ensure().number).toBe(2);
    });

    test('bundel yang siap saat senggang, atau hanya tertahan penerapan router, dipakai tanpa apply()', () => {
      makeBundle(store, { number: 1 });
      makeBundle(store, { number: 2 });
      store.writeState({ active: 1, previous: null, ready: 2, etag: null, syncedAt: null });
      const s = createBundleSession({ store, isBusy: () => busy, isInjecting: () => false });
      busy = true;
      s.holdReady({ ready: 2, downloading: false });
      expect(s.refresh()?.number).toBe(1);
      busy = false;
      expect(s.refresh()?.number).toBe(2);
    });
  });

  test('bundel pertama (ready tanpa active) dipromosikan', () => {
    makeBundle(store);
    store.writeState({ active: null, previous: null, ready: 1, etag: null, syncedAt: null });
    expect(session().ensure().number).toBe(1);
    expect(store.readState()).toMatchObject({ active: 1, previous: null, ready: null });
  });

  test('peek tidak mempromosikan dan tidak menulis state', () => {
    makeBundle(store, { number: 1, scripts: { [MIKROTIK_SCRIPT_PATH]: 'satu' } });
    makeBundle(store, { number: 2, scripts: { [MIKROTIK_SCRIPT_PATH]: 'dua' } });
    const state = { active: 1, previous: null, ready: 2, etag: null, syncedAt: null };
    store.writeState(state);
    expect(session().peek()?.number).toBe(1);
    expect(store.readState()).toEqual(state);
  });

  test('blob skrip aktif rusak: pulih ke previous dan state ditulis', () => {
    makeBundle(store, { number: 1, scripts: { [MIKROTIK_SCRIPT_PATH]: 'versi satu' } });
    const two = makeBundle(store, { number: 2, scripts: { [MIKROTIK_SCRIPT_PATH]: 'versi dua!' } });
    store.writeState({ active: 2, previous: 1, ready: null, etag: null, syncedAt: null });
    corrupt(fileSha(two, MIKROTIK_SCRIPT_PATH));
    const bundle = session().ensure();
    expect(bundle.number).toBe(1);
    expect(bundle.scripts.get(MIKROTIK_SCRIPT_PATH)).toBe('versi satu');
    expect(store.readState()).toMatchObject({ active: 1, previous: null });
  });

  test('ready yang rusak setelah promosi kembali ke bundel lama', () => {
    makeBundle(store, { number: 1, scripts: { [MIKROTIK_SCRIPT_PATH]: 'versi satu' } });
    const two = makeBundle(store, { number: 2, scripts: { [MIKROTIK_SCRIPT_PATH]: 'versi dua!' } });
    store.writeState({ active: 1, previous: null, ready: 2, etag: null, syncedAt: null });
    corrupt(fileSha(two, MIKROTIK_SCRIPT_PATH));
    expect(session().ensure().number).toBe(1);
    expect(store.readState()).toMatchObject({ active: 1, ready: null });
  });

  test('keduanya rusak: ensure melempar CORRUPT', () => {
    const one = makeBundle(store, { number: 1 });
    makeBundle(store, { number: 2 });
    store.writeState({ active: 2, previous: 1, ready: null, etag: null, syncedAt: null });
    // skrip bawaan dipakai bersama kedua bundel (blob beralamat-isi)
    corrupt(fileSha(one, MIKROTIK_SCRIPT_PATH));
    const s = session();
    expect(s.peek()).toBeNull();
    expectBundleError(() => s.ensure(), 'CORRUPT');
  });

  test('settings.json yang tak lolos parseSettingsFile dianggap rusak', () => {
    makeBundle(store, { settingsText: '{"schema":2}' });
    activateBundle(store, 1);
    expectBundleError(() => session().ensure(), 'CORRUPT');
  });

  test('sha256 settings.json tak cocok dianggap rusak', () => {
    const manifest = makeBundle(store);
    activateBundle(store, 1);
    corrupt(fileSha(manifest, 'settings.json'));
    expectBundleError(() => session().ensure(), 'CORRUPT');
  });

  test('blob router hilang dianggap rusak', () => {
    const manifest = makeBundle(store, { routerFiles: { 'os/a.cfg': Uint8Array.from([1, 2, 3]) } });
    activateBundle(store, 1);
    rmSync(join(dir, 'blobs', fileSha(manifest, 'os/a.cfg')));
    expectBundleError(() => session().ensure(), 'CORRUPT');
  });

  test('manifest hilang dianggap rusak, bukan NO_BUNDLE', () => {
    makeBundle(store);
    activateBundle(store, 1);
    rmSync(join(dir, 'manifests', '1.json'));
    expectBundleError(() => session().ensure(), 'CORRUPT');
  });

  test('firmware tanpa skrip (scriptPath null): bundel sah, scripts tak memuat kuncinya', () => {
    makeBundle(store, {
      firmwares: [
        { brandId: MIKROTIK_BRAND_ID, code: 'AC', label: 'AC', scriptPath: MIKROTIK_SCRIPT_PATH },
        { brandId: MIKROTIK_BRAND_ID, code: 'KOSONG', label: 'Kosong', scriptPath: null },
      ],
    });
    activateBundle(store, 1);
    const bundle = session().ensure();
    expect(bundle.firmwares.map((f) => f.code)).toEqual(['AC', 'KOSONG']);
    expect([...bundle.scripts.keys()]).toEqual([MIKROTIK_SCRIPT_PATH]);
  });

  test('skrip yang tak dirujuk firmware manapun tidak ikut diverifikasi atau dimuat', () => {
    const manifest = makeBundle(store, { firmwares: [] });
    activateBundle(store, 1);
    corrupt(fileSha(manifest, MIKROTIK_SCRIPT_PATH));
    expect(session().ensure().scripts.size).toBe(0);
  });

  test('blob yang gagal verifikasi dibuang (hasBlob false) agar sinkron berikutnya mengunduh ulang', () => {
    makeBundle(store, { number: 1, scripts: { [MIKROTIK_SCRIPT_PATH]: 'versi satu' } });
    const two = makeBundle(store, { number: 2, scripts: { [MIKROTIK_SCRIPT_PATH]: 'versi dua!' } });
    store.writeState({ active: 2, previous: 1, ready: null, etag: 'e2', syncedAt: null });
    const file = two.files.find((entry) => entry.path === MIKROTIK_SCRIPT_PATH);
    if (!file) throw new Error('berkas skrip tak ada');
    corrupt(file.sha256);
    expect(store.hasBlob(file.sha256, file.size)).toBe(true);
    expect(session().ensure().number).toBe(1);
    expect(store.hasBlob(file.sha256, file.size)).toBe(false);
    // etag dikosongkan: sinkron berikutnya mengambil manifest penuh, bukan 304 atas bundel previous
    expect(store.readState()).toMatchObject({ active: 1, previous: null, etag: null });
  });

  test('tanpa bundel previous: blob rusak dibuang, ensure CORRUPT, etag dipertahankan (304 mengunduh ulang)', () => {
    const manifest = makeBundle(store);
    activateBundle(store, 1);
    store.writeState({ ...store.readState(), etag: 'e1' });
    const file = manifest.files.find((entry) => entry.path === MIKROTIK_SCRIPT_PATH);
    if (!file) throw new Error('berkas skrip tak ada');
    corrupt(file.sha256);
    expectBundleError(() => session().ensure(), 'CORRUPT');
    expect(store.hasBlob(file.sha256, file.size)).toBe(false);
    expect(store.readState().etag).toBe('e1');
  });

  test('blob router dengan ukuran salah dibuang', () => {
    const manifest = makeBundle(store, { routerFiles: { 'os/a.cfg': Uint8Array.from([1, 2, 3]) } });
    activateBundle(store, 1);
    const file = manifest.files.find((entry) => entry.path === 'os/a.cfg');
    if (!file) throw new Error('berkas router tak ada');
    writeFileSync(join(dir, 'blobs', file.sha256), Uint8Array.from([1, 2]));
    expectBundleError(() => session().ensure(), 'CORRUPT');
    expect(store.readBlob(file.sha256)).toBeNull();
  });

  test('jalur skrip dan settings.json dicocokkan tanpa beda huruf besar/kecil (sama dengan pengurai manifest)', () => {
    const manifest = makeBundle(store, {
      scripts: { 'mikrotik/v7.rsc': 'isi skrip' },
      firmwares: [
        { brandId: MIKROTIK_BRAND_ID, code: 'AC', label: 'AC', scriptPath: 'Mikrotik/V7.rsc' },
      ],
    });
    store.writeManifest({
      ...manifest,
      files: manifest.files.map((file) =>
        file.role === 'settings' ? { ...file, path: 'Settings.json' } : file,
      ),
    });
    activateBundle(store, 1);
    // kunci peta tetap jalur yang dirujuk firmware
    expect(session().ensure().scripts.get('Mikrotik/V7.rsc')).toBe('isi skrip');
  });

  describe('pengumuman perubahan (onChange)', () => {
    const watched = () => {
      const changes: { corrupt: boolean }[] = [];
      const s = createBundleSession({
        store,
        isBusy: () => busy,
        onChange: (change) => changes.push(change),
      });
      return { s, changes };
    };

    test('promosi mengumumkan sekali; refresh tanpa perubahan dan promosi yang ditahan diam', () => {
      makeBundle(store, { number: 1, scripts: { [MIKROTIK_SCRIPT_PATH]: 'satu' } });
      makeBundle(store, { number: 2, scripts: { [MIKROTIK_SCRIPT_PATH]: 'dua' } });
      store.writeState({ active: 1, previous: null, ready: 2, etag: null, syncedAt: null });
      const { s, changes } = watched();
      busy = true;
      s.refresh();
      s.peek();
      expect(changes).toEqual([]);
      busy = false;
      s.ensure();
      expect(changes).toEqual([{ corrupt: false }]);
      s.refresh();
      expect(changes).toHaveLength(1);
    });

    test('pemulihan ke previous mengumumkan bukan rusak', () => {
      makeBundle(store, { number: 1, scripts: { [MIKROTIK_SCRIPT_PATH]: 'versi satu' } });
      const two = makeBundle(store, {
        number: 2,
        scripts: { [MIKROTIK_SCRIPT_PATH]: 'versi dua!' },
      });
      store.writeState({ active: 2, previous: 1, ready: null, etag: null, syncedAt: null });
      corrupt(fileSha(two, MIKROTIK_SCRIPT_PATH));
      const { s, changes } = watched();
      s.refresh();
      expect(changes).toEqual([{ corrupt: false }]);
    });

    test('tak satu pun sah = rusak; pulih setelah blob diunduh ulang diumumkan juga', () => {
      const manifest = makeBundle(store);
      activateBundle(store, 1);
      const sha256 = fileSha(manifest, MIKROTIK_SCRIPT_PATH);
      const original = readFileSync(join(dir, 'blobs', sha256));
      corrupt(sha256);
      const { s, changes } = watched();
      expect(s.refresh()).toBeNull();
      expect(changes).toEqual([{ corrupt: true }]);
      writeFileSync(join(dir, 'blobs', sha256), original);
      expect(s.refresh()?.number).toBe(1);
      expect(changes).toEqual([{ corrupt: true }, { corrupt: false }]);
    });

    test('belum punya bundel bukan rusak dan tak diumumkan', () => {
      const { s, changes } = watched();
      s.refresh();
      expect(changes).toEqual([]);
    });

    test('pendengar yang melempar tak menggagalkan pemuatan', () => {
      makeBundle(store);
      store.writeState({ active: null, previous: null, ready: 1, etag: null, syncedAt: null });
      const s = createBundleSession({
        store,
        isBusy: () => false,
        onChange: () => {
          throw new Error('jendela sudah ditutup');
        },
      });
      expect(s.ensure().number).toBe(1);
    });
  });

  test('galat ensure memakai pesan pengguna bawaan', () => {
    expect(() => session().ensure()).toThrow(BUNDLE_ERROR_MESSAGES.NO_BUNDLE);
    makeBundle(store, { settingsText: '{"schema":2}' });
    activateBundle(store, 1);
    expect(() => session().ensure()).toThrow(BUNDLE_ERROR_MESSAGES.CORRUPT);
  });

  test('BundleError memakai pesan pengguna bawaan per kode', () => {
    for (const code of ['NO_BUNDLE', 'CORRUPT', 'SCRIPT_MISSING'] as const) {
      expect(new BundleError(code).message).toBe(BUNDLE_ERROR_MESSAGES[code]);
    }
    expect(BUNDLE_ERROR_MESSAGES.NO_BUNDLE).toBe(
      'Belum ada bundel Country Lock. Hubungkan ke server untuk menyinkronkan.',
    );
  });
});
