import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../test-support/safe-rm';
import { APP_ID, BETA_SERVERS, IS_BETA, readBetaServer, writeBetaServer } from './channel';
import { parseQcUrl } from './qc-url';
import { createSettingsStore } from './settings';

const dir = mkdtempSync(join(tmpdir(), 'qc-channel-'));
afterAll(() => removeTempDirSync(dir));

describe('kanal desktop', () => {
  test('tanpa suntikan build = rilis', () => {
    expect(IS_BETA).toBe(false);
    expect(APP_ID).toBe('RHDev.QC');
  });

  test('server beta: bawaan dan berkas rusak = staging; pilihan tersimpan dibaca lagi', () => {
    const file = join(dir, 'beta-server.json');
    expect(readBetaServer(file)).toBe('staging');
    writeFileSync(file, 'rusak');
    expect(readBetaServer(file)).toBe('staging');
    writeBetaServer(file, 'production');
    expect(readBetaServer(file)).toBe('production');
  });

  test('beta mengunci alamat server, apa pun isi settings.json', () => {
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ serverUrl: 'https://lain.example' }));
    const store = createSettingsStore(file, BETA_SERVERS.staging);
    expect(store.get().serverUrl).toBe(BETA_SERVERS.staging);
    store.set({ ethernetAdapterMac: 'AA-BB-CC-DD-EE-FF' });
    expect(store.get().serverUrl).toBe(BETA_SERVERS.staging);
  });
});

test('tautan qc-beta:// dibaca sama seperti qc://; skema lain ditolak', () => {
  expect(parseQcUrl('qc-beta://country-lock')).toEqual({ route: '/country-lock' });
  expect(parseQcUrl('qc-lain://country-lock')).toBeNull();
});
