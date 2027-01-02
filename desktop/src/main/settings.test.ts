import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../test-support/safe-rm';
import { createSettingsStore, DEFAULT_SERVER_URL, normalizeServerUrl } from './settings';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-settings-'));
});
afterEach(() => {
  removeTempDirSync(dir);
});

describe('createSettingsStore', () => {
  test('nilai bawaan serverUrl dan ethernetAdapterMac null; set lalu get bertahan setelah buka ulang', () => {
    const file = join(dir, 'sub', 'settings.json');
    const store = createSettingsStore(file);
    expect(store.get()).toEqual({
      serverUrl: DEFAULT_SERVER_URL,
      ethernetAdapterMac: null,
      ocrComputerId: null,
      ocrEpoch: null,
    });
    store.set({ serverUrl: 'https://qc-dev.rhd.my.id' });
    expect(store.get().serverUrl).toBe('https://qc-dev.rhd.my.id');
    expect(createSettingsStore(file).get().serverUrl).toBe('https://qc-dev.rhd.my.id');
  });

  test('berkas rusak kembali ke nilai bawaan tanpa melempar', () => {
    const file = join(dir, 'settings.json');
    writeFileSync(file, '{ rusak');
    expect(createSettingsStore(file).get()).toEqual({
      serverUrl: DEFAULT_SERVER_URL,
      ethernetAdapterMac: null,
      ocrComputerId: null,
      ocrEpoch: null,
    });
    writeFileSync(file, JSON.stringify({ serverUrl: 42 }));
    expect(createSettingsStore(file).get()).toEqual({
      serverUrl: DEFAULT_SERVER_URL,
      ethernetAdapterMac: null,
      ocrComputerId: null,
      ocrEpoch: null,
    });
  });

  test('berkas lama yang masih memuat packageDir dibaca tanpa galat dan bidangnya diabaikan', () => {
    const file = join(dir, 'settings.json');
    writeFileSync(
      file,
      JSON.stringify({ packageDir: 'D:/Paket', serverUrl: 'https://qc-dev.rhd.my.id' }),
    );
    const store = createSettingsStore(file);
    expect(store.get()).toEqual({
      serverUrl: 'https://qc-dev.rhd.my.id',
      ethernetAdapterMac: null,
      ocrComputerId: null,
      ocrEpoch: null,
    });
    expect('packageDir' in store.get()).toBe(false);
    // Tulis ulang membuang bidang lama dari berkas.
    store.set({ serverUrl: 'https://qc.rhd.my.id' });
    expect(readFileSync(file, 'utf8')).not.toContain('packageDir');
  });

  test('penulisan atomik: tidak ada berkas sementara tersisa dan get mengembalikan salinan', () => {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    store.set({ serverUrl: 'https://a.example.com' });
    store.set({ serverUrl: 'https://b.example.com' });
    expect(existsSync(file)).toBe(true);
    expect(readdirSync(dir)).toEqual(['settings.json']);
    const snapshot = store.get();
    snapshot.serverUrl = 'diubah dari luar';
    expect(store.get().serverUrl).toBe('https://b.example.com');
  });
});

describe('serverUrl', () => {
  test('bawaan https://qc.rhd.my.id; nilai sah bertahan setelah buka ulang', () => {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    expect(store.get().serverUrl).toBe('https://qc.rhd.my.id');
    store.set({ serverUrl: 'https://qc-dev.rhd.my.id/' });
    expect(store.get().serverUrl).toBe('https://qc-dev.rhd.my.id');
    expect(createSettingsStore(file).get().serverUrl).toBe('https://qc-dev.rhd.my.id');
  });

  test('https atau http hanya localhost/127.0.0.1; selain itu jatuh ke bawaan', () => {
    expect(normalizeServerUrl('https://qc.example.com')).toBe('https://qc.example.com');
    expect(normalizeServerUrl('http://localhost:8788')).toBe('http://localhost:8788');
    expect(normalizeServerUrl('http://127.0.0.1:8788/')).toBe('http://127.0.0.1:8788');
    for (const bad of [
      'http://qc.rhd.my.id',
      'http://192.168.1.5:8788',
      'http://localhost.evil.com',
      'ftp://qc.rhd.my.id',
      'file:///C:/x',
      'javascript:alert(1)',
      'https://user:pw@qc.rhd.my.id',
      'https://qc.rhd.my.id/jalur',
      'https://qc.rhd.my.id/?x=1',
      'https://qc.rhd.my.id/#a',
      'qc.rhd.my.id',
      '',
      42,
      null,
    ]) {
      expect(normalizeServerUrl(bad), String(bad)).toBeNull();
    }
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ serverUrl: 'http://evil.example.com' }));
    expect(createSettingsStore(file).get().serverUrl).toBe(DEFAULT_SERVER_URL);
    const store = createSettingsStore(join(dir, 'lain.json'));
    store.set({ serverUrl: 'http://evil.example.com' });
    expect(store.get().serverUrl).toBe(DEFAULT_SERVER_URL);
  });
});

describe('ethernetAdapterMac', () => {
  test('MAC sah (huruf besar, tanda hubung) bertahan setelah buka ulang', () => {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    expect(store.get().ethernetAdapterMac).toBeNull();
    store.set({ ethernetAdapterMac: 'AA-BB-CC-00-00-01' });
    expect(store.get().ethernetAdapterMac).toBe('AA-BB-CC-00-00-01');
    expect(createSettingsStore(file).get().ethernetAdapterMac).toBe('AA-BB-CC-00-00-01');
    store.set({ ethernetAdapterMac: null });
    expect(createSettingsStore(file).get().ethernetAdapterMac).toBeNull();
  });

  test.each([
    'aa-bb-cc-00-00-01',
    'AA:BB:CC:00:00:01',
    'AA-BB-CC-00-00',
    'AA-BB-CC-00-00-01-02',
    'ZZ-BB-CC-00-00-01',
    '',
    42,
    {},
  ])('nilai tak sah %j menjadi null', (bad) => {
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ ethernetAdapterMac: bad }));
    expect(createSettingsStore(file).get().ethernetAdapterMac).toBeNull();
  });

  test('kunci tak dikenal tetap dibuang saat disimpan', () => {
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ ethernetAdapterMac: 'AA-BB-CC-00-00-01', rahasia: 'x' }));
    const store = createSettingsStore(file);
    store.set({ serverUrl: 'https://qc.rhd.my.id' });
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(saved).sort()).toEqual([
      'ethernetAdapterMac',
      'ocrComputerId',
      'ocrEpoch',
      'serverUrl',
    ]);
  });
});

describe('ocrComputerId dan ocrEpoch', () => {
  test('nilai sah bertahan setelah buka ulang dan nilai tak sah menjadi null', () => {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    store.set({ ocrComputerId: 'comp-1_a', ocrEpoch: 'ep-1_b' });
    expect(createSettingsStore(file).get().ocrComputerId).toBe('comp-1_a');
    expect(createSettingsStore(file).get().ocrEpoch).toBe('ep-1_b');

    writeFileSync(file, JSON.stringify({ ocrComputerId: 'bad id', ocrEpoch: 'x'.repeat(65) }));
    expect(createSettingsStore(file).get().ocrComputerId).toBeNull();
    expect(createSettingsStore(file).get().ocrEpoch).toBeNull();
  });
});
