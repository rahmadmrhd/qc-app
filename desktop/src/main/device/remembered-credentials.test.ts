import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { removeTempDir } from '../../../../server/test-support/safe-rm';
import { createRememberedCredentials } from './remembered-credentials';

const crypto = {
  encrypt: (plain: string) => Buffer.from([...Buffer.from(plain)].map((b) => b ^ 0x5a)),
  decrypt: (data: Buffer) => Buffer.from([...data].map((b) => b ^ 0x5a)).toString(),
};
const entry = { serial: 'SN1', host: '192.168.1.20', username: 'ubnt', password: 'rahasia-label' };
let dir = '';
const fileIn = async () => {
  dir = await mkdtemp(join(tmpdir(), 'qc-cred-'));
  return join(dir, 'c.json');
};
afterEach(async () => {
  if (dir) await removeTempDir(dir);
  dir = '';
});

describe('createRememberedCredentials', () => {
  test('tersimpan terenkripsi dan terbaca lagi, terbaru dulu per host', async () => {
    const file = await fileIn();
    const store = createRememberedCredentials(file, crypto);
    store.add(entry);
    store.add({ ...entry, serial: 'SN2', password: 'dua' });
    store.add({ ...entry, serial: 'SN3', host: '10.0.0.1' });
    expect(readFileSync(file, 'utf8')).not.toContain('rahasia-label');
    const again = createRememberedCredentials(file, crypto);
    expect(again.forHost(entry.host).map((e) => e.serial)).toEqual(['SN2', 'SN1']);
  });

  test('tanpa enkripsi: hanya memori, tidak menulis berkas', async () => {
    const file = await fileIn();
    const store = createRememberedCredentials(file, null);
    store.add(entry);
    expect(store.forHost(entry.host)).toHaveLength(1);
    expect(() => readFileSync(file, 'utf8')).toThrow();
  });
});
